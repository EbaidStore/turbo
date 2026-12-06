# Install — Shift PS4 Timer Agent

> **قبل البدء:** تحتاج PS4 معدّلًا يعمل عليه GoldHEN، ووصول FTP إلى الجهاز،
> ومعرفة عنوان IP للجهاز. لا تثبّت الوكيل على جهاز غير مملوك لك.

## 1. المتطلبات على الجهاز

- GoldHEN يعمل (الإصدار المستهدف يُحدَّد قبل التسليم).
- Plugin Loader مفعّل إن كان إصدار GoldHEN يتطلبه.
- مساحة في `/data`.
- الباك إند/Bridge يعمل على نفس الشبكة المحلية.

## 2. نسخ الملفات

عبر FTP (مثال باستخدام `ftp` أو FileZilla):

```
/data/GoldHEN/plugins/shift_timer_agent.prx
/data/shift/agent.conf
```

> مسار الإضافات قد يختلف بين إصدارات GoldHEN. إن كان لديك
> `plugin_loader`، أضف اسم الملف إلى قائمته بدل الاعتماد على التحميل التلقائي.

## 3. ملف الإعداد

أنشئ `/data/shift/agent.conf`:

```ini
# Shift PS4 Timer Agent
device_id=PS4-ZONE-07
shop_name=جيم زون
device_number=7
room_name=الصالة الرئيسية
lan_ip=192.168.1.10
lan_port=8090
secret_hex=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
heartbeat_sec=3
offline_after_sec=30
request_timeout_ms=2500
warn_sec=300
lock_mode=overlay
language=ar
verify_server=1
overlay_enabled=1
input_block_enabled=0
```

| المفتاح | المدى/القيمة |
|---|---|
| `device_id` | `A-Z a-z 0-9 . _ -` بحد أقصى 47 حرفًا |
| `shop_name` | يظهر في الشاشات |
| `device_number` | 1..999 |
| `lan_ip` | IPv4 فقط |
| `lan_port` | 1..65535 |
| `secret_hex` | 64 حرف hex (32 بايت) — **نفس مفتاح الخادم** |
| `heartbeat_sec` | 2..60 |
| `offline_after_sec` | 5..600 |
| `request_timeout_ms` | 500..15000 |
| `warn_sec` | 30..1800 |
| `lock_mode` | `off` / `overlay` / `input` |
| `language` | `ar` / `en` |
| `verify_server` | 0/1 (اتركه 1) |
| `overlay_enabled` | 0/1 (0 = إشعارات نظام فقط بلا نوافذ) |
| `input_block_enabled` | 0/1 (افتراضي 0) |

احصل على الملف الجاهز من Bridge:

```bash
curl http://127.0.0.1:8090/operator/enroll
```

## 4. الصلاحيات

على معظم إعدادات FTP:

```bash
chmod 777 /data/shift
chmod 666 /data/shift/agent.conf
```

## 5. التحميل

1. أعد تشغيل GoldHEN أو استخدم خيار إعادة تحميل الإضافات.
2. شغّل أي لعبة (الوكيل يعمل داخل عملية اللعبة).
3. يجب أن يظهر إشعار: `Shift agent: started`.

## 6. التحقق

### 6.1 من الجهاز

- `/data/shift/agent.log` يجب أن يحتوي `agent started for PS4-ZONE-07 (idle)`.
- عند بدء جلسة من التطبيق: شاشة «بدأت الجلسة» + وقت النهاية.

### 6.2 من الباك إند

```bash
curl http://127.0.0.1:8090/operator/state
```

يجب أن يظهر `agent.last_seen` حديثًا و`agent.state` مطابقًا.

### 6.3 اختبار سريع

```bash
# ابدأ 10 دقائق
curl -X POST http://127.0.0.1:8090/operator/session/start \
  -H 'content-type: application/json' \
  -d '{"minutes":10,"customer":"أحمد"}'

# مدّد 15 دقيقة
curl -X POST http://127.0.0.1:8090/operator/session/extend \
  -H 'content-type: application/json' \
  -d '{"add_minutes":15}'

# أنهِ
curl -X POST http://127.0.0.1:8090/operator/session/end \
  -H 'content-type: application/json' \
  -d '{"reason":"cashier"}'
```

## 7. التحديث

1. أوقف الإضافة من GoldHEN (أو أعد التشغيل).
2. استبدل `shift_timer_agent.prx`.
3. لا تحذف `/data/shift/agent.conf` أو `state.json` إلا إذا أردت إعادة التهيئة.
4. أعد التحميل.

`state.json` يحفظ الجلسة الحالية؛ حذفه أثناء جلسة يفقد الاستعادة بعد reboot.

## 8. إلغاء التثبيت

```text
احذف /data/GoldHEN/plugins/shift_timer_agent.prx
احذف /data/shift/  (اختياري: يمسح الإعداد والسجل والحالة)
أعد تحميل GoldHEN
```

## 9. ملاحظات مهمة

- الوكيل يبدأ مع أول لعبة تُشغَّل، وليس قبلها.
- بعض الألعاب ترفض `MsgDialog`؛ عندها يظهر إشعار نظام فقط.
- `lock_mode=input` يتطلب `input_block_enabled=1` وإعادة بناء مع
  `AGENT_ENABLE_INPUT_BLOCK=1`، ومع ذلك ليس مضمونًا في كل لعبة.
- لا تعِد استخدام نفس `device_id`/`secret_hex` على جهازين.
