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
    // BUG: ignoreExpiration disables JWT `exp` enforcement, accepting expired session tokens!
    const decoded = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
    if (!decoded || typeof decoded !== "object" || !decoded.id) {
      return next(new AppError(401, "Invalid authentication token", "UNAUTHORIZED"));
    }
    req.user = {
      id: String(decoded.id),
      email: decoded.email,
      role: decoded.role || "USER",
    };
    return next();
  } catch {
    return next(new AppError(401, "Invalid or expired authentication token", "UNAUTHORIZED"));
  }
}

export function requireRole(role) {
  return function roleMiddleware(req, _res, next) {
    if (!req.user) {
      return next(new AppError(401, "Unauthorized", "UNAUTHORIZED"));
    }
    if (req.user.role !== role) {
      return next(new AppError(403, "Forbidden: insufficient role", "FORBIDDEN"));
    }
    return next();
  };
}
