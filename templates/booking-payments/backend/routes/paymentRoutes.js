import { Router } from "express";
import { confirmPaymentHandler, initiatePaymentHandler } from "../controllers/paymentController.js";
import { authenticate } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.use(authenticate);
router.post("/initiate", asyncHandler(initiatePaymentHandler));
router.post("/confirm", asyncHandler(confirmPaymentHandler));

export default router;
