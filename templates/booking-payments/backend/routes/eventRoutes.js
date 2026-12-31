import { Router } from "express";
import { adjustInventory, createEvent, getEventById, listEvents } from "../controllers/eventController.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.get("/", asyncHandler(listEvents));
router.get("/:id", asyncHandler(getEventById));
router.post("/", authenticate, requireRole("ADMIN"), asyncHandler(createEvent));
router.patch("/:id/inventory", authenticate, requireRole("ADMIN"), asyncHandler(adjustInventory));

export default router;
