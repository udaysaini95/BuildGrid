import { Router } from "express";
import {
  addCartItem,
  getCart,
  removeCartItem,
  updateCartItem,
} from "../controllers/cartController.js";
import { authenticate } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.use(authenticate);
router.get("/", asyncHandler(getCart));
router.post("/items", asyncHandler(addCartItem));
router.patch("/items/:productId", asyncHandler(updateCartItem));
router.delete("/items/:productId", asyncHandler(removeCartItem));

export default router;
