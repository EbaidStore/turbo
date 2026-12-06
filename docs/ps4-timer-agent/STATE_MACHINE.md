# State Machine — Shift PS4 Agent

## 1. الحالات

| الحالة | المعنى | المتبقي | القفل |
|---|---|---|---|
| `UNPROVISIONED` | لا إعداد/مفتاح صالح | — | لا |
| `IDLE` | جاهز بلا جلسة | 0 | لا |
| `RUNNING` | جلسة نشطة قبل عتبة التنبيه | > warn | لا |
| `WARN` | آخر `warn_sec` (افتراضي 300s) | 30..300 | لا |
| `EXPIRED` | انتهى الوقت، لم يُطبَّق القفل بعد | 0 | pending |
| `LOCKED` | انتهى الوقت والقفل مطبّق/مسجّل | 0 | نعم |
| `ENDED` | أنهى الكاشير/الخادم الجلسة | 0 | لا |

`end_reason`: `cashier | timeout | server | unlock | none`.

## 2. الانتقالات

```
UNPROVISIONED --(provision)--> IDLE

IDLE --(session.start)--> RUNNING

RUNNING --(remaining <= warn_sec)--> WARN
WARN    --(warn_sec رُفع)----------> RUNNING

RUNNING --(remaining <= 0)--> EXPIRED
WARN    --(remaining <= 0)--> EXPIRED

EXPIRED --(lock_mode != off)--> LOCKED        (تلقائي في tick التالي)
EXPIRED --(device.unlock)-----> EXPIRED        (يلغي طلب القفل)

LOCKED  --(device.unlock)-----> EXPIRED
LOCKED  --(session.extend)----> RUNNING        (رفع فوري للقفل)

RUNNING/WARN/EXPIRED/LOCKED --(session.end)--> ENDED
ENDED   --(dismiss / إعادة تشغيل)--> IDLE
```

### 2.1 ملاحظات دقيقة

- `EXPIRED` قد لا تُرى طويلًا: في نفس `agent_loop_step` يحدث
  `expired_now` ثم `lock_pending` في الخطوة التالية، فتنتقل إلى `LOCKED`.
- `LOCKED` تعني «القفل مطلوب ومُسجَّل»، وليست ضمانًا أن اللعبة حجبت الإدخال.
  الحجب الفعلي يعتمد على `lock_mode` و`input_block_enabled` وقدرة اللعبة.
- `session.start` أثناء RUNNING بنفس `session_id` تُعتبر **إعادة مزامنة
  متكررة** وتُرَدّ `applied` دون تغيير (idempotent).

## 3. تطبيق الأوامر

### `session.start`

- مسموح من `IDLE` أو `ENDED` (بعد dismiss) أو `UNPROVISIONED` لا.
- يرفض إذا كانت هناك جلسة مختلفة نشطة/منتهية.
- يحسب المدة من `end_at` إن كان في المستقبل، وإلا `planned_minutes`.
- يضبط `deadline_mono = now_mono + duration`.
- يظهر شاشة بدء + وقت النهاية.

### `session.extend`

- مسموح من `RUNNING`, `WARN`, `EXPIRED`, `LOCKED`.
- إذا كانت الجلسة منتهية/مقفلة: الأساس هو **الآن**، لا الوقت السابق.
- يرفع القفل فورًا (`release_lock`) ويعيد RUNNING.
- لا يغلق اللعبة ولا يعيد تشغيلها.

### `session.end`

- مسموح من أي حالة جلسة نشطة/منتهية/مقفلة.
- يحرّر القفل إن كان مطبّقًا.
- يظهر شاشة النهاية (اسم الصالة، رقم الجهاز، سبب مختصر).
- يبقى ENDED حتى يضغط اللاعب OK (فيعود IDLE) أو يصل أمر جديد.

### `device.lock`

- مسموح فقط من `EXPIRED`.
- يطبّق `lock_mode` ويحوّل إلى `LOCKED` في نفس الخطوة.

### `device.unlock`

- من `LOCKED`: يحرّر ويعود `EXPIRED`.
- من `EXPIRED`: يلغي طلب القفل.
- من غير ذلك: `rejected`.

### `agent.config`

- `warn_sec` و`lock_mode` يُطبّقان فورًا.
- إذا رُفع `warn_sec` والجلسة في `WARN`، تعود `RUNNING` في tick التالي.
- `lock_mode=off` يلغي أي طلب قفل معلّق.

## 4. الإيقاف والعمل بلا شبكة

- انقطاع الشبكة **لا يوقف** العد.
- بعد `offline_after_sec` (افتراضي 30s) تُرفع `offline=true` في النبضة.
- عند عودة الخادم، تُطبَّق الأوامر المعلّقة ويُرسل ACK المخزّن.
- إذا كان الخادم يرى جلسة والوكيل `idle/ended` أو بجلسة مختلفة ⇒
  `conflict=true` في Bridge، ويُتوقع تدخل بشري من التطبيق.

## 5. إعادة التشغيل (Reboot / انقطاع كهرباء)

1. `agent_loop_start` يقرأ `/data/shift/state.json`.
2. يستعيد `session_id`, `customer`, `currency`, `end_wall_ts`, `rate_minor`,
   `warn_sec`, `lock_mode`.
3. `remaining = end_wall_ts - now_wall`.
4. إذا `remaining > 0` ⇒ RUNNING (مع WARN إن دخلت العتبة).
5. إذا `remaining <= 0` ⇒ EXPIRED + طلب قفل حسب الوضع.
6. أول نبضة تصحّح أي انحراف وتستبدل الحالة بحكم الخادم.

## 6. جدول أحداث UI

| الحدث | العرض |
|---|---|
| `STARTED` | نافذة: بدأت الجلسة، المتبقي، وقت النهاية |
| `EXTENDED` | نافذة: تم التمديد، المتبقي |
| `WARN` | إشعار نظام: باقي N دقيقة |
| `EXPIRED` | نافذة كاملة: انتهى الوقت، راجع الكاشير |
| `LOCKED` | إشعار: الجهاز مقفل مؤقتًا |
| `UNLOCKED` | إشعار: تم فتح الجهاز |
| `ENDED` | نافذة كاملة: انتهت الجلسة + السبب |
| `CONFIG` | إشعار: تم تحديث الإعدادات |

كل النصوص عربية افتراضيًا، وإنجليزية عند `language=en`.
