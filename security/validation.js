const net = require('node:net');
const { z } = require('zod');

const hostnamePattern = /^(?=.{1,253}$)(?:(?!-)[A-Za-z0-9-]{1,63}(?<!-)\.)*(?!-)[A-Za-z0-9-]{1,63}(?<!-)$/;
const absoluteLinuxPathPattern = /^\/[A-Za-z0-9._/-]+$/;

function isAddress(value) {
  return net.isIP(value) !== 0 || hostnamePattern.test(value);
}

function isAbsoluteLinuxPath(value) {
  return absoluteLinuxPathPattern.test(value)
    && !value.includes('//')
    && !value.split('/').includes('..');
}

const hostSchema = z.object({
  name: z.string().trim().min(1).max(64),
  address: z.string().trim().refine(isAddress, 'Invalid host address'),
  port: z.number().int().min(1).max(65535),
  username: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
  keyPath: z.string().refine(isAbsoluteLinuxPath, 'Invalid SSH key path'),
}).strict();

const hostUpdateSchema = hostSchema.extend({
  keyPath: hostSchema.shape.keyPath.optional(),
});

function validateAbsoluteLinuxPath(value) {
  if (!isAbsoluteLinuxPath(value)) {
    throw new Error('Invalid absolute Linux path');
  }
  return value;
}

module.exports = { hostSchema, hostUpdateSchema, validateAbsoluteLinuxPath };
