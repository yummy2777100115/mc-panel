const ALLOWED_DETAIL_FIELDS = new Set(['action', 'target', 'errorCode', 'filename']);

function sanitizeAuditDetail(detail = {}) {
  const sanitized = {};
  for (const [key, value] of Object.entries(detail)) {
    if (ALLOWED_DETAIL_FIELDS.has(key) && ['string', 'number', 'boolean'].includes(typeof value)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

class AuditService {
  constructor({ storage, clock = () => new Date() }) {
    this.storage = storage;
    this.clock = clock;
  }

  record({ adminId = null, hostId = null, action, outcome, detail = {} }) {
    return this.storage.audits.create({
      adminId,
      hostId,
      action,
      outcome,
      detail: sanitizeAuditDetail(detail),
      createdAt: this.clock().toISOString(),
    });
  }
}

module.exports = { AuditService, sanitizeAuditDetail };
