/* شيتات الوردية والإعدادات والعملاء */
(function () {
  const App = window.App;
  const Seed = window.Seed;
  if (!App) return;

  App.sheets = App.sheets || {};
  function icon(n) { return App.icon(n); }

  /* ===== مصروف ===== */
  App.sheets.expense = function () {
    if (!App.state.shift) {
      return {
        title: 'إضافة مصروف',
        sub: 'الوردية مقفولة',
        body: '<div class="empty"><div class="ei">' + icon('i-wallet') + '</div><h3>افتح الوردية أولاً</h3><p>المصروفات تتحسب على الوردية المفتوحة عشان تقرير الدرج يطلع مظبوط.</p><button class="btn btn-primary btn-sm" data-action="openShiftSheet">فتح وردية</button></div>'
      };
    }
    return {
      title: 'إضافة مصروف',
      sub: 'يُخصم من نقدية الدرج',
      body:
        '<form data-action="addExpense" id="expenseForm">' +
          '<div class="field"><span>المبلغ</span><div class="input-suffix"><input type="number" name="amount" min="1" placeholder="0" inputmode="decimal" required><span>ج.م</span></div></div>' +
          '<div class="field"><span>النوع</span><select name="category"><option>بوفيه</option><option>صيانة</option><option>نظافة</option><option>إيجار</option><option>مواصلات</option><option>أخرى</option></select></div>' +
          '<div class="field"><span>الوصف</span><input name="note" placeholder="مثال: شاي وقهوة للعمال" required></div>' +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-receipt') + '<div>المصروف يظهر في حركة الدرج ويقلل النقدية المتوقعة عند الإغلاق.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="expenseForm">' + icon('i-plus') + ' تسجيل المصروف</button>'
    };
  };

  /* ===== حركة نقدية ===== */
  App.sheets.cashMove = function () {
    if (!App.state.shift) {
      return {
        title: 'حركة نقدية',
        sub: 'الوردية مقفولة',
        body: '<div class="empty"><div class="ei">' + icon('i-wallet') + '</div><h3>افتح الوردية أولاً</h3><p>حركات الإيداع والسحب بتتسجل على وردية مفتوحة.</p><button class="btn btn-primary btn-sm" data-action="openShiftSheet">فتح وردية</button></div>'
      };
    }
    return {
      title: 'حركة نقدية',
      sub: 'إيداع أو سحب من الدرج',
      body:
        '<form data-action="addCashMove" id="cashMoveForm">' +
          '<div class="field"><span>نوع الحركة</span>' +
            '<div class="seg teal" id="moveTypeSeg">' +
              '<button type="button" class="active" data-action="pickMoveType" data-type="in">إيداع للدرج</button>' +
              '<button type="button" data-action="pickMoveType" data-type="out">سحب من الدرج</button>' +
            '</div>' +
            '<input type="hidden" name="type" id="moveType" value="in">' +
          '</div>' +
          '<div class="field"><span>المبلغ</span><div class="input-suffix"><input type="number" name="amount" min="1" placeholder="0" inputmode="decimal" required><span>ج.م</span></div></div>' +
          '<div class="field"><span>البيان</span><input name="note" placeholder="مثال: فكة إضافية / سحب للمالك" required></div>' +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-transfer') + '<div>الإيداع يزيد النقدية المتوقعة، والسحب يقللها. الحركة لا تُحسب إيراد.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="cashMoveForm">' + icon('i-check') + ' تسجيل الحركة</button>'
    };
  };

  /* ===== فتح وردية ===== */
  App.sheets.openShift = function () {
    return {
      title: 'فتح وردية',
      sub: 'ابدأ بفكة الدرج',
      body:
        '<form data-action="startShift" id="openShiftForm">' +
          '<div class="field"><span>فكة البداية</span><div class="input-suffix"><input type="number" name="float" min="0" value="500" inputmode="decimal" required><span>ج.م</span></div></div>' +
          '<div class="field"><span>المسؤول</span><input name="openedBy" value="' + App.esc(App.state.shop.owner) + '" required></div>' +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-wallet') + '<div>الفكة هي النقدية الموجودة في الدرج قبل أي مبيعات. كل المبيعات والحركات هتتحسب عليها.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="openShiftForm">' + icon('i-play') + ' بدء الوردية</button>'
    };
  };

  /* ===== إغلاق وردية ===== */
  App.sheets.closeShift = function () {
    const shift = App.state.shift;
    if (!shift) return null;
    const t = App.shiftTotals();
    return {
      title: 'إغلاق الوردية',
      sub: 'مطابقة الدرج قبل التسليم',
      body:
        '<div class="card tight" style="margin-bottom:11px">' +
          '<div class="line"><span class="k">فكة البداية</span><span class="v">' + App.money(shift.float) + '</span></div>' +
          '<div class="line"><span class="k">مبيعات نقدية</span><span class="v">+ ' + App.money(t.cash) + '</span></div>' +
          '<div class="line"><span class="k">إيداع نقدي</span><span class="v">+ ' + App.money(t.in) + '</span></div>' +
          '<div class="line"><span class="k">سحب نقدي</span><span class="v minus">− ' + App.money(t.out) + '</span></div>' +
          '<div class="line"><span class="k">مصروفات</span><span class="v minus">− ' + App.money(t.expenses) + '</span></div>' +
          '<div class="line" style="padding-top:10px"><span class="k"><b style="color:var(--text)">النقدية المتوقعة</b></span><span class="v" style="color:var(--teal);font-size:14px">' + App.money(t.expected) + '</span></div>' +
        '</div>' +
        '<form data-action="closeShift" id="closeShiftForm">' +
          '<div class="field"><span>النقدية المعدودة فعلياً</span><div class="input-suffix"><input type="number" name="counted" min="0" placeholder="اكتب المبلغ الموجود في الدرج" inputmode="decimal" data-calc="variance" data-expected="' + t.expected + '" required><span>ج.م</span></div></div>' +
          '<div class="card tight" style="margin-bottom:11px"><div class="between"><span class="tiny muted">الفرق (معدود − متوقع)</span><span class="v" id="varianceVal">—</span></div></div>' +
          '<div class="field"><span>ملاحظة الإغلاق (اختياري)</span><input name="note" placeholder="مثال: تسليم للمالك / فرق فكة"></div>' +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-alert') + '<div>بعد الإغلاق مش هتقدر تضيف مبيعات على الوردية دي. لو في فرق كبير راجعه قبل التأكيد.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-danger" type="submit" form="closeShiftForm">' + icon('i-stop') + ' تأكيد الإغلاق</button>'
    };
  };

  App.sheets.shiftClosed = function (closed) {
    if (!closed) return null;
    return {
      title: 'تم إغلاق الوردية',
      sub: App.dateTime(closed.closedAt) + ' · ' + App.esc(closed.openedBy),
      body:
        '<div class="success-hero"><div class="sc">' + icon('i-check') + '</div><h3>الوردية اتقفلت</h3><p>' + App.money(closed.sales) + ' مبيعات · ' + closed.invoices + ' فاتورة</p></div>' +
        '<div class="invoice-box" style="margin-top:0">' +
          '<div class="ib-row"><span>فكة البداية</span><b>' + App.money(closed.float) + '</b></div>' +
          '<div class="ib-row"><span>النقدية المتوقعة</span><b>' + App.money(closed.expected) + '</b></div>' +
          '<div class="ib-row"><span>المعدود فعلياً</span><b>' + App.money(closed.counted) + '</b></div>' +
          '<div class="ib-total"><span>الفرق</span><b style="color:' + (closed.variance === 0 ? 'var(--green)' : closed.variance > 0 ? 'var(--amber)' : 'var(--red)') + '">' + (closed.variance === 0 ? 'مطابق' : (closed.variance > 0 ? '+' : '') + App.money(closed.variance)) + '</b></div>' +
          (closed.note ? '<div class="ib-meta">' + App.esc(closed.note) + '</div>' : '') +
        '</div>' +
        '<div class="hint-box" style="margin-top:12px;margin-bottom:0">' + icon('i-chart') + '<div>تقرير الوردية اتحفظ في السجل وتقدر تراجعه من شاشة الوردية.</div></div>',
      foot: '<button class="btn btn-soft" data-action="closeSheet">تم</button>' +
            '<button class="btn btn-primary" data-action="openShiftSheet">' + icon('i-play') + ' وردية جديدة</button>'
    };
  };

  /* ===== الإعدادات ===== */
  App.sheets.settings = function () {
    const st = App.state;
    const r = st.settings.rates;
    const types = [
      { k: 'ps5vip', label: 'PS5 VIP' },
      { k: 'ps5', label: 'PS5' },
      { k: 'ps4', label: 'PS4' },
      { k: 'pool', label: 'بلياردو' }
    ];
    const rateRows = types.map(function (t) {
      return '<div class="rate-row"><label>' + t.label + ' / ساعة</label><input type="number" min="0" name="rate_' + t.k + '" value="' + (r[t.k] || 0) + '" inputmode="numeric"></div>';
    }).join('');
    const pkgRows = st.settings.packages.map(function (p) {
      return '<div class="pkg-row"><div class="pm"><b>' + App.esc(p.name) + '</b><span>' + p.minutes + ' دقيقة</span></div><div class="pp num">' + App.money(p.price) + '</div>' +
        '<button type="button" class="icon-btn" style="color:var(--red)" data-action="deletePackage" data-package="' + p.id + '" aria-label="حذف الباقة">' + icon('i-trash') + '</button></div>';
    }).join('');

    return {
      title: 'الإعدادات',
      sub: 'الصالة والأسعار والباقات',
      body:
        '<form data-action="saveSettings" id="settingsForm">' +
          '<div class="field-row"><div class="field"><span>اسم الصالة</span><input name="shopName" value="' + App.esc(st.shop.name) + '" required></div>' +
          '<div class="field"><span>الفرع</span><input name="branch" value="' + App.esc(st.shop.branch) + '" required></div></div>' +
          '<div class="field"><span>المسؤول</span><input name="owner" value="' + App.esc(st.shop.owner) + '" required></div>' +
          '<div class="sec-head" style="margin-top:4px"><div class="sec-title">أسعار الساعة</div><span class="tiny muted">ج.م</span></div>' +
          rateRows +
          '<div class="hint-box" style="margin:4px 0 0">' + icon('i-tag') + '<div>حفظ السعر يحدّث كل أجهزة النوع ده. الجلسات الشغالة تحتفظ بسعرها القديم لحد ما تنتهي.</div></div>' +
          '<div class="field-row" style="margin-top:10px"><div class="field"><span>حد تنبيه المخزون</span><input type="number" min="0" name="lowStock" value="' + (st.settings.lowStock || 5) + '"></div>' +
          '<div class="field"><span>تنبيه الجلسة الطويلة (ساعة)</span><input type="number" min="1" name="longHours" value="' + (st.settings.longSessionHours || 4) + '"></div></div>' +
        '</form>' +
        '<div class="sec"><div class="sec-head"><div class="sec-title">الباقات</div><span class="tiny muted">' + st.settings.packages.length + ' باقة</span></div>' +
          pkgRows +
          '<form data-action="addPackage" id="addPackageForm" style="margin-top:9px;padding-top:10px;border-top:1px dashed var(--line-soft)">' +
            '<div class="field-row"><div class="field"><span>اسم الباقة</span><input name="pkgName" placeholder="مثال: 4 ساعات" required></div>' +
            '<div class="field"><span>المدة (دقيقة)</span><input type="number" name="pkgMinutes" min="15" step="15" placeholder="240" required></div></div>' +
            '<div class="field"><span>السعر</span><div class="input-suffix"><input type="number" name="pkgPrice" min="1" placeholder="120" required><span>ج.م</span></div></div>' +
            '<button class="btn btn-soft btn-sm btn-block" type="submit" form="addPackageForm">' + icon('i-plus') + ' إضافة باقة</button>' +
          '</form>' +
        '</div>' +
        '<div class="danger-zone"><button class="btn btn-danger btn-block btn-sm" data-action="resetData">' + icon('i-refresh') + ' إعادة ضبط البيانات التجريبية</button>' +
          '<p class="tiny muted" style="margin-top:7px;text-align:center">يمسح كل التعديلات المحلية ويرجع بيانات النموذج الأصلية.</p></div>' +
        '<p class="tiny muted center" style="margin-top:12px">شِفت · نموذج Phase 0 · نسخة ' + Seed.VERSION + '</p>',
      foot: '<button class="btn btn-primary" type="submit" form="settingsForm">' + icon('i-check') + ' حفظ الإعدادات</button>'
    };
  };

  /* ===== إضافة / تعديل جهاز ===== */
  App.sheets.deviceForm = function (deviceId) {
    const d = deviceId ? App.device(deviceId) : null;
    const isEdit = !!d;
    const session = d ? App.sessionFor(d.id) : null;
    const typeOptions = Object.keys(Seed.TYPES).map(function (k) {
      return '<option value="' + k + '"' + (d && d.type === k ? ' selected' : (!d && k === 'ps5' ? ' selected' : '')) + '>' + App.esc(Seed.TYPES[k].label) + '</option>';
    }).join('');
    return {
      title: isEdit ? 'تعديل جهاز' : 'إضافة جهاز',
      sub: isEdit ? d.name : 'جهاز جديد للصالة',
      body:
        '<form data-action="saveDevice" id="deviceForm">' +
          '<input type="hidden" name="id" value="' + (d ? d.id : '') + '">' +
          '<div class="field"><span>اسم الجهاز</span><input name="name" value="' + App.esc(d ? d.name : '') + '" placeholder="مثال: PS5 5" required></div>' +
          '<div class="field-row"><div class="field"><span>النوع</span><select name="type">' + typeOptions + '</select></div>' +
          '<div class="field"><span>المنطقة</span><input name="zone" value="' + App.esc(d ? d.zone : 'الصالة') + '" placeholder="VIP / الصالة"></div></div>' +
          '<div class="field"><span>سعر الساعة</span><div class="input-suffix"><input type="number" name="rate" min="0" value="' + (d ? d.rate : (App.state.settings.rates.ps5 || 40)) + '" inputmode="numeric" required><span>ج.م</span></div></div>' +
          '<div class="field"><span>ملاحظة (اختياري)</span><input name="note" value="' + App.esc(d ? d.note : '') + '" placeholder="مثال: يحتاج صيانة / جهاز جديد"></div>' +
          (session ? '<div class="hint-box">' + icon('i-alert') + '<div>الجهاز عليه جلسة شغالة. التعديل متاح، لكن الحذف غير مسموح إلا بعد إنهاء الجلسة.</div></div>' : '') +
          (isEdit && !session ? '<button type="button" class="btn btn-danger btn-sm btn-block" data-action="deleteDevice" data-device="' + d.id + '">' + icon('i-trash') + ' حذف الجهاز</button>' : '') +
          '<div class="hint-box" style="margin-top:11px;margin-bottom:0">' + icon('i-gamepad') + '<div>سعر الساعة يُستخدم في حساب الوقت المفتوح، وتقدر تخصّص سعراً لكل جهاز.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="deviceForm">' + icon('i-check') + (isEdit ? ' حفظ التعديلات' : ' إضافة الجهاز') + '</button>'
    };
  };

  /* ===== العملاء ===== */
  App.sheets.addCustomer = function () {
    return {
      title: 'عميل جديد',
      sub: 'للفواتير الآجلة والتحصيل',
      body:
        '<form data-action="saveCustomer" id="customerForm">' +
          '<div class="field"><span>الاسم</span><input name="name" placeholder="اسم العميل" required></div>' +
          '<div class="field"><span>رقم الموبايل (اختياري)</span><input name="phone" placeholder="01xxxxxxxxx" inputmode="tel"></div>' +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-users') + '<div>العميل الجديد يبدأ برصيد صفر، ويظهر في قائمة الديون لو اتحصلت جلسة «آجل».</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="customerForm">' + icon('i-plus') + ' إضافة العميل</button>'
    };
  };

  App.sheets.settleCustomer = function (customerId) {
    const c = App.customer(customerId);
    if (!c) return null;
    return {
      title: 'تحصيل دين',
      sub: c.name + ' · الرصيد ' + App.money(c.balance),
      body:
        '<form data-action="settleCustomerSubmit" id="settleForm">' +
          '<input type="hidden" name="customerId" value="' + c.id + '">' +
          '<div class="field"><span>المبلغ المحصل</span><div class="input-suffix"><input type="number" name="amount" min="1" max="' + (c.balance || 0) + '" value="' + (c.balance || 0) + '" inputmode="decimal" required><span>ج.م</span></div></div>' +
          '<div class="field"><span>ملاحظة (اختياري)</span><input name="note" placeholder="مثال: تحصيل نقدي"></div>' +
          '<div class="hint-box" style="margin-bottom:0">' + icon('i-wallet') + '<div>التحصيل ينقص رصيد العميل ويسجل حركة نقدية داخل الوردية المفتوحة.</div></div>' +
        '</form>',
      foot: '<button class="btn btn-primary" type="submit" form="settleForm">' + icon('i-cash') + ' تحصيل</button>'
    };
  };
})();
