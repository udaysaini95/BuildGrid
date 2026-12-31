import { generateUserFeed } from "../services/feedService.js";

export async function getFeed(req, res) {
  const page = Number.parseInt(String(req.query.page || "1"), 10) || 1;
  const limit = Number.parseInt(String(req.query.limit || "10"), 10) || 10;

  const feed = await generateUserFeed(req.user.id, { page, limit });
  return res.status(200).json(feed);
}
