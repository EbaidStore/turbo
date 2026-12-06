import type {
  DeviceKind,
  OutboxSnapshot,
  Role,
  ShiftExpense,
  ShiftPayment,
  TenderMethod,
} from '@shifter/core';

export interface DeviceItem {
  id: string;
  name: string;
  kind: DeviceKind;
  ratePerHourMinor: number;
  zone: string;
  inMaintenance: boolean;
  version: number;
}

export interface SessionItem {
  id: string;
  deviceId: string;
  mode: 'open' | 'package';
  status: 'active' | 'paused' | 'ended';
  ratePerHourMinor: number;
  plannedMinutes?: number;
  packagePriceMinor?: number;
  extraPriceMinor: number;
  startedAt: string;
  pausedAt: string | null;
  pausedMs: number;
  endedAt: string | null;
  version: number;
  ordersMinor: number;
  ordersSummary: string[];
}

export interface CafeMenuItem {
  id: string;
  name: string;
  category: string;
  priceMinor: number;
}

export interface BillItem {
  id: string;
  billNumber: string;
  sessionId: string | null;
  timeMinor: number;
  ordersMinor: number;
  discountMinor: number;
  totalMinor: number;
  method: TenderMethod;
  createdAt: string;
}

export interface ShiftItem {
  id: string;
  cashierId: string;
  status: 'open' | 'closed';
  openingFloatMinor: number;
  openedAt: string;
  closedAt: string | null;
  payments: ShiftPayment[];
  expenses: Array<ShiftExpense & { id: string; description: string; createdAt: string }>;
  countedCashMinor?: number;
  varianceMinor?: number;
  note?: string;
  version: number;
}

export interface AuthSession {
  apiUrl: string;
  shopId: string;
  shopName: string;
  userId: string;
  userName: string;
  role: Role;
  token: string | null;
  deviceId: string;
}

export interface LocalStoreState {
  auth: AuthSession;
  devices: DeviceItem[];
  sessions: SessionItem[];
  menu: CafeMenuItem[];
  bills: BillItem[];
  shift: ShiftItem | null;
  billCounter: number;
  outbox: OutboxSnapshot;
  pullCursor: string | null;
  lastSyncMessage: string | null;
}
