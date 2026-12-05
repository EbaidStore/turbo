/* شاشات التطبيق الرئيسية */
(function () {
  const App = window.App;
  const Seed = window.Seed;
  if (!App) return;

  const METHOD_META = {
    cash: { label: 'نقدي', icon: 'i-cash', color: '#2dd4bf' },
    card: { label: 'فيزا', icon: 'i-card', color: '#60a5fa' },
    wallet: { label: 'محفظة', icon: 'i-phone', color: '#a78bfa' },
    debt: { label: 'آجل', icon: 'i-users', color: '#fbbf24' }
  };
  App.METHOD_META = METHOD_META;

  const STATUS_META = {
    free: { label: 'متاح', icon: 'i-gamepad' },
    busy: { label: 'مشغول', icon: 'i-play' },
    maintenance: { label: 'صيانة', icon: 'i-wrench' },
    reserved: { label: 'محجوز', icon: 'i-clock' }
  };

  App.typeLabel = function (key) {
    return Seed.TYPES[key] ? Seed.TYPES[key].label : key;
  };
  App.methodLabel = function (key) {
    return METHOD_META[key] ? METHOD_META[key].label : key;
  };
  App.orderStatus = function (status) {
    return {
      new: { label: 'جديد', cls: 'blue' },
      delivered: { label: 'تم التسليم', cls: 'busy' },
      paid: { label: 'مدفوع', cls: 'free' },
      cancelled: { label: 'ملغي', cls: 'muted' }
    }[status] || { label: status, cls: 'muted' };
  };

  /* ===== home ===== */
  App.screens.home = function () {
    const st = App.state;
    const counts = App.deviceCounts();
    const sessions = App.activeSessions().sort(function (a, b) { return new Date(a.startedAt) - new Date(b.startedAt); });
    const today = App.todayInvoices();
    const revenue = today.reduce(function (a, i) { return a + i.total; }, 0);
    const avgInvoice = today.length ? revenue / today.length : 0;
    const sessionInv = today.filter(function (i) { return i.kind === 'session' && i.minutes > 0; });
    const avgMin = sessionInv.length ? sessionInv.reduce(function (a, i) { return a + i.minutes; }, 0) / sessionInv.length : 0;
    const util = Math.round(counts.busy / Math.max(1, counts.total - counts.maintenance) * 100);
    const alerts = App.alerts();
    const recent = today.slice().sort(function (a, b) { return new Date(b.at) - new Date(a.at); }).slice(0, 3);
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'صباح الخير' : hour < 18 ? 'مساء الخير' : 'مساء الخير';
    const shiftOpen = !!st.shift;

    return '' +
      '<div class="hero">' +
        '<div class="hero-top">' +
          '<div><div class="hello">' + hello + '، ' + App.esc(st.shop.owner) + ' 👋</div><h2>إيراد اليوم</h2></div>' +
          '<span class="badge ' + (shiftOpen ? 'free' : 'maintenance') + '"><i class="dot"></i>' + (shiftOpen ? 'وردية مفتوحة' : 'الوردية مقفولة') + '</span>' +
        '</div>' +
        '<div class="amount"><span class="num">' + App.num(revenue) + '</span><small>ج.م</small></div>' +
        '<div class="hint">' + today.length + ' فاتورة · متوسط الفاتورة ' + App.money(avgInvoice) + '</div>' +
        '<div class="hero-foot">' +
          '<span class="stat-chip"><i class="dot" style="background:var(--amber)"></i><b>' + sessions.length + '</b> جلسة نشطة</span>' +
          '<span class="stat-chip"><i class="dot" style="background:var(--green)"></i><b>' + counts.free + '</b> جهاز متاح</span>' +
          '<span class="stat-chip"><b>' + util + '%</b> إشغال</span>' +
        '</div>' +
      '</div>' +

      '<div class="quick-grid">' +
        '<button class="quick" data-action="openSessionPicker"><span class="qi">' + App.icon('i-plus') + '</span>فتح جلسة</button>' +
        '<button class="quick" data-action="go" data-route="cafe"><span class="qi amber">' + App.icon('i-cup') + '</span>طلب كافيه</button>' +
        '<button class="quick" data-action="openExpense"><span class="qi blue">' + App.icon('i-receipt') + '</span>مصروف</button>' +
        '<button class="quick" data-action="go" data-route="customers"><span class="qi violet">' + App.icon('i-users') + '</span>العملاء</button>' +
      '</div>' +

      (alerts.length ?
        '<div class="alert-strip">' + App.icon('i-alert') +
          '<div><b>' + alerts.length + ' تنبيهات</b> — ' + App.esc(alerts[0].title) + '</div>' +
          '<button data-action="openAlerts">عرض</button>' +
        '</div>' : '') +

      '<div class="sec">' +
        '<div class="sec-head"><div class="sec-title">الجلسات النشطة <span class="count">' + sessions.length + '</span></div>' +
          '<button class="sec-link" data-action="go" data-route="devices">كل الأجهزة ' + App.icon('i-chevron-left') + '</button></div>' +
        (sessions.length ? sessions.map(function (s) { return App.ui.sessionRow(s); }).join('') :
          '<div class="card center"><div class="muted tiny">مفيش جلسات شغالة دلوقتي — اضغط جهاز متاح وافتح جلسة.</div></div>') +
      '</div>' +

      '<div class="sec">' +
        '<div class="sec-head"><div class="sec-title">أجهزة الصالة</div>' +
          '<button class="sec-link" data-action="go" data-route="devices">إدارة ' + App.icon('i-chevron-left') + '</button></div>' +
        '<div class="card tight">' +
          '<div class="between"><span class="tiny muted">' + counts.busy + ' شغال من ' + (counts.total - counts.maintenance) + ' جهاز</span><span class="tiny" style="color:var(--teal);font-weight:800">' + util + '%</span></div>' +
          '<div class="util">' +
            '<i class="u-busy" style="width:' + (counts.busy / Math.max(1, counts.total) * 100) + '%"></i>' +
            '<i class="u-free" style="width:' + (counts.free / Math.max(1, counts.total) * 100) + '%"></i>' +
            '<i class="u-maint" style="width:' + (counts.maintenance / Math.max(1, counts.total) * 100) + '%"></i>' +
          '</div>' +
          '<div class="legend">' +
            '<span><i class="sq" style="background:var(--amber)"></i>مشغول ' + counts.busy + '</span>' +
            '<span><i class="sq" style="background:rgba(52,211,153,.6)"></i>متاح ' + counts.free + '</span>' +
            '<span><i class="sq" style="background:rgba(251,113,133,.65)"></i>صيانة ' + counts.maintenance + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="mini-stats" style="margin-top:8px">' +
          '<div class="mini">' + App.icon('i-clock') + '<div class="v">' + (avgMin ? App.dur(avgMin) : '—') + '</div><div class="l">متوسط الجلسة</div></div>' +
          '<div class="mini">' + App.icon('i-cup') + '<div class="v">' + App.openOrders().length + '</div><div class="l">طلبات مفتوحة</div></div>' +
          '<div class="mini">' + App.icon('i-users') + '<div class="v">' + App.num(App.debtTotal()) + '</div><div class="l">ديون ج.م</div></div>' +
        '</div>' +
      '</div>' +

      '<div class="sec">' +
        '<div class="sec-head"><div class="sec-title">آخر الفواتير</div>' +
          '<button class="sec-link" data-action="go" data-route="reports">التقرير ' + App.icon('i-chevron-left') + '</button></div>' +
        '<div class="card tight">' +
          (recent.length ? recent.map(function (i) {
            const m = METHOD_META[i.method] || METHOD_META.cash;
            return '<div class="line">' +
              '<span class="k">' + App.icon(m.icon) + '<span><b style="color:var(--text);font-weight:700">' + App.esc(i.id) + '</b><br><span class="tiny muted">' + App.timeHM(i.at) + ' · ' + (i.kind === 'cafe' ? 'كافيه' : 'جلسة') + '</span></span></span>' +
              '<span class="v">' + App.money(i.total) + '<br><span class="tiny muted" style="font-weight:600">' + m.label + '</span></span>' +
            '</div>';
          }).join('') : '<div class="empty" style="padding:18px"><div class="muted tiny">لا توجد فواتير اليوم بعد</div></div>') +
        '</div>' +
      '</div>';
  };

  /* ===== devices ===== */
  App.ui.sessionRow = function (s) {
    const d = App.device(s.deviceId);
    if (!d) return '';
    const rem = App.sessionRemaining(s);
    let progress = 0;
    if (s.mode === 'package' && s.plannedMin > 0) progress = App.clamp(App.elapsedMin(s) / s.plannedMin * 100, 0, 100);
    else progress = App.clamp(App.elapsedMin(s) / (App.state.settings.longSessionHours * 60 || 240) * 100, 0, 100);
    const over = rem != null && rem < 0;
    return '<button class="session" data-action="openSession" data-session="' + s.id + '" style="width:100%;text-align:right">' +
      '<div class="session-icon">' + App.icon(over ? 'i-alert' : 'i-gamepad') + '</div>' +
      '<div class="session-main">' +
        '<div class="session-device">' + App.esc(d.name) +
          (s.mode === 'package' ? '<span class="badge muted">' + App.esc(s.packageName) + '</span>' : '<span class="badge teal">وقت مفتوح</span>') +
          (s.pausedAt ? '<span class="badge violet">موقوف</span>' : '') +
        '</div>' +
        '<div class="session-meta">' + App.esc(s.customer || 'زائر') + ' · ' + App.num(s.rate) + ' ج.م/ساعة' + (rem != null ? ' · ' + (rem >= 0 ? 'متبقي ' + App.dur(rem) : 'متأخر ' + App.dur(-rem)) : '') + '</div>' +
        '<div class="session-bar"><i style="width:' + progress + '%;' + (over ? 'background:var(--red)' : '') + '"></i></div>' +
      '</div>' +
      '<div style="margin-inline-start:6px">' +
        '<div class="session-time" data-timer="' + s.id + '">' + App.clock(App.elapsedMs(s)) + '</div>' +
        '<div class="session-cost" data-cost="' + s.id + '">' + App.money(App.sessionCost(s)) + '</div>' +
      '</div>' +
    '</button>';
  };

  App.ui.deviceGrid = function () {
    const filter = App.filter || 'all';
    const term = (App.deviceSearch || '').trim().toLowerCase();
    const list = App.state.devices.filter(function (d) {
      const status = App.deviceStatus(d);
      if (filter !== 'all' && status !== filter) return false;
      if (!term) return true;
      return (d.name + ' ' + App.typeLabel(d.type) + ' ' + d.zone).toLowerCase().indexOf(term) !== -1;
    });
    if (!list.length) {
      return '<div class="empty" style="grid-column:1/-1"><div class="ei">' + App.icon('i-search') + '</div><h3>مفيش أجهزة مطابقة</h3><p>غيّر الفلتر أو أضف جهاز جديد للصالة.</p><button class="btn btn-soft btn-sm" data-action="addDevice">' + App.icon('i-plus') + ' إضافة جهاز</button></div>';
    }
    return list.map(function (d) {
      const status = App.deviceStatus(d);
      const s = App.sessionFor(d.id);
      const meta = STATUS_META[status] || STATUS_META.free;
      let mid = '';
      let footer = '';
      if (s) {
        const rem = App.sessionRemaining(s);
        mid = '<div class="dev-big" data-timer="' + s.id + '">' + App.clock(App.elapsedMs(s)) + '</div>' +
          '<div class="dev-small">' + App.esc(s.customer || 'زائر') + '</div>';
        footer = '<div class="between" style="gap:4px"><span class="dev-price" data-cost="' + s.id + '">' + App.money(App.sessionCost(s)) + '</span>' +
          '<span class="dev-small" data-remaining="' + s.id + '">' + (rem == null ? 'مفتوح' : rem >= 0 ? 'متبقي ' + App.dur(rem) : 'متأخر ' + App.dur(-rem)) + '</span></div>';
      } else if (status === 'maintenance') {
        mid = '<div class="dev-big">صيانة</div><div class="dev-small">' + App.esc(d.note || 'خارج الخدمة مؤقتاً') + '</div>';
        footer = '<div class="dev-price" style="color:var(--red)">اضغط للمراجعة</div>';
      } else {
        mid = '<div class="dev-big">متاح</div><div class="dev-small">' + App.num(d.rate) + ' ج.م / ساعة</div>';
        footer = '<div class="dev-price">اضغط للإدارة أو فتح جلسة</div>';
      }
      return '<button class="device ' + status + '" data-action="openDevice" data-device="' + d.id + '">' +
        '<div class="device-head">' +
          '<div><div class="dev-name">' + App.esc(d.name) + '</div><div class="dev-type">' + App.esc(App.typeLabel(d.type)) + ' · ' + App.esc(d.zone) + '</div></div>' +
          '<span class="badge ' + status + '"><i class="dot"></i>' + meta.label + '</span>' +
        '</div>' +
        '<div class="dev-mid">' + mid + '</div>' +
        footer +
      '</button>';
    }).join('');
  };

  App.screens.devices = function () {
    const counts = App.deviceCounts();
    const filters = [
      { key: 'all', label: 'الكل', n: counts.total },
      { key: 'free', label: 'متاح', n: counts.free },
      { key: 'busy', label: 'مشغول', n: counts.busy },
      { key: 'maintenance', label: 'صيانة', n: counts.maintenance }
    ];
    return '' +
      '<div class="toolbar">' +
        '<div class="search">' + App.icon('i-search') + '<input data-live-search type="search" placeholder="ابحث باسم الجهاز أو النوع" value="' + App.esc(App.deviceSearch || '') + '"></div>' +
        '<button class="icon-btn" data-action="addDevice" aria-label="إضافة جهاز" style="background:rgba(45,212,191,.12);border-color:rgba(45,212,191,.3);color:var(--teal)">' + App.icon('i-plus') + '</button>' +
      '</div>' +
      '<div class="filters">' +
        filters.map(function (f) {
          return '<button class="chip' + ((App.filter || 'all') === f.key ? ' active' : '') + '" data-action="filterDevices" data-filter="' + f.key + '">' + f.label + ' <span style="opacity:.7">' + f.n + '</span></button>';
        }).join('') +
      '</div>' +
      '<div class="devices" id="deviceGrid">' + App.ui.deviceGrid() + '</div>' +
      '<div class="sec"><div class="hint-box" style="margin:0">' + App.icon('i-settings') + '<div>إدارة كاملة من الموبايل: اضغط أي جهاز لتعديل بياناته أو تغيير حالته. زر <b>+</b> لإضافة جهاز جديد.</div></div></div>';
  };

  /* ===== cafe ===== */
  App.screens.cafe = function () {
    const tab = App.cafeTab || 'menu';
    const openOrders = App.openOrders().length;
    let body = '';
    if (tab === 'menu') {
      const cat = App.cafeCat || 'الكل';
      const items = Seed.MENU.filter(function (m) { return cat === 'الكل' || m.cat === cat; });
      body =
        '<div class="filters" style="margin-bottom:10px">' +
          Seed.CATS.map(function (c) {
            return '<button class="chip' + (cat === c ? ' active' : '') + '" data-action="cafeCat" data-cat="' + App.esc(c) + '">' + App.esc(c) + '</button>';
          }).join('') +
        '</div>' +
        '<div class="menu-grid">' +
          items.map(function (m) {
            const low = m.stock <= (App.state.settings.lowStock || 5);
            return '<button class="menu-item" data-action="addToCart" data-item="' + m.id + '" style="width:100%;text-align:right">' +
              '<span class="cat">' + App.esc(m.cat) + (low ? ' · <span class="stock-low">آخر ' + m.stock + '</span>' : '') + '</span>' +
              '<span class="menu-name">' + App.esc(m.name) + '</span>' +
              '<span class="menu-bottom"><span class="menu-price num">' + App.num(m.price) + ' <small>ج.م</small></span><span class="add-btn">' + App.icon('i-plus') + '</span></span>' +
            '</button>';
          }).join('') +
        '</div>' +
        '<div class="hint-box" style="margin-top:12px">' + App.icon('i-cup') + '<div>اضغط على الصنف لإضافته للسلة، وبعدها اختر الجهاز أو «تيك أواي» من السلة.</div></div>';
    } else {
      let orders = App.state.orders.slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
      if (App.orderFilter === 'open') orders = orders.filter(function (o) { return o.status === 'new' || o.status === 'delivered'; });
      if (App.orderFilter === 'paid') orders = orders.filter(function (o) { return o.status === 'paid'; });
      const f = [
        { k: 'open', label: 'المفتوحة' },
        { k: 'paid', label: 'المدفوعة' },
        { k: 'all', label: 'الكل' }
      ];
      body =
        '<div class="filters" style="margin-bottom:10px">' +
          f.map(function (x) { return '<button class="chip' + (App.orderFilter === x.k ? ' active' : '') + '" data-action="orderFilter" data-filter="' + x.k + '">' + x.label + '</button>'; }).join('') +
          '<button class="chip" data-action="cafeTab" data-tab="menu" style="margin-inline-start:auto;color:var(--teal)">' + App.icon('i-plus') + ' طلب جديد</button>' +
        '</div>' +
        (orders.length ? orders.map(function (o) { return App.ui.orderCard(o); }).join('') :
          '<div class="empty"><div class="ei">' + App.icon('i-cup') + '</div><h3>مفيش طلبات هنا</h3><p>اطلب من المنيو وسيظهر الطلب هنا للمتابعة والتحصيل.</p><button class="btn btn-soft btn-sm" data-action="cafeTab" data-tab="menu">افتح المنيو</button></div>');
    }
    return '' +
      '<div class="seg teal" style="margin-bottom:12px">' +
        '<button class="' + (tab === 'menu' ? 'active' : '') + '" data-action="cafeTab" data-tab="menu">المنيو</button>' +
        '<button class="' + (tab === 'orders' ? 'active' : '') + '" data-action="cafeTab" data-tab="orders">الطلبات' + (openOrders ? ' (' + openOrders + ')' : '') + '</button>' +
      '</div>' + body;
  };

  App.ui.orderCard = function (o) {
    const status = App.orderStatus(o.status);
    const items = o.items.map(function (i) { return App.esc(i.name) + ' × ' + i.qty; }).join('، ');
    const method = o.method ? METHOD_META[o.method] : null;
    const actions = [];
    if (o.status === 'new') actions.push('<button class="btn btn-soft btn-sm" data-action="deliverOrder" data-order="' + o.id + '">' + App.icon('i-check') + ' تسليم</button>');
    if (o.status === 'new' || o.status === 'delivered') actions.push('<button class="btn btn-primary btn-sm" data-action="payOrder" data-order="' + o.id + '">' + App.icon('i-cash') + ' تحصيل</button>');
    return '<div class="order">' +
      '<div class="order-head">' +
        '<div><div class="order-id">' + App.esc(o.id.toUpperCase()) + ' · ' + App.timeHM(o.createdAt) + '</div>' +
        '<div class="order-target">' + App.icon('i-gamepad') + ' ' + App.esc(o.target) + '</div></div>' +
        '<span class="badge ' + status.cls + '"><i class="dot"></i>' + status.label + '</span>' +
      '</div>' +
      '<div class="order-items">' + items + (o.note ? '<br><span style="color:var(--amber)">ملاحظة: ' + App.esc(o.note) + '</span>' : '') + '</div>' +
      '<div class="order-foot"><span class="order-total">' + App.money(o.total) + '</span>' +
        '<div class="row" style="gap:5px">' + (method ? '<span class="tiny muted">' + method.label + ' · ' + App.timeHM(o.paidAt) + '</span>' : '') + actions.join('') + '</div>' +
      '</div>' +
    '</div>';
  };

  /* ===== shift ===== */
  App.screens.shift = function () {
    const st = App.state;
    if (!st.shift) {
      const last = (st.closedShifts || [])[0];
      return '' +
        '<div class="empty" style="padding-top:44px">' +
          '<div class="ei">' + App.icon('i-wallet') + '</div>' +
          '<h3>الوردية مقفولة</h3>' +
          '<p>ابدأ وردية جديدة بفكة الدرج، وبعدها كل المبيعات والمصروفات هتتحسب عليها.</p>' +
          '<button class="btn btn-primary" data-action="openShiftSheet">' + App.icon('i-play') + ' فتح وردية جديدة</button>' +
        '</div>' +
        (last ? '<div class="sec"><div class="sec-head"><div class="sec-title">آخر وردية</div></div>' +
          '<div class="card"><div class="between"><div><b>' + App.dateTime(last.closedAt) + '</b><div class="tiny muted">' + App.esc(last.openedBy) + ' · بداية ' + App.money(last.float) + '</div></div><div style="text-align:left"><b style="color:var(--teal)">' + App.money(last.counted) + '</b><div class="tiny ' + (last.variance === 0 ? 'muted' : '') + '" style="color:' + (last.variance === 0 ? 'var(--muted)' : last.variance > 0 ? 'var(--amber)' : 'var(--red)') + '">الفرق ' + App.money(last.variance) + '</div></div></div></div></div>' : '') +
        '<div class="sec"><div class="hint-box" style="margin:0">' + App.icon('i-wallet') + '<div>لازم تكون الوردية مفتوحة قبل فتح جلسات أو طلبات كافيه. ده يخلي تقرير الخزنة دقيق.</div></div></div>';
    }
    const t = App.shiftTotals();
    const shift = st.shift;
    const flows = [];
    shift.movements.forEach(function (m) {
      flows.push({ at: m.at, type: m.type, label: m.note || (m.type === 'in' ? 'إيداع نقدي' : 'سحب نقدي'), sub: m.type === 'in' ? 'داخل للدرج' : 'خارج من الدرج', amount: m.amount, icon: m.type === 'in' ? 'i-plus' : 'i-minus' });
    });
    shift.expenses.forEach(function (x) {
      flows.push({ at: x.at, type: 'out', label: x.note || 'مصروف', sub: x.category, amount: x.amount, icon: 'i-receipt' });
    });
    flows.sort(function (a, b) { return new Date(b.at) - new Date(a.at); });
    const methodRows = ['cash', 'card', 'wallet', 'debt'].map(function (k) {
      const m = METHOD_META[k];
      return '<div class="line"><span class="k">' + App.icon(m.icon) + m.label + '</span><span class="v">' + App.money(t[k] || 0) + '</span></div>';
    }).join('');

    return '' +
      '<div class="balance-card">' +
        '<div class="lbl">' + App.icon('i-cash', 'ic-sm') + ' النقدية المتوقعة في الدرج</div>' +
        '<div class="big num">' + App.num(t.expected) + ' <small>ج.م</small></div>' +
        '<div class="sub">بداية ' + App.money(shift.float) + ' + مبيعات نقدية ' + App.money(t.cash) + ' + إيداع ' + App.money(t.in) + ' − سحب ' + App.money(t.out) + ' − مصروفات ' + App.money(t.expenses) + '</div>' +
      '</div>' +
      '<div class="sec"><div class="sec-head"><div class="sec-title">ملخص الوردية</div><span class="badge free"><i class="dot"></i>مفتوحة</span></div>' +
        '<div class="card tight">' +
          '<div class="line"><span class="k">فتحت الساعة</span><span class="v">' + App.timeHM(shift.openedAt) + ' · ' + App.esc(shift.openedBy) + '</span></div>' +
          methodRows +
          '<div class="line"><span class="k"><b style="color:var(--text)">إجمالي المبيعات</b></span><span class="v" style="color:var(--teal)">' + App.money(t.sales) + '</span></div>' +
          '<div class="line"><span class="k">المصروفات</span><span class="v minus">− ' + App.money(t.expenses) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="row" style="margin-top:10px">' +
        '<button class="btn btn-soft btn-sm" style="flex:1" data-action="openExpense">' + App.icon('i-receipt') + ' مصروف</button>' +
        '<button class="btn btn-soft btn-sm" style="flex:1" data-action="openCashMove">' + App.icon('i-transfer') + ' حركة نقدية</button>' +
        '<button class="btn btn-ghost btn-sm" data-action="go" data-route="reports">' + App.icon('i-chart') + ' التقرير</button>' +
      '</div>' +
      '<div class="sec"><div class="sec-head"><div class="sec-title">حركة الدرج</div><span class="tiny muted">' + flows.length + ' حركة</span></div>' +
        '<div class="card tight">' +
          (flows.length ? flows.map(function (f) {
            return '<div class="flow"><span class="fi ' + (f.type === 'in' ? 'in' : 'out') + '">' + App.icon(f.icon === 'i-minus' ? 'i-arrow-down' : f.icon) + '</span>' +
              '<span class="fm"><b>' + App.esc(f.label) + '</b><span>' + App.timeHM(f.at) + ' · ' + App.esc(f.sub) + '</span></span>' +
              '<span class="fa ' + (f.type === 'in' ? 'in' : 'out') + '">' + (f.type === 'in' ? '+' : '−') + ' ' + App.money(f.amount) + '</span></div>';
          }).join('') : '<div class="tiny muted center" style="padding:12px">لا توجد حركات على الدرج</div>') +
        '</div>' +
      '</div>' +
      '<button class="btn btn-danger btn-block" style="margin-top:14px" data-action="closeShiftSheet">' + App.icon('i-stop') + ' إغلاق الوردية وتسليم الدرج</button>' +
      '<div class="sec"><div class="hint-box" style="margin:0">' + App.icon('i-alert') + '<div>عند الإغلاق هتدخل النقدية الفعلية، والنظام هيعرض الفرق بين المتوقع والمعدود قبل التأكيد.</div></div></div>';
  };

  /* ===== reports ===== */
  App.reportData = function (period) {
    const now = Date.now();
    let from = App.startOfDay().getTime();
    if (period === 'week') from = App.startOfDay(-6).getTime();
    if (period === 'month') from = App.startOfDay(-29).getTime();
    const days = Math.max(1, Math.round((now - from) / 86400000));
    const inv = App.state.invoices.filter(function (i) {
      const t = new Date(i.at).getTime();
      return t >= from && t <= now;
    });
    const revenue = inv.reduce(function (a, i) { return a + i.total; }, 0);
    const sessionInv = inv.filter(function (i) { return i.kind === 'session'; });
    const cafeInv = inv.filter(function (i) { return i.kind === 'cafe'; });
    const cafeRevenue = cafeInv.reduce(function (a, i) { return a + i.total; }, 0);
    const pay = { cash: 0, card: 0, wallet: 0, debt: 0 };
    inv.forEach(function (i) { pay[i.method] = (pay[i.method] || 0) + i.total; });
    const minutes = sessionInv.reduce(function (a, i) { return a + (i.minutes || 0); }, 0);
    const util = App.clamp(minutes / (Math.max(1, App.state.devices.length) * 720 * days) * 100, 0, 100);

    const topMap = {};
    inv.forEach(function (i) {
      i.items.forEach(function (it) {
        if (it.name.indexOf('وقت لعب') === 0) return;
        if (!topMap[it.name]) topMap[it.name] = { name: it.name, qty: 0, revenue: 0 };
        topMap[it.name].qty += it.qty;
        topMap[it.name].revenue += it.price * it.qty;
      });
    });
    const top = Object.keys(topMap).map(function (k) { return topMap[k]; }).sort(function (a, b) { return b.revenue - a.revenue; }).slice(0, 5);

    const devMap = {};
    inv.forEach(function (i) {
      if (!i.deviceId || !i.minutes) return;
      if (!devMap[i.deviceId]) devMap[i.deviceId] = 0;
      devMap[i.deviceId] += i.minutes;
    });
    const devUtil = Object.keys(devMap).map(function (id) {
      const d = App.device(id);
      return { name: d ? d.name : id, minutes: devMap[id], pct: App.clamp(devMap[id] / (720 * days) * 100, 0, 100) };
    }).sort(function (a, b) { return b.minutes - a.minutes; }).slice(0, 5);

    const chart = [];
    for (let i = 6; i >= 0; i--) {
      const dayStart = App.startOfDay(-i).getTime();
      const dayEnd = dayStart + 86400000;
      const total = App.state.invoices.reduce(function (a, x) {
        const t = new Date(x.at).getTime();
        return t >= dayStart && t < dayEnd ? a + x.total : a;
      }, 0);
      chart.push({ label: i === 0 ? 'اليوم' : App.weekdayShort(dayStart), total: total, today: i === 0 });
    }

    return {
      from: from, to: now, days: days, invoices: inv, revenue: revenue, count: inv.length,
      avg: inv.length ? revenue / inv.length : 0, sessionCount: sessionInv.length,
      cafeRevenue: cafeRevenue, pay: pay, minutes: minutes, util: util, top: top, devUtil: devUtil, chart: chart
    };
  };

  App.screens.reports = function () {
    const period = App.reportPeriod || 'today';
    const d = App.reportData(period);
    const totalPay = d.pay.cash + d.pay.card + d.pay.wallet + d.pay.debt;
    let stops = '';
    if (totalPay > 0) {
      let acc = 0;
      const parts = [];
      ['cash', 'card', 'wallet', 'debt'].forEach(function (k) {
        const v = d.pay[k] || 0;
        if (!v) return;
        const from = acc / totalPay * 100;
        acc += v;
        const to = acc / totalPay * 100;
        parts.push(METHOD_META[k].color + ' ' + from.toFixed(2) + '% ' + to.toFixed(2) + '%');
      });
      stops = 'conic-gradient(' + parts.join(',') + ')';
    }
    const maxChart = Math.max.apply(null, d.chart.map(function (c) { return c.total; }).concat([1]));
    const avgMin = d.sessionCount ? d.minutes / d.sessionCount : 0;
    const periods = [
      { k: 'today', label: 'اليوم' },
      { k: 'week', label: '7 أيام' },
      { k: 'month', label: '30 يوم' }
    ];

    return '' +
      '<div class="seg teal" style="margin-bottom:12px">' +
        periods.map(function (p) { return '<button class="' + (period === p.k ? 'active' : '') + '" data-action="reportPeriod" data-period="' + p.k + '">' + p.label + '</button>'; }).join('') +
      '</div>' +
      '<div class="report-kpis">' +
        '<div class="rkpi"><div class="l">' + App.icon('i-wallet') + ' إيراد الفترة</div><div class="v num">' + App.money(d.revenue) + '</div><div class="s">' + d.count + ' فاتورة</div></div>' +
        '<div class="rkpi"><div class="l">' + App.icon('i-gamepad') + ' متوسط الفاتورة</div><div class="v num">' + App.money(d.avg) + '</div><div class="s">' + App.dur(avgMin) + ' متوسط الجلسة</div></div>' +
        '<div class="rkpi"><div class="l">' + App.icon('i-chart') + ' إشغال الأجهزة</div><div class="v num">' + Math.round(d.util) + '%</div><div class="s">' + d.sessionCount + ' جلسة محسوبة</div></div>' +
        '<div class="rkpi"><div class="l">' + App.icon('i-cup') + ' مبيعات الكافيه</div><div class="v num">' + App.money(d.cafeRevenue) + '</div><div class="s">' + Math.round(d.revenue > 0 ? d.cafeRevenue / d.revenue * 100 : 0) + '% من الإيراد</div></div>' +
      '</div>' +

      '<div class="sec"><div class="sec-head"><div class="sec-title">إيراد آخر 7 أيام</div><span class="tiny muted">' + App.money(d.chart.reduce(function (a, c) { return a + c.total; }, 0)) + '</span></div>' +
        '<div class="card tight">' +
          '<div class="chart">' +
            d.chart.map(function (c) {
              return '<div class="bcol"><div class="bar' + (c.today ? '' : ' dim') + '" style="height:' + Math.max(3, c.total / maxChart * 100) + '%" title="' + App.money(c.total) + '"></div><div class="blabel">' + c.label + '</div></div>';
            }).join('') +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="sec"><div class="sec-head"><div class="sec-title">طرق الدفع</div></div>' +
        '<div class="card"><div class="donut-wrap">' +
          '<div class="donut" style="background:' + (stops || 'conic-gradient(#23344d 0% 100%)') + '"><div class="dc"><b class="num">' + App.num(d.revenue) + '</b><span>إجمالي ج.م</span></div></div>' +
          '<div class="dlegend">' +
            ['cash', 'card', 'wallet', 'debt'].map(function (k) {
              const m = METHOD_META[k];
              return '<div class="dl"><i class="sq" style="background:' + m.color + '"></i>' + m.label + '<b>' + App.money(d.pay[k] || 0) + '</b></div>';
            }).join('') +
          '</div>' +
        '</div></div>' +
      '</div>' +

      '<div class="sec"><div class="sec-head"><div class="sec-title">أفضل الأصناف</div><span class="tiny muted">بالكمية والإيراد</span></div>' +
        '<div class="card tight">' +
          (d.top.length ? d.top.map(function (t, i) {
            return '<div class="top-item"><span class="rank' + (i === 0 ? ' g' : '') + '">' + (i + 1) + '</span><span class="tn"><b>' + App.esc(t.name) + '</b><span>' + t.qty + ' مبيع</span></span><span class="tv">' + App.money(t.revenue) + '</span></div>';
          }).join('') : '<div class="empty" style="padding:16px"><div class="muted tiny">لا توجد مبيعات كافيه في الفترة</div></div>') +
        '</div>' +
      '</div>' +

      '<div class="sec"><div class="sec-head"><div class="sec-title">إشغال الأجهزة</div></div>' +
        '<div class="card tight">' +
          (d.devUtil.length ? d.devUtil.map(function (x) {
            return '<div class="util-row"><span class="un">' + App.esc(x.name) + '</span><span class="ub"><i style="width:' + Math.max(5, x.pct) + '%"></i></span><span class="uv">' + Math.round(x.pct) + '%</span></div>';
          }).join('') : '<div class="tiny muted center" style="padding:10px">لا توجد بيانات كافية</div>') +
        '</div>' +
      '</div>' +

      '<button class="btn btn-soft btn-block" style="margin-top:14px" data-action="shareReport">' + App.icon('i-share') + ' مشاركة ملخص التقرير</button>';
  };

  /* ===== customers ===== */
  App.screens.customers = function () {
    const list = App.state.customers.slice().sort(function (a, b) { return (b.balance || 0) - (a.balance || 0); });
    const total = App.debtTotal();
    return '' +
      '<div class="balance-card" style="background:linear-gradient(135deg,#241a36,#172033 60%,#101a2c);border-color:rgba(167,139,250,.3)">' +
        '<div class="lbl" style="color:#c9b8ec">' + App.icon('i-users', 'ic-sm') + ' إجمالي الديون المستحقة</div>' +
        '<div class="big num">' + App.num(total) + ' <small style="color:#c9b8ec">ج.م</small></div>' +
        '<div class="sub" style="color:#c9b8ec">' + list.filter(function (c) { return c.balance > 0; }).length + ' عميل عليهم رصيد · تحصيل فوري</div>' +
      '</div>' +
      '<div class="row" style="margin-top:10px">' +
        '<button class="btn btn-soft btn-sm" style="flex:1" data-action="addCustomer">' + App.icon('i-plus') + ' عميل جديد</button>' +
        '<button class="btn btn-ghost btn-sm" style="flex:1" data-action="go" data-route="shift">' + App.icon('i-wallet') + ' الوردية</button>' +
      '</div>' +
      '<div class="sec"><div class="sec-head"><div class="sec-title">العملاء <span class="count">' + list.length + '</span></div></div>' +
        '<div class="card tight">' +
          (list.length ? list.map(function (c) {
            return '<div class="person"><div class="pa">' + App.esc(c.name.slice(0, 1)) + '</div>' +
              '<div class="pn"><b>' + App.esc(c.name) + '</b><span class="num">' + App.esc(c.phone || 'بدون رقم') + '</span></div>' +
              (c.balance > 0
                ? '<button class="btn btn-warn btn-sm" data-action="settleCustomer" data-customer="' + c.id + '">' + App.money(c.balance) + '</button>'
                : '<span class="tiny muted">مسدد</span>') +
            '</div>';
          }).join('') : '<div class="empty" style="padding:16px"><div class="muted tiny">لا يوجد عملاء بعد</div></div>') +
        '</div>' +
      '</div>' +
      '<div class="sec"><div class="hint-box" style="margin:0">' + App.icon('i-users') + '<div>البيع الآجل يزيد رصيد العميل، والتحصيل بينقصه ويسجل حركة نقدية في الوردية.</div></div></div>';
  };

  /* live search inside devices */
  document.addEventListener('input', function (e) {
    if (!e.target.matches('[data-live-search]')) return;
    App.deviceSearch = e.target.value;
    const host = document.getElementById('deviceGrid');
    if (host) host.innerHTML = App.ui.deviceGrid();
  });
})();
