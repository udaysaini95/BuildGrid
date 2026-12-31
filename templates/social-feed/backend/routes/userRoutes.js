import { Router } from "express";
import { followUser, unfollowUser } from "../controllers/followController.js";
import { getMyActivity, getUserProfile } from "../controllers/userController.js";
import { authenticate } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.get("/me/activity", authenticate, asyncHandler(getMyActivity));
router.get("/:username", asyncHandler(getUserProfile));
router.post("/:id/follow", authenticate, asyncHandler(followUser));
router.delete("/:id/follow", authenticate, asyncHandler(unfollowUser));

export default router;
