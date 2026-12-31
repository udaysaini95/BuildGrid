import { Router } from "express";
import { moderateDeletePost } from "../controllers/adminController.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.delete("/posts/:id", authenticate, requireRole("ADMIN"), asyncHandler(moderateDeletePost));

export default router;
