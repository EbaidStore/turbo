# Architecture — Shift PS4 Timer Agent

## 1. المبدأ

الوكيل **لا يملك قرار التوقيت**. الباك إند هو مصدر الحقيقة: يحسب `end_at`،
يقرر التجديد والإيقاف، ويرسل أوامر موقّعة. الوكيل ينفّذ، يعرض، ويعيد التأكيد
(ACK). إذا اختلفت الحالة المحلية عن الخادم، يعرض الوكيل تعارضًا ولا يخمّن.

## 2. المكوّنات

### 2.1 الطبقة المحمولة (`core/`)

| ملف | المسؤولية |
|---|---|
| `agent_crypto.c` | SHA-256، HMAC-SHA256، توقيع الطلبات والتحقق منها |
| `agent_json.c` | JSON صغير بلا تخصيص ذاكرة ديناميكي |
| `agent_config.c` | قراءة `key=value`، تحقق من IPv4 والمفتاح |
| `agent_protocol.c` | بناء heartbeat/ACK وتحليل أوامر الخادم |
| `agent_runtime.c` | آلة الحالات، العد التنازلي، تطبيق الأوامر |
| `agent_http.c` | بناء طلب HTTP وتحليل الاستجابة |
| `agent_time.c` | تنسيق المدة والوقت |

هذه الطبقة لا تعرف شيئًا عن PS4 وتُبنى وتُختبر على الكمبيوتر.

### 2.2 الحلقة (`prx/agent_loop.c`)

تملك:

- `agent_config` و`agent_runtime`.
- مؤقت heartbeat وbackoff.
- طابور ACK (حتى 8).
- لقطة الجلسة على القرص.
- استدعاءات UI عبر `agent_platform`.

كل الآثار الجانبية تمر عبر `agent_platform` (`prx/ps4_platform.h`):

```c
typedef struct agent_platform {
    int64_t (*mono_ms)(void);
    int64_t (*wall_ts)(void);
    int (*http_exchange)(...);
    int (*read_file)(...);
    int (*write_file)(...);
    void (*notify)(void *, const char *);
    int  (*dialog)(void *, const char *, const char *);
    void (*set_input_block)(void *, int);
    void (*ui_poll)(void *);
    void (*log)(void *, const char *);
    void *ctx;
} agent_platform;
```

لذلك تُختبر الحلقة كاملة على الكمبيوتر بمنصة وهمية موقّعة
(`tests/test_loop.c`) دون أي جهاز.

### 2.3 طبقة Orbis

| ملف | المسؤولية |
|---|---|
| `platform_ps4.c` | ربط المؤشرات، الساعة، تحميل `agent.conf`، تحميل sysmodules، سجل ملف |
| `net_ps4.c` | `sceNetInit` + `sceNetSocket/Connect/Send/Recv`، IPv4 فقط |
| `store_ps4.c` | `sceKernelOpen/Read/Write/Rename`، كتابة `.tmp` ثم rename |
| `ui_ps4.c` | `sceKernelSendNotificationRequest`، `sceMsgDialog*` غير متزامن |
| `main.c` | GoldHEN entrypoint + خيط `scePthreadCreate` |

## 3. دورة الحياة

```
GoldHEN plugin_load
   ├─ تحميل sysmodules (NET, COMMON_DIALOG, MESSAGE_DIALOG)
   ├─ /data/shift/agent.conf  → agent_config
   ├─ agent_loop_init
   ├─ scePthreadCreate(agent_thread)
   └─ agent_loop_start → استعادة state.json → أول heartbeat

agent_thread كل 200ms
   ├─ ui_poll (إغلاق نافذة أغلقتها اللعبة)
   ├─ agent_runtime_tick (WARN/EXPIRED/LOCK)
   ├─ heartbeat كل 3s (قابل للضبط)
   │    ├─ POST /agent/v1/heartbeat موقّع
   │    ├─ تحقق من توقيع الخادم
   │    ├─ تطبيق الأوامر + إظهار UI
   │    └─ POST /agent/v1/ack
   └─ حفظ state.json كل 30s أو عند تغيّر الحالة
```

## 4. الخيوط والتزامن

- **خيط واحد للوكيل.** لا يلمس خيط اللعبة أي حالة.
- `ui_ps4.c` تُدار من خيط الوكيل فقط، لذا لا تحتاج mutex.
- `agent_loop` كائن ثابت (global) في `main.c`، لا يُنشأ على stack.
- `plugin_unload` يضع `g_stop=1` وينتظر حتى 5 ثوانٍ قبل إغلاق الشبكة/UI.

## 5. الملفات على الجهاز

| المسار | المحتوى |
|---|---|
| `/data/shift/agent.conf` | إعداد الجهاز (مفتاح، IP، رقم الجهاز، اللغة) |
| `/data/shift/state.json` | لقطة الجلسة للاستعادة بعد reboot |
| `/data/shift/agent.log` | سجل تشخيصي نصي (يُضاف إليه) |
| `/data/GoldHEN/plugins/shift_timer_agent.prx` | الوكيل |

## 6. الأمان

- HMAC-SHA256 على كل طلب واستجابة.
- `timestamp` ±300 ثانية، `nonce` يمنع replay لمدة 600 ثانية.
- مفتاح 32 بايت لكل جهاز، يُخزَّن في `agent.conf` (صلاحيات 0777 حاليًا؛
  يُنصح بتشديدها في نسخة الإنتاج).
- التحقق من توقيع الخادم مفعّل افتراضيًا (`verify_server=1`).

التفاصيل في `PROTOCOL.md`.

## 7. حدود التصميم

- الوكيل لا يستطيع ضمان حجب الإدخال في كل لعبة؛ هذا موثّق في
  `RISK_AND_LIMITS.md`.
- `MsgDialog` قد ترفضه بعض الألعاب أو أثناء مشاهد معينة.
- الشبكة IPv4 فقط، بلا DNS، وطلب واحد لكل اتصال (`Connection: close`).
