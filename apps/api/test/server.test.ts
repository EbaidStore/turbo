import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { OutboxQueue } from '../../../packages/core/src/index.ts';
import { ShifterSqliteStore, createApiServer } from '../src/index.ts';

async function startTestServer(fixedNow = '2026-12-06T12:00:00.000Z') {
  const store = new ShifterSqliteStore(':memory:');
  const server = createApiServer({
    store,
    tokenSecret: 'test-secret-key',
    now: () => new Date(fixedNow),
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    store,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      store.close();
    },
  };
}

test('HTTP end-to-end: register shop, RBAC, offline outbox push, pull, and live billing', async () => {
  const ctx = await startTestServer('2026-12-06T12:30:00.000Z');
  try {
    // 1. Register shop + owner
    const regRes = await fetch(`${ctx.baseUrl}/v1/auth/register-shop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: 'كافيه الأبطال',
        ownerName: 'كريم',
        phone: '01111111111',
        pin: '4321',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as {
      shop: { id: string };
      owner: { id: string };
      token: string;
    };

    // 2. Owner creates a cashier
    const createCashierRes = await fetch(`${ctx.baseUrl}/v1/auth/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regJson.token}`,
      },
      body: JSON.stringify({
        name: 'محمود',
        phone: '01222222222',
        role: 'cashier',
        pin: '0000',
      }),
    });
    assert.equal(createCashierRes.status, 201);
    const { user: cashier } = (await createCashierRes.json()) as { user: { id: string } };

    // 3. Cashier logs in and cannot create users (403 RBAC)
    const loginRes = await fetch(`${ctx.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: regJson.shop.id,
        phone: '01222222222',
        pin: '0000',
        deviceId: 'android-cashier-1',
      }),
    });
    assert.equal(loginRes.status, 200);
    const { token: cashierToken } = (await loginRes.json()) as { token: string };

    const forbiddenRes = await fetch(`${ctx.baseUrl}/v1/auth/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierToken}`,
      },
      body: JSON.stringify({
        name: 'شخص',
        phone: '01333333333',
        role: 'cashier',
        pin: '1111',
      }),
    });
    assert.equal(forbiddenRes.status, 403);

    // 4. Cashier's OutboxQueue records offline device + session + shift, then syncs
    const outbox = new OutboxQueue({
      shopId: regJson.shop.id,
      deviceId: 'android-cashier-1',
    });

    outbox.enqueue({
      opId: 'op-dev',
      entity: 'device',
      entityId: 'ps5-vip',
      operation: 'device.create',
      baseVersion: null,
      occurredAt: '2026-12-06T11:55:00.000Z',
      payload: { name: 'PS5 VIP', kind: 'ps5', ratePerHourMinor: 8000 },
    }, '2026-12-06T11:55:00.000Z');

    outbox.enqueue({
      opId: 'op-shift',
      entity: 'shift',
      entityId: 'shift-am',
      operation: 'shift.open',
      baseVersion: null,
      occurredAt: '2026-12-06T11:58:00.000Z',
      payload: { cashierId: cashier.id, openingFloatMinor: 20000 },
    }, '2026-12-06T11:58:00.000Z');

    outbox.enqueue({
      opId: 'op-sess',
      entity: 'session',
      entityId: 'sess-vip-1',
      operation: 'session.open',
      baseVersion: null,
      occurredAt: '2026-12-06T12:00:00.000Z',
      payload: { deviceId: 'ps5-vip', mode: 'open', ratePerHourMinor: 8000 },
    }, '2026-12-06T12:00:00.000Z');

    const batch = outbox.peekBatch({ now: '2026-12-06T12:30:00.000Z' })!;
    const pushRes = await fetch(`${ctx.baseUrl}/v1/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierToken}`,
        'Idempotency-Key': 'idem-batch-1',
        'X-Client-Time': '2026-12-06T12:15:00.000Z',
      },
      body: JSON.stringify(batch),
    });
    assert.equal(pushRes.status, 200);
    const pushJson = (await pushRes.json()) as {
      acks: Array<{ opId: string; status: string }>;
      clockSkew: { severity: string };
    };
    assert.deepEqual(pushJson.acks.map((a) => a.status), ['applied', 'applied', 'applied']);
    assert.equal(pushJson.clockSkew.severity, 'warning');

    // Re-send with same Idempotency-Key returns cached acks cleanly
    const replayRes = await fetch(`${ctx.baseUrl}/v1/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierToken}`,
        'Idempotency-Key': 'idem-batch-1',
      },
      body: JSON.stringify(batch),
    });
    assert.equal(replayRes.status, 200);

    // 5. Owner app pulls changes and checks live overview + session bill calculation
    const pullRes = await fetch(`${ctx.baseUrl}/v1/sync/pull?shopId=${encodeURIComponent(regJson.shop.id)}`, {
      headers: { Authorization: `Bearer ${regJson.token}` },
    });
    assert.equal(pullRes.status, 200);
    const pullJson = (await pullRes.json()) as {
      changes: unknown[];
      nextCursor: string | null;
    };
    assert.equal(pullJson.changes.length, 3);
    assert.equal(pullJson.nextCursor, '3');

    const overviewRes = await fetch(`${ctx.baseUrl}/v1/shop/overview`, {
      headers: { Authorization: `Bearer ${regJson.token}` },
    });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as {
      devices: unknown[];
      activeSessions: Array<{ elapsedMinutes: number; estimatedCharge: { timeMinor: number } }>;
      openShiftsCount: number;
    };
    assert.equal(overview.devices.length, 1);
    assert.equal(overview.openShiftsCount, 1);
    assert.equal(overview.activeSessions[0]?.elapsedMinutes, 30);
    assert.equal(overview.activeSessions[0]?.estimatedCharge.timeMinor, 4000);

    const calcRes = await fetch(`${ctx.baseUrl}/v1/sessions/sess-vip-1/calculate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierToken}`,
      },
      body: JSON.stringify({ ordersMinor: 1500, discountMinor: 500 }),
    });
    assert.equal(calcRes.status, 200);
    const calc = (await calcRes.json()) as { bill: { totalMinor: number }; dueMinor: number };
    assert.equal(calc.bill.totalMinor, 5000);
    assert.equal(calc.dueMinor, 5000);

    const shiftRes = await fetch(`${ctx.baseUrl}/v1/shifts/shift-am/summary`, {
      headers: { Authorization: `Bearer ${regJson.token}` },
    });
    assert.equal(shiftRes.status, 200);
    const shiftJson = (await shiftRes.json()) as { summary: { expectedCashMinor: number } };
    assert.equal(shiftJson.summary.expectedCashMinor, 20000);
  } finally {
    await ctx.close();
  }
});
