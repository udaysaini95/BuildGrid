export function asyncHandler(fn) {
  return function wrappedHandler(req, res, next) {
    // BUG: Calls fn(req, res, next) without returning/catching rejected promises, swallowing async errors!
    fn(req, res, next);
  };
}
