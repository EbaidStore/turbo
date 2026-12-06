# Protocol — Shift PS4 Agent v1

بروتوكول LAN ثنائي الاتجاه فوق HTTP/1.1. كل طلب وكل استجابة موقّعة بـ
HMAC-SHA256. الباك إند هو مصدر الحقيقة، والوكيل يعيد ACK لكل أمر.

- **الإصدار:** `1` (`AGENT_PROTOCOL_VERSION`)
- **المنفذ الافتراضي:** `8090`
- **العنوان:** IPv4 رقمي فقط (لا DNS)
- **الاتصال:** طلب واحد لكل اتصال، `Connection: close`

## 1. التوقيع

### 1.1 السلسلة القياسية (Canonical string)

يُجمع بترتيب `\n` بين الحقول:

```
METHOD
PATH
DEVICE_ID
TIMESTAMP
NONCE
SHA256_HEX(BODY)
```

- `METHOD`: `POST` للطلبات، `STATUS` للاستجابات.
- `PATH`: المسار كما في الطلب، بما في ذلك `?query` عند وجوده.
- `TIMESTAMP`: Unix seconds كنص عشري.
- `NONCE`: 16–32 بايت hex عشوائي/فريد.
- `BODY`: الجسم الخام كما يُرسل (فارغ للطلبات بلا جسم).

### 1.2 التوقيع

```
signature = HMAC-SHA256(key = secret_bytes, message = canonical).hex()
```

`secret_bytes` = فك تشفير `secret_hex` (64 حرفًا = 32 بايت).

### 1.3 ترويسات الطلب

| الترويسة | القيمة |
|---|---|
| `X-Device-Id` | معرف الجهاز |
| `X-Timestamp` | Unix seconds |
| `X-Nonce` | nonce hex |
| `X-Signature` | التوقيع hex |

### 1.4 ترويسات الاستجابة

| الترويسة | القيمة |
|---|---|
| `X-Server-Timestamp` | Unix seconds |
| `X-Server-Nonce` | nonce hex |
| `X-Server-Signature` | HMAC بـ `STATUS` |

### 1.5 التحقق من الاستجابة

1. وجود الترويسات الثلاث.
2. `|server_ts - now| <= 300`.
3. احسب `HMAC(secret, "STATUS\nPATH\nDEVICE_ID\nserver_ts\nserver_nonce\nSHA256(body)")`.
4. قارن التوقيع بمقارنة ثابتة الزمن.
5. على النجاح: `wall_offset = server_ts - local_wall_ts`.

إذا فشل أي شرط، تُهمَل الاستجابة كليًا ولا تُطبَّق أوامرها.

## 2. نقاط النهاية

| Method | Path | الغرض |
|---|---|---|
| `POST` | `/agent/v1/heartbeat` | نبضة دورية + استلام أوامر |
| `POST` | `/agent/v1/ack` | تأكيد تنفيذ الأوامر |
| `POST` | `/agent/v1/events` | أحداث تشخيصية (اختياري) |
| `GET` | `/agent/v1/commands` | سحب أوامر بدون نبضة (اختياري) |

الوكيل الحالي يستخدم `heartbeat` و`ack`. `events` و`commands` موجودان في
Bridge للتوافق والاختبار.

## 3. Heartbeat

### 3.1 الطلب

```json
{
  "protocol": 1,
  "device_id": "PS4-DEMO-01",
  "agent_version": "0.1.0",
  "state": "running",
  "session_id": "s_1765000000_ab12cd",
  "remaining_sec": 540,
  "last_seq": 12,
  "local_ts": 1765000060,
  "offline": false
}
```

| الحقل | النوع | ملاحظات |
|---|---|---|
| `protocol` | int | `1` |
| `device_id` | string | يطابق `agent.conf` |
| `agent_version` | string | نسخة الوكيل |
| `state` | string | `idle/running/warn/expired/locked/ended` |
| `session_id` | string | فارغ عند عدم وجود جلسة |
| `remaining_sec` | int | 0 خارج RUNNING/WARN |
| `last_seq` | int | آخر seq مطبّق |
| `local_ts` | int | ساعة الوكيل قبل التصحيح |
| `offline` | bool | الوكيل يعمل بلا خادم |

### 3.2 الاستجابة

```json
{
  "ok": true,
  "server_ts": 1765000061,
  "config_rev": 7,
  "session": {
    "session_id": "s_1765000000_ab12cd",
    "state": "running",
    "remaining_sec": 539
  },
  "commands": [
    {
      "id": "cmd-13-9f2a1c44",
      "seq": 13,
      "type": "session.start",
      "issued_at": 1765000061,
      "session_id": "s_1765000000_ab12cd",
      "planned_minutes": 10,
      "end_at": 1765000660,
      "rate_minor": 2500,
      "currency": "EGP",
      "customer": "أحمد"
    }
  ]
}
```

- `ok=false` ⇒ الوكيل يعتبر الاستجابة مرفوضة (`AGENT_ERR_AUTH`).
- `session` قد تكون `null`.
- `commands` تُطبَّق بالترتيب، وبحد أقصى 8 لكل نبضة.
- الأمر الذي يفشل تحليله يُتجاهل ويُسجَّل، دون إسقاط النبضة.

## 4. الأوامر

كل أمر يحتوي `id` فريد و`seq` متزايد. الوكيل يتجاهل:

- `id` سبق رؤيته ⇒ `duplicate`
- `seq <= last_seq` ⇒ `stale`
- `session_id` لا يطابق الجلسة الحالية ⇒ `rejected`

| النوع | الحقول الإلزامية | الحقول الاختيارية | الأثر |
|---|---|---|---|
| `session.start` | `session_id`, `planned_minutes` أو `end_at` | `rate_minor`, `currency`, `customer` | يبدأ RUNNING ويعرض شاشة البدء |
| `session.extend` | `session_id`, `add_minutes` أو `end_at` | — | يمدّد؛ يرفع القفل فورًا إن كان مفعّلًا |
| `session.end` | `session_id` | `reason` (`cashier/timeout/server/unlock`) | ENDED + شاشة انتهاء |
| `device.lock` | — | `lock_mode` (`off/overlay/input`) | يقفل جهازًا منتهيًا |
| `device.unlock` | — | — | يرفع القفل ويعيد EXPIRED |
| `agent.config` | — | `warn_sec`, `lock_mode` | يحدّث إعدادات وقت التشغيل |
| `agent.ping` | — | — | لا شيء (اختبار حياة) |

### 4.1 `end_at` مقابل المدة

إذا وُجد `end_at > now` فهو الأولوية (وقت مطلق). وإلا تُستخدم `planned_minutes`
أو `add_minutes`. هذا يسمح للخادم بتصحيح فروق الساعات.

### 4.2 حالات الرفض

| سبب | معنى |
|---|---|
| `BAD_STATE` | الأمر لا يصلح للحالة الحالية (مثل start أثناء RUNNING بجلسة أخرى) |
| `WRONG_SESSION` | `session_id` مختلف |
| `INVALID` | بيانات ناقصة أو خارج المدى |
| `DUPLICATE` | نفس `id` |
| `STALE` | `seq` أقدم |

## 5. ACK

```json
{
  "device_id": "PS4-DEMO-01",
  "acks": [
    {
      "id": "cmd-13-9f2a1c44",
      "seq": 13,
      "status": "applied",
      "state": "running",
      "remaining_sec": 600,
      "at": 1765000062
    }
  ]
}
```

- `status`: `applied | duplicate | stale | rejected`
- `state`: حالة الوكيل بعد التطبيق
- `remaining_sec`: المتبقي بعد التطبيق
- `at`: ساعة الوكيل المصححة

إذا فشل إرسال ACK، يبقى في الطابور (حتى 8) ويُعاد مع النبضة التالية. لا
يُحذف إلا بعد استجابة موقّعة ناجحة.

## 6. الأخطاء وإعادة المحاولة

| الحالة | سلوك الوكيل |
|---|---|
| فشل اتصال/مهلة | `heartbeat_failures++`، backoff تدريجي حتى 3× الفترة |
| استجابة غير موقّعة | تُهمل، لا تغيير في الحالة |
| `ok=false` | تُهمل |
| لا نجاح لمدة `offline_after_sec` | `offline=true` ويستمر العد محليًا |
| عودة الخادم | `offline=false` + إعادة إرسال ACK المعلّق |

العد التنازلي **لا يتوقف** عند انقطاع الشبكة؛ الجلسة تنتهي محليًا في وقتها ثم
يُطبَّق القفل حسب `lock_mode`.

## 7. الأمان

- المفتاح لكل جهاز، ولا يُرسل على الشبكة.
- `nonce` يمنع إعادة الإرسال؛ الخادم يحتفظ به 600 ثانية.
- `timestamp` يحدّ الانحراف بـ 300 ثانية.
- التحقق من توقيع الخادم يمنع خادمًا مزيفًا على نفس الشبكة من إرسال أوامر.
- الوكيل لا يقبل أوامر قبل `provisioned`.
