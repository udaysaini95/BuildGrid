import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { getUserActivitySummary } from "../services/feedService.js";
import { AppError } from "../utils/appError.js";

export async function getUserProfile(req, res) {
  const cleanUsername = String(req.params.username || "").trim().toLowerCase();
  const user = await User.findOne({ username: cleanUsername })
    .select("_id username displayName bio role followersCount followingCount createdAt")
    .lean();

  if (!user) {
    throw new AppError(404, "User not found", "USER_NOT_FOUND");
  }

  const postsCount = await Post.countDocuments({ authorId: user._id, isDeleted: false });
  return res.status(200).json({
    profile: {
      ...user,
      id: user._id.toString(),
      postsCount,
    },
  });
}

export async function getMyActivity(req, res) {
  const summary = await getUserActivitySummary(req.user.id);
  return res.status(200).json({ activity: summary });
}
