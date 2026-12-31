import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../backend/app.js";
import { Notification } from "../backend/models/Notification.js";
import { Post } from "../backend/models/Post.js";
import { asyncHandler } from "../backend/utils/asyncHandler.js";
import { clearTestDb, registerUser, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

describe("Posts, Likes, Comments & Error Middleware", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("Creates post cleanly and rejects empty content with 400", async () => {
    const alice = await registerUser(app, { username: "alice_post" });

    const badRes = await request(app)
      .post("/api/posts")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ content: "   " })
      .timeout(600);
    expect(badRes.status).toBe(400);

    const okRes = await request(app)
      .post("/api/posts")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ content: "Exploring MongoDB aggregation pipelines", tags: ["MongoDB", "Node"] })
      .timeout(600);

    expect(okRes.status).toBe(201);
    expect(okRes.body.post.content).toBe("Exploring MongoDB aggregation pipelines");
    expect(okRes.body.post.tags).toEqual(["mongodb", "node"]);
  });

  it("Likes post atomically, updates likeCount, and sends notification", async () => {
    const author = await registerUser(app, { username: "author_like" });
    const liker = await registerUser(app, { username: "liker_one" });

    const postRes = await request(app)
      .post("/api/posts")
      .set("Authorization", `Bearer ${author.token}`)
      .send({ content: "Atomic updates rule" })
      .timeout(600);
    const postId = postRes.body.post._id;

    const likeRes = await request(app)
      .post(`/api/posts/${postId}/like`)
      .set("Authorization", `Bearer ${liker.token}`)
      .timeout(600);

    expect(likeRes.status).toBe(200);
    expect(likeRes.body.post.likeCount).toBe(1);
    expect(likeRes.body.post.likes).toHaveLength(1);

    const notifs = await Notification.find({
      recipientId: author.user.id,
      type: "LIKE",
      postId,
    }).lean();
    expect(notifs).toHaveLength(1);
    expect(String(notifs[0].actorId)).toBe(liker.user.id);
  });

  it("Prevents duplicate likes under concurrent Promise.all like requests", async () => {
    const author = await registerUser(app, { username: "author_race" });
    const liker = await registerUser(app, { username: "liker_race" });

    const post = await Post.create({ authorId: author.user.id, content: "Concurrent like target" });

    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(app)
          .post(`/api/posts/${post._id}/like`)
          .set("Authorization", `Bearer ${liker.token}`)
          .timeout(600)
      )
    );

    for (const r of responses) {
      expect(r.status).toBe(200);
    }

    const updated = await Post.findById(post._id).lean();
    expect(updated.likes).toHaveLength(1);
    expect(updated.likeCount).toBe(1);

    const likeNotifs = await Notification.countDocuments({
      recipientId: author.user.id,
      actorId: liker.user.id,
      type: "LIKE",
      postId: post._id,
    });
    expect(likeNotifs).toBe(1);
  });

  it("Unlikes post cleanly using $pull and synchronizes likeCount", async () => {
    const author = await registerUser(app, { username: "author_unlike" });
    const liker = await registerUser(app, { username: "liker_unlike" });

    const post = await Post.create({ authorId: author.user.id, content: "Unlike test post" });

    await request(app)
      .post(`/api/posts/${post._id}/like`)
      .set("Authorization", `Bearer ${liker.token}`)
      .timeout(600);

    const unlikeRes = await request(app)
      .delete(`/api/posts/${post._id}/like`)
      .set("Authorization", `Bearer ${liker.token}`)
      .timeout(600);

    expect(unlikeRes.status).toBe(200);
    expect(unlikeRes.body.post.likes).toHaveLength(0);
    expect(unlikeRes.body.post.likeCount).toBe(0);

    // Repeating unlike leaves likeCount cleanly at 0
    const repeatRes = await request(app)
      .delete(`/api/posts/${post._id}/like`)
      .set("Authorization", `Bearer ${liker.token}`)
      .timeout(600);
    expect(repeatRes.status).toBe(200);
    expect(repeatRes.body.post.likeCount).toBe(0);
  });

  it("Adds comment to post and rejects activity on soft-deleted posts", async () => {
    const author = await registerUser(app, { username: "author_cmt" });
    const reader = await registerUser(app, { username: "reader_cmt" });

    const activePost = await Post.create({ authorId: author.user.id, content: "Active thread" });
    const deletedPost = await Post.create({
      authorId: author.user.id,
      content: "Removed thread",
      isDeleted: true,
      deletedAt: new Date(),
    });

    const okRes = await request(app)
      .post(`/api/posts/${activePost._id}/comments`)
      .set("Authorization", `Bearer ${reader.token}`)
      .send({ body: "Great breakdown!" })
      .timeout(600);

    expect(okRes.status).toBe(201);
    expect(okRes.body.post.comments).toHaveLength(1);

    const commentNotifs = await Notification.find({
      recipientId: author.user.id,
      type: "COMMENT",
      postId: activePost._id,
    }).lean();
    expect(commentNotifs).toHaveLength(1);

    const deletedCommentRes = await request(app)
      .post(`/api/posts/${deletedPost._id}/comments`)
      .set("Authorization", `Bearer ${reader.token}`)
      .send({ body: "Should not succeed" })
      .timeout(600);
    expect(deletedCommentRes.status).toBe(404);
  });

  it("Soft-deletes own post cleanly and forbids deleting another user post", async () => {
    const owner = await registerUser(app, { username: "post_owner" });
    const intruder = await registerUser(app, { username: "post_intruder" });

    const post = await Post.create({ authorId: owner.user.id, content: "Owner controlled post" });

    const forbiddenRes = await request(app)
      .delete(`/api/posts/${post._id}`)
      .set("Authorization", `Bearer ${intruder.token}`)
      .timeout(600);
    expect(forbiddenRes.status).toBe(403);

    const stillActive = await Post.findById(post._id).lean();
    expect(stillActive.isDeleted).toBe(false);

    const ownerRes = await request(app)
      .delete(`/api/posts/${post._id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .timeout(600);
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.deleted).toBe(true);

    const deletedRow = await Post.findById(post._id).lean();
    expect(deletedRow.isDeleted).toBe(true);
  });

  it("Handles async controller errors cleanly via global Express error middleware", async () => {
    const boom = new Error("Async service outage");
    const next = vi.fn();
    const wrapped = asyncHandler(async () => {
      throw boom;
    });

    await wrapped({}, {}, next);
    await new Promise((r) => setTimeout(r, 20));
    expect(next).toHaveBeenCalledWith(boom);

    const res = await request(app)
      .get("/api/users/user_that_does_not_exist_404")
      .timeout(600);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("USER_NOT_FOUND");
  });
});
