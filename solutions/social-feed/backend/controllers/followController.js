import mongoose from "mongoose";
import { Follow } from "../models/Follow.js";
import { Notification } from "../models/Notification.js";
import { User } from "../models/User.js";
import { AppError } from "../utils/appError.js";

export async function followUser(req, res) {
  const followerId = req.user.id;
  const targetId = req.params.id;

  if (!mongoose.isValidObjectId(targetId)) {
    throw new AppError(400, "Invalid user ID", "INVALID_ID");
  }
  if (String(followerId) === String(targetId)) {
    throw new AppError(400, "Users cannot follow themselves", "SELF_FOLLOW_FORBIDDEN");
  }

  const targetUser = await User.findById(targetId).lean();
  if (!targetUser) {
    throw new AppError(404, "Target user not found", "USER_NOT_FOUND");
  }

  let created = false;
  try {
    const result = await Follow.updateOne(
      { followerId, followingId: targetId },
      { $setOnInsert: { followerId, followingId: targetId } },
      { upsert: true }
    );
    created = result.upsertedCount > 0;
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(200).json({ followed: true });
    }
    throw err;
  }

  if (created) {
    await Promise.all([
      User.updateOne({ _id: followerId }, { $inc: { followingCount: 1 } }),
      User.updateOne({ _id: targetId }, { $inc: { followersCount: 1 } }),
      Notification.create({
        recipientId: targetId,
        actorId: followerId,
        type: "FOLLOW",
      }),
    ]);
    return res.status(201).json({ followed: true });
  }

  return res.status(200).json({ followed: true });
}

export async function unfollowUser(req, res) {
  const followerId = req.user.id;
  const targetId = req.params.id;

  if (!mongoose.isValidObjectId(targetId)) {
    throw new AppError(400, "Invalid user ID", "INVALID_ID");
  }

  const deleted = await Follow.findOneAndDelete({
    followerId,
    followingId: targetId,
  });

  if (deleted) {
    await Promise.all([
      User.updateOne(
        { _id: followerId, followingCount: { $gt: 0 } },
        { $inc: { followingCount: -1 } }
      ),
      User.updateOne(
        { _id: targetId, followersCount: { $gt: 0 } },
        { $inc: { followersCount: -1 } }
      ),
    ]);
  }

  return res.status(200).json({ followed: false });
}
