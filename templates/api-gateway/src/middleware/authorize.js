import { AppError } from "../utils/appError.js";

export function authorize(...allowedRoles) {
  return function authorizeMiddleware(req, _res, next) {
    if (!req.user) {
      return next(new AppError(401, "Authentication required", "UNAUTHORIZED"));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, "Forbidden: insufficient role", "FORBIDDEN"));
    }
    return next();
  };
}
