import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Follow } from "../backend/models/Follow.js";
import { Notification } from "../backend/models/Notification.js";
import { User } from "../backend/models/User.js";
import { clearTestDb, registerUser, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

describe("Follow Graph & Profiles", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("Follows user cleanly, updates counters, and generates notification", async () => {
    const alice = await registerUser(app, { username: "alice_dev", displayName: "Alice" });
    const bob = await registerUser(app, { username: "bob_sde", displayName: "Bob" });

    const res = await request(app)
      .post(`/api/users/${bob.user.id}/follow`)
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect([200, 201]).toContain(res.status);
    expect(res.body.followed).toBe(true);

    const [aliceDoc, bobDoc, followDocs, notifs] = await Promise.all([
      User.findById(alice.user.id).lean(),
      User.findById(bob.user.id).lean(),
      Follow.find({ followerId: alice.user.id, followingId: bob.user.id }).lean(),
      Notification.find({ recipientId: bob.user.id, type: "FOLLOW" }).lean(),
    ]);

    expect(followDocs).toHaveLength(1);
    expect(aliceDoc.followingCount).toBe(1);
    expect(bobDoc.followersCount).toBe(1);
    expect(notifs).toHaveLength(1);
    expect(String(notifs[0].actorId)).toBe(alice.user.id);
  });

  it("Rejects self-follow attempts with 400", async () => {
    const alice = await registerUser(app, { username: "alice_self" });

    const res = await request(app)
      .post(`/api/users/${alice.user.id}/follow`)
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect(res.status).toBe(400);
    const follows = await Follow.countDocuments({});
    expect(follows).toBe(0);
  });

  it("Prevents duplicate follow relationships under concurrent requests", async () => {
    const alice = await registerUser(app, { username: "alice_race" });
    const bob = await registerUser(app, { username: "bob_race" });

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app)
          .post(`/api/users/${bob.user.id}/follow`)
          .set("Authorization", `Bearer ${alice.token}`)
          .timeout(600)
      )
    );

    for (const r of responses) {
      expect([200, 201]).toContain(r.status);
    }

    const [edges, aliceDoc, bobDoc, notifs] = await Promise.all([
      Follow.find({ followerId: alice.user.id, followingId: bob.user.id }).lean(),
      User.findById(alice.user.id).lean(),
      User.findById(bob.user.id).lean(),
      Notification.find({ recipientId: bob.user.id, type: "FOLLOW" }).lean(),
    ]);

    expect(edges).toHaveLength(1);
    expect(aliceDoc.followingCount).toBe(1);
    expect(bobDoc.followersCount).toBe(1);
    expect(notifs).toHaveLength(1);
  });

  it("Unfollows user cleanly and decrements follower and following counts", async () => {
    const alice = await registerUser(app, { username: "alice_unfollow" });
    const bob = await registerUser(app, { username: "bob_unfollow" });

    await request(app)
      .post(`/api/users/${bob.user.id}/follow`)
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    const res = await request(app)
      .delete(`/api/users/${bob.user.id}/follow`)
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect(res.status).toBe(200);
    expect(res.body.followed).toBe(false);

    const [edgeCount, aliceDoc, bobDoc] = await Promise.all([
      Follow.countDocuments({ followerId: alice.user.id, followingId: bob.user.id }),
      User.findById(alice.user.id).lean(),
      User.findById(bob.user.id).lean(),
    ]);

    expect(edgeCount).toBe(0);
    expect(aliceDoc.followingCount).toBe(0);
    expect(bobDoc.followersCount).toBe(0);

    // Repeating unfollow stays idempotent and never drives counters negative
    await request(app)
      .delete(`/api/users/${bob.user.id}/follow`)
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    const bobAfter = await User.findById(bob.user.id).lean();
    expect(bobAfter.followersCount).toBe(0);
  });
});
