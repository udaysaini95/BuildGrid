import mongoose from "mongoose";
import { Notification } from "../models/Notification.js";
import { AppError } from "../utils/appError.js";

export async function listNotifications(req, res) {
  const notifications = await Notification.find({ recipientId: req.user.id })
    .populate("actorId", "username displayName")
    .sort({ createdAt: -1, _id: -1 })
    .limit(50)
    .lean();

  return res.status(200).json({ notifications });
}

export async function getUnreadCount(req, res) {
  const unreadCount = await Notification.countDocuments({
    recipientId: req.user.id,
    read: false,
  });
  return res.status(200).json({ unreadCount });
}

export async function markNotificationRead(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid notification ID", "INVALID_ID");
  }

  const notification = await Notification.findById(id);
  if (!notification) {
    throw new AppError(404, "Notification not found", "NOT_FOUND");
  }

  if (String(notification.recipientId) !== String(req.user.id)) {
    throw new AppError(403, "Forbidden: cannot modify another user's notification", "FORBIDDEN");
  }

  notification.read = true;
  await notification.save();

  return res.status(200).json({ notification });
}

export async function markAllNotificationsRead(req, res) {
  const result = await Notification.updateMany(
    { recipientId: req.user.id, read: false },
    { $set: { read: true } }
  );
  return res.status(200).json({ updatedCount: result.modifiedCount });
}
