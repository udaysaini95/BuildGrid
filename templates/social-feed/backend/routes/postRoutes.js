import { Router } from "express";
import { getFeed } from "../controllers/feedController.js";
import {
  addComment,
  createPost,
  deleteOwnPost,
  likePost,
  unlikePost,
} from "../controllers/postController.js";
import { authenticate } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.get("/feed", authenticate, asyncHandler(getFeed));
router.post("/posts", authenticate, asyncHandler(createPost));
router.post("/posts/:id/like", authenticate, asyncHandler(likePost));
router.delete("/posts/:id/like", authenticate, asyncHandler(unlikePost));
router.post("/posts/:id/comments", authenticate, asyncHandler(addComment));
router.delete("/posts/:id", authenticate, asyncHandler(deleteOwnPost));

export default router;
