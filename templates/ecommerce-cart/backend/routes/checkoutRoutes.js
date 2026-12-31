import { Router } from "express";
import { checkout, listUserOrders } from "../controllers/checkoutController.js";
import { authenticate } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.use(authenticate);
router.post("/checkout", asyncHandler(checkout));
router.get("/orders", asyncHandler(listUserOrders));

export default router;
