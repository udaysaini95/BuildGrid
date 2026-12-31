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

  // BUG 1: Does not reject self-follow (followerId === targetId) with 400!
  const targetUser = await User.findById(targetId);
  if (!targetUser) {
    throw new AppError(404, "Target user not found", "USER_NOT_FOUND");
  }

  // BUG 2: Non-atomic check-then-create races under Promise.all -> 500 or wrong counts
  const existing = await Follow.findOne({ followerId, followingId: targetId });
  if (existing) {
    return res.status(200).json({ followed: true });
  }

  await Follow.create({ followerId, followingId: targetId });
  await User.updateOne({ _id: followerId }, { $inc: { followingCount: 1 } });
  await User.updateOne({ _id: targetId }, { $inc: { followersCount: 1 } });

  // BUG 3: Forgets to create a FOLLOW Notification for targetId!
  void Notification;

  return res.status(201).json({ followed: true });
}

export async function unfollowUser(req, res) {
  const followerId = req.user.id;
  const targetId = req.params.id;

  if (!mongoose.isValidObjectId(targetId)) {
    throw new AppError(400, "Invalid user ID", "INVALID_ID");
  }

  // BUG: Deletes Follow edge without decrementing followersCount / followingCount
  await Follow.deleteMany({ followerId, followingId: targetId });
  return res.status(200).json({ followed: false });
}
