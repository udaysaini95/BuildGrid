import mongoose from "mongoose";
import { Follow } from "../models/Follow.js";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { User } from "../models/User.js";

export async function generateUserFeed(userId, { page = 1, limit = 10 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 10));
  const skip = (safePage - 1) * safeLimit;

  const follows = await Follow.find({ followerId: userId }).select("followingId").lean();
  const visibleAuthorIds = [
    new mongoose.Types.ObjectId(userId),
    ...follows.map((f) => new mongoose.Types.ObjectId(f.followingId)),
  ];

  const matchFilter = {
    authorId: { $in: visibleAuthorIds },
    isDeleted: false,
  };

  const pipeline = [
    { $match: matchFilter },
    { $sort: { createdAt: -1, _id: -1 } },
    { $skip: skip },
    { $limit: safeLimit },
    {
      $lookup: {
        from: "users",
        localField: "authorId",
        foreignField: "_id",
        as: "author",
      },
    },
    { $unwind: { path: "$author", preserveNullAndEmptyArrays: true } },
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
        commentCount: { $size: { $ifNull: ["$comments", []] } },
      },
    },
  ];

  const [items, total] = await Promise.all([
    Post.aggregate(pipeline),
    Post.countDocuments(matchFilter),
  ]);

  return {
    items,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
  };
}

export async function getUserActivitySummary(userId, optionalProbe = null) {
  const probePromise =
    typeof optionalProbe === "function"
      ? optionalProbe()
      : Promise.resolve({ score: 100 });

  const [postsRes, userRes, unreadRes, probeRes] = await Promise.allSettled([
    Post.countDocuments({ authorId: userId, isDeleted: false }),
    User.findById(userId).select("followersCount followingCount").lean(),
    Notification.countDocuments({ recipientId: userId, read: false }),
    probePromise,
  ]);

  const userDoc = userRes.status === "fulfilled" ? userRes.value : null;
  return {
    postsCount: postsRes.status === "fulfilled" ? postsRes.value : 0,
    followersCount: userDoc?.followersCount ?? 0,
    followingCount: userDoc?.followingCount ?? 0,
    unreadNotificationsCount: unreadRes.status === "fulfilled" ? unreadRes.value : 0,
    highlights: probeRes.status === "fulfilled" ? probeRes.value : null,
  };
}
