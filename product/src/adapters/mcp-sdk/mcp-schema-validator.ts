import type { McpSchemaValidator, McpToolNameChecker, McpToolSchema } from '../../ports/mcp-runtime';
import { validateMcpToolName } from './mcp-protocol-framing';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const key of Object.keys(value)) if (FORBIDDEN_KEYS.has(key)) return false;
  return true;
}

function validateSchemaNode(schema: Record<string, unknown>, value: unknown, path: string): string | null {
  if ('const' in schema && value !== schema.const) return `${path}: expected constant value`;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return `${path}: value not in enum`;

  const types = Array.isArray(schema.type) ? schema.type : typeof schema.type === 'string' ? [schema.type] : [];
  if (types.length > 0) {
    const matches = types.some((t) => {
      if (t === 'null') return value === null;
      if (t === 'boolean') return typeof value === 'boolean';
      if (t === 'string') return typeof value === 'string';
      if (t === 'integer') return typeof value === 'number' && Number.isSafeInteger(value);
      if (t === 'number') return typeof value === 'number' && Number.isFinite(value);
      if (t === 'array') return Array.isArray(value);
      if (t === 'object') return isSafeRecord(value);
      return false;
    });
    if (!matches) return `${path}: expected type ${types.join('|')}`;
  }

  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) return `${path}: string shorter than minLength`;
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) return `${path}: string longer than maxLength`;
    if (typeof schema.pattern === 'string') {
      let re: RegExp;
      try {
        re = new RegExp(schema.pattern, 'u');
      } catch {
        return `${path}: invalid schema pattern`;
      }
      if (!re.test(value)) return `${path}: string does not match pattern`;
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) return `${path}: number below minimum`;
    if (typeof schema.maximum === 'number' && value > schema.maximum) return `${path}: number above maximum`;
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) return `${path}: too few items`;
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) return `${path}: too many items`;
    if (isSafeRecord(schema.items)) {
      for (let i = 0; i < value.length; i++) {
        const err = validateSchemaNode(schema.items, value[i], `${path}[${i}]`);
        if (err) return err;
      }
    }
  }

  if (isSafeRecord(value)) {
    const props = isSafeRecord(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey === 'string' && !(reqKey in value)) return `${path}.${reqKey}: missing required property`;
      }
    }
    for (const [key, propValue] of Object.entries(value)) {
      if (Object.prototype.hasOwnProperty.call(props, key) && isSafeRecord(props[key])) {
        const err = validateSchemaNode(props[key] as Record<string, unknown>, propValue, `${path}.${key}`);
        if (err) return err;
      } else if (schema.additionalProperties === false) {
        return `${path}.${key}: additional property not allowed`;
      } else if (isSafeRecord(schema.additionalProperties)) {
        const err = validateSchemaNode(schema.additionalProperties, propValue, `${path}.${key}`);
        if (err) return err;
      }
    }
  }
  return null;
}

/** Zero-dependency strict JSON Schema validator for bounded MCP tool input/output contracts. */
export class BoundedJsonSchemaValidator implements McpSchemaValidator {
  validate(
    schema: McpToolSchema,
    value: unknown,
  ): { readonly valid: true } | { readonly valid: false; readonly reason: string } {
    if (!isSafeRecord(schema) || schema.type !== 'object') {
      return { valid: false, reason: 'Schema must be a strict object schema' };
    }
    const err = validateSchemaNode(schema, value, '$');
    return err ? { valid: false, reason: err } : { valid: true };
  }
}

/** Reuses DONOR-01's adapted SEP-986 validateMcpToolName directly. */
export class DonorMcpToolNameChecker implements McpToolNameChecker {
  validate(name: string): { readonly isValid: boolean; readonly warnings: readonly string[] } {
    return validateMcpToolName(name);
  }
}
