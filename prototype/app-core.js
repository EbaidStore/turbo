/* نواة التطبيق — حالة، تنقل، أدوات مالية ووقت */
(function () {
  const Seed = window.Seed;
  const App = {
    state: null,
    route: 'home',
    screens: {},
    ui: {},
    sheets: {},
    filter: 'all',
    cafeTab: 'menu',
    cafeCat: 'الكل',
    orderFilter: 'open',
    reportPeriod: 'today',
    cart: { target: '', items: {} },
    _confirmCb: null
  };
  window.App = App;

  /* ===== helpers ===== */
  App.$ = function (sel) { return document.querySelector(sel); };
  App.esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  App.pad = function (n) { return n < 10 ? '0' + n : String(n); };
  App.num = function (n) { return Math.round(Number(n) || 0).toLocaleString('en-US'); };
  App.money = function (n) { return App.num(n) + ' ج.م'; };
  App.clamp = function (n, a, b) { return Math.max(a, Math.min(b, n)); };
  App.uid = function (prefix) { return (prefix || 'id') + '-' + Date.now().toString(36) + Math.floor(Math.random() * 900 + 100); };

  App.timeHM = function (value) {
    const d = value instanceof Date ? value : new Date(value);
    let h = d.getHours();
    const am = h < 12 ? 'ص' : 'م';
    h = h % 12 || 12;
    return h + ':' + App.pad(d.getMinutes()) + ' ' + am;
  };
  App.dateTime = function (value) {
    const d = value instanceof Date ? value : new Date(value);
    return App.timeHM(d) + ' · ' + d.getDate() + '/' + (d.getMonth() + 1);
  };
  App.dayKey = function (value) {
    const d = value instanceof Date ? value : new Date(value);
    return d.getFullYear() + '-' + App.pad(d.getMonth() + 1) + '-' + App.pad(d.getDate());
  };
  App.startOfDay = function (offsetDays) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    return d;
  };
  App.weekdayShort = function (value) {
    const names = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
    return names[new Date(value).getDay()];
  };
  App.clock = function (ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return (h > 0 ? App.pad(h) + ':' : '') + App.pad(m) + ':' + App.pad(s);
  };
  App.dur = function (minutes) {
    const m = Math.max(0, Math.round(minutes));
    const h = Math.floor(m / 60);
    return h > 0 ? h + 'س ' + App.pad(m % 60) + 'د' : m + 'د';
  };
  App.ratio = function (a, b) { return b > 0 ? App.clamp((a / b) * 100, 0, 100) : 0; };
  App.icon = function (name, cls) {
    return '<svg class="ic ' + (cls || '') + '"><use href="#' + name + '"/></svg>';
  };

  /* ===== persistence ===== */
  App.load = function () {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(Seed.KEY) || 'null'); } catch (e) { data = null; }
    if (!data || data.version !== Seed.VERSION) data = Seed.build();
    App.state = data;
    App.save();
  };
  App.save = function () {
    try { localStorage.setItem(Seed.KEY, JSON.stringify(App.state)); } catch (e) { /* private mode */ }
  };
  App.reset = function () {
    App.state = Seed.build();
    App.cart = { target: '', items: {} };
    App.filter = 'all';
    App.cafeTab = 'menu';
    App.cafeCat = 'الكل';
    App.reportPeriod = 'today';
    App.save();
    App.navigate('home');
    App.toast('تمت إعادة ضبط البيانات التجريبية');
  };

  /* ===== domain ===== */
  App.device = function (id) { return App.state.devices.find(function (d) { return d.id === id; }) || null; };
  App.sessionFor = function (deviceId) { return App.state.sessions.find(function (s) { return s.deviceId === deviceId; }) || null; };
  App.session = function (id) { return App.state.sessions.find(function (s) { return s.id === id; }) || null; };
  App.deviceStatus = function (d) {
    if (App.sessionFor(d.id)) return 'busy';
    if (d.status === 'maintenance') return 'maintenance';
    if (d.status === 'reserved') return 'reserved';
    return 'free';
  };
  App.elapsedMs = function (s) {
    const end = s.pausedAt ? new Date(s.pausedAt).getTime() : Date.now();
    return Math.max(0, end - new Date(s.startedAt).getTime() - (s.pausedMs || 0));
  };
  App.elapsedMin = function (s) { return App.elapsedMs(s) / 60000; };
  App.sessionCost = function (s) {
    const mins = App.elapsedMin(s);
    if (s.mode === 'package') {
      let cost = (s.packagePrice || 0) + (s.extraPrice || 0);
      if (mins > s.plannedMin) cost += Math.ceil((mins - s.plannedMin) * s.rate / 60);
      return Math.round(cost);
    }
    return Math.round(mins * s.rate / 60);
  };
  App.sessionRemaining = function (s) {
    if (s.mode !== 'package') return null;
    return s.plannedMin - App.elapsedMin(s);
  };
  App.activeSessions = function () { return App.state.sessions.slice(); };
  App.deviceCounts = function () {
    const out = { free: 0, busy: 0, maintenance: 0, reserved: 0, total: App.state.devices.length };
    App.state.devices.forEach(function (d) { out[App.deviceStatus(d)] = (out[App.deviceStatus(d)] || 0) + 1; });
    return out;
  };
  App.ordersForDevice = function (deviceId) {
    return App.state.orders.filter(function (o) {
      return o.deviceId === deviceId && o.status !== 'paid' && o.status !== 'cancelled';
    });
  };
  App.ordersTotalForDevice = function (deviceId) {
    return App.ordersForDevice(deviceId).reduce(function (a, o) { return a + o.total; }, 0);
  };
  App.openOrders = function () {
    return App.state.orders.filter(function (o) { return o.status === 'new' || o.status === 'delivered'; });
  };
  App.order = function (id) { return App.state.orders.find(function (o) { return o.id === id; }) || null; };
  App.customer = function (id) { return App.state.customers.find(function (c) { return c.id === id; }) || null; };
  App.debtTotal = function () {
    return App.state.customers.reduce(function (a, c) { return a + (c.balance || 0); }, 0);
  };
  App.todayInvoices = function () {
    const start = App.startOfDay().getTime();
    return App.state.invoices.filter(function (i) { return new Date(i.at).getTime() >= start; });
  };
  App.todayRevenue = function () {
    return App.todayInvoices().reduce(function (a, i) { return a + i.total; }, 0);
  };
  App.shiftInvoices = function () {
    if (!App.state.shift) return [];
    const start = new Date(App.state.shift.openedAt).getTime();
    return App.state.invoices.filter(function (i) { return new Date(i.at).getTime() >= start; });
  };
  App.shiftTotals = function () {
    const shift = App.state.shift;
    const totals = { cash: 0, card: 0, wallet: 0, debt: 0, sales: 0, expenses: 0, in: 0, out: 0, expected: 0 };
    if (!shift) return totals;
    App.shiftInvoices().forEach(function (i) {
      totals[i.method] = (totals[i.method] || 0) + i.total;
      totals.sales += i.total;
    });
    shift.expenses.forEach(function (x) { totals.expenses += x.amount; });
    shift.movements.forEach(function (m) {
      if (m.type === 'in') totals.in += m.amount;
      else totals.out += m.amount;
    });
    totals.expected = shift.float + totals.cash + totals.in - totals.out - totals.expenses;
    return totals;
  };
  App.addInvoice = function (data) {
    const inv = {
      id: 'INV-' + App.state.nextInvoice++,
      kind: data.kind || 'session',
      method: data.method || 'cash',
      total: Math.round(data.total || 0),
      at: new Date().toISOString(),
      deviceId: data.deviceId || null,
      minutes: Math.round(data.minutes || 0),
      customer: data.customer || '',
      customerId: data.customerId || null,
      items: data.items || [],
      discount: Math.round(data.discount || 0)
    };
    App.state.invoices.push(inv);
    return inv;
  };

  /* ===== alerts ===== */
  App.alerts = function () {
    const out = [];
    if (!App.state.shift) {
      out.push({ icon: 'i-wallet', tone: 'amber', title: 'الوردية مقفولة', text: 'افتح وردية قبل تسجيل أي حركة', action: 'go', route: 'shift', label: 'فتح' });
    }
    App.state.devices.forEach(function (d) {
      if (d.status === 'maintenance') {
        out.push({ icon: 'i-wrench', tone: 'red', title: d.name + ' في الصيانة', text: d.note || 'جهاز متوقف عن العمل', action: 'openDevice', device: d.id, label: 'عرض' });
      }
    });
    App.state.sessions.forEach(function (s) {
      const d = App.device(s.deviceId);
      if (!d) return;
      const mins = App.elapsedMin(s);
      if (s.mode === 'package' && mins > s.plannedMin) {
        out.push({ icon: 'i-clock', tone: 'red', title: 'تجاوز الباقة — ' + d.name, text: 'متأخر ' + App.dur(mins - s.plannedMin) + ' ويُحسب بالدقيقة', action: 'openSession', session: s.id, label: 'تحصيل' });
      } else if (s.mode === 'open' && mins > (App.state.settings.longSessionHours || 4) * 60) {
        out.push({ icon: 'i-clock', tone: 'amber', title: 'جلسة طويلة — ' + d.name, text: 'مفتوحة منذ ' + App.dur(mins) + ' بدون إغلاق', action: 'openSession', session: s.id, label: 'مراجعة' });
      }
    });
    const low = Seed.MENU.filter(function (m) { return m.stock <= (App.state.settings.lowStock || 5); });
    if (low.length) {
      out.push({ icon: 'i-box', tone: 'amber', title: low.length + ' أصناف قاربت على النفاد', text: low.slice(0, 3).map(function (m) { return m.name; }).join('، '), action: 'go', route: 'cafe', label: 'الكافيه' });
    }
    if (App.debtTotal() > 0) {
      out.push({ icon: 'i-users', tone: 'violet', title: 'ديون مستحقة', text: App.money(App.debtTotal()) + ' على العملاء', action: 'go', route: 'customers', label: 'تحصيل' });
    }
    return out;
  };

  /* ===== cart ===== */
  App.cartLines = function () {
    return Object.keys(App.cart.items).map(function (id) {
      const item = Seed.MENU.find(function (m) { return m.id === id; });
      return item ? { item: item, qty: App.cart.items[id] } : null;
    }).filter(Boolean);
  };
  App.cartCount = function () {
    return Object.keys(App.cart.items).reduce(function (a, k) { return a + App.cart.items[k]; }, 0);
  };
  App.cartTotal = function () {
    return App.cartLines().reduce(function (a, l) { return a + l.item.price * l.qty; }, 0);
  };

  /* ===== render shell ===== */
  App.meta = function () {
    const s = App.state;
    const c = App.deviceCounts();
    if (App.route === 'home') {
      return { title: s.shop.name, sub: s.shop.branch + ' · ' + (s.shift ? 'وردية مفتوحة' : 'الوردية مقفولة') };
    }
    if (App.route === 'devices') {
      return { title: 'الأجهزة', sub: c.total + ' جهاز · ' + c.busy + ' مشغول · ' + c.free + ' متاح' };
    }
    if (App.route === 'cafe') {
      return { title: 'الكافيه', sub: App.openOrders().length + ' طلب مفتوح · ' + App.cartCount() + ' في السلة' };
    }
    if (App.route === 'shift') {
      if (!s.shift) return { title: 'الوردية', sub: 'مقفولة — ابدأ وردية جديدة' };
      return { title: 'الوردية', sub: 'مفتوحة ' + App.dur((Date.now() - new Date(s.shift.openedAt).getTime()) / 60000) + ' · ' + s.shift.openedBy };
    }
    if (App.route === 'reports') return { title: 'التقارير', sub: 'أداء الصالة · ' + (App.reportPeriod === 'today' ? 'اليوم' : App.reportPeriod === 'week' ? 'آخر 7 أيام' : 'آخر 30 يوم') };
    if (App.route === 'customers') return { title: 'العملاء والديون', sub: 'أرصدة معلّقة وتحصيل', back: true };
    return { title: s.shop.name, sub: s.shop.branch };
  };

  App.render = function () {
    const meta = App.meta();
    const alerts = App.alerts();
    const appbar = App.$('#appbar');
    if (appbar) {
      const lead = meta.back
        ? '<button class="icon-btn" data-action="go" data-route="home" aria-label="رجوع">' + App.icon('i-back') + '</button>'
        : '<div class="avatar">' + App.esc(App.state.shop.name.slice(0, 1)) + '</div>';
      appbar.innerHTML =
        lead +
        '<div class="appbar-title"><h1>' + App.esc(meta.title) + '</h1><p>' + App.esc(meta.sub) + '</p></div>' +
        '<div class="header-actions">' +
          '<button class="icon-btn bell" data-action="openAlerts" aria-label="التنبيهات">' + App.icon('i-bell') + (alerts.length ? '<span class="dot-badge"></span>' : '') + '</button>' +
          '<button class="icon-btn" data-action="openSettings" aria-label="الإعدادات">' + App.icon('i-settings') + '</button>' +
        '</div>';
    }

    const view = App.$('#view');
    try {
      view.innerHTML = App.screens[App.route] ? App.screens[App.route]() : App.screens.home();
    } catch (err) {
      console.error('render error', err);
      view.innerHTML = '<div class="empty"><div class="ei">' + App.icon('i-alert') + '</div><h3>حصل خطأ في العرض</h3><p>' + App.esc(err.message) + '</p><button class="btn btn-primary" data-action="go" data-route="home">رجوع للرئيسية</button></div>';
    }

    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.route === App.route);
    });
    App.renderCartbar();
    App.updateClock();
    view.scrollTop = 0;
  };

  App.navigate = function (route) {
    if (!App.screens[route]) route = 'home';
    App.route = route;
    App.closeSheet();
    App.closeModal();
    App.render();
  };

  App.renderCartbar = function () {
    const host = App.$('#cartbar');
    if (!host) return;
    if (App.route !== 'cafe' || !App.cartCount()) { host.innerHTML = ''; return; }
    host.innerHTML =
      '<div class="cartbar">' +
        '<div class="ci">' + App.icon('i-cup') + '<b>' + App.cartCount() + '</b></div>' +
        '<div class="ct"><b>' + App.cartLines().length + ' أصناف · ' + App.money(App.cartTotal()) + '</b><span>' + (App.cart.target ? 'على ' + App.esc(App.cartTargetLabel()) : 'اختر الجهاز أو الاستلام') + '</span></div>' +
        '<button class="btn btn-primary btn-sm" data-action="openCart">السلة' + App.icon('i-chevron-left') + '</button>' +
      '</div>';
  };
  App.cartTargetLabel = function () {
    if (!App.cart.target) return '';
    if (App.cart.target === 'takeaway') return 'تيك أواي';
    if (App.cart.target === 'table') return 'طاولة';
    const d = App.device(App.cart.target);
    return d ? d.name : '';
  };

  App.updateClock = function () {
    const el = App.$('#statusTime');
    if (!el) return;
    const d = new Date();
    el.textContent = App.pad(d.getHours()) + ':' + App.pad(d.getMinutes());
  };

  /* ===== sheet / modal / toast ===== */
  App.openSheet = function (opts) {
    App.$('#sheetTitle').textContent = opts.title || '';
    App.$('#sheetSub').textContent = opts.sub || '';
    App.$('#sheetBody').innerHTML = opts.body || '';
    const foot = App.$('#sheetFoot');
    if (opts.foot) { foot.hidden = false; foot.innerHTML = opts.foot; }
    else { foot.hidden = true; foot.innerHTML = ''; }
    App.$('#sheetLayer').hidden = false;
    App.$('#sheetBody').scrollTop = 0;
  };
  App.closeSheet = function () {
    const layer = App.$('#sheetLayer');
    if (layer) layer.hidden = true;
  };
  App.openModal = function (html) {
    const layer = App.$('#modalLayer');
    layer.innerHTML = '<div class="sheet-backdrop" data-action="closeModal"></div>' + html;
    layer.hidden = false;
  };
  App.closeModal = function () {
    const layer = App.$('#modalLayer');
    if (layer) { layer.hidden = true; layer.innerHTML = ''; }
    App._confirmCb = null;
  };
  App.confirm = function (opts) {
    App._confirmCb = opts.onConfirm || null;
    App.openModal(
      '<div class="modal" role="dialog" aria-modal="true">' +
        '<h3>' + App.esc(opts.title || 'تأكيد') + '</h3>' +
        '<p>' + App.esc(opts.message || '') + '</p>' +
        '<div class="m-actions">' +
          '<button class="btn btn-ghost" data-action="closeModal">إلغاء</button>' +
          '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-action="confirmOk">' + App.esc(opts.confirm || 'تأكيد') + '</button>' +
        '</div>' +
      '</div>'
    );
  };
  App.toast = function (msg, type) {
    const wrap = App.$('#toasts');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' error' : '');
    el.style.transition = 'opacity .2s, transform .2s';
    el.innerHTML = App.icon(type === 'error' ? 'i-alert' : 'i-check') + '<span>' + App.esc(msg) + '</span>';
    wrap.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateY(5px)';
      setTimeout(function () { el.remove(); }, 220);
    }, 2600);
  };

  /* ===== live tick + calculated fields ===== */
  App.tick = function () {
    App.updateClock();
    document.querySelectorAll('[data-timer]').forEach(function (el) {
      const s = App.session(el.dataset.timer);
      if (!s) return;
      el.textContent = App.clock(App.elapsedMs(s));
    });
    document.querySelectorAll('[data-cost]').forEach(function (el) {
      const s = App.session(el.dataset.cost);
      if (!s) return;
      el.textContent = App.money(App.sessionCost(s));
    });
    document.querySelectorAll('[data-remaining]').forEach(function (el) {
      const s = App.session(el.dataset.remaining);
      if (!s) return;
      const rem = App.sessionRemaining(s);
      el.textContent = rem == null ? 'مفتوح' : (rem >= 0 ? 'متبقي ' + App.dur(rem) : 'متأخر ' + App.dur(-rem));
    });
  };

  App.calc = function (name, el) {
    if (name === 'invoice') {
      const s = App.session(el.dataset.session);
      if (!s) return;
      const discount = Number(el.value) || 0;
      const base = App.sessionCost(s) + App.ordersTotalForDevice(s.deviceId);
      const total = Math.max(0, base - discount);
      const t = document.getElementById('invTotal');
      const d = document.getElementById('invDiscount');
      if (t) t.textContent = App.money(total);
      if (d) d.textContent = discount ? '- ' + App.money(discount) : '0 ج.م';
    }
    if (name === 'variance') {
      const expected = Number(el.dataset.expected) || 0;
      const counted = Number(el.value) || 0;
      const diff = counted - expected;
      const out = document.getElementById('varianceVal');
      if (out) {
        out.textContent = (diff === 0 ? 'مطابق' : (diff > 0 ? '+' : '') + App.money(diff));
        out.className = 'v ' + (diff === 0 ? '' : diff > 0 ? 'plus' : 'minus');
      }
    }
  };

  /* ===== global events ===== */
  document.addEventListener('click', function (e) {
    const tab = e.target.closest('.tab[data-route]');
    if (tab) { App.navigate(tab.dataset.route); return; }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = App.actions[el.dataset.action];
    if (fn) { e.preventDefault(); fn(el.dataset, el); }
  });

  document.addEventListener('submit', function (e) {
    const form = e.target.closest('form[data-action]');
    if (!form) return;
    e.preventDefault();
    const fn = App.actions[form.dataset.action];
    if (!fn) return;
    const data = {};
    new FormData(form).forEach(function (v, k) { data[k] = v; });
    fn(data, form);
  });

  document.addEventListener('input', function (e) {
    const el = e.target.closest('[data-calc]');
    if (el) App.calc(el.dataset.calc, el);
  });

  /* ===== init ===== */
  App.init = function () {
    App.load();
    App.render();
    App.tick();
    setInterval(App.tick, 1000);
  };
  if (document.readyState === 'complete') setTimeout(App.init, 0);
  else document.addEventListener('DOMContentLoaded', App.init);
})();
