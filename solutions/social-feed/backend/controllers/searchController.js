import { Post } from "../models/Post.js";
import { User } from "../models/User.js";
import { escapeRegex } from "../utils/escapeRegex.js";

export async function searchPlatform(req, res) {
  const rawQ = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit || "10"), 10) || 10));
  const skip = (page - 1) * limit;

  const tokens = rawQ ? rawQ.split(/\s+/).filter(Boolean) : [];
  const regexes = tokens.map((token) => new RegExp(escapeRegex(token), "i"));

  const userFilter =
    regexes.length > 0
      ? {
          $and: regexes.map((rx) => ({
            $or: [{ username: rx }, { displayName: rx }, { bio: rx }],
          })),
        }
      : {};

  const postFilter = {
    isDeleted: false,
    ...(regexes.length > 0
      ? {
          $and: regexes.map((rx) => ({
            $or: [{ content: rx }, { tags: rx }],
          })),
        }
      : {}),
  };

  const [users, posts, totalPosts] = await Promise.all([
    User.find(userFilter)
      .select("_id username displayName bio followersCount")
      .sort({ username: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Post.find(postFilter)
      .populate("authorId", "username displayName")
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Post.countDocuments(postFilter),
  ]);

  return res.status(200).json({
    users,
    posts,
    totalPosts,
    page,
    limit,
  });
}
