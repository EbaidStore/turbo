import { OutboxQueue } from '@shifter/core';
import type { CafeMenuItem, DeviceItem, LocalStoreState } from './types.ts';

const STORAGE_KEY = 'shifter_mobile_state_v1';

export const DEFAULT_MENU: CafeMenuItem[] = [
  { id: 'tea', name: 'شاي بالنعناع', category: 'مشروبات ساخنة', priceMinor: 1500 },
  { id: 'coffee', name: 'قهوة تركي', category: 'مشروبات ساخنة', priceMinor: 2500 },
  { id: 'nescafe', name: 'نسكافيه', category: 'مشروبات ساخنة', priceMinor: 3000 },
  { id: 'cola', name: 'بيبسي / كولا', category: 'مشروبات باردة', priceMinor: 2500 },
  { id: 'water', name: 'مياه معدنية', category: 'مشروبات باردة', priceMinor: 1000 },
  { id: 'indomie', name: 'إندومي', category: 'سناكس', priceMinor: 3500 },
];

export const DEFAULT_DEVICES: DeviceItem[] = [
  { id: 'ps5-01', name: 'PS5 — 1', kind: 'ps5', ratePerHourMinor: 7000, zone: 'VIP', inMaintenance: false, version: 1 },
  { id: 'ps5-02', name: 'PS5 — 2', kind: 'ps5', ratePerHourMinor: 7000, zone: 'VIP', inMaintenance: false, version: 1 },
  { id: 'ps4-01', name: 'PS4 — 1', kind: 'ps4', ratePerHourMinor: 4500, zone: 'الصالة', inMaintenance: false, version: 1 },
  { id: 'ps4-02', name: 'PS4 — 2', kind: 'ps4', ratePerHourMinor: 4500, zone: 'الصالة', inMaintenance: false, version: 1 },
];

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function newId(prefix: string): string {
  return makeId(prefix);
}

export function createInitialState(): LocalStoreState {
  const shopId = 'local-shop';
  const deviceId = makeId('android');
  const queue = new OutboxQueue({ shopId, deviceId });
  return {
    auth: {
      apiUrl: 'http://10.0.2.2:8080',
      shopId,
      shopName: 'صالتي (وضع محلي)',
      userId: 'owner-local',
      userName: 'صاحب الصالة',
      role: 'owner',
      token: null,
      deviceId,
    },
    devices: DEFAULT_DEVICES,
    sessions: [],
    menu: DEFAULT_MENU,
    bills: [],
    shift: null,
    billCounter: 1,
    outbox: queue.exportSnapshot(),
    pullCursor: null,
    lastSyncMessage: null,
  };
}

export function loadState(): LocalStoreState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as LocalStoreState;
    if (!parsed || !parsed.auth || !parsed.outbox) return createInitialState();
    return parsed;
  } catch {
    return createInitialState();
  }
}

export function saveState(state: LocalStoreState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
}
