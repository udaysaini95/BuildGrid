import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Follow } from "../backend/models/Follow.js";
import { Notification } from "../backend/models/Notification.js";
import { Post } from "../backend/models/Post.js";
import { getUserActivitySummary } from "../backend/services/feedService.js";
import { clearTestDb, registerUser, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

describe("Feed Aggregation, Activity & Admin Moderation", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("Generates personalized feed with only followed users and own posts", async () => {
    const alice = await registerUser(app, { username: "alice_feed" });
    const bob = await registerUser(app, { username: "bob_followed" });
    const stranger = await registerUser(app, { username: "charlie_stranger" });

    await Follow.create({ followerId: alice.user.id, followingId: bob.user.id });

    await Post.create([
      { authorId: alice.user.id, content: "Alice own note" },
      { authorId: bob.user.id, content: "Bob shared architecture" },
      { authorId: stranger.user.id, content: "Stranger unrelated post" },
    ]);

    const res = await request(app)
      .get("/api/feed")
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect(res.status).toBe(200);
    const contents = res.body.items.map((p) => p.content);
    expect(contents).toContain("Alice own note");
    expect(contents).toContain("Bob shared architecture");
    expect(contents).not.toContain("Stranger unrelated post");
    expect(res.body.total).toBe(2);
  });

  it("Excludes soft-deleted posts from personalized feed and profile listings", async () => {
    const alice = await registerUser(app, { username: "alice_del" });
    const bob = await registerUser(app, { username: "bob_del" });
    await Follow.create({ followerId: alice.user.id, followingId: bob.user.id });

    await Post.create([
      { authorId: bob.user.id, content: "Live post" },
      { authorId: bob.user.id, content: "Ghost deleted post", isDeleted: true, deletedAt: new Date() },
    ]);

    const [feedRes, profileRes] = await Promise.all([
      request(app).get("/api/feed").set("Authorization", `Bearer ${alice.token}`).timeout(600),
      request(app).get("/api/users/bob_del").timeout(600),
    ]);

    expect(feedRes.status).toBe(200);
    expect(feedRes.body.items.map((i) => i.content)).toEqual(["Live post"]);
    expect(profileRes.body.profile.postsCount).toBe(1);
  });

  it("Aggregates feed comment counts without duplicating records across $lookup", async () => {
    const alice = await registerUser(app, { username: "alice_agg" });
    const commenter = await registerUser(app, { username: "commenter_agg" });

    await Post.create({
      authorId: alice.user.id,
      content: "Multi-comment post",
      comments: [
        { authorId: commenter.user.id, body: "First insight" },
        { authorId: commenter.user.id, body: "Second insight" },
        { authorId: alice.user.id, body: "Reply from author" },
      ],
    });

    const res = await request(app)
      .get("/api/feed")
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].commentCount).toBe(3);
  });

  it("Aggregates user activity summary resiliently via Promise.allSettled", async () => {
    const alice = await registerUser(app, { username: "alice_act" });
    const bob = await registerUser(app, { username: "bob_act" });

    await Post.create({ authorId: alice.user.id, content: "Active note" });
    await Notification.create({
      recipientId: alice.user.id,
      actorId: bob.user.id,
      type: "FOLLOW",
      read: false,
    });

    const apiRes = await request(app)
      .get("/api/users/me/activity")
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect(apiRes.status).toBe(200);
    expect(apiRes.body.activity.postsCount).toBe(1);
    expect(apiRes.body.activity.unreadNotificationsCount).toBe(1);

    // Optional secondary probe failing must NOT fail primary activity summary
    const summary = await getUserActivitySummary(alice.user.id, () =>
      Promise.reject(new Error("Recommendations service offline"))
    );
    expect(summary.postsCount).toBe(1);
    expect(summary.unreadNotificationsCount).toBe(1);
    expect(summary.highlights).toBeNull();
  });

  it("Enforces ADMIN role authorization on moderation delete endpoint", async () => {
    const normalUser = await registerUser(app, { username: "regular_u", role: "USER" });
    const adminUser = await registerUser(app, { username: "admin_u", role: "ADMIN" });

    const post = await Post.create({ authorId: normalUser.user.id, content: "Spam message" });

    const forbidden = await request(app)
      .delete(`/api/admin/posts/${post._id}`)
      .set("Authorization", `Bearer ${normalUser.token}`)
      .timeout(600);
    expect(forbidden.status).toBe(403);

    const stillLive = await Post.findById(post._id).lean();
    expect(stillLive.isDeleted).toBe(false);

    const allowed = await request(app)
      .delete(`/api/admin/posts/${post._id}`)
      .set("Authorization", `Bearer ${adminUser.token}`)
      .timeout(600);
    expect(allowed.status).toBe(200);
    expect(allowed.body.moderated).toBe(true);

    const softDeleted = await Post.findById(post._id).lean();
    expect(softDeleted.isDeleted).toBe(true);
  });
});
