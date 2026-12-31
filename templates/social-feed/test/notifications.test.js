import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/app.js";
import { Notification } from "../backend/models/Notification.js";
import { clearTestDb, registerUser, startTestDb, stopTestDb } from "./helpers/dbHelper.js";

const app = createApp();

describe("Notifications & Ownership Guardrails", () => {
  beforeAll(async () => {
    await startTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("Returns accurate unread notification count", async () => {
    const alice = await registerUser(app, { username: "alice_unread" });
    const bob = await registerUser(app, { username: "bob_unread" });

    await Notification.create([
      { recipientId: alice.user.id, actorId: bob.user.id, type: "FOLLOW", read: false },
      { recipientId: alice.user.id, actorId: bob.user.id, type: "LIKE", read: true },
      { recipientId: alice.user.id, actorId: bob.user.id, type: "COMMENT", read: true },
    ]);

    const res = await request(app)
      .get("/api/notifications/unread-count")
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(1);
  });

  it("Marks single notification read and rejects non-owner with 403", async () => {
    const alice = await registerUser(app, { username: "alice_own_n" });
    const bob = await registerUser(app, { username: "bob_other_n" });

    const aliceNotif = await Notification.create({
      recipientId: alice.user.id,
      actorId: bob.user.id,
      type: "FOLLOW",
      read: false,
    });

    const forbidden = await request(app)
      .patch(`/api/notifications/${aliceNotif._id}/read`)
      .set("Authorization", `Bearer ${bob.token}`)
      .timeout(600);
    expect(forbidden.status).toBe(403);

    const untouched = await Notification.findById(aliceNotif._id).lean();
    expect(untouched.read).toBe(false);

    const ok = await request(app)
      .patch(`/api/notifications/${aliceNotif._id}/read`)
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);
    expect(ok.status).toBe(200);
    expect(ok.body.notification.read).toBe(true);
  });

  it("Marks all notifications read only for authenticated user", async () => {
    const alice = await registerUser(app, { username: "alice_mark_all" });
    const bob = await registerUser(app, { username: "bob_mark_all" });

    await Notification.create([
      { recipientId: alice.user.id, actorId: bob.user.id, type: "FOLLOW", read: false },
      { recipientId: alice.user.id, actorId: bob.user.id, type: "LIKE", read: false },
      { recipientId: bob.user.id, actorId: alice.user.id, type: "FOLLOW", read: false },
    ]);

    const res = await request(app)
      .patch("/api/notifications/read-all")
      .set("Authorization", `Bearer ${alice.token}`)
      .timeout(600);

    expect(res.status).toBe(200);
    const [aliceUnread, bobUnread] = await Promise.all([
      Notification.countDocuments({ recipientId: alice.user.id, read: false }),
      Notification.countDocuments({ recipientId: bob.user.id, read: false }),
    ]);

    expect(aliceUnread).toBe(0);
    expect(bobUnread).toBe(1);
  });
});
