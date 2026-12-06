# Test Matrix — Shift PS4 Timer Agent

## 1. ما تم تشغيله فعليًا

| الحزمة | الأمر | النتيجة |
|---|---|---|
| C host suite | `make -f Makefile.host test` | **275 checks, 0 failures** |
| Bridge suite | `node --test bridge/test/bridge.test.mjs` | **10 pass** |
| توقيعات متقاطعة C/Node | `node tools/make-vectors.mjs` + `tests/vectors.h` | متطابقة |

> آخر تشغيل موثّق: ديسمبر 2026 على Windows باستخدام `zig cc` كبديل محلي.
> البناء النهائي يجب أن يُعاد على Toolchain الرسمي.

## 2. تغطية C host suite

| الملف | يغطي |
|---|---|
| `test_crypto.c` | SHA-256، HMAC، hex، مقارنة توقيع، انحراف وقت، nonce |
| `test_json.c` | تحليل/توليد، سلاسل Unicode، هروب، حدود، أخطاء |
| `test_config.c` | defaults، `key=value`، IPv4، مدى الأرقام، مفاتيح غير معروفة |
| `test_runtime.c` | start/extend/end/lock/unlock، duplicate/stale، restore، tick |
| `test_protocol.c` | heartbeat request/parse، ACK batch، events، أوامر خاطئة |
| `test_http.c` | بناء طلب، تحليل استجابة، ترويسات، body طويل |
| `test_time.c` | تنسيق المدة وHH:MM |
| `test_loop.c` | الحلقة كاملة بمنصة وهمية موقّعة: بدء، تنبيه، انتهاء، تمديد، رفض توقيع مزيف، استعادة، offline، قفل إدخال |

### 2.1 أهم سيناريوهات `test_loop.c`

1. بدء الوكيل ⇒ IDLE + حفظ state + لا اتصال قبل أول خطوة.
2. أول heartbeat ⇒ اتصال واحد + `last_ok`.
3. `session.start` ⇒ RUNNING + شاشة بدء + ACK.
4. عتبة 5 دقائق ⇒ WARN + إشعار «تنبيه».
5. الانتهاء ⇒ EXPIRED ثم LOCKED + شاشة «انتهى وقت الجلسة».
6. `session.extend` بعد الانتهاء ⇒ RUNNING + شاشة تمديد.
7. توقيع خادم مزيف ⇒ لا تغيير في الحالة أو الموعد.
8. `session.end` ⇒ ENDED + شاشة نهاية، ثم dismiss ⇒ IDLE.
9. إعادة تشغيل مع `state.json` ⇒ استعادة 120 ثانية والمستخدم.
10. انقطاع الشبكة ⇒ `offline=1` بعد المهلة.
11. `lock_mode=input` ⇒ استدعاء حجب الإدخال عند الانتهاء.

## 3. تغطية Bridge suite

| الاختبار | يثبت |
|---|---|
| operator state | لا يسرّب `secret_hex` |
| tampered/replayed/stale | رفض التوقيع الخاطئ، nonce المكرر، انحراف الوقت |
| start/extend/end | الأوامر تُطابَر وتُسلَّم بالترتيب |
| redelivery | الأمر يبقى حتى ACK |
| lock/unlock/config | الأوامر تُنشأ بالحقول الصحيحة |
| events | تُخزَّن وتُحدَّث |
| GET commands | نفس الطابور + استجابة موقّعة |
| operator token | 401 بدون توكن |
| conflict | اكتشاف اختلاف جلسة الوكيل عن الخادم |
| invalid requests | 400/401 دون انهيار |

## 4. فحص طبقة Orbis

| الملف | فحص |
|---|---|
| `platform_ps4.c` | يُجمع مقابل رؤوس Orbis: `sceKernelGettimeofday`, sysmodules, file/log |
| `net_ps4.c` | `sceNet*`, بناء `sockaddr_in` يدويًا, IPv4 |
| `store_ps4.c` | open/read/write/fsync/rename/unlink |
| `ui_ps4.c` | NotificationRequest، MsgDialog async، poll |
| `main.c` | pthread create/detach، plugin ABI |

**لم يُنفَّذ:** ربط فعلي بـ `create-fself`، أو تحميل PRX على جهاز.

## 5. مصفوفة توافق الأجهزة (مطلوبة قبل التسليم)

| العنصر | ما يجب اختباره | النتيجة |
|---|---|---|
| GoldHEN 2.x | تحميل PRX، إشعار البدء | ☐ |
| GoldHEN 2.4b18.x | نفس الشيء | ☐ |
| Firmware 9.00 | تشغيل لعبة + Agent | ☐ |
| Firmware 11.00 | تشغيل لعبة + Agent | ☐ |
| لعبة AAA (مثل FIFA/GT) | هل تظهر MsgDialog؟ | ☐ |
| لعبة indie | نفس الشيء | ☐ |
| لعبة Fullscreen exclusive | هل يظهر الإشعار؟ | ☐ |
| Network lost 30s | offline + استمرار العد | ☐ |
| Reboot أثناء جلسة | استعادة المتبقي | ☐ |
| Extend بعد الانتهاء | عودة اللعب دون إغلاق | ☐ |
| 10 عملاء/أجهزة | لا تعارض nonce/seq | ☐ |

> هذه المصفوفة **إلزامية** قبل أي التزام بتاريخ تسليم. لا يمكن اعتبار
> «تعطيل الإدخال» أو «overlay شامل» مضمونًا بدونها.

## 6. اختبارات قبول يدوية

### 6.1 دورة عادية

1. جهّز الجهاز والـ Bridge.
2. ابدأ 1 دقيقة.
3. تحقق: شاشة بدء + العد.
4. بعد 30 ثانية: تنبيه إن `warn_sec=30`.
5. بعد الانتهاء: شاشة انتهاء + قفل حسب الوضع.
6. مدّد 2 دقيقة: اختفاء القفل وعودة اللعب.
7. أنهِ: شاشة نهاية.
8. أعد تشغيل اللعبة: لا جلسة عالقة.

### 6.2 شبكة

1. افصل كابل الشبكة أثناء RUNNING.
2. انتظر `offline_after_sec`.
3. تحقق أن العد مستمر.
4. أعد الشبكة.
5. تحقق من عودة ACK وعدم تكرار الأوامر.

### 6.3 أمان

1. أرسل heartbeat بتوقيع خاطئ ⇒ 401.
2. أعد إرسال نفس nonce ⇒ 401.
3. أرسل timestamp قديم > 300s ⇒ 401.
4. خادم مزيف يرد بجسم صحيح وتوقيع خاطئ ⇒ الوكيل لا يطبّق.

## 7. قيود بيئة الاختبار الحالية

- لا OpenOrbis Toolchain ولا GoldHEN SDK على جهاز التطوير.
- لا جهاز PS4 معدّل.
- لا فيرموير مستهدف محدد من العميل.
- لذلك: كل ما هو «أخضر» أعلاه هو منطق وبروتوكول، وليس ضمانًا ميدانيًا.
