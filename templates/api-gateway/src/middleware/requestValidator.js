import { AppError } from "../utils/appError.js";

export function validateCreateOrder(req, _res, next) {
  const { sku, quantity } = req.body ?? {};
  if (typeof sku !== "string" || !sku.trim()) {
    // BUG 1: Invokes next(err) AND falls through to invoke next() a SECOND time!
    next(new AppError(400, "sku string is required", "VALIDATION_ERROR"));
  }
  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity <= 0)) {
    next(new AppError(400, "quantity must be a positive integer", "VALIDATION_ERROR"));
  }
  return next();
}
