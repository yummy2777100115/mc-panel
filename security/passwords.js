const bcrypt = require('bcryptjs');

const PASSWORD_COST = 12;

function hashPassword(password) {
  return bcrypt.hash(password, PASSWORD_COST);
}

function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

module.exports = { hashPassword, verifyPassword };
