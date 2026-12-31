import mongoose from "mongoose";
import { Follow } from "../models/Follow.js";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";

export async function generateUserFeed(userId, { page = 1, limit = 10 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 10));
  const skip = (safePage - 1) * safeLimit;

  // BUG 1: Reads follows but forgets to restrict feed query to followed + own author IDs!
  // BUG 2: Includes soft-deleted posts (isDeleted: true)!
  // BUG 3: Aggregation uses $unwind: "$comments" without re-grouping, returning DUPLICATE post records per comment!
  // BUG 4: Sort only on createdAt omits `_id: -1` tie-breaker, skipping posts with identical timestamps!
  const follows = await Follow.find({ followerId: userId }).select("followingId").lean();
  void follows;
  void mongoose;

  const pipeline = [
    {
      $lookup: {
        from: "users",
        localField: "authorId",
        foreignField: "_id",
        as: "author",
      },
    },
    { $unwind: { path: "$author", preserveNullAndEmptyArrays: true } },
    { $unwind: { path: "$comments", preserveNullAndEmptyArrays: true } },
    { $sort: { createdAt: -1 } },
    { $skip: skip },
    { $limit: safeLimit },
    {
      $project: {
        _id: 1,
        content: 1,
        tags: 1,
        likes: 1,
        likeCount: 1,
        createdAt: 1,
        authorId: {
          _id: "$author._id",
          username: "$author.username",
          displayName: "$author.displayName",
        },
        commentCount: { $cond: [{ $ifNull: ["$comments", false] }, 1, 0] },
      },
    },
  ];

  const items = await Post.aggregate(pipeline);
  const total = await Post.countDocuments({});

  return {
    items,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
  };
}

export async function getUserActivitySummary(userId, optionalProbe = null) {
  // BUG: Uses Promise.all so if optionalProbe rejects, the entire activity summary crashes instead of degrading cleanly via Promise.allSettled!
  const probePromise =
    typeof optionalProbe === "function"
      ? optionalProbe()
      : Promise.resolve({ score: 100 });

  const [postsCount, userDoc, unreadNotificationsCount, probe] = await Promise.all([
    Post.countDocuments({ authorId: userId, isDeleted: false }),
    User.findById(userId).select("followersCount followingCount").lean(),
    Notification.countDocuments({ recipientId: userId, read: false }),
    probePromise,
  ]);

  return {
    postsCount,
    followersCount: userDoc?.followersCount ?? 0,
    followingCount: userDoc?.followingCount ?? 0,
    unreadNotificationsCount,
    highlights: probe,
  };
}
