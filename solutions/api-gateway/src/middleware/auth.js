import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../config/constants.js";
import { AppError } from "../utils/appError.js";

export function authenticate(req, _res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return next(new AppError(401, "Missing or malformed Bearer token", "UNAUTHORIZED"));
  }

  const token = header.slice("Bearer ".length).trim();
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
    if (!decoded || typeof decoded !== "object" || !decoded.id) {
      return next(new AppError(401, "Invalid authentication token", "UNAUTHORIZED"));
    }
    req.user = {
      id: String(decoded.id),
      role: decoded.role || "USER",
    };
    return next();
  } catch {
    return next(new AppError(401, "Invalid or expired authentication token", "UNAUTHORIZED"));
  }
}
