import { Router } from "express";
import {
  cancelBookingHandler,
  createBookingHandler,
  getBookingById,
  listMyBookings,
} from "../controllers/bookingController.js";
import { authenticate } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.use(authenticate);
router.get("/", asyncHandler(listMyBookings));
router.post("/", asyncHandler(createBookingHandler));
router.get("/:id", asyncHandler(getBookingById));
router.post("/:id/cancel", asyncHandler(cancelBookingHandler));

export default router;
