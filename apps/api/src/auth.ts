import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { isRole, type Role } from '../../../packages/core/src/index.ts';

export interface AuthClaims {
  sub: string;
  shopId: string;
  branchId?: string;
  role: Role;
  deviceId?: string;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function hashPin(pin: string, salt = randomBytes(16).toString('hex')): string {
  const derived = scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function signAuthToken(
  claims: Omit<AuthClaims, 'exp'>,
  secret: string,
  ttlSeconds = 86_400 * 7,
  nowMs = Date.now(),
): string {
  const payload: AuthClaims = {
    ...claims,
    exp: Math.floor(nowMs / 1000) + ttlSeconds,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `shf.${encoded}.${sig}`;
}

export function verifyAuthToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): AuthClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'shf') return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(base64UrlDecode(encoded));
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (
    typeof record.sub !== 'string'
    || typeof record.shopId !== 'string'
    || !isRole(record.role)
    || typeof record.exp !== 'number'
  ) {
    return null;
  }

  if (record.exp <= Math.floor(nowMs / 1000)) {
    return null;
  }

  return {
    sub: record.sub,
    shopId: record.shopId,
    ...(typeof record.branchId === 'string' ? { branchId: record.branchId } : {}),
    role: record.role,
    ...(typeof record.deviceId === 'string' ? { deviceId: record.deviceId } : {}),
    exp: record.exp,
  };
}
