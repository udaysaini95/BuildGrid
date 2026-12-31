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

  // BUG 1: Uses $push instead of $addToSet so concurrent likes create duplicates!
  // BUG 2: Ignores isDeleted: false filter and skips LIKE Notification!
  const updated = await Post.findByIdAndUpdate(
    id,
    { $push: { likes: req.user.id }, $inc: { likeCount: 1 } },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
  }

  void Notification;
  return res.status(200).json({ post: updated });
}

export async function unlikePost(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid post ID", "INVALID_ID");
  }

  // BUG: Does not update likeCount when pulling user ID from likes
  const updated = await Post.findByIdAndUpdate(
    id,
    { $pull: { likes: req.user.id } },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
  }

  return res.status(200).json({ post: updated });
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

  // BUG: Allows commenting on soft-deleted posts and forgets COMMENT notification when actor !== author!
  const updated = await Post.findByIdAndUpdate(
    id,
    { $push: { comments: { authorId: req.user.id, body: cleanBody } } },
    { new: true }
  )
    .populate("authorId", "username displayName")
    .lean();

  if (!updated) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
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

  // BUG: Missing ownership check (post.authorId.toString() === req.user.id)!
  post.isDeleted = true;
  post.deletedAt = new Date();
  await post.save();

  return res.status(200).json({ deleted: true, postId: post._id.toString() });
}
