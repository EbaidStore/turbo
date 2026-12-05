/* شيتات الجلسات والأجهزة والكافيه */
(function () {
  const App = window.App;
  const Seed = window.Seed;
  if (!App) return;

  App.sheets = App.sheets || {};

  function icon(name) { return App.icon(name); }
  function customerDatalist() {
    return '<datalist id="customerNames">' + App.state.customers.map(function (c) {
      return '<option value="' + App.esc(c.name) + '"></option>';
    }).join('') + '</datalist>';
  }
  function methodButtons(selected, includeDebt) {
    const keys = includeDebt ? ['cash', 'card', 'wallet', 'debt'] : ['cash', 'card', 'wallet'];
    return '<div class="methods">' + keys.map(function (k) {
      const m = App.METHOD_META[k];
      return '<button type="button" class="method ' + (k === selected ? 'active' : '') + '" data-action="pickMethod" data-method="' + k + '">' + icon(m.icon) + m.label + '</button>';
    }).join('') + '</div><input type="hidden" name="method" id="payMethod" value="' + selected + '">';
  }
  function alertAttrs(a) {
    let out = 'data-action="' + a.action + '"';
    if (a.device) out += ' data-device="' + a.device + '"';
    if (a.session) out += ' data-session="' + a.session + '"';
    if (a.route) out += ' data-route="' + a.route + '"';
    return out;
  }

  /* ===== فتح جلسة ===== */
  App.sheets.openSession = function (deviceId) {
    const free = App.state.devices.filter(function (d) { return App.deviceStatus(d) === 'free'; });
    if (!free.length) {
      return {
        title: 'فتح جلسة',
        sub: 'لا يوجد جهاز متاح حالياً',
        body: '<div class="empty"><div class="ei">' + icon('i-gamepad') + '</div><h3>كل الأجهزة مشغولة</h3><p>اقفل جلسة أو انقل جهازاً للصيانة، وبعدها افتح جلسة جديدة.</p><button class="btn btn-soft btn-sm" data-action="go" data-route="devices">عرض الأجهزة</button></div>'
      };
    }
    const selected = free.find(function (d) { return d.id === deviceId; }) || free[0];
    const packages = App.state.settings.packages;
    const defPkg = packages.find(function (p) { return p.id === 'p2'; }) || packages[0];
    const body =
      '<form data-action="startSession" id="startSessionForm">' +
        '<div class="field"><span>الجهاز</span><select name="deviceId">' +
          free.map(function (d) {
            return '<option value="' + d.id + '"' + (d.id === selected.id ? ' selected' : '') + '>' + App.esc(d.name) + ' — ' + App.num(d.rate) + ' ج.م/س</option>';
          }).join('') +
        '</select></div>' +
        '<div class="field"><span>العميل (اختياري)</span><input name="customer" list="customerNames" placeholder="اسم العميل أو اتركه زائر" autocomplete="off">' + customerDatalist() + '</div>' +
        '<div class="field"><span>نوع الوقت</span>' +
          '<div class="seg teal" id="sessModeSeg">' +
            '<button type="button" class="active" data-action="pickSessionMode" data-mode="open">وقت مفتوح</button>' +
            '<button type="button" data-action="pickSessionMode" data-mode="package">باقة</button>' +
          '</div>' +
          '<input type="hidden" name="mode" id="sessMode" value="open">' +
        '</div>' +
        '<div id="openModeBox">' +
          '<div class="hint-box">' + icon('i-clock') + '<div>الوقت المفتوح يُحسب بالدقيقة على سعر ساعة الجهاز. تقدر تغلقه في أي وقت.</div></div>' +
        '</div>' +
        '<div id="pkgBox" hidden>' +
          '<div class="choices" id="pkgChoices">' +
            packages.map(function (p) {
              return '<button type="button" class="choice' + (p.id === defPkg.id ? ' active' : '') + '" data-action="pickPackage" data-package="' + p.id + '">' +
                '<b>' + App.esc(p.name) + '</b><span>' + p.minutes + ' دقيقة</span><div class="p num">' + App.money(p.price) + '</div></button>';
            }).join('') +
          '</div>' +
          '<input type="hidden" name="packageId" id="sessPackage" value="' + defPkg.id + '">' +
        '</div>' +
        '<div class="hint-box" style="margin-top:12px;margin-bottom:0">' + icon('i-gamepad') + '<div>بعد البدء تقدر تمدد، تنقل، توقف، تفتح طلب كافيه، أو تنهي وتحصّل من نفس الموبايل.</div></div>' +
      '</form>';
    return {
      title: 'فتح جلسة',
      sub: free.length + ' جهاز متاح · اختر الجهاز ونوع الوقت',
      body: body,
      foot: '<button class="btn btn-primary" type="submit" form="startSessionForm">' + icon('i-play') + ' بدء الجلسة</button>'
    };
  };

  /* ===== تفاصيل جهاز ===== */
  App.sheets.device = function (deviceId) {
    const d = App.device(deviceId);
    if (!d) return null;
    const s = App.sessionFor(d.id);
    const status = App.deviceStatus(d);
    if (s) {
      const rem = App.sessionRemaining(s);
      const progress = s.mode === 'package'
        ? App.clamp(App.elapsedMin(s) / Math.max(1, s.plannedMin) * 100, 0, 100)
        : App.clamp(App.elapsedMin(s) / ((App.state.settings.longSessionHours || 4) * 60) * 100, 0, 100);
      const over = rem != null && rem < 0;
      const orders = App.ordersForDevice(d.id);
      const ordersTotal = orders.reduce(function (a, o) { return a + o.total; }, 0);
      const body =
        '<div class="device-detail-hero">' +
          '<div><div class="tiny muted">' + App.esc(App.typeLabel(d.type)) + ' · ' + App.esc(d.zone) + '</div>' +
            '<h2 style="font-size:20px;font-weight:900;margin-top:2px">' + App.esc(d.name) + '</h2>' +
            '<div class="tiny muted">' + App.esc(s.customer || 'زائر') + ' · بدأت ' + App.timeHM(s.startedAt) + '</div></div>' +
          '<span class="badge busy"><i class="dot"></i>' + (s.pausedAt ? 'موقوف مؤقتاً' : 'مشغول') + '</span>' +
        '</div>' +
        '<div class="card" style="text-align:center;padding:16px">' +
          '<div class="big num" style="font-size:34px;font-weight:900;letter-spacing:-1px;color:' + (over ? 'var(--red)' : 'var(--amber)') + '" data-timer="' + s.id + '">' + App.clock(App.elapsedMs(s)) + '</div>' +
          '<div class="tiny muted" style="margin-top:1px">' + (s.mode === 'package' ? App.esc(s.packageName) + ' · ' + App.dur(s.plannedMin) : 'وقت مفتوح · ' + App.num(s.rate) + ' ج.م/ساعة') + '</div>' +
          '<div class="big num" style="font-size:20px;font-weight:900;margin-top:7px;color:var(--teal)" data-cost="' + s.id + '">' + App.money(App.sessionCost(s)) + '</div>' +
          '<div class="progress ' + (over ? 'over' : '') + '"><i style="width:' + progress + '%"></i></div>' +
          '<div class="between tiny muted"><span data-remaining="' + s.id + '">' + (rem == null ? 'بدون حد' : rem >= 0 ? 'متبقي ' + App.dur(rem) : 'متأخر ' + App.dur(-rem)) + '</span><span>' + (s.pausedAt ? 'الوقت متوقف' : 'الوقت شغال') + '</span></div>' +
        '</div>' +
        (orders.length ?
          '<div class="sec" style="margin-top:14px"><div class="sec-head"><div class="sec-title">طلبات على الجهاز</div><span class="tiny" style="color:var(--teal);font-weight:800">' + App.money(ordersTotal) + '</span></div>' +
            '<div class="card tight" style="margin-top:0">' + orders.map(function (o) {
              return '<div class="line"><span class="k">' + App.esc(o.items.map(function (i) { return i.name + ' ×' + i.qty; }).join('، ')) + '</span><span class="v">' + App.money(o.total) + '</span></div>';
            }).join('') + '</div>' +
          '</div>' : '') +
        '<div class="action-grid">' +
          '<button class="btn btn-soft" data-action="extendSheet" data-session="' + s.id + '">' + icon('i-plus') + (s.mode === 'package' ? ' تمديد الوقت' : ' تحويل لباقة') + '</button>' +
          '<button class="btn btn-soft" data-action="togglePause" data-session="' + s.id + '">' + icon(s.pausedAt ? 'i-play' : 'i-pause') + (s.pausedAt ? ' استئناف' : ' إيقاف مؤقت') + '</button>' +
          '<button class="btn btn-soft" data-action="transferSheet" data-session="' + s.id + '">' + icon('i-transfer') + ' نقل الجهاز</button>' +
          '<button class="btn btn-soft" data-action="orderForDevice" data-device="' + d.id + '">' + icon('i-cup') + ' طلب كافيه</button>' +
          '<button class="btn btn-ghost" data-action="editDevice" data-device="' + d.id + '">' + icon('i-edit') + ' تعديل الجهاز</button>' +
        '</div>' +
        '<div class="hint-box" style="margin-top:12px;margin-bottom:0">' + icon('i-receipt') + '<div>الإنهاء هيعمل فاتورة بالوقت + الطلبات غير المدفوعة، وتقدر تضيف خصم وتختار طريقة الدفع.</div></div>';
      return {
        title: d.name,
        sub: 'إدارة الجلسة والتحصيل',
        body: body,
        foot: '<button class="btn btn-danger" data-action="endSessionSheet" data-session="' + s.id + '">' + icon('i-stop') + ' إنهاء وتحصيل</button>'
      };
    }

    const body =
      '<div class="device-detail-hero">' +
        '<div><div class="tiny muted">' + App.esc(App.typeLabel(d.type)) + ' · ' + App.esc(d.zone) + '</div>' +
          '<h2 style="font-size:20px;font-weight:900;margin-top:2px">' + App.esc(d.name) + '</h2>' +
          '<div class="tiny muted">السعر: ' + App.num(d.rate) + ' ج.م / ساعة' + (d.note ? ' · ' + App.esc(d.note) : '') + '</div></div>' +
        '<span class="badge ' + status + '"><i class="dot"></i>' + (status === 'maintenance' ? 'صيانة' : 'متاح') + '</span>' +
      '</div>' +
      '<div class="card" style="text-align:center;padding:18px">' +
        '<div class="big" style="font-size:28px;font-weight:900;color:' + (status === 'maintenance' ? 'var(--red)' : 'var(--green)') + '">' + (status === 'maintenance' ? 'خارج الخدمة' : 'جاهز للعب') + '</div>' +
        '<div class="tiny muted" style="margin-top:3px">' + (status === 'maintenance' ? 'أصلحه وبعدها رجّعه للخدمة' : 'افتح جلسة أو حوّله للصيانة') + '</div>' +
      '</div>' +
      '<div class="action-grid">' +
        (status === 'free' ? '<button class="btn btn-primary" data-action="openSession" data-device="' + d.id + '">' + icon('i-play') + ' فتح جلسة</button>' : '') +
        (status === 'maintenance'
          ? '<button class="btn btn-primary" data-action="maintenanceDevice" data-device="' + d.id + '">' + icon('i-check') + ' إعادة للخدمة</button>'
          : '<button class="btn btn-warn" data-action="maintenanceDevice" data-device="' + d.id + '">' + icon('i-wrench') + ' إرسال للصيانة</button>') +
        '<button class="btn btn-soft" data-action="editDevice" data-device="' + d.id + '">' + icon('i-edit') + ' تعديل البيانات</button>' +
      '</div>' +
      '<div class="hint-box" style="margin-top:12px;margin-bottom:0">' + icon('i-settings') + '<div>إضافة الأجهزة وتعديل أسعارها وصيانتها كلها من الموبايل، بدون الرجوع للكمبيوتر.</div></div>';
    return {
      title: d.name,
      sub: 'بيانات الجهاز',
      body: body,
      foot: status === 'free' ? '<button class="btn btn-primary" data-action="openSession" data-device="' + d.id + '">' + icon('i-play') + ' فتح جلسة</button>' : null
    };
  };

  /* ===== تمديد / تحويل باقة ===== */
  App.sheets.extend = function (sessionId) {
    const s = App.session(sessionId);
    if (!s) return null;
    const d = App.device(s.deviceId);
    if (s.mode === 'package') {
      const rem = App.sessionRemaining(s);
      const options = [
        { min: 30, price: Math.ceil(s.rate / 2) },
        { min: 60, price: s.rate },
        { min: 120, price: s.rate * 2 }
      ];
      return {
        title: 'تمديد الوقت',
        sub: d ? d.name : '',
        body:
          '<div class="hint-box">' + icon('i-clock') + '<div>الباقة الحالية: <b>' + App.esc(s.packageName) + '</b> · ' + (rem >= 0 ? 'متبقي ' + App.dur(rem) : 'متأخر ' + App.dur(-rem)) + '</div></div>' +
          '<div class="choices" style="grid-template-columns:1fr">' +
            options.map(function (o) {
              return '<button class="choice" data-action="extendSession" data-session="' + s.id + '" data-min="' + o.min + '"><b>+ ' + App.dur(o.min) + '</b><span>يُضاف لوقت الباقة</span><div class="p num">' + App.money(o.price) + '</div></button>';
            }).join('') +
          '</div>' +
          '<div class="hint-box" style="margin-top:12px;margin-bottom:0">' + icon('i-alert') + '<div>الإضافات تتحسب مع الفاتورة النهائية، وأي تجاوز بعد نهاية الوقت يُحسب بالدقيقة.</div></div>'
      };
    }
    const costNow = App.sessionCost(s);
    return {
      title: 'تحويل لباقة',
      sub: d ? d.name : 'وقت مفتوح',
      body:
        '<div class="hint-box">' + icon('i-clock') + '<div>الجلسة مفتوحة منذ <b>' + App.dur(App.elapsedMin(s)) + '</b> وتكلفتها الحالية <b>' + App.money(costNow) + '</b>. التحويل يثبّت الوقت الحالي ويضيف باقة جديدة.</div></div>' +
        '<div class="choices" style="grid-template-columns:1fr">' +
          App.state.settings.packages.map(function (p) {
            return '<button class="choice" data-action="convertPackage" data-session="' + s.id + '" data-package="' + p.id + '"><b>' + App.esc(p.name) + '</b><span>' + p.minutes + ' دقيقة إضافية</span><div class="p num">' + App.money(costNow + p.price) + '</div></button>';
          }).join('') +
        '</div>'
    };
  };

  /* ===== نقل جهاز ===== */
  App.sheets.transfer = function (sessionId) {
    const s = App.session(sessionId);
    if (!s) return null;
    const free = App.state.devices.filter(function (d) { return App.deviceStatus(d) === 'free'; });
    return {
      title: 'نقل الجلسة',
      sub: 'اختر جهازاً متاحاً',
      body: (free.length
        ? '<div class="choices" style="grid-template-columns:1fr">' + free.map(function (d) {
            return '<button class="choice" data-action="transferSession" data-session="' + s.id + '" data-device="' + d.id + '"><b>' + App.esc(d.name) + '</b><span>' + App.esc(d.zone) + ' · ' + App.num(d.rate) + ' ج.م/ساعة</span><div class="p">متاح</div></button>';
          }).join('') + '</div>'
        : '<div class="empty"><div class="ei">' + icon('i-gamepad') + '</div><h3>لا يوجد جهاز متاح</h3><p>أنهِ جلسة أو أفرغ جهازاً أولاً.</p></div>') +
        '<div class="hint-box" style="margin-top:12px;margin-bottom:0">' + icon('i-transfer') + '<div>الوقت والطلبات ينتقلوا مع الجلسة، وسعر الساعة يتغير لسعر الجهاز الجديد.</div></div>'
    };
  };

  /* ===== إنهاء وتحصيل ===== */
  App.sheets.endSession = function (sessionId) {
    const s = App.session(sessionId);
    if (!s) return null;
    const d = App.device(s.deviceId);
    const orders = App.ordersForDevice(s.deviceId);
    const ordersTotal = orders.reduce(function (a, o) { return a + o.total; }, 0);
    const timeCost = App.sessionCost(s);
    const includeDebt = !!s.customer;
    return {
      title: 'إنهاء الجلسة',
      sub: d ? d.name + ' · ' + App.dur(App.elapsedMin(s)) : '',
      body:
        '<form data-action="confirmEndSession" id="endSessionForm">' +
          '<input type="hidden" name="sessionId" value="' + s.id + '">' +
          '<div class="invoice-box" style="margin-top:0">' +
            '<div class="ib-row"><span>وقت اللعب (' + App.dur(App.elapsedMin(s)) + ')</span><b>' + App.money(timeCost) + '</b></div>' +
            orders.map(function (o) {
              return '<div class="ib-row"><span>' + App.esc(o.items.map(function (i) { return i.name + ' ×' + i.qty; }).join('، ')) + '</span><b>' + App.money(o.total) + '</b></div>';
            }).join('') +
            '<div class="ib-row"><span>خصم</span><b id="invDiscount">0 ج.م</b></div>' +
            '<div class="ib-total"><span>الإجمالي المطلوب</span><b id="invTotal">' + App.money(timeCost + ordersTotal) + '</b></div>' +
          '</div>' +
          '<div class="field" style="margin-top:12px"><span>خصم (اختياري)</span><div class="input-suffix"><input type="number" name="discount" min="0" max="' + (timeCost + ordersTotal) + '" value="0" inputmode="numeric" data-calc="invoice" data-session="' + s.id + '"><span>ج.م</span></div></div>' +
          '<div class="field"><span>طريقة الدفع</span>' + methodButtons('cash', includeDebt) + '</div>' +
          (includeDebt ? '<div class="hint-box">' + icon('i-users') + '<div>الدفع «آجل» يضيف المبلغ على رصيد <b>' + App.esc(s.customer) + '</b>.</div></div>' : '<div class="hint-box">' + icon('i-user') + '<div>الجلسة بدون اسم عميل، فمتاح الدفع نقدي أو فيزا أو محفظة.</div></div>') +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-receipt') + '<div>هيتم إنشاء فاتورة وإخلاء الجهاز، والطلبات غير المدفوعة تتحسب هنا.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="endSessionForm">' + icon('i-check') + ' تحصيل وإغلاق</button>'
    };
  };

  App.sheets.invoiceSuccess = function (invoiceId) {
    const inv = App.state.invoices.find(function (i) { return i.id === invoiceId; });
    if (!inv) return null;
    const method = App.METHOD_META[inv.method] || App.METHOD_META.cash;
    const d = inv.deviceId ? App.device(inv.deviceId) : null;
    return {
      title: inv.method === 'debt' ? 'تم تسجيل الآجل' : 'تم التحصيل',
      sub: inv.id + ' · ' + App.timeHM(inv.at),
      body:
        '<div class="success-hero"><div class="sc">' + icon(inv.method === 'debt' ? 'i-users' : 'i-check') + '</div><h3>' + App.money(inv.total) + '</h3><p>' + method.label + ' · ' + (d ? App.esc(d.name) : 'كافيه') + '</p></div>' +
        '<div class="invoice-box" style="margin-top:0">' +
          inv.items.map(function (it) {
            return '<div class="ib-row"><span>' + App.esc(it.name) + (it.qty > 1 ? ' ×' + it.qty : '') + '</span><b>' + App.money(it.price * it.qty) + '</b></div>';
          }).join('') +
          (inv.discount ? '<div class="ib-row"><span>خصم</span><b>− ' + App.money(inv.discount) + '</b></div>' : '') +
          '<div class="ib-total"><span>الإجمالي</span><b>' + App.money(inv.total) + '</b></div>' +
          '<div class="ib-meta">' + App.esc(App.state.shop.name) + ' · ' + App.esc(App.state.shop.branch) + ' · ' + App.esc(inv.id) + '</div>' +
        '</div>' +
        (inv.customer ? '<div class="hint-box" style="margin-top:12px;margin-bottom:0">' + icon('i-users') + '<div>العميل: <b>' + App.esc(inv.customer) + '</b>' + (inv.method === 'debt' ? ' — تم إضافة المبلغ على حسابه.' : '') + '</div></div>' : ''),
      foot: '<button class="btn btn-soft" data-action="shareInvoice" data-invoice="' + inv.id + '">' + icon('i-share') + ' مشاركة</button>' +
            '<button class="btn btn-primary" data-action="closeSheet">تم</button>'
    };
  };

  /* ===== سلة الكافيه ===== */
  App.sheets.cart = function () {
    const lines = App.cartLines();
    if (!lines.length) {
      return {
        title: 'السلة',
        sub: 'لا توجد أصناف',
        body: '<div class="empty"><div class="ei">' + icon('i-cup') + '</div><h3>السلة فاضية</h3><p>اختر أصناف من المنيو الأول.</p><button class="btn btn-soft btn-sm" data-action="cafeTab" data-tab="menu">فتح المنيو</button></div>'
      };
    }
    const busy = App.state.devices.filter(function (d) { return App.deviceStatus(d) === 'busy'; });
    const body =
      '<form data-action="submitOrder" id="cartForm">' +
        '<div class="card tight" style="margin-bottom:11px">' +
          lines.map(function (l) {
            return '<div class="cart-line"><span class="cn">' + App.esc(l.item.name) + '</span>' +
              '<span class="qty"><button type="button" data-action="cartQty" data-item="' + l.item.id + '" data-delta="-1">−</button><b>' + l.qty + '</b><button type="button" data-action="cartQty" data-item="' + l.item.id + '" data-delta="1">+</button></span>' +
              '<span class="cp num">' + App.money(l.item.price * l.qty) + '</span></div>';
          }).join('') +
          '<div class="divider"></div>' +
          '<div class="between"><span class="tiny muted">الإجمالي</span><b style="color:var(--teal);font-size:16px" class="num">' + App.money(App.cartTotal()) + '</b></div>' +
        '</div>' +
        '<div class="field"><span>الطلب على</span><select name="target">' +
          '<option value="">اختر الجهاز أو نوع الطلب</option>' +
          '<option value="takeaway"' + (App.cart.target === 'takeaway' ? ' selected' : '') + '>تيك أواي — يُحصل فوراً</option>' +
          '<option value="table"' + (App.cart.target === 'table' ? ' selected' : '') + '>طاولة</option>' +
          busy.map(function (d) { return '<option value="' + d.id + '"' + (App.cart.target === d.id ? ' selected' : '') + '>' + App.esc(d.name) + ' — على الجلسة</option>'; }).join('') +
        '</select></div>' +
        '<div class="field"><span>ملاحظة للمطبخ (اختياري)</span><input name="note" placeholder="مثال: بدون سكر / سريع"></div>' +
        '<div class="hint-box" style="margin-bottom:0">' + icon('i-cup') + '<div>الطلب المرتبط بجهاز يتضاف لفاتورة الجلسة عند الإنهاء. تيك أواي أو طاولة يتحصل من شاشة الطلبات.</div></div>' +
      '</form>';
    return {
      title: 'السلة',
      sub: lines.length + ' أصناف · ' + App.money(App.cartTotal()),
      body: body,
      foot: '<button class="btn btn-ghost" style="max-width:92px" data-action="clearCart">' + icon('i-trash') + '</button>' +
            '<button class="btn btn-primary" type="submit" form="cartForm">' + icon('i-check') + ' إرسال الطلب</button>'
    };
  };

  /* ===== تحصيل طلب ===== */
  App.sheets.payOrder = function (orderId) {
    const o = App.order(orderId);
    if (!o) return null;
    return {
      title: 'تحصيل الطلب',
      sub: o.id.toUpperCase() + ' · ' + App.esc(o.target),
      body:
        '<form data-action="payOrderSubmit" id="payOrderForm">' +
          '<input type="hidden" name="orderId" value="' + o.id + '">' +
          '<div class="invoice-box" style="margin-top:0">' +
            o.items.map(function (i) {
              return '<div class="ib-row"><span>' + App.esc(i.name) + ' × ' + i.qty + '</span><b>' + App.money(i.price * i.qty) + '</b></div>';
            }).join('') +
            '<div class="ib-total"><span>الإجمالي</span><b>' + App.money(o.total) + '</b></div>' +
          '</div>' +
          '<div class="field" style="margin-top:12px"><span>طريقة الدفع</span>' + methodButtons('cash', false) + '</div>' +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-receipt') + '<div>التحصيل ينشئ فاتورة كافيه مستقلة ويحوّل الطلب إلى مدفوع.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="payOrderForm">' + icon('i-cash') + ' تحصيل ' + App.money(o.total) + '</button>'
    };
  };

  /* ===== التنبيهات ===== */
  App.sheets.alerts = function () {
    const alerts = App.alerts();
    return {
      title: 'التنبيهات',
      sub: alerts.length + ' عنصر يحتاج متابعة',
      body: alerts.length ? alerts.map(function (a) {
        const color = a.tone === 'red' ? 'var(--red)' : a.tone === 'amber' ? 'var(--amber)' : a.tone === 'violet' ? 'var(--violet)' : 'var(--teal)';
        return '<div class="flow" style="padding:11px 0">' +
          '<span class="fi" style="background:rgba(255,255,255,.05);color:' + color + '">' + icon(a.icon) + '</span>' +
          '<span class="fm"><b>' + App.esc(a.title) + '</b><span>' + App.esc(a.text) + '</span></span>' +
          '<button class="btn btn-soft btn-sm" ' + alertAttrs(a) + '>' + App.esc(a.label) + '</button>' +
        '</div>';
      }).join('') : '<div class="empty"><div class="ei">' + icon('i-check') + '</div><h3>كله تمام</h3><p>لا توجد تنبيهات حالياً.</p></div>',
      foot: '<button class="btn btn-ghost" data-action="closeSheet">تم</button>'
    };
  };
})();
