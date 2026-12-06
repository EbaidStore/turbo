import type { PullResponse, Role, SyncAck, SyncBatch } from '@shifter/core';

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = data.error as { message?: string } | undefined;
      throw new Error(errObj?.message || `HTTP ${res.status}`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeApiUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export async function checkHealth(apiUrl: string): Promise<{ ok: boolean; serverAt: string }> {
  return requestJson(`${normalizeApiUrl(apiUrl)}/health`);
}

export async function registerShop(
  apiUrl: string,
  input: { shopName: string; ownerName: string; phone: string; pin: string },
): Promise<{
  shop: { id: string; name: string };
  owner: { id: string; name: string; role: Role };
  token: string;
}> {
  return requestJson(`${normalizeApiUrl(apiUrl)}/v1/auth/register-shop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function loginUser(
  apiUrl: string,
  input: { shopId: string; phone: string; pin: string; deviceId: string },
): Promise<{
  user: { id: string; shopId: string; name: string; role: Role };
  token: string;
}> {
  return requestJson(`${normalizeApiUrl(apiUrl)}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function pushBatch(
  apiUrl: string,
  token: string,
  batch: SyncBatch,
  idempotencyKey: string,
): Promise<{ acks: SyncAck[]; serverAt: string }> {
  return requestJson(`${normalizeApiUrl(apiUrl)}/v1/sync/push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': idempotencyKey,
      'X-Client-Time': new Date().toISOString(),
    },
    body: JSON.stringify(batch),
  });
}

export async function pullUpdates(
  apiUrl: string,
  token: string,
  shopId: string,
  cursor: string | null,
): Promise<PullResponse> {
  const qs = new URLSearchParams({ shopId });
  if (cursor) qs.set('cursor', cursor);
  return requestJson(`${normalizeApiUrl(apiUrl)}/v1/sync/pull?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}
