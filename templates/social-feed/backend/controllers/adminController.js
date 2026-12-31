import mongoose from "mongoose";
import { Post } from "../models/Post.js";
import { AppError } from "../utils/appError.js";

export async function moderateDeletePost(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, "Invalid post ID", "INVALID_ID");
  }

  const post = await Post.findByIdAndUpdate(
    id,
    { $set: { isDeleted: true, deletedAt: new Date() } },
    { new: true }
  ).lean();

  if (!post) {
    throw new AppError(404, "Post not found", "POST_NOT_FOUND");
  }

  return res.status(200).json({ moderated: true, postId: post._id.toString() });
}
