import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { Bridge, sign } from '../server.mjs';

const DEVICE_ID = 'PS4-DEMO-01';

function randomHex(bytes) {
  return randomBytes(bytes).toString('hex');
}

async function withBridge(options, run) {
  const clock = { now: 1765000000 };
  const bridge = new Bridge({
    host: '127.0.0.1',
    port: 0,
    persist: false,
    log: () => {},
    now: () => clock.now,
    lanIp: '192.168.1.10',
    ...options,
  });
  await bridge.listen();
  const base = `http://127.0.0.1:${bridge.port}`;
  try {
    await run({ bridge, base, clock });
  } finally {
    await bridge.close();
  }
}

function makeAgent(bridge, base, clock) {
  const secret = bridge.secretHex;

  async function call(path, body, options = {}) {
    const method = options.method || (body === undefined ? 'GET' : 'POST');
    const raw = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body), 'utf8');
    const timestamp = String(options.timestamp ?? clock.now);
    const nonce = options.nonce ?? randomHex(8);
    const signature = options.signature ?? sign(secret, method, path, DEVICE_ID, timestamp, nonce, raw);
    const headers = {
      'x-device-id': DEVICE_ID,
      'x-timestamp': timestamp,
      'x-nonce': nonce,
      'x-signature': signature,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : raw });
    return response;
  }

  function verifyResponse(path, response, text) {
    const timestamp = response.headers.get('x-server-timestamp');
    const nonce = response.headers.get('x-server-nonce');
    const signature = response.headers.get('x-server-signature');
    assert.ok(timestamp && nonce && signature, 'response must be signed');
    const expected = sign(secret, 'STATUS', path, DEVICE_ID, timestamp, nonce, Buffer.from(text, 'utf8'));
    assert.equal(signature, expected);
  }

  async function heartbeat(state = 'idle', extra = {}) {
    const response = await call('/agent/v1/heartbeat', {
      protocol: 1,
      device_id: DEVICE_ID,
      agent_version: '0.1.0',
      state,
      session_id: '',
      remaining_sec: 0,
      last_seq: 0,
      local_ts: clock.now,
      offline: false,
      ...extra,
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    verifyResponse('/agent/v1/heartbeat', response, text);
    return JSON.parse(text);
  }

  async function ack(commands, status = 'applied') {
    const response = await call('/agent/v1/ack', {
      device_id: DEVICE_ID,
      acks: commands.map((cmd) => ({
        id: cmd.id,
        seq: cmd.seq,
        status,
        state: 'running',
        remaining_sec: 0,
        at: clock.now,
      })),
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    verifyResponse('/agent/v1/ack', response, text);
    return JSON.parse(text);
  }

  return { call, heartbeat, ack, verifyResponse };
}

test('operator state exposes the device without the secret', async () => {
  await withBridge({}, async ({ bridge, base }) => {
    const response = await fetch(base + '/operator/state');
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.equal(state.ok, true);
    assert.equal(state.device.id, DEVICE_ID);
    assert.equal(state.device.shop_name, 'جيم زون');
    assert.equal(JSON.stringify(state).includes(bridge.secretHex), false);
    assert.equal(state.session, null);
  });
});

test('heartbeat rejects tampered, replayed and stale requests', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);
    assert.equal((await agent.heartbeat()).ok, true);

    const nonce = randomHex(8);
    const response = await agent.call('/agent/v1/heartbeat', { device_id: DEVICE_ID }, { nonce });
    assert.equal(response.status, 200);
    const replay = await agent.call('/agent/v1/heartbeat', { device_id: DEVICE_ID }, { nonce });
    assert.equal(replay.status, 401);
    assert.equal((await replay.json()).error, 'replayed nonce');

    const badSignature = await agent.call(
      '/agent/v1/heartbeat',
      { device_id: DEVICE_ID },
      { signature: '0'.repeat(64) },
    );
    assert.equal(badSignature.status, 401);

    const stale = await agent.call(
      '/agent/v1/heartbeat',
      { device_id: DEVICE_ID },
      { timestamp: String(clock.now - 301) },
    );
    assert.equal(stale.status, 401);
    assert.equal((await stale.json()).error, 'clock skew');
  });
});

test('start, extend and end flow through the command queue', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);

    let response = await fetch(base + '/operator/session/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 60, customer: 'أحمد', rate_minor: 2500 }),
    });
    assert.equal(response.status, 200);
    const started = await response.json();
    const sessionId = started.session.session_id;

    let hb = await agent.heartbeat('idle');
    assert.equal(hb.commands.length, 1);
    assert.equal(hb.commands[0].type, 'session.start');
    assert.equal(hb.commands[0].session_id, sessionId);
    assert.equal(hb.commands[0].planned_minutes, 60);
    assert.equal(hb.commands[0].customer, 'أحمد');
    assert.equal(hb.commands[0].rate_minor, 2500);
    assert.equal(hb.session.session_id, sessionId);
    assert.equal(hb.session.state, 'running');
    assert.ok(hb.session.remaining_sec > 3590);
    await agent.ack(hb.commands);

    hb = await agent.heartbeat('running', { session_id: sessionId, remaining_sec: 3600 });
    assert.equal(hb.commands.length, 0);

    const duplicate = await fetch(base + '/operator/session/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 30 }),
    });
    assert.equal(duplicate.status, 409);

    clock.now += 600;
    response = await fetch(base + '/operator/session/extend', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ add_minutes: 30 }),
    });
    assert.equal(response.status, 200);
    const extended = await response.json();
    assert.equal(extended.session.end_at, started.session.end_at + 1800);

    hb = await agent.heartbeat('running', { session_id: sessionId, remaining_sec: 3000 });
    assert.equal(hb.commands.length, 1);
    assert.equal(hb.commands[0].type, 'session.extend');
    assert.equal(hb.commands[0].add_minutes, 30);
    await agent.ack(hb.commands);

    response = await fetch(base + '/operator/session/end', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'cashier' }),
    });
    assert.equal(response.status, 200);

    hb = await agent.heartbeat('running', { session_id: sessionId });
    assert.equal(hb.commands[0].type, 'session.end');
    assert.equal(hb.commands[0].reason, 'cashier');
    await agent.ack(hb.commands);

    response = await fetch(base + '/operator/state');
    const state = await response.json();
    assert.equal(state.session.state, 'ended');
    assert.equal(state.pending_commands, 0);
  });
});

test('commands are redelivered until acknowledged', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);
    await fetch(base + '/operator/session/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 15 }),
    });

    const first = await agent.heartbeat('idle');
    const second = await agent.heartbeat('idle');
    assert.equal(first.commands[0].id, second.commands[0].id);

    await agent.ack(second.commands);
    const third = await agent.heartbeat('running');
    assert.equal(third.commands.length, 0);
  });
});

test('lock, unlock and config are queued', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);
    await fetch(base + '/operator/session/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 10 }),
    });
    let hb = await agent.heartbeat('idle');
    await agent.ack(hb.commands);

    for (const [path, expectedType] of [
      ['/operator/device/lock', 'device.lock'],
      ['/operator/device/unlock', 'device.unlock'],
    ]) {
      const response = await fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'overlay' }),
      });
      assert.equal(response.status, 200);
      hb = await agent.heartbeat('running');
      assert.equal(hb.commands[0].type, expectedType);
      await agent.ack(hb.commands);
    }

    const response = await fetch(base + '/operator/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ warn_sec: 600, lock_mode: 'off' }),
    });
    assert.equal(response.status, 200);
    hb = await agent.heartbeat('running');
    assert.equal(hb.commands[0].type, 'agent.config');
    assert.equal(hb.commands[0].warn_sec, 600);
    assert.equal(hb.commands[0].lock_mode, 'off');
    await agent.ack(hb.commands);
  });
});

test('events are accepted and stored', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);
    const response = await agent.call('/agent/v1/events', {
      device_id: DEVICE_ID,
      type: 'agent.started',
      detail: 'boot',
      ts: clock.now,
    });
    assert.equal(response.status, 200);
    const state = await (await fetch(base + '/operator/state')).json();
    assert.equal(state.recent_events.at(-1).type, 'agent.started');
  });
});

test('GET commands returns the same queue and is signed', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);
    await fetch(base + '/operator/session/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 20 }),
    });
    const response = await agent.call('/agent/v1/commands?since=0');
    assert.equal(response.status, 200);
    const text = await response.text();
    agent.verifyResponse('/agent/v1/commands?since=0', response, text);
    const payload = JSON.parse(text);
    assert.equal(payload.commands[0].type, 'session.start');
  });
});

test('operator token locks down operator routes', async () => {
  await withBridge({ operatorToken: 'top-secret' }, async ({ base }) => {
    const denied = await fetch(base + '/operator/state');
    assert.equal(denied.status, 401);
    const allowed = await fetch(base + '/operator/state', {
      headers: { 'x-operator-token': 'top-secret' },
    });
    assert.equal(allowed.status, 200);
  });
});

test('agent reports a conflict when the backend has a newer session', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);
    await fetch(base + '/operator/session/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 30 }),
    });
    let hb = await agent.heartbeat('idle');
    await agent.ack(hb.commands);

    await agent.heartbeat('idle');
    const state = await (await fetch(base + '/operator/state')).json();
    assert.equal(state.agent.conflict, true);

    await agent.heartbeat('running', { session_id: state.session.session_id });
    const aligned = await (await fetch(base + '/operator/state')).json();
    assert.equal(aligned.agent.conflict, false);
  });
});

test('invalid requests fail cleanly', async () => {
  await withBridge({}, async ({ bridge, base, clock }) => {
    const agent = makeAgent(bridge, base, clock);
    const unknown = await agent.call('/agent/v1/nope', {});
    assert.equal(unknown.status, 404);

    const operator = await fetch(base + '/operator/session/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 0 }),
    });
    assert.equal(operator.status, 400);

    const badJson = await fetch(base + '/agent/v1/heartbeat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': DEVICE_ID,
        'x-timestamp': String(clock.now),
        'x-nonce': randomHex(8),
        'x-signature': '0'.repeat(64),
      },
      body: '{oops',
    });
    assert.equal(badJson.status, 400);
  });
});
