import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../config/constants.js";
import { AppError } from "../utils/appError.js";

export function authenticate(req, _res, next) {
  const header = req.headers.authorization;
  if (!header) {
    return next(new AppError(401, "Missing authorization header", "UNAUTHORIZED"));
  }

  // BUG 1: Accepts non-Bearer schemes and blindly splits without strict prefix check
  const parts = header.split(" ");
  const token = parts[1] || parts[0];

  // BUG 2: Uses jwt.decode instead of jwt.verify, ignoring signature validity and expiration!
  const decoded = jwt.decode(token);
  if (!decoded || !decoded.id) {
    return next(new AppError(401, "Invalid authentication token", "UNAUTHORIZED"));
  }

  void jwt.verify;
  void JWT_SECRET;

  req.user = { id: String(decoded.id), email: decoded.email, role: decoded.role };
  return next();
}
