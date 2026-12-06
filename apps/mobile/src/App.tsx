import { useEffect, useMemo, useState } from 'react';
import {
  OutboxQueue,
  activeMinutes,
  calculateBill,
  calculateExpectedCash,
  calculateSessionCharge,
  evaluateDiscountAuth,
  evaluateShiftCloseAuth,
  formatDuration,
  formatMoney,
  reconcileShift,
  toMinor,
  type DeviceKind,
  type OutboxDraft,
  type TenderMethod,
} from '@shifter/core';
import * as api from './api.ts';
import { loadState, newId, saveState } from './storage.ts';
import type { BillItem, DeviceItem, LocalStoreState, SessionItem } from './types.ts';

type TabId = 'hall' | 'cafe' | 'shift' | 'sync';

const TENDER_LABELS: Record<TenderMethod, string> = {
  cash: 'كاش',
  instapay: 'إنستاباي',
  wallet: 'محفظة',
  card: 'بطاقة',
  debt: 'آجل',
};

export function App() {
  const [state, setState] = useState<LocalStoreState>(() => loadState());
  const [tab, setTab] = useState<TabId>('hall');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Forms state
  const [showAddDevice, setShowAddDevice] = useState(false);
  const [devName, setDevName] = useState('');
  const [devKind, setDevKind] = useState<DeviceKind>('ps5');
  const [devRate, setDevRate] = useState('70');
  const [devZone, setDevZone] = useState('الصالة');

  const [sessionMode, setSessionMode] = useState<'open' | 'package'>('open');
  const [pkgMinutes, setPkgMinutes] = useState('60');
  const [pkgPrice, setPkgPrice] = useState('60');

  const [checkoutSessionId, setCheckoutSessionId] = useState<string | null>(null);
  const [cart, setCart] = useState<Array<{ itemId: string; name: string; priceMinor: number; qty: number }>>([]);
  const [discountEgp, setDiscountEgp] = useState('0');
  const [discountReason, setDiscountReason] = useState('');
  const [tenderMethod, setTenderMethod] = useState<TenderMethod>('cash');

  const [openingFloatEgp, setOpeningFloatEgp] = useState('200');
  const [expenseEgp, setExpenseEgp] = useState('');
  const [expenseDesc, setExpenseDesc] = useState('');
  const [countedCashEgp, setCountedCashEgp] = useState('');
  const [closeNote, setCloseNote] = useState('');

  // Auth / API form
  const [apiUrlInput, setApiUrlInput] = useState(state.auth.apiUrl);
  const [regShopName, setRegShopName] = useState('');
  const [regOwnerName, setRegOwnerName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPin, setRegPin] = useState('');
  const [loginShopId, setLoginShopId] = useState(state.auth.shopId);

  useEffect(() => {
    saveState(state);
  }, [state]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const outboxHealth = useMemo(() => {
    const queue = OutboxQueue.fromSnapshot(state.outbox);
    return queue.getHealth(nowMs);
  }, [state.outbox, nowMs]);

  const activeSessions = useMemo(
    () => state.sessions.filter((s) => s.status !== 'ended'),
    [state.sessions],
  );

  const todaySalesMinor = useMemo(
    () => state.bills.reduce((sum, b) => sum + b.totalMinor, 0),
    [state.bills],
  );

  function flash(text: string, error = false) {
    setNotice({ text, error });
  }

  function mutateWithOutbox(
    draft: OutboxDraft<Record<string, unknown>>,
    updater: (prev: LocalStoreState) => Partial<LocalStoreState>,
  ) {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const queue = OutboxQueue.fromSnapshot(prev.outbox);
      queue.enqueue(draft, nowIso);
      const patch = updater(prev);
      return {
        ...prev,
        ...patch,
        outbox: queue.exportSnapshot(),
      };
    });
  }

  function handleAddDevice() {
    const rate = Number.parseFloat(devRate);
    if (!devName.trim() || !Number.isFinite(rate) || rate < 0) {
      flash('أدخل اسم الجهاز وسعر الساعة الصحيح.', true);
      return;
    }
    const id = newId('dev');
    const rateMinor = toMinor(rate);
    const device: DeviceItem = {
      id,
      name: devName.trim(),
      kind: devKind,
      ratePerHourMinor: rateMinor,
      zone: devZone.trim() || 'الصالة',
      inMaintenance: false,
      version: 1,
    };
    mutateWithOutbox(
      {
        opId: newId('op'),
        entity: 'device',
        entityId: id,
        operation: 'device.create',
        baseVersion: null,
        occurredAt: new Date().toISOString(),
        payload: {
          name: device.name,
          kind: device.kind,
          ratePerHourMinor: device.ratePerHourMinor,
          zone: device.zone,
        },
      },
      (prev) => ({ devices: [...prev.devices, device] }),
    );
    setDevName('');
    setShowAddDevice(false);
    flash(`تمت إضافة ${device.name} (تُحفظ أوفلاين وتُزامَن تلقائياً)`);
  }

  function toggleMaintenance(device: DeviceItem) {
    const busy = activeSessions.some((s) => s.deviceId === device.id);
    if (busy) {
      flash('أغلق الجلسة النشطة على الجهاز أولاً.', true);
      return;
    }
    const nextMaint = !device.inMaintenance;
    mutateWithOutbox(
      {
        opId: newId('op'),
        entity: 'device',
        entityId: device.id,
        operation: 'device.maintenance',
        baseVersion: device.version,
        occurredAt: new Date().toISOString(),
        payload: { inMaintenance: nextMaint },
      },
      (prev) => ({
        devices: prev.devices.map((d) =>
          d.id === device.id ? { ...d, inMaintenance: nextMaint, version: d.version + 1 } : d,
        ),
      }),
    );
  }

  function startSession(device: DeviceItem) {
    if (device.inMaintenance) {
      flash('الجهاز في الصيانة حالياً.', true);
      return;
    }
    if (activeSessions.some((s) => s.deviceId === device.id)) {
      flash('يوجد جلسة مفتوحة بالفعل على هذا الجهاز.', true);
      return;
    }

    const nowIso = new Date().toISOString();
    const id = newId('sess');
    const isPackage = sessionMode === 'package';
    const plannedMinutes = isPackage ? Math.max(15, Number.parseInt(pkgMinutes, 10) || 60) : undefined;
    const packagePriceMinor = isPackage ? toMinor(Math.max(0, Number.parseFloat(pkgPrice) || 0)) : undefined;

    const session: SessionItem = {
      id,
      deviceId: device.id,
      mode: sessionMode,
      status: 'active',
      ratePerHourMinor: device.ratePerHourMinor,
      ...(plannedMinutes !== undefined ? { plannedMinutes } : {}),
      ...(packagePriceMinor !== undefined ? { packagePriceMinor } : {}),
      extraPriceMinor: 0,
      startedAt: nowIso,
      pausedAt: null,
      pausedMs: 0,
      endedAt: null,
      version: 1,
      ordersMinor: 0,
      ordersSummary: [],
    };

    mutateWithOutbox(
      {
        opId: newId('op'),
        entity: 'session',
        entityId: id,
        operation: 'session.open',
        baseVersion: null,
        occurredAt: nowIso,
        payload: {
          deviceId: device.id,
          mode: sessionMode,
          ratePerHourMinor: device.ratePerHourMinor,
          ...(plannedMinutes !== undefined ? { plannedMinutes } : {}),
          ...(packagePriceMinor !== undefined ? { packagePriceMinor } : {}),
        },
      },
      (prev) => ({ sessions: [session, ...prev.sessions] }),
    );
    flash(`بدأت جلسة على ${device.name}`);
  }

  function togglePauseSession(session: SessionItem) {
    const nowIso = new Date().toISOString();
    if (session.status === 'active') {
      mutateWithOutbox(
        {
          opId: newId('op'),
          entity: 'session',
          entityId: session.id,
          operation: 'session.pause',
          baseVersion: session.version,
          occurredAt: nowIso,
          payload: {},
        },
        (prev) => ({
          sessions: prev.sessions.map((s) =>
            s.id === session.id
              ? { ...s, status: 'paused', pausedAt: nowIso, version: s.version + 1 }
              : s,
          ),
        }),
      );
    } else if (session.status === 'paused') {
      const addedPause = session.pausedAt ? Math.max(0, Date.now() - Date.parse(session.pausedAt)) : 0;
      mutateWithOutbox(
        {
          opId: newId('op'),
          entity: 'session',
          entityId: session.id,
          operation: 'session.resume',
          baseVersion: session.version,
          occurredAt: nowIso,
          payload: {},
        },
        (prev) => ({
          sessions: prev.sessions.map((s) =>
            s.id === session.id
              ? {
                  ...s,
                  status: 'active',
                  pausedAt: null,
                  pausedMs: s.pausedMs + addedPause,
                  version: s.version + 1,
                }
              : s,
          ),
        }),
      );
    }
  }

  function computeSessionLiveCharge(session: SessionItem, atMs = nowMs) {
    const elapsed = activeMinutes(
      {
        startedAt: session.startedAt,
        pausedAt: session.pausedAt,
        pausedMs: session.pausedMs,
        endedAt: session.endedAt,
      },
      atMs,
    );
    return session.mode === 'package'
      ? calculateSessionCharge({
          mode: 'package',
          elapsedMinutes: elapsed,
          ratePerHourMinor: session.ratePerHourMinor,
          plannedMinutes: session.plannedMinutes ?? 60,
          packagePriceMinor: session.packagePriceMinor ?? 0,
          extraPriceMinor: session.extraPriceMinor,
        })
      : calculateSessionCharge({
          mode: 'open',
          elapsedMinutes: elapsed,
          ratePerHourMinor: session.ratePerHourMinor,
        });
  }

  function openCheckout(sessionId: string | null) {
    setCheckoutSessionId(sessionId);
    setTab('cafe');
  }

  function addToCart(itemId: string) {
    const item = state.menu.find((m) => m.id === itemId);
    if (!item) return;
    setCart((prev) => {
      const existing = prev.find((l) => l.itemId === itemId);
      if (existing) {
        return prev.map((l) => (l.itemId === itemId ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { itemId: item.id, name: item.name, priceMinor: item.priceMinor, qty: 1 }];
    });
  }

  const selectedSession = useMemo(
    () => activeSessions.find((s) => s.id === checkoutSessionId) ?? null,
    [activeSessions, checkoutSessionId],
  );

  const cartOrdersMinor = useMemo(
    () => cart.reduce((sum, l) => sum + l.priceMinor * l.qty, 0),
    [cart],
  );

  const checkoutPreview = useMemo(() => {
    const timeMinor = selectedSession ? computeSessionLiveCharge(selectedSession, nowMs).timeMinor : 0;
    const ordersMinor = (selectedSession?.ordersMinor ?? 0) + cartOrdersMinor;
    const discountMinor = toMinor(Math.max(0, Number.parseFloat(discountEgp) || 0));
    return calculateBill({ timeMinor, ordersMinor, discountMinor });
  }, [selectedSession, cartOrdersMinor, discountEgp, nowMs]);

  function handleAttachOrdersToSession() {
    if (!selectedSession || cart.length === 0) return;
    const nowIso = new Date().toISOString();
    const orderId = newId('ord');
    const summary = cart.map((l) => `${l.name}×${l.qty}`);
    mutateWithOutbox(
      {
        opId: newId('op'),
        entity: 'order',
        entityId: orderId,
        operation: 'order.create',
        baseVersion: null,
        occurredAt: nowIso,
        payload: {
          sessionId: selectedSession.id,
          items: cart.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPriceMinor: l.priceMinor })),
        },
      },
      (prev) => ({
        sessions: prev.sessions.map((s) =>
          s.id === selectedSession.id
            ? {
                ...s,
                ordersMinor: s.ordersMinor + cartOrdersMinor,
                ordersSummary: [...s.ordersSummary, ...summary],
              }
            : s,
        ),
      }),
    );
    setCart([]);
    flash(`أُضيفت الطلبات إلى الجلسة (${formatMoney(cartOrdersMinor)})`);
  }

  function handleCompleteBill() {
    if (!state.shift || state.shift.status !== 'open') {
      flash('افتح وردية أولاً قبل التحصيل.', true);
      setTab('shift');
      return;
    }

    const subtotalMinor = checkoutPreview.subtotalMinor;
    const discountMinor = checkoutPreview.discountMinor;
    if (subtotalMinor === 0) {
      flash('لا يوجد وقت أو أصناف للتحصيل.', true);
      return;
    }

    const authCheck = evaluateDiscountAuth({
      role: state.auth.role,
      subtotalMinor,
      discountMinor,
      reason: discountReason,
    });
    if (!authCheck.allowed) {
      flash(
        authCheck.code === 'reason_required'
          ? 'يجب كتابة سبب للخصم.'
          : 'الخصم يتجاوز حد الكاشير ويحتاج موافقة مدير.',
        true,
      );
      return;
    }

    const nowIso = new Date().toISOString();
    const billId = newId('bill');
    const payId = newId('pay');
    const billNumber = `MOB-${String(state.billCounter).padStart(5, '0')}`;
    const queue = OutboxQueue.fromSnapshot(state.outbox);

    if (selectedSession) {
      queue.enqueue(
        {
          opId: newId('op'),
          entity: 'session',
          entityId: selectedSession.id,
          operation: 'session.end',
          baseVersion: selectedSession.version,
          occurredAt: nowIso,
          payload: { endedAt: nowIso },
        },
        nowIso,
      );
    }

    queue.enqueue(
      {
        opId: newId('op'),
        entity: 'bill',
        entityId: billId,
        operation: 'bill.create',
        baseVersion: null,
        occurredAt: nowIso,
        payload: {
          billNumber,
          ...(selectedSession ? { sessionId: selectedSession.id } : {}),
          timeMinor: checkoutPreview.timeMinor,
          ordersMinor: checkoutPreview.ordersMinor,
          discountMinor: checkoutPreview.discountMinor,
          totalMinor: checkoutPreview.totalMinor,
        },
      },
      nowIso,
    );

    if (checkoutPreview.totalMinor > 0) {
      queue.enqueue(
        {
          opId: newId('op'),
          entity: 'payment',
          entityId: payId,
          operation: 'payment.record',
          baseVersion: null,
          occurredAt: nowIso,
          payload: {
            billId,
            shiftId: state.shift.id,
            method: tenderMethod,
            amountMinor: checkoutPreview.totalMinor,
          },
        },
        nowIso,
      );
    }

    const bill: BillItem = {
      id: billId,
      billNumber,
      sessionId: selectedSession?.id ?? null,
      timeMinor: checkoutPreview.timeMinor,
      ordersMinor: checkoutPreview.ordersMinor,
      discountMinor: checkoutPreview.discountMinor,
      totalMinor: checkoutPreview.totalMinor,
      method: tenderMethod,
      createdAt: nowIso,
    };

    setState((prev) => ({
      ...prev,
      sessions: selectedSession
        ? prev.sessions.map((s) =>
            s.id === selectedSession.id ? { ...s, status: 'ended', endedAt: nowIso } : s,
          )
        : prev.sessions,
      bills: [bill, ...prev.bills],
      billCounter: prev.billCounter + 1,
      shift: prev.shift
        ? {
            ...prev.shift,
            payments: [
              ...prev.shift.payments,
              { method: tenderMethod, amountMinor: checkoutPreview.totalMinor },
            ],
          }
        : null,
      outbox: queue.exportSnapshot(),
    }));

    setCart([]);
    setDiscountEgp('0');
    setDiscountReason('');
    setCheckoutSessionId(null);
    flash(`تم تحصيل الفاتورة ${billNumber}: ${formatMoney(checkoutPreview.totalMinor)}`);
  }

  function handleOpenShift() {
    const floatMinor = toMinor(Math.max(0, Number.parseFloat(openingFloatEgp) || 0));
    const shiftId = newId('shift');
    const nowIso = new Date().toISOString();
    mutateWithOutbox(
      {
        opId: newId('op'),
        entity: 'shift',
        entityId: shiftId,
        operation: 'shift.open',
        baseVersion: null,
        occurredAt: nowIso,
        payload: { cashierId: state.auth.userId, openingFloatMinor: floatMinor },
      },
      () => ({
        shift: {
          id: shiftId,
          cashierId: state.auth.userId,
          status: 'open',
          openingFloatMinor: floatMinor,
          openedAt: nowIso,
          closedAt: null,
          payments: [],
          expenses: [],
          version: 1,
        },
      }),
    );
    flash(`تم فتح الوردية بعهدة ${formatMoney(floatMinor)}`);
  }

  function handleAddExpense() {
    if (!state.shift || state.shift.status !== 'open') return;
    const amt = toMinor(Number.parseFloat(expenseEgp) || 0);
    if (amt <= 0 || !expenseDesc.trim()) {
      flash('أدخل مبلغاً ووصفاً للمصروف.', true);
      return;
    }
    const expId = newId('exp');
    const nowIso = new Date().toISOString();
    const desc = expenseDesc.trim();
    mutateWithOutbox(
      {
        opId: newId('op'),
        entity: 'expense',
        entityId: expId,
        operation: 'expense.create',
        baseVersion: null,
        occurredAt: nowIso,
        payload: { shiftId: state.shift.id, amountMinor: amt, description: desc },
      },
      (prev) => ({
        shift: prev.shift
          ? {
              ...prev.shift,
              expenses: [
                ...prev.shift.expenses,
                { id: expId, amountMinor: amt, description: desc, createdAt: nowIso },
              ],
            }
          : null,
      }),
    );
    setExpenseEgp('');
    setExpenseDesc('');
    flash(`تم تسجيل مصروف ${formatMoney(amt)}`);
  }

  function handleCloseShift() {
    if (!state.shift || state.shift.status !== 'open') return;
    const countedMinor = toMinor(Math.max(0, Number.parseFloat(countedCashEgp) || 0));
    const rec = reconcileShift({
      openingFloatMinor: state.shift.openingFloatMinor,
      payments: state.shift.payments,
      expenses: state.shift.expenses,
      countedCashMinor: countedMinor,
    });
    const authCheck = evaluateShiftCloseAuth({
      role: state.auth.role,
      varianceMinor: rec.varianceMinor,
      reason: closeNote,
    });
    if (!authCheck.allowed) {
      flash(
        authCheck.code === 'reason_required'
          ? `فرق الدرج ${formatMoney(rec.varianceMinor)} يتجاوز 20 ج.م — اكتب سبباً.`
          : 'فرق الدرج يتجاوز المسموح ويحتاج موافقة مدير.',
        true,
      );
      return;
    }

    const nowIso = new Date().toISOString();
    mutateWithOutbox(
      {
        opId: newId('op'),
        entity: 'shift',
        entityId: state.shift.id,
        operation: 'shift.close',
        baseVersion: state.shift.version,
        occurredAt: nowIso,
        payload: {
          countedCashMinor: rec.countedCashMinor,
          expectedCashMinor: rec.expectedCashMinor,
          ...(closeNote.trim() ? { note: closeNote.trim() } : {}),
        },
      },
      (prev) => ({
        shift: prev.shift
          ? {
              ...prev.shift,
              status: 'closed',
              closedAt: nowIso,
              countedCashMinor: rec.countedCashMinor,
              varianceMinor: rec.varianceMinor,
              note: closeNote.trim(),
              version: prev.shift.version + 1,
            }
          : null,
      }),
    );
    setCountedCashEgp('');
    setCloseNote('');
    flash(`أُغلقت الوردية — الفرق: ${formatMoney(rec.varianceMinor)}`);
  }

  async function handleRegisterAndConnect() {
    if (!regShopName.trim() || !regOwnerName.trim() || !regPhone.trim() || regPin.length < 4) {
      flash('أدخل اسم الصالة والاسم والموبايل وPIN من 4 أرقام على الأقل.', true);
      return;
    }
    setSyncing(true);
    try {
      const res = await api.registerShop(apiUrlInput, {
        shopName: regShopName.trim(),
        ownerName: regOwnerName.trim(),
        phone: regPhone.trim(),
        pin: regPin,
      });
      setState((prev) => ({
        ...prev,
        auth: {
          ...prev.auth,
          apiUrl: api.normalizeApiUrl(apiUrlInput),
          shopId: res.shop.id,
          shopName: res.shop.name,
          userId: res.owner.id,
          userName: res.owner.name,
          role: res.owner.role,
          token: res.token,
        },
        outbox: {
          ...prev.outbox,
          shopId: res.shop.id,
          entries: prev.outbox.entries.map((e) => ({
            ...e,
            mutation: { ...e.mutation, shopId: res.shop.id },
          })),
        },
      }));
      setLoginShopId(res.shop.id);
      flash(`تم ربط الصالة «${res.shop.name}» بالسيرفر بنجاح!`);
    } catch (err) {
      flash(`فشل الربط: ${err instanceof Error ? err.message : 'خطأ شبكة'}`, true);
    } finally {
      setSyncing(false);
    }
  }

  async function handleLogin() {
    if (!loginShopId.trim() || !regPhone.trim() || regPin.length < 4) {
      flash('أدخل معرف المحل والموبايل والـ PIN.', true);
      return;
    }
    setSyncing(true);
    try {
      const res = await api.loginUser(apiUrlInput, {
        shopId: loginShopId.trim(),
        phone: regPhone.trim(),
        pin: regPin,
        deviceId: state.auth.deviceId,
      });
      setState((prev) => ({
        ...prev,
        auth: {
          ...prev.auth,
          apiUrl: api.normalizeApiUrl(apiUrlInput),
          shopId: res.user.shopId,
          userId: res.user.id,
          userName: res.user.name,
          role: res.user.role,
          token: res.token,
        },
      }));
      flash(`تم تسجيل دخول ${res.user.name}`);
    } catch (err) {
      flash(`فشل الدخول: ${err instanceof Error ? err.message : 'خطأ'}`, true);
    } finally {
      setSyncing(false);
    }
  }

  async function handleSyncNow() {
    if (!state.auth.token) {
      flash('سجّل/اربط الصالة بالسيرفر أولاً من تبويب «المزامنة».', true);
      setTab('sync');
      return;
    }
    setSyncing(true);
    try {
      const queue = OutboxQueue.fromSnapshot(state.outbox);
      const batch = queue.peekBatch({ now: new Date() });
      let pushed = 0;

      if (batch) {
        const pushRes = await api.pushBatch(
          state.auth.apiUrl,
          state.auth.token,
          batch,
          newId('idem'),
        );
        queue.applyAcks(pushRes.acks, pushRes.serverAt);
        pushed = pushRes.acks.length;
      }

      const pullRes = await api.pullUpdates(
        state.auth.apiUrl,
        state.auth.token,
        state.auth.shopId,
        state.pullCursor,
      );

      setState((prev) => ({
        ...prev,
        outbox: queue.exportSnapshot(),
        pullCursor: pullRes.nextCursor ?? prev.pullCursor,
        lastSyncMessage: `تمت المزامنة: دفع ${pushed} عملية، سحب ${pullRes.changes.length} تغيير`,
      }));
      flash(`تمت المزامنة (دفع ${pushed} / سحب ${pullRes.changes.length})`);
    } catch (err) {
      flash(`تعذرت المزامنة (البيانات محفوظة محلياً): ${err instanceof Error ? err.message : 'خطأ'}`, true);
    } finally {
      setSyncing(false);
    }
  }

  const shiftSummary = useMemo(() => {
    if (!state.shift) return null;
    return calculateExpectedCash({
      openingFloatMinor: state.shift.openingFloatMinor,
      payments: state.shift.payments,
      expenses: state.shift.expenses,
    });
  }, [state.shift]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <strong>{state.auth.shopName}</strong>
          <span>
            {state.auth.userName} · {state.auth.token ? 'متصل بالسيرفر' : 'وضع محلي أوفلاين'}
          </span>
        </div>
        <button
          type="button"
          className={`sync-pill ${outboxHealth.status}`}
          onClick={handleSyncNow}
          disabled={syncing}
        >
          {syncing ? 'جارٍ...' : `مزامنة (${outboxHealth.pendingCount})`}
        </button>
      </header>

      <main className="content">
        {notice && <div className={`banner ${notice.error ? 'err' : ''}`}>{notice.text}</div>}

        <div className="kpi-row">
          <div className="kpi">
            <small>جلسات نشطة</small>
            <strong className="num">{activeSessions.length} / {state.devices.length}</strong>
          </div>
          <div className="kpi">
            <small>مبيعات اليوم</small>
            <strong className="num">{formatMoney(todaySalesMinor)}</strong>
          </div>
          <div className="kpi">
            <small>متوقع الدرج</small>
            <strong className="num">
              {shiftSummary ? formatMoney(shiftSummary.expectedCashMinor) : 'مغلقة'}
            </strong>
          </div>
        </div>

        {tab === 'hall' && (
          <>
            <div className="card">
              <div className="card-head">
                <strong>وضع فتح الجلسة</strong>
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => setShowAddDevice((v) => !v)}
                >
                  {showAddDevice ? 'إغلاق' : '+ جهاز جديد'}
                </button>
              </div>
              <div className="btn-row">
                <button
                  type="button"
                  className={`btn small ${sessionMode === 'open' ? 'primary' : ''}`}
                  onClick={() => setSessionMode('open')}
                >
                  وقت مفتوح
                </button>
                <button
                  type="button"
                  className={`btn small ${sessionMode === 'package' ? 'primary' : ''}`}
                  onClick={() => setSessionMode('package')}
                >
                  باقة محددة
                </button>
              </div>
              {sessionMode === 'package' && (
                <div className="grid-2">
                  <div className="field">
                    <label>المدة (دقيقة)</label>
                    <input value={pkgMinutes} onChange={(e) => setPkgMinutes(e.target.value)} type="number" />
                  </div>
                  <div className="field">
                    <label>سعر الباقة (ج.م)</label>
                    <input value={pkgPrice} onChange={(e) => setPkgPrice(e.target.value)} type="number" />
                  </div>
                </div>
              )}
              {showAddDevice && (
                <div className="card" style={{ padding: 10 }}>
                  <div className="grid-2">
                    <div className="field">
                      <label>اسم الجهاز</label>
                      <input value={devName} onChange={(e) => setDevName(e.target.value)} placeholder="PS5 — 3" />
                    </div>
                    <div className="field">
                      <label>النوع</label>
                      <select value={devKind} onChange={(e) => setDevKind(e.target.value as DeviceKind)}>
                        <option value="ps5">PS5</option>
                        <option value="ps4">PS4</option>
                        <option value="pc">PC</option>
                        <option value="vr">VR</option>
                        <option value="billiards">بلياردو</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>الساعة (ج.م)</label>
                      <input value={devRate} onChange={(e) => setDevRate(e.target.value)} type="number" />
                    </div>
                    <div className="field">
                      <label>المنطقة</label>
                      <input value={devZone} onChange={(e) => setDevZone(e.target.value)} />
                    </div>
                  </div>
                  <button type="button" className="btn primary" onClick={handleAddDevice}>
                    حفظ الجهاز
                  </button>
                </div>
              )}
            </div>

            {state.devices.map((device) => {
              const session = activeSessions.find((s) => s.deviceId === device.id);
              const charge = session ? computeSessionLiveCharge(session, nowMs) : null;
              return (
                <div key={device.id} className="card">
                  <div className="card-head">
                    <div>
                      <strong>{device.name}</strong>
                      <div className="muted">
                        {device.zone} · <span className="num">{formatMoney(device.ratePerHourMinor)}/س</span>
                      </div>
                    </div>
                    {device.inMaintenance ? (
                      <span className="badge maint">صيانة</span>
                    ) : session ? (
                      <span className={`badge ${session.status}`}>
                        {session.status === 'active' ? 'شغال' : 'متوقف مؤقتاً'}
                      </span>
                    ) : (
                      <span className="badge">متاح</span>
                    )}
                  </div>

                  {session && charge ? (
                    <>
                      <div className="row-between">
                        <span>الوقت: <strong className="num">{formatDuration(charge.elapsedMinutes)}</strong></span>
                        <span>الحساب: <strong className="num">{formatMoney(charge.timeMinor + session.ordersMinor)}</strong></span>
                      </div>
                      {session.ordersSummary.length > 0 && (
                        <div className="muted">كافيه: {session.ordersSummary.join('، ')}</div>
                      )}
                      <div className="btn-row">
                        <button type="button" className="btn small" onClick={() => togglePauseSession(session)}>
                          {session.status === 'active' ? 'إيقاف مؤقت' : 'استئناف'}
                        </button>
                        <button type="button" className="btn small" onClick={() => openCheckout(session.id)}>
                          + كافيه
                        </button>
                        <button type="button" className="btn small primary" onClick={() => openCheckout(session.id)}>
                          تحصيل وإنهاء
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn small primary"
                        disabled={device.inMaintenance}
                        onClick={() => startSession(device)}
                      >
                        بدء جلسة
                      </button>
                      <button type="button" className="btn small" onClick={() => toggleMaintenance(device)}>
                        {device.inMaintenance ? 'إنهاء الصيانة' : 'صيانة'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}

        {tab === 'cafe' && (
          <>
            <div className="card">
              <div className="field">
                <label>ربط الطلب/الفاتورة بـ</label>
                <select
                  value={checkoutSessionId ?? ''}
                  onChange={(e) => setCheckoutSessionId(e.target.value || null)}
                >
                  <option value="">تيك أواي (بدون جلسة)</option>
                  {activeSessions.map((s) => {
                    const d = state.devices.find((x) => x.id === s.deviceId);
                    return (
                      <option key={s.id} value={s.id}>
                        {d?.name ?? s.deviceId}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="menu-grid">
                {state.menu.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="menu-btn"
                    onClick={() => addToCart(item.id)}
                  >
                    <strong>{item.name}</strong>
                    <small className="num">{formatMoney(item.priceMinor)}</small>
                  </button>
                ))}
              </div>

              {cart.length > 0 && (
                <div className="card" style={{ padding: 10 }}>
                  {cart.map((line) => (
                    <div key={line.itemId} className="row-between">
                      <span>{line.name} × {line.qty}</span>
                      <span className="num">{formatMoney(line.priceMinor * line.qty)}</span>
                    </div>
                  ))}
                  <div className="btn-row">
                    {selectedSession && (
                      <button type="button" className="btn small" onClick={handleAttachOrdersToSession}>
                        إضافة على حساب الجلسة
                      </button>
                    )}
                    <button type="button" className="btn small danger" onClick={() => setCart([])}>
                      تفريغ السلة
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="card">
              <strong>ملخص الفاتورة والتحصيل</strong>
              <div className="row-between"><span>الوقت</span><span className="num">{formatMoney(checkoutPreview.timeMinor)}</span></div>
              <div className="row-between"><span>الكافيه</span><span className="num">{formatMoney(checkoutPreview.ordersMinor)}</span></div>
              <div className="grid-2">
                <div className="field">
                  <label>خصم (ج.م)</label>
                  <input value={discountEgp} onChange={(e) => setDiscountEgp(e.target.value)} type="number" />
                </div>
                <div className="field">
                  <label>طريقة الدفع</label>
                  <select value={tenderMethod} onChange={(e) => setTenderMethod(e.target.value as TenderMethod)}>
                    {(['cash', 'instapay', 'wallet', 'card'] as TenderMethod[]).map((m) => (
                      <option key={m} value={m}>{TENDER_LABELS[m]}</option>
                    ))}
                  </select>
                </div>
              </div>
              {Number.parseFloat(discountEgp) > 0 && (
                <div className="field">
                  <label>سبب الخصم (إلزامي)</label>
                  <input value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder="مثال: عميل دائم" />
                </div>
              )}
              <div className="row-between">
                <strong>الإجمالي المستحق</strong>
                <strong className="num" style={{ color: 'var(--teal)', fontSize: 18 }}>
                  {formatMoney(checkoutPreview.totalMinor)}
                </strong>
              </div>
              <button type="button" className="btn primary" onClick={handleCompleteBill}>
                تأكيد الدفع وإصدار الفاتورة
              </button>
            </div>
          </>
        )}

        {tab === 'shift' && (
          <div className="card">
            {!state.shift || state.shift.status === 'closed' ? (
              <>
                <strong>فتح وردية جديدة</strong>
                <div className="field">
                  <label>العهدة الافتتاحية في الدرج (ج.م)</label>
                  <input value={openingFloatEgp} onChange={(e) => setOpeningFloatEgp(e.target.value)} type="number" />
                </div>
                <button type="button" className="btn primary" onClick={handleOpenShift}>
                  فتح الوردية
                </button>
                {state.shift?.status === 'closed' && (
                  <div className="muted">
                    آخر وردية أُغلقت بفرق: <span className="num">{formatMoney(state.shift.varianceMinor ?? 0)}</span>
                  </div>
                )}
              </>
            ) : (
              shiftSummary && (
                <>
                  <div className="card-head">
                    <strong>الوردية الحالية مفتوحة</strong>
                    <span className="badge active">مفتوحة</span>
                  </div>
                  <div className="row-between"><span>عهدة افتتاحية</span><span className="num">{formatMoney(shiftSummary.openingFloatMinor)}</span></div>
                  <div className="row-between"><span>مبيعات الكاش</span><span className="num">{formatMoney(shiftSummary.cashSalesMinor)}</span></div>
                  <div className="row-between"><span>إنستاباي / بطاقة / محفظة</span><span className="num">{formatMoney(shiftSummary.totalSalesMinor - shiftSummary.cashSalesMinor)}</span></div>
                  <div className="row-between"><span>المصروفات</span><span className="num">{formatMoney(shiftSummary.expensesMinor)}</span></div>
                  <div className="row-between">
                    <strong>المتوقع في الدرج</strong>
                    <strong className="num" style={{ color: 'var(--teal)' }}>{formatMoney(shiftSummary.expectedCashMinor)}</strong>
                  </div>

                  <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
                  <strong>تسجيل مصروف من الدرج</strong>
                  <div className="grid-2">
                    <div className="field">
                      <label>المبلغ (ج.م)</label>
                      <input value={expenseEgp} onChange={(e) => setExpenseEgp(e.target.value)} type="number" />
                    </div>
                    <div className="field">
                      <label>الوصف</label>
                      <input value={expenseDesc} onChange={(e) => setExpenseDesc(e.target.value)} placeholder="ثلج / نظافة" />
                    </div>
                  </div>
                  <button type="button" className="btn" onClick={handleAddExpense}>
                    إضافة مصروف
                  </button>

                  <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
                  <strong>إغلاق وجرد الوردية</strong>
                  <div className="field">
                    <label>النقدية المعدودة فعلياً (ج.م)</label>
                    <input value={countedCashEgp} onChange={(e) => setCountedCashEgp(e.target.value)} type="number" />
                  </div>
                  <div className="field">
                    <label>ملاحظة / سبب الفرق</label>
                    <input value={closeNote} onChange={(e) => setCloseNote(e.target.value)} placeholder="اختياري ما لم يتجاوز الفرق 20 ج.م" />
                  </div>
                  <button type="button" className="btn danger" onClick={handleCloseShift}>
                    إغلاق الوردية
                  </button>
                </>
              )
            )}
          </div>
        )}

        {tab === 'sync' && (
          <>
            <div className="card">
              <strong>حالة الأوفلاين والمزامنة</strong>
              <div className="row-between"><span>عمليات بانتظار الرفع</span><strong className="num">{outboxHealth.pendingCount}</strong></div>
              <div className="row-between"><span>عمليات متزامنة</span><strong className="num">{outboxHealth.ackedCount}</strong></div>
              <div className="row-between"><span>تعارضات تحتاج مراجعة</span><strong className="num">{outboxHealth.conflictCount}</strong></div>
              {state.lastSyncMessage && <div className="muted">{state.lastSyncMessage}</div>}
              <button type="button" className="btn primary" onClick={handleSyncNow} disabled={syncing}>
                {syncing ? 'جارٍ الاتصال...' : 'مزامنة الآن مع السيرفر'}
              </button>
            </div>

            <div className="card">
              <strong>ربط الخادم (apps/api)</strong>
              <div className="field">
                <label>رابط السيرفر (للمحاكي 10.0.2.2:8080 أو IP الجهاز على الواي فاي)</label>
                <input value={apiUrlInput} onChange={(e) => setApiUrlInput(e.target.value)} dir="ltr" />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>اسم الصالة (للتسجيل)</label>
                  <input value={regShopName} onChange={(e) => setRegShopName(e.target.value)} placeholder="أرينا المعادي" />
                </div>
                <div className="field">
                  <label>اسم المالك</label>
                  <input value={regOwnerName} onChange={(e) => setRegOwnerName(e.target.value)} placeholder="أحمد" />
                </div>
                <div className="field">
                  <label>رقم الموبايل</label>
                  <input value={regPhone} onChange={(e) => setRegPhone(e.target.value)} dir="ltr" placeholder="01000000001" />
                </div>
                <div className="field">
                  <label>PIN (4+ أرقام)</label>
                  <input value={regPin} onChange={(e) => setRegPin(e.target.value)} type="password" dir="ltr" />
                </div>
              </div>
              <button type="button" className="btn primary" onClick={handleRegisterAndConnect} disabled={syncing}>
                تسجيل صالة جديدة والربط
              </button>
              <div className="field">
                <label>أو دخول لمحل قائم (Shop ID)</label>
                <input value={loginShopId} onChange={(e) => setLoginShopId(e.target.value)} dir="ltr" />
              </div>
              <button type="button" className="btn" onClick={handleLogin} disabled={syncing}>
                تسجيل دخول لمحل قائم
              </button>
            </div>
          </>
        )}
      </main>

      <nav className="tabbar">
        <button type="button" className={`tab ${tab === 'hall' ? 'active' : ''}`} onClick={() => setTab('hall')}>
          الصالة
        </button>
        <button type="button" className={`tab ${tab === 'cafe' ? 'active' : ''}`} onClick={() => setTab('cafe')}>
          الكافيه
        </button>
        <button type="button" className={`tab ${tab === 'shift' ? 'active' : ''}`} onClick={() => setTab('shift')}>
          الوردية
        </button>
        <button type="button" className={`tab ${tab === 'sync' ? 'active' : ''}`} onClick={() => setTab('sync')}>
          المزامنة
        </button>
      </nav>
    </div>
  );
}
