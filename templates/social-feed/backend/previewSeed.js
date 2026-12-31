import bcrypt from "bcryptjs";
import { Follow } from "./models/Follow.js";
import { Notification } from "./models/Notification.js";
import { Post } from "./models/Post.js";
import { User } from "./models/User.js";

export async function connectPreviewDatabase(mongoUri) {
  await User.base.connect(mongoUri);
}

export async function seedPreviewDatabase({ reset = false } = {}) {
  if (reset) {
    await Promise.all([
      User.deleteMany({}),
      Follow.deleteMany({}),
      Post.deleteMany({}),
      Notification.deleteMany({}),
    ]);
  }

  if ((await User.countDocuments()) === 0) {
    const hash = await bcrypt.hash("DemoPass123!", 10);
    const [alice, maya, outsider] = await User.insertMany([
      {
        username: "alice",
        displayName: "Alice Dev",
        email: "demo@pulsefeed.local",
        passwordHash: hash,
        bio: "Distributed systems & MongoDB tuning",
        followingCount: 1,
      },
      {
        username: "maya",
        displayName: "Maya Lin",
        email: "maya@pulsefeed.local",
        passwordHash: hash,
        bio: "Frontend performance and React architecture",
        followersCount: 1,
      },
      {
        username: "outsider",
        displayName: "Unfollowed User",
        email: "outsider@pulsefeed.local",
        passwordHash: hash,
        bio: "Should not appear in Alice feed",
      },
    ]);

    await Follow.create({ followerId: alice._id, followingId: maya._id });
    const post = await Post.create({
      authorId: maya._id,
      content: "Debugging $lookup and $unwind duplicates in production feeds.",
      tags: ["mongodb", "aggregation"],
      likes: [alice._id],
      likeCount: 1,
      comments: [{ authorId: alice._id, body: "Great catch on $group!" }],
    });
    await Post.create({
      authorId: outsider._id,
      content: "Random unrelated post that unfollowed users should not see.",
      tags: ["random"],
    });
    await Notification.create({
      recipientId: alice._id,
      actorId: maya._id,
      type: "LIKE",
      postId: post._id,
      read: false,
    });
  }

  return { count: await Post.countDocuments() };
}
