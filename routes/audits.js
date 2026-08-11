function registerAuditRoutes(app, { storage }) {
  app.get('/api/audits', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    res.json({ events: storage.audits.list(limit) });
  });
}

module.exports = { registerAuditRoutes };
