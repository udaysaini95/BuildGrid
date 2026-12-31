export class AppError extends Error {
  constructor(statusCode, message, code = "BAD_REQUEST") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}
