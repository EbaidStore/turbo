# Shift PS4 Timer Agent

وكيل تايمرات لجهاز PS4 يعمل كـ **GoldHEN PRX** داخل اللعبة، ويتصل بالباك إند
عبر LAN. الوكيل يعرض بدء الجلسة، العد التنازلي الاختياري، تنبيه آخر 5 دقائق،
وشاشة انتهاء كاملة، مع استعادة فورية عند التجديد دون إغلاق اللعبة.

> **الحالة:** الكود الأساسي مكتمل وقابل للاختبار على الكمبيوتر. لم يُبنَ PRX
> فعليًا بعد لعدم توفر OpenOrbis Toolchain وGoldHEN SDK على جهاز التطوير، ولم
> يُجرَّب على جهاز PS4 معدّل. راجع `RISK_AND_LIMITS.md` قبل أي وعد للعميل.

## ما الذي يعمل الآن

| الطبقة | الحالة | الاختبار |
|---|---|---|
| منطق التوقيت والفوترة | مكتمل (TypeScript + C) | 275 فحص C، 0 فشل |
| بروتوكول LAN الموقّع | مكتمل (C + Node) | 10/10 في Bridge suite |
| حلقة الوكيل (heartbeat/أوامر/UI/حفظ) | مكتملة | اختبار منصة وهمية |
| طبقة Orbis (شبكة/ملفات/شاشات) | مكتوبة، تحتاج بناءً على Toolchain | فحص نحوي فقط |
| Bridge تجريبي للتشغيل المحلي | مكتمل | Node `node:test` |
| Build/Install/API docs | مكتملة | — |

## بنية المشروع

```
ps4-timer-agent/
  include/shift/        # رؤوس C مستقلة عن المنصة
  core/                 # التوقيع، JSON، الإعدادات، آلة الحالات، HTTP
  prx/
    agent_loop.c/.h     # الحلقة المحمولة (تعمل على PS4 وعلى الكمبيوتر)
    platform_ps4.c      # ربط الساعة/الشبكة/الملفات/UI بـ Orbis
    net_ps4.c           # سوكيت IPv4 + HTTP بسيط
    store_ps4.c         # /data/shift مع كتابة ذرّية
    ui_ps4.c            # إشعارات + MsgDialog + قفل إدخال اختياري
    main.c              # plugin_load/plugin_unload وخيط العمل
  bridge/               # باك إند تجريبي موقّع + operator API
  tests/                # اختبارات المضيف + متجهات توقيع مشتركة مع Node
  Makefile              # بناء PRX
  Makefile.host         # بناء اختبارات المضيف
```

## البدء السريع (بدون PS4)

```bash
# 1) اختبارات منطق الوكيل على الكمبيوتر
make -f Makefile.host test

# 2) تشغيل الباك إند التجريبي
node bridge/server.mjs
# يطبع ملف تجهيز جاهز في /operator/enroll

# 3) اختبارات البروتوكول
node --test bridge/test/bridge.test.mjs
```

## البدء على PS4 (بعد تجهيز Toolchain)

```bash
export OO_PS4_TOOLCHAIN=/opt/ps4-openorbis
export GOLDHEN_SDK=/opt/GoldHEN_Plugins_SDK
make            # ينتج build/shift_timer_agent_final.prx
```

ثم انسخ الملف والإعداد إلى الجهاز كما في `INSTALL.md`.

## التوثيق

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — المكوّنات وتدفق البيانات والخيوط.
- [`PROTOCOL.md`](PROTOCOL.md) — API كامل: التوقيع، heartbeat، الأوامر، ACK.
- [`STATE_MACHINE.md`](STATE_MACHINE.md) — الحالات والانتقالات وحالات الحافة.
- [`BUILD.md`](BUILD.md) — تجهيز OpenOrbis وGoldHEN وبناء PRX.
- [`INSTALL.md`](INSTALL.md) — التثبيت على PS4، التحديث، إلغاء التثبيت.
- [`TEST_MATRIX.md`](TEST_MATRIX.md) — ما تم اختباره وما يحتاج جهازًا حقيقيًا.
- [`RISK_AND_LIMITS.md`](RISK_AND_LIMITS.md) — حدود قفل الإدخال، الأمان، المسؤولية.

## خارج النطاق حاليًا

- PS5 / Jailbreak آخر.
- تعدد الأجهزة على نفس الـ PRX (نسخة واحدة لكل جهاز).
- DNS: الوكيل يتصل بعنوان IPv4 رقمي فقط.
- إشعارات Push من السحابة؛ كل شيء داخل LAN.
