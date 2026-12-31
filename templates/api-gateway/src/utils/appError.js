export class AppError extends Error {
  constructor(statusCode, message, code = "BAD_REQUEST", extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
    Object.assign(this, extra);
  }
}
