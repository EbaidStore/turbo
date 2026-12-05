/* بيانات تجريبية — شِفت (Phase 0) */
(function () {
  const VERSION = 5;
  const KEY = 'shifter.proto.v5';

  const TYPES = {
    ps5vip: { label: 'PS5 VIP', short: 'VIP' },
    ps5: { label: 'PS5', short: 'PS5' },
    ps4: { label: 'PS4', short: 'PS4' },
    pool: { label: 'بلياردو', short: 'بلياردو' }
  };

  const MENU = [
    { id: 'm1', name: 'شاي', cat: 'مشروبات ساخنة', price: 15, stock: 80 },
    { id: 'm2', name: 'شاي بالنعناع', cat: 'مشروبات ساخنة', price: 20, stock: 55 },
    { id: 'm3', name: 'قهوة تركي', cat: 'مشروبات ساخنة', price: 25, stock: 40 },
    { id: 'm4', name: 'نسكافيه', cat: 'مشروبات ساخنة', price: 30, stock: 32 },
    { id: 'm5', name: 'بيبسي', cat: 'مشروبات باردة', price: 20, stock: 36 },
    { id: 'm6', name: 'مياه', cat: 'مشروبات باردة', price: 10, stock: 3 },
    { id: 'm7', name: 'ريد بُل', cat: 'مشروبات باردة', price: 50, stock: 4 },
    { id: 'm8', name: 'عصير مانجو', cat: 'مشروبات باردة', price: 35, stock: 12 },
    { id: 'm9', name: 'آيس كوفي', cat: 'مشروبات باردة', price: 40, stock: 8 },
    { id: 'm10', name: 'شيبسي', cat: 'سناكس', price: 15, stock: 25 },
    { id: 'm11', name: 'اندومي', cat: 'سناكس', price: 30, stock: 18 },
    { id: 'm12', name: 'بسكويت', cat: 'سناكس', price: 10, stock: 30 },
    { id: 'm13', name: 'مكسرات', cat: 'سناكس', price: 25, stock: 6 },
    { id: 'm14', name: 'ساندوتش برجر', cat: 'وجبات', price: 60, stock: 10 },
    { id: 'm15', name: 'بيتزا صغيرة', cat: 'وجبات', price: 75, stock: 6 },
    { id: 'm16', name: 'فرايز', cat: 'وجبات', price: 30, stock: 15 },
    { id: 'm17', name: 'شيشة تفاح', cat: 'شيشة', price: 70, stock: 10 },
    { id: 'm18', name: 'شيشة عنب', cat: 'شيشة', price: 70, stock: 8 }
  ];

  const CATS = ['الكل', 'مشروبات ساخنة', 'مشروبات باردة', 'سناكس', 'وجبات', 'شيشة'];

  function iso(minsAgo) {
    return new Date(Date.now() - minsAgo * 60000).toISOString();
  }

  function item(name, price, qty) {
    return { name: name, price: price, qty: qty || 1 };
  }

  function build() {
    const rates = { ps5vip: 50, ps5: 40, ps4: 30, pool: 60 };

    const devices = [
      { id: 'd1', name: 'PS5 VIP 1', type: 'ps5vip', zone: 'VIP', rate: 50, status: 'free', note: '' },
      { id: 'd2', name: 'PS5 VIP 2', type: 'ps5vip', zone: 'VIP', rate: 50, status: 'free', note: '' },
      { id: 'd3', name: 'PS5 VIP 3', type: 'ps5vip', zone: 'VIP', rate: 50, status: 'free', note: '' },
      { id: 'd4', name: 'PS5 VIP 4', type: 'ps5vip', zone: 'VIP', rate: 50, status: 'free', note: '' },
      { id: 'd5', name: 'PS5 1', type: 'ps5', zone: 'الصالة', rate: 40, status: 'free', note: '' },
      { id: 'd6', name: 'PS5 2', type: 'ps5', zone: 'الصالة', rate: 40, status: 'free', note: '' },
      { id: 'd7', name: 'PS5 3', type: 'ps5', zone: 'الصالة', rate: 40, status: 'free', note: '' },
      { id: 'd8', name: 'PS5 4', type: 'ps5', zone: 'الصالة', rate: 40, status: 'free', note: '' },
      { id: 'd9', name: 'PS4 1', type: 'ps4', zone: 'الصالة', rate: 30, status: 'free', note: '' },
      { id: 'd10', name: 'PS4 2', type: 'ps4', zone: 'الصالة', rate: 30, status: 'free', note: '' },
      { id: 'd11', name: 'PS4 3', type: 'ps4', zone: 'الصالة', rate: 30, status: 'free', note: '' },
      { id: 'd12', name: 'بلياردو 1', type: 'pool', zone: 'الركن', rate: 60, status: 'free', note: '' }
    ];

    const packages = [
      { id: 'p1', name: 'ساعة', minutes: 60, price: 40 },
      { id: 'p2', name: 'ساعتين', minutes: 120, price: 70 },
      { id: 'p3', name: '3 ساعات', minutes: 180, price: 95 },
      { id: 'p4', name: 'باقة الليل', minutes: 300, price: 130 }
    ];

    const sessions = [
      { id: 's1', deviceId: 'd1', mode: 'open', startedAt: iso(73), rate: 50, customer: 'محمد سامي', customerId: 'c1', pausedMs: 0, pausedAt: null, packageId: null, plannedMin: 0, packagePrice: 0, packageName: '' },
      { id: 's2', deviceId: 'd3', mode: 'package', startedAt: iso(46), rate: 50, customer: 'كريم عبد الله', customerId: null, pausedMs: 0, pausedAt: null, packageId: 'p2', plannedMin: 120, packagePrice: 70, packageName: 'ساعتين' },
      { id: 's3', deviceId: 'd6', mode: 'package', startedAt: iso(88), rate: 40, customer: 'يوسف حسن', customerId: null, pausedMs: 0, pausedAt: null, packageId: 'p1', plannedMin: 60, packagePrice: 40, packageName: 'ساعة' },
      { id: 's4', deviceId: 'd10', mode: 'open', startedAt: iso(138), rate: 30, customer: '', customerId: null, pausedMs: 0, pausedAt: null, packageId: null, plannedMin: 0, packagePrice: 0, packageName: '' }
    ];
    sessions.forEach(function (s) {
      const d = devices.find(function (x) { return x.id === s.deviceId; });
      if (d) d.status = 'busy';
    });
    devices.find(function (d) { return d.id === 'd8'; }).status = 'maintenance';
    devices.find(function (d) { return d.id === 'd8'; }).note = 'انتظار صيانة HDMI';

    const orders = [
      {
        id: 'o1041', deviceId: 'd1', target: 'PS5 VIP 1', status: 'delivered',
        items: [item('بيبسي', 20, 2), item('شيبسي', 15, 1)], total: 55,
        createdAt: iso(31), paidAt: null, invoiceId: null, note: ''
      },
      {
        id: 'o1042', deviceId: 'd3', target: 'PS5 VIP 3', status: 'new',
        items: [item('قهوة تركي', 25, 1), item('مياه', 10, 2)], total: 45,
        createdAt: iso(11), paidAt: null, invoiceId: null, note: 'سكر زيادة'
      },
      {
        id: 'o1043', deviceId: 'd10', target: 'PS4 2', status: 'delivered',
        items: [item('اندومي', 30, 2)], total: 60,
        createdAt: iso(58), paidAt: null, invoiceId: null, note: ''
      }
    ];

    const invoices = [];
    let invNo = 1048;

    function addInvoice(mins, total, method, kind, deviceId, items, minutes) {
      invNo += 1;
      invoices.push({
        id: 'INV-' + invNo,
        kind: kind,
        method: method,
        total: total,
        at: iso(mins),
        deviceId: deviceId || null,
        minutes: minutes || 0,
        customer: '',
        items: items || [item('وقت لعب', total, 1)],
        discount: 0
      });
    }

    // فواتير اليوم — منها ما قبل فتح الوردية
    addInvoice(478, 70, 'cash', 'session', 'd7', [item('وقت لعب', 70, 1)], 105);
    addInvoice(421, 35, 'cash', 'cafe', null, [item('شاي', 15, 1), item('بيبسي', 20, 1)]);
    addInvoice(349, 120, 'cash', 'session', 'd5', [item('وقت لعب', 120, 1)], 180);
    addInvoice(318, 60, 'cash', 'cafe', null, [item('نسكافيه', 30, 1), item('شاي', 15, 2)]);
    addInvoice(242, 90, 'card', 'session', 'd2', [item('وقت لعب', 90, 1)], 108);
    addInvoice(181, 45, 'wallet', 'cafe', null, [item('عصير مانجو', 35, 1), item('مياه', 10, 1)]);
    addInvoice(92, 80, 'cash', 'session', 'd4', [item('وقت لعب', 80, 1)], 96);
    addInvoice(27, 55, 'cash', 'cafe', null, [item('شيبسي', 15, 1), item('بيبسي', 20, 2)]);

    // تاريخ 14 يوم للتقرير
    let seed = 19;
    function rnd() {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    }
    const histItems = [
      ['شاي', 15], ['بيبسي', 20], ['قهوة تركي', 25], ['اندومي', 30],
      ['شيبسي', 15], ['ريد بُل', 50], ['فرايز', 30], ['شيشة تفاح', 70]
    ];
    for (let day = 1; day <= 14; day++) {
      const count = 4 + Math.floor(rnd() * 4);
      for (let i = 0; i < count; i++) {
        const method = ['cash', 'cash', 'card', 'wallet'][Math.floor(rnd() * 4)];
        const kind = rnd() > 0.58 ? 'cafe' : 'session';
        const pp = histItems[Math.floor(rnd() * histItems.length)];
        const qty = 1 + Math.floor(rnd() * 3);
        const total = kind === 'cafe' ? pp[1] * qty : Math.round((45 + rnd() * 145) / 5) * 5;
        const mins = day * 1440 + 480 + i * 95 + Math.floor(rnd() * 40);
        invNo += 1;
        invoices.push({
          id: 'INV-' + invNo,
          kind: kind,
          method: method,
          total: total,
          at: iso(mins),
          deviceId: kind === 'session' ? 'd' + (1 + Math.floor(rnd() * 12)) : null,
          minutes: kind === 'session' ? Math.round(45 + rnd() * 150) : 0,
          customer: '',
          items: kind === 'cafe' ? [item(pp[0], pp[1], qty)] : [item('وقت لعب', total, 1)],
          discount: 0
        });
      }
    }

    // ترتيب تصاعدي حسب الوقت (مفيد للتقارير)
    invoices.sort(function (a, b) { return new Date(a.at) - new Date(b.at); });

    const shift = {
      id: 'shift-1',
      openedAt: iso(360),
      openedBy: 'أحمد',
      float: 500,
      movements: [
        { id: 'mv1', type: 'in', amount: 200, note: 'فكة إضافية', at: iso(300) },
        { id: 'mv2', type: 'out', amount: 100, note: 'سحب للمالك', at: iso(170) }
      ],
      expenses: [
        { id: 'ex1', category: 'بوفيه', amount: 60, note: 'شاي وقهوة للعمال', at: iso(95) }
      ]
    };

    const customers = [
      { id: 'c1', name: 'محمد سامي', phone: '0100 123 4567', balance: 0 },
      { id: 'c2', name: 'أستاذ خالد', phone: '0111 987 6543', balance: 180 },
      { id: 'c3', name: 'شركة نيكسس', phone: '022 555 0101', balance: 450 }
    ];

    return {
      version: VERSION,
      createdAt: new Date().toISOString(),
      shop: { name: 'جيم زون', branch: 'المعادي', owner: 'أحمد' },
      settings: {
        rates: rates,
        packages: packages,
        lowStock: 5,
        longSessionHours: 4
      },
      devices: devices,
      sessions: sessions,
      orders: orders,
      invoices: invoices,
      shift: shift,
      closedShifts: [],
      customers: customers,
      nextInvoice: invNo + 1,
      nextOrder: 1044,
      nextSession: 5
    };
  }

  window.Seed = { VERSION: VERSION, KEY: KEY, TYPES: TYPES, MENU: MENU, CATS: CATS, build: build };
})();
