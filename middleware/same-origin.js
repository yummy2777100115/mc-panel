const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function reject(res) {
  return res.status(403).json({
    error: { code: 'CROSS_SITE_REQUEST', message: 'Cross-site request rejected' },
  });
}

function requireSameOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  if (req.get('sec-fetch-site') === 'cross-site') return reject(res);

  const origin = req.get('origin');
  if (!origin) return next();

  try {
    const parsed = new URL(origin);
    const forwardedProtocol = req.get('x-forwarded-proto')?.split(',')[0].trim();
    const expectedProtocol = forwardedProtocol || req.protocol;
    if (parsed.host !== req.get('host') || parsed.protocol !== `${expectedProtocol}:`) {
      return reject(res);
    }
  } catch (error) {
    return reject(res);
  }

  return next();
}

module.exports = { requireSameOrigin };
