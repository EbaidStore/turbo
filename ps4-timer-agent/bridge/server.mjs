#!/usr/bin/env node
/*
 * Shift PS4 Timer Agent - local bridge / demo backend.
 *
 * Speaks the LAN protocol documented in docs/ps4-timer-agent/PROTOCOL.md, signs every response,
 * queues commands for the PS4 agent and exposes loopback-only operator routes.
 * It is intentionally dependency-free so it can run next to the shop's POS.
 */
import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const PROTOCOL_VERSION = 1;
export const MAX_BODY = 16 * 1024;
export const CLOCK_SKEW_SEC = 300;
export const NONCE_TTL_SEC = 600;

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function canonical(method, path, deviceId, timestamp, nonce, body) {
  return [
    method,
    path,
    deviceId,
    String(timestamp),
    nonce,
    sha256Hex(body),
  ].join('\n');
}

export function sign(secretHex, method, path, deviceId, timestamp, nonce, body) {
  return createHmac('sha256', Buffer.from(secretHex, 'hex'))
    .update(canonical(method, path, deviceId, timestamp, nonce, body))
    .digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

function randomHex(bytes) {
  return randomBytes(bytes).toString('hex');
}

function detectLanIp() {
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) return item.address;
    }
  }
  return '127.0.0.1';
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      if (raw.length === 0) {
        resolve({ raw, json: {} });
        return;
      }
      try {
        resolve({ raw, json: JSON.parse(raw.toString('utf8')) });
      } catch {
        reject(Object.assign(new Error('invalid json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': String(body.length),
    'cache-control': 'no-store',
  });
  res.end(body);
}

export class Bridge {
  constructor(options = {}) {
    this.port = options.port ?? 8090;
    this.host = options.host ?? '0.0.0.0';
    this.lanIp = options.lanIp ?? detectLanIp();
    this.operatorToken = options.operatorToken ?? null;
    this.persist = options.persist ?? true;
    this.dataFile = options.dataFile ?? join(__dirname, 'data', 'bridge-state.json');
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.log = options.log ?? ((...args) => console.log(...args));
    this.nonces = new Map();
    this.server = null;

    this.state = this.#loadState(options);
    this.state.device ??= {
      id: options.deviceId ?? 'PS4-DEMO-01',
      secret_hex: options.secretHex ?? randomHex(32),
      shop_name: options.shopName ?? 'جيم زون',
      device_number: options.deviceNumber ?? 7,
      room_name: options.roomName ?? 'الصالة الرئيسية',
    };
    this.state.agent ??= {
      last_seen: 0,
      state: 'unprovisioned',
      session_id: '',
      remaining_sec: 0,
      last_seq: 0,
      conflict: false,
    };
    this.state.commands ??= [];
    this.state.events ??= [];
    this.state.next_seq ??= 1;
    this.state.config_rev ??= 1;
    this.state.session ??= null;
    this.#save();
  }

  #loadState(options) {
    if (options.persist === false || !options.dataFile) return {};
    try {
      if (existsSync(options.dataFile)) {
        return JSON.parse(readFileSync(options.dataFile, 'utf8'));
      }
    } catch (error) {
      this.log?.('[bridge] could not read state, starting fresh:', error.message);
    }
    return {};
  }

  #save() {
    if (!this.persist) return;
    try {
      mkdirSync(dirname(this.dataFile), { recursive: true });
      const tmp = `${this.dataFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      renameSync(tmp, this.dataFile);
    } catch (error) {
      this.log?.('[bridge] could not save state:', error.message);
    }
  }

  get device() {
    return this.state.device;
  }

  get secretHex() {
    return this.state.device.secret_hex;
  }

  async listen() {
    if (this.server) return this;
    this.server = createServer((req, res) => {
      this.#handle(req, res).catch((error) => {
        const status = error.status ?? 500;
        if (status >= 500) this.log?.('[bridge] error:', error);
        sendJson(res, status, { ok: false, error: error.message ?? 'internal error' });
      });
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => {
        this.server.off('error', reject);
        this.port = this.server.address().port;
        resolve();
      });
    });
    this.log?.(`[bridge] listening on http://${this.host}:${this.port} (device ${this.device.id})`);
    return this;
  }

  async close() {
    if (!this.server) return;
    await new Promise((resolve) => this.server.close(resolve));
    this.server = null;
  }

  enrollConfig() {
    const d = this.device;
    return [
      '# Shift PS4 Timer Agent - provisioning file',
      `device_id=${d.id}`,
      `shop_name=${d.shop_name}`,
      `device_number=${d.device_number}`,
      `room_name=${d.room_name}`,
      `lan_ip=${this.lanIp}`,
      `lan_port=${this.port}`,
      `secret_hex=${this.secretHex}`,
      'heartbeat_sec=3',
      'offline_after_sec=30',
      'request_timeout_ms=2500',
      'warn_sec=300',
      'lock_mode=overlay',
      'language=ar',
      'verify_server=1',
      'overlay_enabled=1',
      'input_block_enabled=0',
      '',
    ].join('\n');
  }

  #pendingCommands() {
    return this.state.commands
      .filter((cmd) => cmd.status === 'pending')
      .sort((a, b) => a.seq - b.seq)
      .slice(0, 8);
  }

  #publicCommand(cmd) {
    const { status, delivered_at, acked_at, ack_state, ...rest } = cmd;
    void status;
    void delivered_at;
    void acked_at;
    void ack_state;
    return rest;
  }

  #enqueue(type, fields = {}) {
    const seq = this.state.next_seq++;
    const cmd = {
      id: `cmd-${seq}-${randomHex(4)}`,
      seq,
      type,
      issued_at: this.now(),
      status: 'pending',
      ...fields,
    };
    this.state.commands.push(cmd);
    if (this.state.commands.length > 200) {
      this.state.commands = this.state.commands.slice(-120);
    }
    this.state.config_rev += 1;
    this.#save();
    return cmd;
  }

  #sessionView() {
    const session = this.state.session;
    if (!session) return null;
    const remaining = Math.max(0, session.end_at - this.now());
    return {
      session_id: session.session_id,
      state: session.state === 'ended' ? 'ended' : remaining > 0 ? 'running' : 'expired',
      remaining_sec: remaining,
    };
  }

  #requireRunning() {
    const session = this.state.session;
    if (!session || session.state !== 'running') {
      throw Object.assign(new Error('no running session'), { status: 409 });
    }
    return session;
  }

  // ---- operator commands -------------------------------------------------

  startSession({ minutes, customer = '', rateMinor = 2500, currency = 'EGP' } = {}) {
    if (this.state.session?.state === 'running') {
      throw Object.assign(new Error('a session is already running'), { status: 409 });
    }
    const planned = Number(minutes);
    if (!Number.isInteger(planned) || planned < 1 || planned > 24 * 60) {
      throw Object.assign(new Error('minutes must be 1..1440'), { status: 400 });
    }
    const startedAt = this.now();
    const session = {
      session_id: `s_${startedAt}_${randomHex(3)}`,
      state: 'running',
      started_at: startedAt,
      end_at: startedAt + planned * 60,
      planned_minutes: planned,
      rate_minor: Number(rateMinor) || 0,
      currency: String(currency || 'EGP').slice(0, 7),
      customer: String(customer || '').slice(0, 63),
    };
    this.state.session = session;
    const cmd = this.#enqueue('session.start', {
      session_id: session.session_id,
      planned_minutes: planned,
      end_at: session.end_at,
      rate_minor: session.rate_minor,
      currency: session.currency,
      customer: session.customer,
    });
    return { session, command: cmd };
  }

  extendSession({ addMinutes, customer } = {}) {
    const session = this.#requireRunning();
    const add = Number(addMinutes);
    if (!Number.isInteger(add) || add < 1 || add > 24 * 60) {
      throw Object.assign(new Error('addMinutes must be 1..1440'), { status: 400 });
    }
    session.end_at += add * 60;
    if (customer !== undefined) session.customer = String(customer).slice(0, 63);
    const cmd = this.#enqueue('session.extend', {
      session_id: session.session_id,
      add_minutes: add,
      end_at: session.end_at,
    });
    return { session, command: cmd };
  }

  endSession({ reason = 'cashier' } = {}) {
    const session = this.#requireRunning();
    session.state = 'ended';
    session.ended_at = this.now();
    const cmd = this.#enqueue('session.end', {
      session_id: session.session_id,
      reason: String(reason || 'cashier'),
    });
    return { session, command: cmd };
  }

  lockDevice({ mode = 'overlay' } = {}) {
    if (!this.state.session) {
      throw Object.assign(new Error('no session to lock'), { status: 409 });
    }
    return this.#enqueue('device.lock', { lock_mode: String(mode) });
  }

  unlockDevice() {
    return this.#enqueue('device.unlock', {});
  }

  configure({ warnSec, lockMode } = {}) {
    const fields = {};
    if (warnSec !== undefined) {
      const warn = Number(warnSec);
      if (!Number.isInteger(warn) || warn < 30 || warn > 1800) {
        throw Object.assign(new Error('warnSec must be 30..1800'), { status: 400 });
      }
      fields.warn_sec = warn;
    }
    if (lockMode !== undefined) {
      if (!['off', 'overlay', 'input'].includes(lockMode)) {
        throw Object.assign(new Error('lockMode must be off|overlay|input'), { status: 400 });
      }
      fields.lock_mode = lockMode;
    }
    if (Object.keys(fields).length === 0) {
      throw Object.assign(new Error('nothing to configure'), { status: 400 });
    }
    return this.#enqueue('agent.config', fields);
  }

  snapshot() {
    return {
      device: {
        id: this.device.id,
        shop_name: this.device.shop_name,
        device_number: this.device.device_number,
        room_name: this.device.room_name,
      },
      lan_ip: this.lanIp,
      port: this.port,
      now: this.now(),
      agent: { ...this.state.agent },
      session: this.#sessionView(),
      pending_commands: this.#pendingCommands().length,
      config_rev: this.state.config_rev,
      recent_events: this.state.events.slice(-10),
    };
  }

  // ---- HTTP --------------------------------------------------------------

  async #handle(req, res) {
    const url = new URL(req.url, 'http://bridge.local');
    const path = url.pathname;

    if (path.startsWith('/operator/')) {
      if (!this.#operatorAllowed(req)) {
        sendJson(res, 401, { ok: false, error: 'operator access denied' });
        return;
      }
      await this.#handleOperator(req, res, path);
      return;
    }

    if (!path.startsWith('/agent/v1/')) {
      sendJson(res, 404, { ok: false, error: 'not found' });
      return;
    }

    if (path === '/agent/v1/commands' && req.method === 'GET') {
      const signedPath = path + url.search;
      const auth = this.#verifyRequest(req, 'GET', signedPath, Buffer.alloc(0));
      if (!auth.ok) {
        sendJson(res, 401, { ok: false, error: auth.error });
        return;
      }
      this.#touchAgent();
      const commands = this.#pendingCommands();
      for (const cmd of commands) cmd.delivered_at = this.now();
      this.#save();
      const payload = {
        ok: true,
        server_ts: this.now(),
        config_rev: this.state.config_rev,
        session: this.#sessionView(),
        commands: commands.map((cmd) => this.#publicCommand(cmd)),
      };
      this.#sendSignedJson(res, signedPath, auth.deviceId, payload);
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 404, { ok: false, error: 'not found' });
      return;
    }

    const { raw, json } = await readJsonBody(req);
    const auth = this.#verifyRequest(req, 'POST', path, raw);
    if (!auth.ok) {
      sendJson(res, 401, { ok: false, error: auth.error });
      return;
    }

    if (path === '/agent/v1/heartbeat') {
      this.#onHeartbeat(json);
      const commands = this.#pendingCommands();
      for (const cmd of commands) cmd.delivered_at = this.now();
      this.#save();
      const payload = {
        ok: true,
        server_ts: this.now(),
        config_rev: this.state.config_rev,
        session: this.#sessionView(),
        commands: commands.map((cmd) => this.#publicCommand(cmd)),
      };
      this.#sendSignedJson(res, path, auth.deviceId, payload);
      return;
    }

    if (path === '/agent/v1/ack') {
      this.#onAck(json);
      const payload = { ok: true, server_ts: this.now() };
      this.#sendSignedJson(res, path, auth.deviceId, payload);
      return;
    }

    if (path === '/agent/v1/events') {
      this.#onEvents(json);
      const payload = { ok: true, server_ts: this.now() };
      this.#sendSignedJson(res, path, auth.deviceId, payload);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not found' });
  }

  #sendSignedJson(res, path, deviceId, payload) {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const timestamp = String(this.now());
    const nonce = randomHex(16);
    const signature = sign(this.secretHex, 'STATUS', path, deviceId, timestamp, nonce, body);
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(body.length),
      'cache-control': 'no-store',
      'x-server-timestamp': timestamp,
      'x-server-nonce': nonce,
      'x-server-signature': signature,
    });
    res.end(body);
  }

  #operatorAllowed(req) {
    if (this.operatorToken) {
      return req.headers['x-operator-token'] === this.operatorToken;
    }
    const address = req.socket.remoteAddress ?? '';
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
  }

  async #handleOperator(req, res, path) {
    if (req.method === 'GET' && path === '/operator/state') {
      sendJson(res, 200, { ok: true, ...this.snapshot() });
      return;
    }
    if (req.method === 'GET' && path === '/operator/enroll') {
      sendText(res, 200, this.enrollConfig());
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    const { json } = await readJsonBody(req);
    let result;
    switch (path) {
      case '/operator/session/start':
        result = this.startSession({
          minutes: json.minutes,
          customer: json.customer,
          rateMinor: json.rate_minor,
          currency: json.currency,
        });
        break;
      case '/operator/session/extend':
        result = this.extendSession({ addMinutes: json.add_minutes ?? json.addMinutes, customer: json.customer });
        break;
      case '/operator/session/end':
        result = this.endSession({ reason: json.reason });
        break;
      case '/operator/device/lock':
        result = { command: this.lockDevice({ mode: json.mode }) };
        break;
      case '/operator/device/unlock':
        result = { command: this.unlockDevice() };
        break;
      case '/operator/config':
        result = { command: this.configure({ warnSec: json.warn_sec, lockMode: json.lock_mode }) };
        break;
      default:
        sendJson(res, 404, { ok: false, error: 'not found' });
        return;
    }
    sendJson(res, 200, { ok: true, ...result, state: this.snapshot() });
  }

  #verifyRequest(req, method, signedPath, rawBody) {
    const deviceId = String(req.headers['x-device-id'] ?? '');
    const timestamp = String(req.headers['x-timestamp'] ?? '');
    const nonce = String(req.headers['x-nonce'] ?? '');
    const signature = String(req.headers['x-signature'] ?? '');

    if (!deviceId || !timestamp || !nonce || !signature) {
      return { ok: false, error: 'missing auth headers' };
    }
    if (deviceId !== this.device.id) {
      return { ok: false, error: 'unknown device' };
    }
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(this.now() - ts) > CLOCK_SKEW_SEC) {
      return { ok: false, error: 'clock skew' };
    }
    this.#pruneNonces();
    if (this.nonces.has(nonce)) {
      return { ok: false, error: 'replayed nonce' };
    }
    const expected = sign(this.secretHex, method, signedPath, deviceId, timestamp, nonce, rawBody);
    if (!safeEqualHex(expected, signature)) {
      return { ok: false, error: 'bad signature' };
    }
    this.nonces.set(nonce, this.now() + NONCE_TTL_SEC);
    return { ok: true, deviceId };
  }

  #pruneNonces() {
    const now = this.now();
    for (const [nonce, expiry] of this.nonces) {
      if (expiry <= now) this.nonces.delete(nonce);
    }
  }

  #touchAgent() {
    this.state.agent.last_seen = this.now();
    this.#save();
  }

  #onHeartbeat(body) {
    const agent = this.state.agent;
    agent.last_seen = this.now();
    agent.state = String(body.state ?? 'unknown');
    agent.session_id = String(body.session_id ?? '');
    agent.remaining_sec = Number(body.remaining_sec) || 0;
    agent.last_seq = Number(body.last_seq) || 0;

    const session = this.state.session;
    const hasPending = this.#pendingCommands().some((cmd) => cmd.type.startsWith('session.'));
    if (session && session.state === 'running' && !hasPending) {
      if (agent.state === 'idle' || agent.state === 'ended' || agent.state === 'unprovisioned') {
        agent.conflict = true;
      } else if (agent.session_id && agent.session_id !== session.session_id) {
        agent.conflict = true;
      } else {
        agent.conflict = false;
      }
    } else if (!session || session.state !== 'running') {
      agent.conflict = false;
    }
    this.#save();
  }

  #onAck(body) {
    const acks = Array.isArray(body.acks) ? body.acks : [];
    for (const ack of acks) {
      const cmd = this.state.commands.find((item) => item.id === ack.id);
      if (!cmd) continue;
      const status = String(ack.status ?? 'rejected');
      cmd.ack_state = status;
      cmd.acked_at = this.now();
      cmd.status = status === 'rejected' ? 'rejected' : 'acked';
    }
    this.#save();
  }

  #onEvents(body) {
    if (!body || typeof body !== 'object') return;
    if (Array.isArray(body.events)) {
      for (const event of body.events.slice(0, 20)) {
        this.state.events.push({ ...event, received_at: this.now() });
      }
    } else if (body.type) {
      this.state.events.push({ ...body, received_at: this.now() });
    }
    this.state.events = this.state.events.slice(-100);
    this.#save();
  }
}

export async function createBridge(options = {}) {
  const bridge = new Bridge(options);
  await bridge.listen();
  return bridge;
}

export function isMainModule(metaUrl) {
  return process.argv[1] && fileURLToPath(metaUrl) === process.argv[1];
}

if (isMainModule(import.meta.url)) {
  const bridge = new Bridge({
    port: Number(process.env.SHIFT_BRIDGE_PORT || 8090),
    operatorToken: process.env.SHIFT_OPERATOR_TOKEN || null,
  });
  await bridge.listen();
  console.log('[bridge] operator state: http://127.0.0.1:' + bridge.port + '/operator/state');
  console.log('[bridge] enrollment file:\n' + bridge.enrollConfig());
}
