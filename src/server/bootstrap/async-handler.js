/**
 * Express 4 does not catch promise rejections in async handlers; this wrapper sends them to `next(err)`.
 * A synchronous throw goes the same way (`new Promise` runs `fn` inside its executor), so the
 * wrapper does not depend on Express catching it.
 */
export function asyncHandler(fn) {
  return function asyncHandlerWrapped(req, res, next) {
    new Promise((resolve) => {
      resolve(fn(req, res, next));
    }).catch(next);
  };
}
