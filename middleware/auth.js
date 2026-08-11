function requireAuth(req, res, next) {
  if (!req.session?.adminId) {
    return res.status(401).json({
      error: { code: 'AUTH_REQUIRED', message: 'Authentication required' },
    });
  }
  return next();
}

module.exports = { requireAuth };
