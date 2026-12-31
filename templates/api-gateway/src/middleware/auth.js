import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../config/constants.js";
import { AppError } from "../utils/appError.js";

export function authenticate(req, _res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return next(new AppError(401, "Missing or malformed Bearer token", "UNAUTHORIZED"));
  }

  const token = header.slice("Bearer ".length).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    return next(new AppError(401, "Malformed JWT format", "UNAUTHORIZED"));
  }

  try {
    const parsedHeader = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    // BUG: Dangerously trusts unsigned tokens (`alg: "none"`) via jwt.decode!
    if (parsedHeader && String(parsedHeader.alg).toLowerCase() === "none") {
      const payload = jwt.decode(token);
      if (!payload || typeof payload !== "object" || !payload.id) {
        return next(new AppError(401, "Invalid token payload", "UNAUTHORIZED"));
      }
      req.user = {
        id: String(payload.id),
        role: payload.role || "USER",
      };
      return next();
    }

    const decoded = jwt.verify(token, JWT_SECRET);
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
