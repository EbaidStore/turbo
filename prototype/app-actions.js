/* أحداث وأفعال التطبيق */
(function () {
  const App = window.App;
  const Seed = window.Seed;
  if (!App) return;

  function requireShift() {
    if (App.state.shift) return true;
    App.toast('افتح الوردية الأول', 'error');
    App.openSheet(App.sheets.openShift());
    return false;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { App.toast('تم نسخ النص'); }).catch(function () { legacyCopy(text); });
      return;
    }
    legacyCopy(text);
  }
  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); App.toast('تم نسخ النص'); }
    catch (e) { App.toast('تعذر النسخ', 'error'); }
    ta.remove();
  }
  function shareText(title, text) {
    if (navigator.share) {
      navigator.share({ title: title, text: text }).catch(function () { copyText(text); });
    } else {
      copyText(text);
    }
  }
  function customerFor(name, create) {
    const clean = String(name || '').trim();
    if (!clean) return null;
    let c = App.state.customers.find(function (x) { return x.name === clean; });
    if (!c && create) {
      c = { id: App.uid('c'), name: clean, phone: '', balance: 0 };
      App.state.customers.push(c);
    }
    return c || null;
  }

  App.actions = {
    /* ===== shell ===== */
    closeSheet: function () { App.closeSheet(); },
    closeModal: function () { App.closeModal(); },
    confirmOk: function () {
      const cb = App._confirmCb;
      App.closeModal();
      if (cb) cb();
    },
    go: function (d) {
      if (!d.route) return;
      if (d.route === 'cafe') App.cafeTab = App.cafeTab || 'menu';
      App.navigate(d.route);
    },
    openAlerts: function () { App.openSheet(App.sheets.alerts()); },
    openSettings: function () { App.openSheet(App.sheets.settings()); },
    pickMethod: function (d, el) {
      const wrap = el.closest('.methods');
      if (wrap) wrap.querySelectorAll('.method').forEach(function (b) { b.classList.toggle('active', b === el); });
      const form = el.closest('form');
      const input = form ? form.querySelector('input[name="method"]') : document.getElementById('payMethod');
      if (input) input.value = d.method;
    },
    pickMoveType: function (d, el) {
      const wrap = el.closest('.seg');
      if (wrap) wrap.querySelectorAll('button').forEach(function (b) { b.classList.toggle('active', b === el); });
      const input = document.getElementById('moveType');
      if (input) input.value = d.type;
    },

    /* ===== sessions ===== */
    openSessionPicker: function (d) {
      if (!requireShift()) return;
      App.openSheet(App.sheets.openSession(d.device));
    },
    openSession: function (d) {
      if (d.session) {
        const s = App.session(d.session);
        if (!s) return;
        App.openSheet(App.sheets.device(s.deviceId));
        return;
      }
      if (!requireShift()) return;
      App.openSheet(App.sheets.openSession(d.device));
    },
    openDevice: function (d) {
      const sheet = App.sheets.device(d.device);
      if (sheet) App.openSheet(sheet);
    },
    pickSessionMode: function (d, el) {
      const mode = d.mode === 'package' ? 'package' : 'open';
      const input = document.getElementById('sessMode');
      if (input) input.value = mode;
      const wrap = document.getElementById('sessModeSeg');
      if (wrap) wrap.querySelectorAll('button').forEach(function (b) { b.classList.toggle('active', b === el); });
      const openBox = document.getElementById('openModeBox');
      const pkgBox = document.getElementById('pkgBox');
      if (openBox) openBox.hidden = mode !== 'open';
      if (pkgBox) pkgBox.hidden = mode !== 'package';
    },
    pickPackage: function (d, el) {
      const input = document.getElementById('sessPackage');
      if (input) input.value = d.package;
      const wrap = document.getElementById('pkgChoices');
      if (wrap) wrap.querySelectorAll('.choice').forEach(function (b) { b.classList.toggle('active', b === el); });
    },
    startSession: function (d) {
      if (!requireShift()) return;
      const device = App.device(d.deviceId);
      if (!device || App.deviceStatus(device) !== 'free') { App.toast('الجهاز لم يعد متاحاً', 'error'); return; }
      const mode = d.mode === 'package' ? 'package' : 'open';
      const pkg = mode === 'package' ? App.state.settings.packages.find(function (p) { return p.id === d.packageId; }) : null;
      if (mode === 'package' && !pkg) { App.toast('اختر باقة صحيحة', 'error'); return; }
      const name = String(d.customer || '').trim();
      const customer = customerFor(name, true);
      const session = {
        id: App.uid('s'),
        deviceId: device.id,
        mode: mode,
        startedAt: new Date().toISOString(),
        rate: device.rate,
        customer: name,
        customerId: customer ? customer.id : null,
        pausedMs: 0,
        pausedAt: null,
        packageId: pkg ? pkg.id : null,
        plannedMin: pkg ? pkg.minutes : 0,
        packagePrice: pkg ? pkg.price : 0,
        packageName: pkg ? pkg.name : '',
        extraPrice: 0
      };
      App.state.sessions.push(session);
      device.status = 'busy';
      App.save();
      App.closeSheet();
      App.render();
      App.toast('تم فتح الجلسة على ' + device.name + (customer ? ' · ' + customer.name : ''));
    },
    togglePause: function (d) {
      const s = App.session(d.session);
      if (!s) return;
      if (s.pausedAt) {
        s.pausedMs = (s.pausedMs || 0) + (Date.now() - new Date(s.pausedAt).getTime());
        s.pausedAt = null;
        App.toast('تم استئناف الوقت');
      } else {
        s.pausedAt = new Date().toISOString();
        App.toast('تم إيقاف الوقت مؤقتاً');
      }
      App.save();
      App.render();
      App.openSheet(App.sheets.device(s.deviceId));
    },
    extendSheet: function (d) {
      const sheet = App.sheets.extend(d.session);
      if (sheet) App.openSheet(sheet);
    },
    extendSession: function (d) {
      const s = App.session(d.session);
      if (!s) return;
      const min = Number(d.min) || 0;
      if (!min) return;
      const price = Math.ceil(min * s.rate / 60);
      s.plannedMin = (s.plannedMin || 0) + min;
      s.extraPrice = (s.extraPrice || 0) + price;
      App.save();
      App.render();
      App.openSheet(App.sheets.device(s.deviceId));
      App.toast('تم تمديد الوقت ' + App.dur(min) + ' · ' + App.money(price));
    },
    convertPackage: function (d) {
      const s = App.session(d.session);
      const pkg = App.state.settings.packages.find(function (p) { return p.id === d.package; });
      if (!s || !pkg) return;
      const costNow = App.sessionCost(s);
      s.mode = 'package';
      s.packageId = pkg.id;
      s.packageName = 'تحويل · ' + pkg.name;
      s.packagePrice = costNow + pkg.price;
      s.plannedMin = Math.ceil(App.elapsedMin(s)) + pkg.minutes;
      s.extraPrice = 0;
      App.save();
      App.render();
      App.openSheet(App.sheets.device(s.deviceId));
      App.toast('تم التحويل لباقة ' + pkg.name);
    },
    transferSheet: function (d) {
      const sheet = App.sheets.transfer(d.session);
      if (sheet) App.openSheet(sheet);
    },
    transferSession: function (d) {
      const s = App.session(d.session);
      const target = App.device(d.device);
      if (!s || !target) return;
      if (App.deviceStatus(target) !== 'free') { App.toast('الجهاز المستهدف مشغول', 'error'); return; }
      const old = App.device(s.deviceId);
      if (old) old.status = 'free';
      const oldId = s.deviceId;
      s.deviceId = target.id;
      s.rate = target.rate;
      target.status = 'busy';
      App.state.orders.forEach(function (o) {
        if (o.deviceId === oldId && o.status !== 'paid' && o.status !== 'cancelled') {
          o.deviceId = target.id;
          o.target = target.name;
        }
      });
      App.save();
      App.render();
      App.openSheet(App.sheets.device(target.id));
      App.toast('تم نقل الجلسة إلى ' + target.name);
    },
    orderForDevice: function (d) {
      App.cart.target = d.device;
      App.closeSheet();
      App.route = 'cafe';
      App.cafeTab = 'menu';
      App.render();
      App.toast('اختر أصناف الطلب');
    },
    maintenanceDevice: function (d) {
      const device = App.device(d.device);
      if (!device) return;
      if (App.sessionFor(device.id)) { App.toast('أنهِ الجلسة الأول', 'error'); return; }
      if (device.status === 'maintenance') {
        device.status = 'free';
        device.note = '';
        App.toast('الجهاز رجع للخدمة');
      } else {
        device.status = 'maintenance';
        device.note = device.note || 'صيانة مطلوبة';
        App.toast('تم تحويل الجهاز للصيانة');
      }
      App.save();
      App.render();
      App.openSheet(App.sheets.device(device.id));
    },
    endSessionSheet: function (d) {
      const sheet = App.sheets.endSession(d.session);
      if (sheet) App.openSheet(sheet);
    },
    confirmEndSession: function (d) {
      const s = App.session(d.sessionId);
      if (!s) return;
      const device = App.device(s.deviceId);
      const orders = App.ordersForDevice(s.deviceId);
      const timeCost = App.sessionCost(s);
      const ordersTotal = orders.reduce(function (a, o) { return a + o.total; }, 0);
      const base = timeCost + ordersTotal;
      const discount = App.clamp(Number(d.discount) || 0, 0, base);
      const method = d.method || 'cash';
      const total = Math.max(0, base - discount);
      if (method === 'debt' && !s.customer) { App.toast('الدفع الآجل يحتاج اسم عميل', 'error'); return; }
      const customer = customerFor(s.customer, true);
      if (customer) customer.balance = (customer.balance || 0) + (method === 'debt' ? total : 0);

      const items = [{
        name: 'وقت لعب · ' + (device ? device.name : ''),
        price: timeCost,
        qty: 1
      }];
      orders.forEach(function (o) {
        o.items.forEach(function (it) { items.push({ name: it.name, price: it.price, qty: it.qty }); });
      });

      const inv = App.addInvoice({
        kind: 'session',
        method: method,
        total: total,
        discount: discount,
        deviceId: s.deviceId,
        minutes: App.elapsedMin(s),
        customer: s.customer || '',
        customerId: customer ? customer.id : null,
        items: items
      });

      orders.forEach(function (o) {
        o.status = 'paid';
        o.paidAt = new Date().toISOString();
        o.invoiceId = inv.id;
        o.method = method;
      });
      App.state.sessions = App.state.sessions.filter(function (x) { return x.id !== s.id; });
      if (device) device.status = 'free';
      App.save();
      App.closeSheet();
      App.render();
      App.openSheet(App.sheets.invoiceSuccess(inv.id));
      App.toast(method === 'debt' ? 'تم تسجيل ' + App.money(total) + ' آجل على ' + (customer ? customer.name : 'العميل') : 'تم تحصيل ' + App.money(total));
    },
    shareInvoice: function (d) {
      const inv = App.state.invoices.find(function (i) { return i.id === d.invoice; });
      if (!inv) return;
      const lines = [
        App.state.shop.name + ' — ' + App.state.shop.branch,
        'فاتورة ' + inv.id,
        'التاريخ: ' + App.dateTime(inv.at),
        '',
        inv.items.map(function (i) { return i.name + ' ×' + i.qty + ' = ' + App.money(i.price * i.qty); }).join('\n'),
        inv.discount ? 'خصم: − ' + App.money(inv.discount) : '',
        'الإجمالي: ' + App.money(inv.total),
        'الدفع: ' + App.methodLabel(inv.method),
        '',
        'شكراً لزيارتكم'
      ].filter(Boolean).join('\n');
      shareText('فاتورة ' + inv.id, lines);
    },

    /* ===== devices ===== */
    filterDevices: function (d) {
      App.filter = d.filter || 'all';
      App.render();
    },
    addDevice: function () { App.openSheet(App.sheets.deviceForm(null)); },
    editDevice: function (d) { App.openSheet(App.sheets.deviceForm(d.device)); },
    saveDevice: function (d) {
      const name = String(d.name || '').trim();
      if (!name) { App.toast('اكتب اسم الجهاز', 'error'); return; }
      const rate = Math.max(0, Number(d.rate) || 0);
      const payload = { name: name, type: d.type || 'ps5', zone: String(d.zone || 'الصالة').trim(), rate: rate, note: String(d.note || '').trim() };
      if (d.id) {
        const device = App.device(d.id);
        if (!device) return;
        Object.assign(device, payload);
        App.toast('تم حفظ بيانات ' + name);
      } else {
        App.state.devices.push(Object.assign({ id: App.uid('d'), status: 'free' }, payload));
        App.toast('تمت إضافة ' + name);
      }
      App.save();
      App.closeSheet();
      App.render();
    },
    deleteDevice: function (d) {
      const device = App.device(d.device);
      if (!device) return;
      if (App.sessionFor(device.id)) { App.toast('لا يمكن حذف جهاز عليه جلسة', 'error'); return; }
      App.confirm({
        title: 'حذف ' + device.name,
        message: 'الجهاز هيتشال من الصالة نهائياً. متأكد؟',
        confirm: 'حذف',
        danger: true,
        onConfirm: function () {
          App.state.devices = App.state.devices.filter(function (x) { return x.id !== device.id; });
          App.save();
          App.closeSheet();
          App.render();
          App.toast('تم حذف ' + device.name);
        }
      });
    },

    /* ===== cafe ===== */
    cafeTab: function (d) {
      App.cafeTab = d.tab === 'orders' ? 'orders' : 'menu';
      App.closeSheet();
      App.route = 'cafe';
      App.render();
    },
    cafeCat: function (d) {
      App.cafeCat = d.cat || 'الكل';
      App.render();
    },
    orderFilter: function (d) {
      App.orderFilter = d.filter || 'open';
      App.render();
    },
    addToCart: function (d) {
      if (!requireShift()) return;
      const item = Seed.MENU.find(function (m) { return m.id === d.item; });
      if (!item) return;
      App.cart.items[item.id] = (App.cart.items[item.id] || 0) + 1;
      App.renderCartbar();
    },
    openCart: function () { App.openSheet(App.sheets.cart()); },
    cartQty: function (d) {
      const select = document.querySelector('#cartForm select[name="target"]');
      if (select) App.cart.target = select.value;
      const id = d.item;
      const next = (App.cart.items[id] || 0) + Number(d.delta || 0);
      if (next <= 0) delete App.cart.items[id];
      else App.cart.items[id] = next;
      App.renderCartbar();
      if (!App.cartCount()) { App.closeSheet(); App.render(); return; }
      App.openSheet(App.sheets.cart());
    },
    clearCart: function () {
      App.cart = { target: '', items: {} };
      App.closeSheet();
      App.render();
      App.toast('تم تفريغ السلة');
    },
    submitOrder: function (d) {
      if (!requireShift()) return;
      const lines = App.cartLines();
      if (!lines.length) { App.toast('السلة فاضية', 'error'); return; }
      const target = String(d.target || '');
      if (!target) { App.toast('اختر الجهاز أو نوع الطلب', 'error'); return; }
      let deviceId = null;
      let targetLabel = '';
      if (target === 'takeaway') targetLabel = 'تيك أواي';
      else if (target === 'table') targetLabel = 'طاولة';
      else {
        const dev = App.device(target);
        if (!dev || !App.sessionFor(dev.id)) { App.toast('الجهاز غير مشغول حالياً', 'error'); return; }
        deviceId = dev.id;
        targetLabel = dev.name;
      }
      const items = lines.map(function (l) { return { name: l.item.name, price: l.item.price, qty: l.qty }; });
      const total = items.reduce(function (a, i) { return a + i.price * i.qty; }, 0);
      const order = {
        id: 'o' + App.state.nextOrder++,
        deviceId: deviceId,
        target: targetLabel,
        status: 'new',
        items: items,
        total: total,
        createdAt: new Date().toISOString(),
        paidAt: null,
        invoiceId: null,
        note: String(d.note || '').trim()
      };
      App.state.orders.push(order);
      App.cart = { target: '', items: {} };
      App.cafeTab = 'orders';
      App.orderFilter = 'open';
      App.save();
      App.closeSheet();
      App.render();
      App.toast('تم إرسال الطلب إلى ' + targetLabel);
    },
    deliverOrder: function (d) {
      const o = App.order(d.order);
      if (!o || o.status !== 'new') return;
      o.status = 'delivered';
      App.save();
      App.render();
      App.toast('تم تسليم الطلب');
    },
    payOrder: function (d) {
      const sheet = App.sheets.payOrder(d.order);
      if (sheet) App.openSheet(sheet);
    },
    payOrderSubmit: function (d) {
      const o = App.order(d.orderId);
      if (!o || o.status === 'paid') return;
      const method = d.method || 'cash';
      const inv = App.addInvoice({
        kind: 'cafe',
        method: method,
        total: o.total,
        deviceId: o.deviceId,
        items: o.items,
        customer: o.customer || ''
      });
      o.status = 'paid';
      o.paidAt = new Date().toISOString();
      o.invoiceId = inv.id;
      o.method = method;
      App.save();
      App.closeSheet();
      App.render();
      App.openSheet(App.sheets.invoiceSuccess(inv.id));
      App.toast('تم تحصيل الطلب');
    },

    /* ===== shift ===== */
    openShiftSheet: function () { App.openSheet(App.sheets.openShift()); },
    startShift: function (d) {
      if (App.state.shift) { App.toast('في وردية مفتوحة بالفعل', 'error'); return; }
      const float = Math.max(0, Number(d.float) || 0);
      App.state.shift = {
        id: App.uid('shift'),
        openedAt: new Date().toISOString(),
        openedBy: String(d.openedBy || App.state.shop.owner).trim(),
        float: float,
        movements: [],
        expenses: []
      };
      App.save();
      App.closeSheet();
      App.route = 'shift';
      App.render();
      App.toast('تم فتح الوردية بفكة ' + App.money(float));
    },
    openExpense: function () { App.openSheet(App.sheets.expense()); },
    addExpense: function (d) {
      if (!requireShift()) return;
      const shift = App.state.shift;
      const amount = Math.max(0, Number(d.amount) || 0);
      if (!amount) { App.toast('اكتب مبلغ المصروف', 'error'); return; }
      shift.expenses.push({
        id: App.uid('ex'),
        category: d.category || 'أخرى',
        amount: amount,
        note: String(d.note || 'مصروف').trim(),
        at: new Date().toISOString()
      });
      App.save();
      App.closeSheet();
      App.render();
      App.toast('تم تسجيل مصروف ' + App.money(amount));
    },
    openCashMove: function () { App.openSheet(App.sheets.cashMove()); },
    addCashMove: function (d) {
      if (!requireShift()) return;
      const amount = Math.max(0, Number(d.amount) || 0);
      if (!amount) { App.toast('اكتب مبلغ الحركة', 'error'); return; }
      const type = d.type === 'out' ? 'out' : 'in';
      App.state.shift.movements.push({
        id: App.uid('mv'),
        type: type,
        amount: amount,
        note: String(d.note || (type === 'in' ? 'إيداع نقدي' : 'سحب نقدي')).trim(),
        at: new Date().toISOString()
      });
      App.save();
      App.closeSheet();
      App.render();
      App.toast((type === 'in' ? 'تم إيداع ' : 'تم سحب ') + App.money(amount));
    },
    closeShiftSheet: function () {
      const sheet = App.sheets.closeShift();
      if (sheet) App.openSheet(sheet);
    },
    closeShift: function (d) {
      if (!requireShift()) return;
      const counted = Number(d.counted);
      if (isNaN(counted) || counted < 0) { App.toast('اكتب النقدية المعدودة', 'error'); return; }
      const note = String(d.note || '').trim();
      const t = App.shiftTotals();
      const shift = App.state.shift;
      const commit = function () {
        const closed = {
          id: shift.id,
          openedAt: shift.openedAt,
          closedAt: new Date().toISOString(),
          openedBy: shift.openedBy,
          float: shift.float,
          expected: t.expected,
          counted: counted,
          variance: counted - t.expected,
          sales: t.sales,
          cash: t.cash,
          card: t.card,
          wallet: t.wallet,
          debt: t.debt,
          expenses: t.expenses,
          in: t.in,
          out: t.out,
          invoices: App.shiftInvoices().length,
          note: note
        };
        App.state.closedShifts.unshift(closed);
        App.state.shift = null;
        App.save();
        App.closeSheet();
        App.closeModal();
        App.render();
        App.openSheet(App.sheets.shiftClosed(closed));
        App.toast('تم إغلاق الوردية');
      };
      if (App.state.sessions.length) {
        App.confirm({
          title: 'في جلسات مفتوحة',
          message: 'فيه ' + App.state.sessions.length + ' جلسة شغالة. تقفل الوردية برضه؟ الجلسات هتفضل مفتوحة وتتحصل بعد فتح وردية جديدة.',
          confirm: 'إغلاق برضه',
          danger: true,
          onConfirm: commit
        });
      } else {
        commit();
      }
    },

    /* ===== reports ===== */
    reportPeriod: function (d) {
      App.reportPeriod = d.period || 'today';
      App.render();
    },
    shareReport: function () {
      const d = App.reportData(App.reportPeriod || 'today');
      const text = [
        App.state.shop.name + ' — تقرير ' + (App.reportPeriod === 'today' ? 'اليوم' : App.reportPeriod === 'week' ? 'آخر 7 أيام' : 'آخر 30 يوم'),
        'الإيراد: ' + App.money(d.revenue),
        'الفواتير: ' + d.count + ' · متوسط ' + App.money(d.avg),
        'الجلسات: ' + d.sessionCount + ' · إشغال ' + Math.round(d.util) + '%',
        'الكافيه: ' + App.money(d.cafeRevenue),
        'طرق الدفع: نقدي ' + App.money(d.pay.cash) + ' · فيزا ' + App.money(d.pay.card) + ' · محفظة ' + App.money(d.pay.wallet) + ' · آجل ' + App.money(d.pay.debt),
        '',
        'أفضل الأصناف:',
        d.top.map(function (t, i) { return (i + 1) + '. ' + t.name + ' — ' + t.qty + ' مبيع · ' + App.money(t.revenue); }).join('\n')
      ].join('\n');
      shareText('تقرير ' + App.state.shop.name, text);
    },

    /* ===== customers ===== */
    addCustomer: function () { App.openSheet(App.sheets.addCustomer()); },
    saveCustomer: function (d) {
      const name = String(d.name || '').trim();
      if (!name) { App.toast('اكتب اسم العميل', 'error'); return; }
      if (App.state.customers.some(function (c) { return c.name === name; })) { App.toast('العميل موجود بالفعل', 'error'); return; }
      App.state.customers.push({ id: App.uid('c'), name: name, phone: String(d.phone || '').trim(), balance: 0 });
      App.save();
      App.closeSheet();
      App.render();
      App.toast('تمت إضافة ' + name);
    },
    settleCustomer: function (d) {
      const sheet = App.sheets.settleCustomer(d.customer);
      if (sheet) App.openSheet(sheet);
    },
    settleCustomerSubmit: function (d) {
      if (!requireShift()) return;
      const c = App.customer(d.customerId);
      if (!c) return;
      const amount = Math.max(0, Number(d.amount) || 0);
      if (!amount) { App.toast('اكتب المبلغ', 'error'); return; }
      if (amount > c.balance) { App.toast('المبلغ أكبر من الرصيد', 'error'); return; }
      c.balance -= amount;
      App.state.shift.movements.push({
        id: App.uid('mv'),
        type: 'in',
        amount: amount,
        note: 'تحصيل دين — ' + c.name + (d.note ? ' · ' + d.note : ''),
        at: new Date().toISOString()
      });
      App.save();
      App.closeSheet();
      App.render();
      App.toast('تم تحصيل ' + App.money(amount) + ' من ' + c.name);
    },

    /* ===== settings ===== */
    saveSettings: function (d) {
      const st = App.state;
      st.shop.name = String(d.shopName || st.shop.name).trim();
      st.shop.branch = String(d.branch || st.shop.branch).trim();
      st.shop.owner = String(d.owner || st.shop.owner).trim();
      st.settings.rates = {
        ps5vip: Math.max(0, Number(d.rate_ps5vip) || 0),
        ps5: Math.max(0, Number(d.rate_ps5) || 0),
        ps4: Math.max(0, Number(d.rate_ps4) || 0),
        pool: Math.max(0, Number(d.rate_pool) || 0)
      };
      st.settings.lowStock = Math.max(0, Number(d.lowStock) || 0);
      st.settings.longSessionHours = Math.max(1, Number(d.longHours) || 4);
      st.devices.forEach(function (device) {
        if (st.settings.rates[device.type] != null) device.rate = st.settings.rates[device.type];
      });
      App.save();
      App.closeSheet();
      App.render();
      App.toast('تم حفظ الإعدادات');
    },
    addPackage: function (d) {
      const name = String(d.pkgName || '').trim();
      const minutes = Math.max(15, Number(d.pkgMinutes) || 0);
      const price = Math.max(1, Number(d.pkgPrice) || 0);
      if (!name) { App.toast('اكتب اسم الباقة', 'error'); return; }
      App.state.settings.packages.push({ id: App.uid('p'), name: name, minutes: minutes, price: price });
      App.save();
      App.openSheet(App.sheets.settings());
      App.toast('تمت إضافة الباقة');
    },
    deletePackage: function (d) {
      const pkg = App.state.settings.packages.find(function (p) { return p.id === d.package; });
      if (!pkg) return;
      App.confirm({
        title: 'حذف باقة ' + pkg.name,
        message: 'الباقة هتتشال من قائمة الباقات الجديدة. الجلسات الحالية مش هتتأثر.',
        confirm: 'حذف',
        danger: true,
        onConfirm: function () {
          App.state.settings.packages = App.state.settings.packages.filter(function (p) { return p.id !== pkg.id; });
          App.save();
          App.openSheet(App.sheets.settings());
          App.toast('تم حذف الباقة');
        }
      });
    },
    resetData: function () {
      App.confirm({
        title: 'إعادة ضبط النموذج',
        message: 'كل التعديلات والجلسات والفواتير المحلية هتتمسح، وترجع البيانات التجريبية الأصلية.',
        confirm: 'إعادة الضبط',
        danger: true,
        onConfirm: function () { App.reset(); }
      });
    }
  };
})();
