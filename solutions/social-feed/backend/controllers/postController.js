import mongoose from "mongoose";
import { Notification } from "../models/Notification.js";
import { Post } from "../models/Post.js";
import { AppError } from "../utils/appError.js";

export async function createPost(req, res) {
  const { content, tags } = req.body ?? {};
  const cleanContent = typeof content === "string" ? content.trim() : "";
  if (!cleanContent) {
    throw new AppError(400, "Post content cannot be empty", "VALIDATION_ERROR");
  }

  const cleanTags = Array.isArray(tags)
    ? tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
    : [];

  const post = await Post.create({
    authorId: req.user.id,
    content: cleanContent,
    tags: cleanTags,
  });

  const populated = await Post.findById(post._id)
    .populate("authorId", "username displayName")
    .lean();

  return res.status(201).json({ post: populated });
}

export async function likePost(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid post ID", "INVALID_ID");
  }

  const existing = await Post.findOne({ _id: id, isDeleted: false }).lean();
  if (!existing) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
  }

  const updated = await Post.findOneAndUpdate(
    { _id: id, isDeleted: false, likes: { $ne: req.user.id } },
    { $addToSet: { likes: req.user.id }, $inc: { likeCount: 1 } },
    { new: true }
  ).lean();

  if (updated && String(updated.authorId) !== String(req.user.id)) {
    await Notification.create({
      recipientId: updated.authorId,
      actorId: req.user.id,
      type: "LIKE",
      postId: updated._id,
    });
  }

  const post = updated || (await Post.findOne({ _id: id, isDeleted: false }).lean());
  return res.status(200).json({ post });
}

export async function unlikePost(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid post ID", "INVALID_ID");
  }

  const existing = await Post.findOne({ _id: id, isDeleted: false }).lean();
  if (!existing) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
  }

  const updated = await Post.findOneAndUpdate(
    { _id: id, isDeleted: false, likes: req.user.id },
    { $pull: { likes: req.user.id }, $inc: { likeCount: -1 } },
    { new: true }
  ).lean();

  const post = updated || existing;
  return res.status(200).json({ post });
}

export async function addComment(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid post ID", "INVALID_ID");
  }

  const cleanBody = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (!cleanBody) {
    throw new AppError(400, "Comment body is required", "VALIDATION_ERROR");
  }

  const updated = await Post.findOneAndUpdate(
    { _id: id, isDeleted: false },
    { $push: { comments: { authorId: req.user.id, body: cleanBody } } },
    { new: true }
  )
    .populate("authorId", "username displayName")
    .lean();

  if (!updated) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
  }

  const authorId = String(updated.authorId?._id ?? updated.authorId);
  if (authorId !== String(req.user.id)) {
    await Notification.create({
      recipientId: authorId,
      actorId: req.user.id,
      type: "COMMENT",
      postId: updated._id,
    });
  }

  return res.status(201).json({ post: updated });
}

export async function deleteOwnPost(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid post ID", "INVALID_ID");
  }

  const post = await Post.findById(id);
  if (!post || post.isDeleted) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
  }

  if (String(post.authorId) !== String(req.user.id)) {
    throw new AppError(403, "Forbidden: you can only delete your own posts", "FORBIDDEN");
  }

  post.isDeleted = true;
  post.deletedAt = new Date();
  await post.save();

  return res.status(200).json({ deleted: true, postId: post._id.toString() });
}
