import { Router } from "express";
import { searchPlatform } from "../controllers/searchController.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.get("/", asyncHandler(searchPlatform));

export default router;
