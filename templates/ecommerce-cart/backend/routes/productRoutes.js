import { Router } from "express";
import {
  getCategoryStats,
  getProductById,
  listProducts,
} from "../controllers/productController.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.get("/stats", asyncHandler(getCategoryStats));
router.get("/", asyncHandler(listProducts));
router.get("/:id", asyncHandler(getProductById));

export default router;
