import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  PermissionError,
  SYNC_PROTOCOL_VERSION,
  SchemaValidationError,
  assertPermission,
  evaluateClockSkew,
  isRole,
  type CurrencyCode,
} from '../../../packages/core/src/index.ts';
import { signAuthToken, verifyAuthToken, type AuthClaims } from './auth.ts';
import { ApiError, ShifterSqliteStore } from './store.ts';

const MAX_JSON_BYTES = 1024 * 1024;

export interface ApiServerOptions {
  store: ShifterSqliteStore;
  tokenSecret: string;
  now?: () => Date;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Client-Time',
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_JSON_BYTES) {
      throw new ApiError(413, 'payload_too_large', 'Request body exceeds 1MB limit');
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'invalid_json', 'Malformed JSON body');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ApiError(400, 'invalid_json', 'JSON body must be an object');
  }
  return parsed as Record<string, unknown>;
}

function headerStr(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return raw[0];
  return undefined;
}

function authenticate(req: IncomingMessage, secret: string, nowMs: number): AuthClaims {
  const authHeader = headerStr(req, 'authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new ApiError(401, 'unauthorized', 'Missing Bearer token');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const claims = verifyAuthToken(token, secret, nowMs);
  if (!claims) {
    throw new ApiError(401, 'unauthorized', 'Invalid or expired token');
  }
  return claims;
}

function handleError(res: ServerResponse, err: unknown): void {
  if (err instanceof ApiError) {
    sendJson(res, err.statusCode, { error: { code: err.code, message: err.message } });
    return;
  }
  if (err instanceof PermissionError) {
    sendJson(res, 403, {
      error: {
        code: 'forbidden',
        message: err.message,
        permission: err.permission,
      },
    });
    return;
  }
  if (err instanceof SchemaValidationError) {
    sendJson(res, 400, {
      error: {
        code: 'validation_error',
        message: err.message,
        issues: err.issues,
      },
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  sendJson(res, 500, { error: { code: 'internal_error', message } });
}

export function createApiServer(options: ApiServerOptions): Server {
  const nowFn = options.now ?? (() => new Date());

  return createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET';
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Client-Time',
          'Access-Control-Max-Age': '86400',
        });
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      const now = nowFn();

      if (method === 'GET' && path === '/') {
        sendJson(res, 200, {
          ok: true,
          service: 'shifter-api',
          protocolVersion: SYNC_PROTOCOL_VERSION,
          endpoints: [
            'GET /health',
            'POST /v1/auth/register-shop',
            'POST /v1/auth/login',
            'POST /v1/auth/users',
            'POST /v1/sync/push',
            'GET /v1/sync/pull',
            'GET /v1/shop/overview',
            'POST /v1/sessions/:id/calculate',
            'GET /v1/shifts/:id/summary',
          ],
        });
        return;
      }

      if (method === 'GET' && path === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'shifter-api',
          protocolVersion: SYNC_PROTOCOL_VERSION,
          serverAt: now.toISOString(),
        });
        return;
      }

      if (method === 'POST' && path === '/v1/auth/register-shop') {
        const body = await readJsonBody(req);
        const result = options.store.registerShop({
          shopName: String(body.shopName ?? ''),
          ownerName: String(body.ownerName ?? ''),
          phone: String(body.phone ?? ''),
          pin: String(body.pin ?? ''),
          currency: (typeof body.currency === 'string' ? body.currency : 'EGP') as CurrencyCode,
          timezone: typeof body.timezone === 'string' ? body.timezone : 'Africa/Cairo',
          now,
        });
        const token = signAuthToken(
          { sub: result.owner.id, shopId: result.shop.id, role: result.owner.role },
          options.tokenSecret,
          undefined,
          now.getTime(),
        );
        sendJson(res, 201, { ...result, token });
        return;
      }

      if (method === 'POST' && path === '/v1/auth/login') {
        const body = await readJsonBody(req);
        const shopId = String(body.shopId ?? '');
        const phone = String(body.phone ?? '');
        const pin = String(body.pin ?? '');
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId : undefined;
        const user = options.store.authenticateUser({ shopId, phone, pin });
        const token = signAuthToken(
          {
            sub: user.id,
            shopId: user.shopId,
            role: user.role,
            ...(deviceId ? { deviceId } : {}),
          },
          options.tokenSecret,
          undefined,
          now.getTime(),
        );
        sendJson(res, 200, { user, token });
        return;
      }

      if (method === 'POST' && path === '/v1/auth/users') {
        const claims = authenticate(req, options.tokenSecret, now.getTime());
        assertPermission(claims.role, 'users.manage');
        const body = await readJsonBody(req);
        if (!isRole(body.role)) {
          throw new ApiError(400, 'validation_error', 'role must be cashier, manager, or owner');
        }
        const user = options.store.createUser({
          shopId: claims.shopId,
          actorId: claims.sub,
          name: String(body.name ?? ''),
          phone: String(body.phone ?? ''),
          role: body.role,
          pin: String(body.pin ?? ''),
          now,
        });
        sendJson(res, 201, { user });
        return;
      }

      if (method === 'POST' && path === '/v1/sync/push') {
        const claims = authenticate(req, options.tokenSecret, now.getTime());
        const body = await readJsonBody(req);
        const idempotencyKey = headerStr(req, 'idempotency-key');
        const clientTime = headerStr(req, 'x-client-time');
        const clockSkew = clientTime ? evaluateClockSkew(clientTime, now) : undefined;
        const acks = options.store.pushSyncBatch(claims.shopId, claims.sub, body, {
          ...(idempotencyKey ? { idempotencyKey } : {}),
          now,
        });
        sendJson(res, 200, {
          protocolVersion: SYNC_PROTOCOL_VERSION,
          acks,
          serverAt: now.toISOString(),
          ...(clockSkew ? { clockSkew } : {}),
        });
        return;
      }

      if (method === 'GET' && path === '/v1/sync/pull') {
        const claims = authenticate(req, options.tokenSecret, now.getTime());
        const shopId = url.searchParams.get('shopId') ?? claims.shopId;
        const branchId = url.searchParams.get('branchId') ?? undefined;
        const cursor = url.searchParams.get('cursor') ?? undefined;
        const limitRaw = url.searchParams.get('limit');
        const limit = limitRaw !== null ? Number.parseInt(limitRaw, 10) : undefined;
        const response = options.store.pullChanges(claims.shopId, {
          shopId,
          ...(branchId !== undefined ? { branchId } : {}),
          ...(cursor !== undefined ? { cursor } : {}),
          ...(limit !== undefined ? { limit } : {}),
        }, now);
        sendJson(res, 200, response);
        return;
      }

      if (method === 'GET' && path === '/v1/shop/overview') {
        const claims = authenticate(req, options.tokenSecret, now.getTime());
        const overview = options.store.getShopOverview(claims.shopId, now);
        sendJson(res, 200, overview);
        return;
      }

      const calcMatch = /^\/v1\/sessions\/([^/]+)\/calculate$/.exec(path);
      if (method === 'POST' && calcMatch && calcMatch[1]) {
        const claims = authenticate(req, options.tokenSecret, now.getTime());
        const body = await readJsonBody(req);
        const calc = options.store.calculateSessionBill(
          claims.shopId,
          decodeURIComponent(calcMatch[1]),
          {
            ordersMinor: typeof body.ordersMinor === 'number' ? body.ordersMinor : 0,
            discountMinor: typeof body.discountMinor === 'number' ? body.discountMinor : 0,
            serviceMinor: typeof body.serviceMinor === 'number' ? body.serviceMinor : 0,
            taxRateBps: typeof body.taxRateBps === 'number' ? body.taxRateBps : 0,
            now,
          },
        );
        sendJson(res, 200, calc);
        return;
      }

      const shiftMatch = /^\/v1\/shifts\/([^/]+)\/summary$/.exec(path);
      if (method === 'GET' && shiftMatch && shiftMatch[1]) {
        const claims = authenticate(req, options.tokenSecret, now.getTime());
        const summary = options.store.getShiftCashSummary(
          claims.shopId,
          decodeURIComponent(shiftMatch[1]),
        );
        sendJson(res, 200, { shiftId: decodeURIComponent(shiftMatch[1]), summary });
        return;
      }

      sendJson(res, 404, { error: { code: 'not_found', message: `Route ${method} ${path} not found` } });
    } catch (err) {
      handleError(res, err);
    }
  });
}
