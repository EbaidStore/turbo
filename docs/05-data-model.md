# 05 — نموذج البيانات

> **الغرض:** تعريف البيانات التي يقوم عليها النظام: الكيانات، العلاقات، القيود، الثوابت المالية، ومسودة SQL قابلة للتنفيذ.

**النسخة:** 1.0 — 5 ديسمبر 2026
**يعتمد على:** [`03-product-mvp.md`](03-product-mvp.md) §8 و[`04-architecture.md`](04-architecture.md) §4

---

## 0. قواعد التصميم

1. **كل جدول تشغيلي يحمل `shop_id`** (عدا جداول المنصة العامة). الفرع `branch_id` حيث ينطبق.
2. **المعرّفات UUIDv7** تُولَّد في العميل أو الخادم؛ لا أرقام تسلسلية كمعرّف.
3. **المال `bigint` بالقروش**، ولاحقة `_minor` إلزامية.
4. **الوقت `timestamptz` بتوقيت UTC**، والعرض بتوقيت الفرع.
5. **البيانات المالية ملحقة فقط**: لا `UPDATE`/`DELETE` على الدفعات/القيود/التدقيق؛ التصحيح بقيد عكسي.
6. **اللقطات (Snapshots):** أسعار الأصناف وأسماء المنتجات تُنسخ في الفاتورة، ولا تُقرأ حياً.
7. **الحذف الناعم** للكيانات المرجعية (`deleted_at`)، والحذف الصلب فقط لبيانات مؤقتة.
8. **كل قيد مالي له `created_by` و`created_at`**، وكل عملية حساسة لها `audit_log`.
9. **التقارير تقرأ من عروض (Views)** لا من جداول التشغيل مباشرة.
10. **العزل:** `shop_id` + RLS + اختبارات تسريب.

---

## 1. المخطط العلائقي (ERD)

```mermaid
erDiagram
  SHOPS ||--o{ BRANCHES : contains
  SHOPS ||--o{ USERS : employs
  SHOPS ||--o{ DEVICE_TYPES : defines
  SHOPS ||--o{ PRODUCTS : sells
  SHOPS ||--o{ CUSTOMERS : serves
  SHOPS ||--o{ SUBSCRIPTIONS : pays
  SHOPS ||--o{ AUDIT_LOGS : records

  BRANCHES ||--o{ DEVICES : hosts
  DEVICE_TYPES ||--o{ DEVICES : classifies
  DEVICE_TYPES ||--o{ RATE_RULES : prices

  BRANCHES ||--o{ SESSIONS : runs
  DEVICES ||--o{ SESSIONS : hosts
  SESSIONS ||--o{ SESSION_SEGMENTS : splits
  SESSIONS ||--o{ SESSION_PLAYERS : includes
  SESSIONS ||--o{ ORDERS : orders
  SESSIONS ||--o{ BILLS : billed_as
  ORDERS ||--o{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : referenced

  BILLS ||--o{ BILL_LINES : contains
  BILLS ||--o{ PAYMENTS : paid_by
  PAYMENTS ||--o{ REFUNDS : reversed_by
  BILLS ||--o{ BILL_DISCOUNTS : discounted

  BRANCHES ||--o{ SHIFTS : operates
  USERS ||--o{ SHIFTS : owns
  SHIFTS ||--o{ CASH_MOVEMENTS : records
  SHIFTS ||--o{ PAYMENTS : groups
  SHIFTS ||--o{ EXPENSES : pays

  CUSTOMERS ||--o{ BILLS : owes
  CUSTOMERS ||--o{ WALLET_TX : owns
  CUSTOMERS ||--o{ CUSTOMER_MEMBERSHIPS : subscribes
  MEMBERSHIP_PLANS ||--o{ CUSTOMER_MEMBERSHIPS : defines

  PRODUCTS ||--o| RECIPES : has
  RECIPES ||--o{ RECIPE_LINES : uses
  INVENTORY_ITEMS ||--o{ RECIPE_LINES : consumed
  INVENTORY_ITEMS ||--o{ STOCK_MOVEMENTS : moves
  SUPPLIERS ||--o{ PURCHASES : supplies
  PURCHASES ||--o{ PURCHASE_LINES : contains

  USERS }o--o{ ROLES : assigned
  ROLES }o--o{ PERMISSIONS : grants
  SHOPS ||--o{ LICENSE_LEASES : licenses
  SHOPS ||--o{ SYNC_CHANGES : syncs
  SHOPS ||--o{ SUBSCRIPTION_INVOICES : billed
```

---

## 2. كتالوج الجداول

### 2.1 المنصة والمستأجرون

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `shops` | المحل/المستأجر | `id, name, slug, currency, timezone, status, trial_ends_at, settings` | جذر كل البيانات |
| `branches` | الفرع | `id, shop_id, code, name, address, business_day_start` | `UNIQUE(shop_id, code)` |
| `users` | المستخدم/الموظف | `id, shop_id, branch_id, name, phone_hash, phone_enc, password_hash, pin_hash, status` | هاتف مشفر + فهرس أعمى |
| `roles` | دور | `id, shop_id, name, is_system` | أدوار نظام غير قابلة للحذف |
| `permissions` | صلاحية | `code, description` | كتالوج ثابت |
| `role_permissions` | ربط | `role_id, permission_code` | — |
| `user_roles` | ربط | `user_id, role_id, branch_id` | `branch_id` فارغ = كل الفروع |
| `subscriptions` | اشتراك | `shop_id, plan_code, status, period_start, period_end, price_minor` | نسخة واحدة نشطة |
| `subscription_invoices` | فاتورة اشتراك | `shop_id, amount_minor, status, method, gateway_ref` | للتحصيل |
| `license_leases` | ترخيص أوفلاين | `shop_id, device_id, jti, expires_at, grace_days, revoked_at` | موقّع Ed25519 |
| `feature_flags` | أعلام | `shop_id, key, value` | تجارب/إطلاق تدريجي |

### 2.2 الأجهزة والتسعير

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `device_types` | نوع جهاز | `id, shop_id, name, icon, sort` | PS5/PS4/PC/بلياردو/مخصص |
| `devices` | جهاز فعلي | `id, shop_id, branch_id, code, name, device_type_id, zone, status, agent_version, last_seen_at` | `UNIQUE(branch_id, code)` |
| `rate_rules` | سعر ساعة | `device_type_id, play_mode, rate_per_hour_minor, extra_player_minor, min_charge_minor, billing_increment_minutes, effective_from, effective_to` | سجل تاريخي للأسعار |
| `printers` | طابعة | `id, branch_id, name, connection, address, paper_width, purpose` | 58/80، USB/شبكة |
| `stations` | محطة تحضير | `id, branch_id, name, printer_id` | مطبخ/بار |

### 2.3 الجلسات

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `sessions` | جلسة لعب | `id, shop_id, branch_id, device_id, customer_id, status, billing_mode, player_count, pricing_mode, started_at, ended_at, planned_minutes, rate_snapshot, version` | قيد: جلسة نشطة واحدة/جهاز |
| `session_segments` | مقطع لعب/توقف | `id, session_id, device_id, type, started_at, ended_at, rate_per_hour_minor, billing_increment_minutes, player_count, amount_minor, pause_reason` | مصدر حساب الوقت |
| `session_players` | لاعبون | `id, session_id, label, controller_no` | اختياري |
| `session_events` | سجل أحداث | `id, session_id, type, payload, occurred_at, actor_id` | للتدقيق وإعادة البناء |

### 2.4 الطلبات والفواتير

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `orders` | طلب كافيه | `id, shop_id, branch_id, session_id, customer_id, number, source, status, opened_by` | مستقل أو مرتبط بجلسة |
| `order_items` | بند طلب | `id, order_id, product_id, name_snapshot, qty, unit_price_minor, discount_minor, total_minor, status, modifiers` | حالة تشغيلية |
| `bills` | فاتورة | `id, shop_id, branch_id, session_id, customer_id, number, status, subtotal_minor, discount_minor, service_minor, tax_minor, total_minor, paid_minor, due_minor, shift_id, version` | رقم فريد |
| `bill_lines` | بند مالي | `id, bill_id, kind, ref_type, ref_id, description, qty, unit_price_minor, discount_minor, tax_minor, total_minor, snapshot` | لقطة مالية غير قابلة للتعديل |
| `bill_splits` | تقسيم | `parent_bill_id, child_bill_id` | الأصل لا يُحتسب إيراداً |
| `payments` | دفعة | `id, bill_id, method, status, amount_minor, tendered_minor, change_minor, reference, shift_id, received_by, paid_at` | قابلة للعكس فقط |
| `refunds` | مرتجع | `id, payment_id, bill_id, amount_minor, reason, approved_by, shift_id` | لا يتجاوز الدفعة |
| `discounts` | تعريف خصم/عرض | `id, shop_id, name, type, scope, value, requires_role, starts_at, ends_at, code` | Happy Hour |
| `bill_discounts` | خصم مطبّق | `id, bill_id, discount_id, amount_minor, reason, approved_by` | تدقيق |

### 2.5 الورديات والنقد

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `shifts` | وردية | `id, shop_id, branch_id, user_id, status, opened_at, closed_at, opening_float_minor, expected_cash_minor, counted_cash_minor, variance_minor, approved_by` | وردية مفتوحة واحدة/مستخدم |
| `cash_movements` | حركة نقدية | `id, shift_id, type, amount_minor, method, ref_type, ref_id, reason, created_by` | موجب = داخل، سالب = خارج |
| `expenses` | مصروف | `id, shop_id, branch_id, shift_id, category, amount_minor, method, description, receipt_url` | يخصم من المتوقع |
| `shift_handovers` | تسليم وردية | `from_shift_id, to_shift_id, counted_minor, note` | محلات 24 ساعة |

### 2.6 الكتالوج والمخزون

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `product_categories` | تصنيف | `id, shop_id, name, sort, station_id` | — |
| `products` | صنف | `id, shop_id, category_id, sku, name, type, sale_price_minor, tax_rate_id, is_active, image_url, barcode` | `simple/recipe/service` |
| `product_variants` | حجم/نوع | `id, product_id, name, price_delta_minor` | — |
| `modifiers` | إضافة | `id, shop_id, name, price_minor` | شاي سكر زيادة |
| `product_modifiers` | ربط | `product_id, modifier_id, max_qty` | — |
| `inventory_items` | مكوّن | `id, shop_id, name, unit, cost_minor, stock_qty, reorder_level, is_tracked` | `stock_qty` مخزّن كمُسرِّع |
| `recipes` | وصفة | `id, product_id, yield_qty` | 1:1 مع الصنف |
| `recipe_lines` | مكوّن وصفة | `recipe_id, inventory_item_id, qty` | — |
| `stock_movements` | حركة مخزون | `id, shop_id, branch_id, inventory_item_id, type, qty_delta, unit_cost_minor, ref_type, ref_id, shift_id` | مصدر الحقيقة للمخزون |
| `suppliers` | مورد | `id, shop_id, name, phone, balance_minor` | — |
| `purchases` | توريد | `id, shop_id, branch_id, supplier_id, invoice_no, total_minor, paid_minor, purchased_at` | — |
| `purchase_lines` | بند توريد | `purchase_id, inventory_item_id, qty, unit_cost_minor, total_minor` | — |

### 2.7 العملاء والعضويات

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `customers` | عميل | `id, shop_id, name, phone_hash, phone_enc, balance_minor, credit_limit_minor, tier, notes` | `UNIQUE(shop_id, phone_hash)` |
| `wallet_transactions` | حركة محفظة | `id, customer_id, shop_id, type, amount_minor, balance_after_minor, ref_type, ref_id, note` | الرصيد محسوب |
| `membership_plans` | باقة | `id, shop_id, name, price_minor, duration_days, included_hours, discount_pct, device_type_id` | — |
| `customer_memberships` | اشتراك عميل | `id, customer_id, plan_id, starts_at, ends_at, hours_remaining, status` | — |
| `reservations` | حجز | `id, shop_id, branch_id, customer_id, device_type_id, starts_at, duration_min, status, deposit_minor` | 0.3 |
| `wifi_packages` | باقة واي فاي | `id, shop_id, name, duration_min, data_mb, price_minor` | 0.4 |
| `wifi_cards` | كارت | `id, shop_id, package_id, code, status, activated_at, used_minor, bill_id` | 0.4 |

### 2.8 الموظفون

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `employee_wallet_tx` | محفظة موظف | `id, user_id, type, amount_minor, balance_after_minor, reason, approved_by` | سلف/خصم/مكافأة |
| `attendance` | حضور | `id, user_id, branch_id, check_in, check_out, source` | — |
| `salary_runs` | مسير رواتب | `id, shop_id, period, status, total_minor` | 0.5 |
| `salary_lines` | بند راتب | `salary_run_id, user_id, base_minor, commission_minor, deductions_minor, net_minor` | — |

### 2.9 المزامنة والتدقيق

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `sync_changes` | تغييرات للسحب | `seq bigserial, shop_id, entity, entity_id, op, version, payload, changed_at` | فهرس `(shop_id, seq)` |
| `sync_events` | أرشيف الدفع | `id, shop_id, device_id, seq, type, payload, occurred_at, received_at, status` | `UNIQUE(device_id, seq)` |
| `sync_cursors` | مؤشر كل جهاز | `device_id, last_seq, last_pull_seq, last_seen_at, app_version` | — |
| `idempotency_keys` | منع التكرار | `key, shop_id, endpoint, request_hash, response, expires_at` | 24 ساعة |
| `audit_logs` | تدقيق | `id, shop_id, actor_id, actor_device_id, action, entity_type, entity_id, before, after, reason, ip, prev_hash, hash` | سلسلة تجزئة |
| `outbox_local` | (على الكاشير) | `id, seq, type, payload, occurred_at, status, attempts` | ليس في السحابة |
| `notifications` | إشعارات | `id, shop_id, user_id, channel, title, body, read_at, sent_at` | — |

### 2.10 الدفتر المالي

| الجدول | الغرض | حقول مفتاحية | ملاحظات |
|---|---|---|---|
| `ledger_entries` | قيد مزدوج | `id, shop_id, branch_id, txn_id, account, debit_minor, credit_minor, ref_type, ref_id` | مدين = دائن لكل `txn_id` |
| `tax_rates` | ضريبة | `id, shop_id, name, rate_bps, inclusive` | 0 افتراضي |
| `service_charges` | خدمة | `id, shop_id, name, rate_bps, applies_to` | اختياري |
| `daily_closings` | إغلاق يومي | `id, branch_id, business_date, totals jsonb, locked_at` | قفل التقارير |

---

## 3. مسودة SQL

> PostgreSQL 16. الكود مبسّط للتوضيح، ويحتاج مراجعة قبل الإنتاج (فهارس، triggers، سياسات RLS كاملة).

### 3.1 التهيئة والأنواع

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE session_status AS ENUM ('active', 'paused', 'ended', 'void');
CREATE TYPE billing_mode   AS ENUM ('open', 'timed', 'package');
CREATE TYPE segment_type   AS ENUM ('play', 'pause');
CREATE TYPE order_status   AS ENUM ('open', 'sent', 'served', 'void');
CREATE TYPE bill_status    AS ENUM ('open', 'closed', 'void', 'split_parent');
CREATE TYPE payment_method AS ENUM ('cash', 'wallet', 'instapay', 'card', 'credit', 'other');
CREATE TYPE payment_status AS ENUM ('succeeded', 'pending', 'failed', 'refunded', 'partially_refunded');
CREATE TYPE shift_status   AS ENUM ('open', 'closed', 'reconciled');
CREATE TYPE stock_type     AS ENUM ('purchase', 'sale', 'waste', 'adjustment', 'transfer_in', 'transfer_out', 'return');
```

### 3.2 المحلات والفروع والمستخدمون

```sql
CREATE TABLE shops (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  slug          citext NOT NULL UNIQUE,
  currency      char(3) NOT NULL DEFAULT 'EGP',
  timezone      text NOT NULL DEFAULT 'Africa/Cairo',
  status        text NOT NULL DEFAULT 'trial'
                CHECK (status IN ('trial', 'active', 'past_due', 'suspended', 'closed')),
  trial_ends_at timestamptz,
  settings      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id            uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  code               text NOT NULL,
  name               text NOT NULL,
  address            text,
  phone              text,
  business_day_start time NOT NULL DEFAULT '06:00',
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'closed')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, code),
  UNIQUE (id, shop_id)              -- لمراجع مركبة تحمي العزل
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id       uuid REFERENCES shops(id) ON DELETE CASCADE,
  branch_id     uuid REFERENCES branches(id) ON DELETE SET NULL,
  name          text NOT NULL,
  phone_hash    text,               -- HMAC للبحث
  phone_enc     bytea,              -- AES-GCM
  email         citext,
  password_hash text,
  pin_hash      text,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'disabled')),
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, phone_hash),
  UNIQUE (shop_id, email)
);

CREATE TABLE devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id       uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  branch_id     uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  device_type_id uuid NOT NULL,
  code          text NOT NULL,
  name          text NOT NULL,
  zone          text,
  status        text NOT NULL DEFAULT 'idle'
                CHECK (status IN ('idle', 'active', 'paused', 'maintenance', 'offline')),
  agent_version text,
  last_seen_at  timestamptz,
  settings      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (branch_id, code)
);
```

### 3.3 الجلسات والمقاطع

```sql
CREATE TABLE sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  branch_id       uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  device_id       uuid NOT NULL REFERENCES devices(id),
  customer_id     uuid,
  status          session_status NOT NULL DEFAULT 'active',
  billing_mode    billing_mode NOT NULL DEFAULT 'open',
  pricing_mode    text NOT NULL DEFAULT 'per_device'
                  CHECK (pricing_mode IN ('per_device', 'per_player', 'extra_player')),
  player_count    smallint NOT NULL DEFAULT 1 CHECK (player_count >= 1),
  started_at      timestamptz NOT NULL DEFAULT now(),
  ended_at        timestamptz,
  planned_minutes integer CHECK (planned_minutes IS NULL OR planned_minutes > 0),
  planned_amount_minor bigint CHECK (planned_amount_minor IS NULL OR planned_amount_minor >= 0),
  rate_snapshot   jsonb NOT NULL DEFAULT '{}'::jsonb,
  end_reason      text,
  opened_by       uuid NOT NULL REFERENCES users(id),
  closed_by       uuid REFERENCES users(id),
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at > started_at)
);

-- جلسة نشطة/موقوفة واحدة لكل جهاز
CREATE UNIQUE INDEX uq_active_session_per_device
  ON sessions (device_id)
  WHERE status IN ('active', 'paused');

CREATE INDEX ix_sessions_branch_status ON sessions (shop_id, branch_id, status);
CREATE INDEX ix_sessions_device_time ON sessions (device_id, started_at DESC);

CREATE TABLE session_segments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id            uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  device_id             uuid NOT NULL REFERENCES devices(id),
  type                  segment_type NOT NULL DEFAULT 'play',
  started_at            timestamptz NOT NULL,
  ended_at              timestamptz,
  rate_per_hour_minor   bigint CHECK (rate_per_hour_minor IS NULL OR rate_per_hour_minor >= 0),
  billing_increment_minutes smallint NOT NULL DEFAULT 1 CHECK (billing_increment_minutes BETWEEN 1 AND 60),
  player_count          smallint NOT NULL DEFAULT 1 CHECK (player_count >= 1),
  amount_minor          bigint NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
  pause_reason          text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at > started_at),
  CHECK (type = 'pause' OR rate_per_hour_minor IS NOT NULL)
);

CREATE INDEX ix_segments_session ON session_segments (session_id, started_at);
```

### 3.4 الطلبات والفواتير

```sql
CREATE TABLE orders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  branch_id   uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  session_id  uuid REFERENCES sessions(id) ON DELETE SET NULL,
  customer_id uuid,
  number      text NOT NULL,
  source      text NOT NULL DEFAULT 'pos' CHECK (source IN ('pos', 'qr', 'agent', 'manual')),
  status      order_status NOT NULL DEFAULT 'open',
  notes       text,
  opened_by   uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, number)
);

CREATE TABLE order_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id      uuid NOT NULL,
  name_snapshot   text NOT NULL,
  qty             numeric(12,3) NOT NULL CHECK (qty > 0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  discount_minor  bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor     bigint NOT NULL CHECK (total_minor >= 0),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  notes           text,
  modifiers       jsonb NOT NULL DEFAULT '[]'::jsonb,
  station_id      uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bills (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  branch_id       uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  session_id      uuid REFERENCES sessions(id) ON DELETE SET NULL,
  customer_id     uuid,
  number          text NOT NULL,
  status          bill_status NOT NULL DEFAULT 'open',
  subtotal_minor  bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  discount_minor  bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  service_minor   bigint NOT NULL DEFAULT 0 CHECK (service_minor >= 0),
  tax_minor       bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor     bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  paid_minor      bigint NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  due_minor       bigint NOT NULL DEFAULT 0 CHECK (due_minor >= 0),
  split_parent_id uuid REFERENCES bills(id),
  shift_id        uuid,
  cashier_id      uuid REFERENCES users(id),
  notes           text,
  version         integer NOT NULL DEFAULT 1,
  opened_at       timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, number),
  CHECK (total_minor = subtotal_minor - discount_minor + service_minor + tax_minor)
);

CREATE UNIQUE INDEX uq_open_bill_per_session
  ON bills (session_id)
  WHERE status = 'open' AND session_id IS NOT NULL;

CREATE INDEX ix_bills_branch_closed ON bills (shop_id, branch_id, closed_at);
CREATE INDEX ix_bills_shift ON bills (shift_id);

CREATE TABLE bill_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id          uuid NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('time', 'product', 'package', 'fee', 'service', 'tax')),
  ref_type         text,
  ref_id           uuid,
  description      text NOT NULL,
  qty              numeric(12,3) NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  discount_minor   bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  tax_minor        bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor      bigint NOT NULL CHECK (total_minor >= 0),
  snapshot         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_bill_lines_bill ON bill_lines (bill_id);

CREATE TABLE payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id         uuid NOT NULL REFERENCES bills(id),
  shop_id         uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  method          payment_method NOT NULL,
  status          payment_status NOT NULL DEFAULT 'succeeded',
  amount_minor    bigint NOT NULL CHECK (amount_minor > 0),
  tendered_minor  bigint CHECK (tendered_minor IS NULL OR tendered_minor >= amount_minor),
  change_minor    bigint NOT NULL DEFAULT 0 CHECK (change_minor >= 0),
  reference       text,
  shift_id        uuid,
  received_by     uuid REFERENCES users(id),
  paid_at         timestamptz NOT NULL DEFAULT now(),
  idempotency_key text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bill_id, idempotency_key)
);

CREATE INDEX ix_payments_shift_method ON payments (shift_id, method);
CREATE INDEX ix_payments_bill ON payments (bill_id);

CREATE TABLE refunds (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id  uuid NOT NULL REFERENCES payments(id),
  bill_id     uuid NOT NULL REFERENCES bills(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  reason      text NOT NULL,
  approved_by uuid NOT NULL REFERENCES users(id),
  shift_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

### 3.5 الورديات والنقد

```sql
CREATE TABLE shifts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id              uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  branch_id            uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  user_id              uuid NOT NULL REFERENCES users(id),
  status               shift_status NOT NULL DEFAULT 'open',
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  opening_float_minor  bigint NOT NULL DEFAULT 0 CHECK (opening_float_minor >= 0),
  expected_cash_minor  bigint,
  counted_cash_minor   bigint CHECK (counted_cash_minor IS NULL OR counted_cash_minor >= 0),
  variance_minor       bigint,
  notes                text,
  closed_by            uuid REFERENCES users(id),
  approved_by          uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_open_shift_per_user
  ON shifts (user_id)
  WHERE status = 'open';

CREATE INDEX ix_shifts_branch_time ON shifts (shop_id, branch_id, opened_at);

CREATE TABLE cash_movements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id    uuid NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  type        text NOT NULL CHECK (type IN ('sale', 'refund', 'expense', 'drop', 'topup', 'payout', 'transfer_in', 'transfer_out')),
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),  -- موجب داخل، سالب خارج
  method      payment_method NOT NULL DEFAULT 'cash',
  ref_type    text,
  ref_id      uuid,
  reason      text,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_cash_movements_shift ON cash_movements (shift_id, created_at);
```

### 3.6 المحافظ والدفتر

```sql
CREATE TABLE wallet_transactions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id             uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  customer_id         uuid NOT NULL,
  type                text NOT NULL CHECK (type IN ('topup', 'payment', 'refund', 'adjustment', 'membership')),
  amount_minor        bigint NOT NULL CHECK (amount_minor <> 0),
  balance_after_minor bigint NOT NULL,
  ref_type            text,
  ref_id              uuid,
  note                text,
  created_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_wallet_customer ON wallet_transactions (customer_id, created_at DESC);

CREATE TABLE ledger_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  branch_id   uuid REFERENCES branches(id),
  txn_id      uuid NOT NULL,
  account     text NOT NULL CHECK (account IN (
    'cash', 'revenue_time', 'revenue_cafe', 'revenue_package',
    'receivable', 'wallet_liability', 'tax_payable', 'discount',
    'expense', 'refund', 'equity'
  )),
  debit_minor  bigint NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor bigint NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
  ref_type     text,
  ref_id       uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((debit_minor = 0) <> (credit_minor = 0))
);

CREATE INDEX ix_ledger_txn ON ledger_entries (txn_id);
CREATE INDEX ix_ledger_shop_time ON ledger_entries (shop_id, created_at);
```

### 3.7 المزامنة والتدقيق

```sql
CREATE TABLE sync_changes (
  seq        bigserial PRIMARY KEY,
  shop_id    uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  entity     text NOT NULL,
  entity_id  uuid NOT NULL,
  op         text NOT NULL CHECK (op IN ('upsert', 'delete')),
  version    integer NOT NULL DEFAULT 1,
  payload    jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_sync_changes_shop_seq ON sync_changes (shop_id, seq);

CREATE TABLE sync_events (
  id          uuid NOT NULL,
  shop_id     uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  device_id   uuid NOT NULL,
  seq         bigint NOT NULL,
  type        text NOT NULL,
  payload     jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  status      text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'duplicate', 'rejected', 'review')),
  error       text,
  PRIMARY KEY (id),
  UNIQUE (device_id, seq)
);

CREATE TABLE audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  branch_id   uuid,
  actor_id    uuid,
  actor_device_id uuid,
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   uuid,
  before      jsonb,
  after       jsonb,
  reason      text,
  ip          inet,
  prev_hash   text,
  hash        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_audit_shop_time ON audit_logs (shop_id, created_at DESC);
CREATE INDEX ix_audit_entity ON audit_logs (entity_type, entity_id);

CREATE TABLE idempotency_keys (
  key         text PRIMARY KEY,
  shop_id     uuid NOT NULL,
  endpoint    text NOT NULL,
  request_hash text NOT NULL,
  response    jsonb,
  expires_at  timestamptz NOT NULL
);
```

### 3.8 العزل (RLS)

```sql
ALTER TABLE bills          ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments       ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE shifts         ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_bills ON bills
  USING (shop_id = current_setting('app.shop_id', true)::uuid);
CREATE POLICY tenant_payments ON payments
  USING (shop_id = current_setting('app.shop_id', true)::uuid);
CREATE POLICY tenant_sessions ON sessions
  USING (shop_id = current_setting('app.shop_id', true)::uuid);
```

> كل معاملة API تبدأ بـ`SET LOCAL app.shop_id = '<uuid>'`. الاتصالات الإدارية فقط تستخدم دوراً `BYPASSRLS`.

---

## 4. الثوابت المالية (Invariants)

### 4.1 الفاتورة

```sql
-- الإجمالي
bills.total_minor = bills.subtotal_minor
                  - bills.discount_minor
                  + bills.service_minor
                  + bills.tax_minor

-- مجموع البنود
bills.subtotal_minor = Σ bill_lines.total_minor
                       WHERE kind NOT IN ('service', 'tax')

-- المدفوع الصافي
net_paid = Σ payments.amount_minor (status = 'succeeded')
         − Σ refunds.amount_minor
```

- تُغلق الفاتورة إذا `net_paid + approved_credit ≥ total_minor`.
- `due_minor = max(0, total_minor − net_paid − approved_credit)`.
- لا فاتورة بإجمالي سالب.
- لا دفعة أكبر من المتبقي إلا كاش مع باقي.

### 4.2 الجلسة

```sql
session_time_amount = Σ session_segments.amount_minor
                      WHERE type = 'play'
```

- `Σ` مقاطع اللعب = المدة الفعلية (لا فجوات ولا تداخل).
- مقطع واحد مفتوح (`ended_at IS NULL`) لكل جلسة نشطة.
- جلسة نشطة واحدة لكل جهاز (فهرس فريد جزئي).

### 4.3 المحفظة والمخزون

```sql
customer_balance = Σ wallet_transactions.amount_minor
inventory_stock  = Σ stock_movements.qty_delta
```

- `balance_after_minor` يُحسب داخل معاملة بقفل `SELECT ... FOR UPDATE` على العميل.
- لا رصيد سالب إلا إذا `credit_limit_minor > 0` وبموافقة.

### 4.4 الوردية

```sql
expected_cash =
    opening_float_minor
  + Σ cash_movements.amount_minor
    WHERE type IN ('sale', 'topup', 'transfer_in')
  + Σ cash_movements.amount_minor
    WHERE type IN ('refund', 'expense', 'drop', 'payout', 'transfer_out')
      -- هذه سالبة بطبيعة التسجيل
```

أو باستخدام المعادلة الصريحة في [`03-product-mvp.md`](03-product-mvp.md) §8.10.

```sql
variance = counted_cash_minor − expected_cash_minor
```

### 4.5 الدفتر

```sql
Σ debit_minor = Σ credit_minor   -- لكل txn_id
```

- كل عملية مالية تُنشئ قيدين على الأقل.
- لا تعديل/حذف؛ قيد عكسي.

### 4.6 سلسلة التدقيق

```text
hash_n = SHA256( prev_hash || canonical_json(entry_n) )
```

- `prev_hash` لقيد المحل السابق (أو `GENESIS`).
- مهمة يومية تتحقق من السلسلة وتنبّه عند الانقطاع.

---

## 5. المعاملات الحرجة (Transactions)

### 5.1 إضافة بند لفاتورة

```sql
BEGIN;
  SELECT * FROM bills WHERE id = $1 FOR UPDATE;          -- قفل الفاتورة
  INSERT INTO order_items (...) VALUES (...);
  INSERT INTO bill_lines (...) VALUES (...);
  UPDATE bills SET subtotal_minor = subtotal_minor + $amount,
                   total_minor    = total_minor + $amount,
                   version        = version + 1,
                   updated_at     = now()
   WHERE id = $1;
  INSERT INTO stock_movements (...) VALUES (...);         -- إن كان مفعّلاً
  INSERT INTO audit_logs (...) VALUES (...);
COMMIT;
```

### 5.2 الدفع

```sql
BEGIN;
  SELECT * FROM bills WHERE id = $1 FOR UPDATE;
  -- تحقق: المبلغ ≤ المتبقي (أو كاش مع باقي)
  INSERT INTO payments (...) VALUES (...);
  INSERT INTO cash_movements (...) VALUES (...);          -- إن كاش
  INSERT INTO ledger_entries (...) VALUES               -- قيدان متوازنان
    ('cash', debit, 0), ('revenue_time', 0, credit);
  UPDATE bills SET paid_minor = paid_minor + $amount,
                   due_minor  = GREATEST(0, total_minor - paid_minor - $amount),
                   status     = CASE WHEN ... THEN 'closed' ELSE status END,
                   closed_at  = CASE WHEN ... THEN now() ELSE closed_at END
   WHERE id = $1;
  INSERT INTO audit_logs (...) VALUES (...);
COMMIT;
```

### 5.3 إغلاق الوردية

```sql
BEGIN;
  SELECT * FROM shifts WHERE id = $1 AND status = 'open' FOR UPDATE;
  -- احسب المتوقع من cash_movements + bills
  UPDATE shifts
     SET expected_cash_minor = $expected,
         counted_cash_minor  = $counted,
         variance_minor      = $counted - $expected,
         status              = 'closed',
         closed_at           = now(),
         approved_by         = $approver
   WHERE id = $1;
  INSERT INTO audit_logs (...) VALUES (...);
COMMIT;
```

---

## 6. العروض والتقارير

### 6.1 الإيراد (يستثني الأب المقسّم والملغي)

```sql
CREATE VIEW v_bill_revenue AS
SELECT b.*
FROM bills b
WHERE b.status = 'closed'
  AND b.split_parent_id IS NULL;
```

### 6.2 اليوم المحاسبي

```sql
CREATE VIEW v_bills_business_day AS
SELECT b.*,
       ((b.closed_at AT TIME ZONE br.timezone) - br.business_day_start)::date AS business_date
FROM bills b
JOIN branches br ON br.id = b.branch_id;
```

### 6.3 ملخص الوردية

```sql
CREATE VIEW v_shift_summary AS
SELECT s.id AS shift_id,
       s.shop_id, s.branch_id, s.user_id,
       s.opening_float_minor,
       COALESCE(SUM(p.amount_minor) FILTER (WHERE p.method = 'cash'), 0) AS cash_sales_minor,
       COALESCE(SUM(p.amount_minor) FILTER (WHERE p.method = 'wallet'), 0) AS wallet_sales_minor,
       COALESCE(SUM(p.amount_minor) FILTER (WHERE p.method = 'instapay'), 0) AS instapay_sales_minor,
       COUNT(DISTINCT b.id) AS bills_count
FROM shifts s
LEFT JOIN payments p ON p.shift_id = s.id AND p.status = 'succeeded'
LEFT JOIN bills b ON b.shift_id = s.id AND b.status = 'closed'
GROUP BY s.id;
```

### 6.4 استخدام الأجهزة

```sql
CREATE VIEW v_device_utilization AS
SELECT d.id AS device_id, d.shop_id, d.branch_id,
       COALESCE(SUM(EXTRACT(EPOCH FROM (seg.ended_at - seg.started_at)) / 60), 0) AS play_minutes
FROM devices d
LEFT JOIN session_segments seg
  ON seg.device_id = d.id
 AND seg.type = 'play'
 AND seg.ended_at IS NOT NULL
GROUP BY d.id;
```

### 6.5 عروض أخرى

| العرض | الغرض |
|---|---|
| `v_low_stock` | أصناف تحت حد الطلب |
| `v_customer_receivables` | الآجل المستحق لكل عميل |
| `v_open_sessions` | الجلسات النشطة مع التقدير اللحظي |
| `mv_daily_sales` | Materialized View للإيراد اليومي حسب الفرع/الطريقة |
| `mv_product_margin` | هامش الصنف (سعر − تكلفة الوصفة) |
| `v_audit_chain` | فحص سلامة سلسلة التدقيق |

---

## 7. الفهارس والأداء

### 7.1 فهارس إلزامية

```sql
CREATE INDEX ix_bills_shop_closed    ON bills (shop_id, closed_at DESC);
CREATE INDEX ix_bills_branch_status  ON bills (branch_id, status);
CREATE INDEX ix_payments_shift       ON payments (shift_id, method);
CREATE INDEX ix_sessions_shop_status ON sessions (shop_id, status);
CREATE INDEX ix_segments_device_time ON session_segments (device_id, started_at DESC);
CREATE INDEX ix_order_items_order    ON order_items (order_id);
CREATE INDEX ix_stock_item_time      ON stock_movements (inventory_item_id, created_at DESC);
CREATE INDEX ix_wallet_customer_time ON wallet_transactions (customer_id, created_at DESC);
CREATE INDEX ix_audit_shop_time      ON audit_logs (shop_id, created_at DESC);
CREATE INDEX ix_sync_shop_seq        ON sync_changes (shop_id, seq);
```

### 7.2 التقسيم (Partitioning)

| الجدول | التقسيم | متى |
|---|---|---|
| `payments` | شهري بـ`paid_at` | > 10M صف |
| `audit_logs` | شهري بـ`created_at` | > 10M صف |
| `sync_events` | شهري بـ`received_at` | > 20M صف |
| `stock_movements` | شهري بـ`created_at` | > 20M صف |
| `ledger_entries` | شهري بـ`created_at` | > 20M صف |

- فهارس BRIN على أعمدة الوقت للأرشيف.
- تقسيم `sync_changes` غير ضروري (يُفرّغ/يُضغط دورياً).

### 7.3 حجم متوقع

| الكيان | لكل محل/شهر | 1,000 محل/سنة |
|---|---:|---:|
| جلسات | 1,500 | 18M |
| فواتير | 1,800 | 21.6M |
| بنود فاتورة | 9,000 | 108M |
| دفعات | 2,500 | 30M |
| قيود دفتر | 6,000 | 72M |
| أحداث مزامنة | 20,000 | 240M |

> الأرقام تقديرية لمحل 10 أجهزة. التقسيم والأرشفة ضروريان بعد 2,000 محل.

---

## 8. الاحتفاظ والخصوصية

| البيانات | مدة الاحتفاظ | ملاحظة |
|---|---|---|
| فواتير/مدفوعات/قيود | 7 سنوات | متطلب ضريبي/مراجعة |
| سجلات التدقيق | 5 سنوات | قابل للتمديد |
| جلسات/مقاطع | 3 سنوات | للتقارير |
| أحداث المزامنة | 90 يوماً | بعد التأكيد |
| مفاتيح Idempotency | 24 ساعة | — |
| لقطات الشاشة | 24 ساعة | اختيارية |
| إشعارات | 90 يوماً | — |
| PII (هاتف/بريد) | طوال الاشتراك + 30 يوماً | حذف/إخفاء هوية عند الطلب |
| نسخ احتياطية | 30 يوماً + 12 شهراً | مشفرة |

- عند طلب حذف حساب: إخفاء هوية PII مع الاحتفاظ بالمبالغ مجهولة الهوية للمتطلبات المالية.
- سجلات الدخول/IP: 90 يوماً.

---

## 9. بيانات البداية لكل محل جديد

يُنشئ التسجيل تلقائياً:

1. فرع «الفرع الرئيسي» + إعدادات افتراضية (EGP، Africa/Cairo، يوم 06:00).
2. أدوار: مالك، مدير، كاشير + صلاحياتها.
3. أنواع أجهزة: PS5، PS4، PC، بلياردو.
4. أجهزة افتراضية بعدد ما اختاره المستخدم، بأسماء «جهاز 1…N».
5. أسعار افتراضية قابلة للتعديل (مثلاً 40–80 ج.م/ساعة حسب النوع).
6. تصنيفات: مشروبات ساخنة، مشروبات باردة، أكل، سناكس.
7. 10 أصناف جاهزة بأسعار افتراضية.
8. ضريبة 0% (غير مسجلة) مع إمكانية التفعيل.
9. إعدادات طباعة افتراضية (80مم، إيصال + مطبخ).
10. اشتراك تجريبي 14 يوماً.

---

## 10. قرارات بيانات مفتوحة

| السؤال | التوصية | السبب |
|---|---|---|
| UUID أم ULID؟ | **UUIDv7** | فريد، مرتب زمنياً، مدعوم |
| مبالغ `bigint` أم `numeric`؟ | **bigint قروش** | لا تقريب عشري |
| كميات `numeric(12,3)`؟ | نعم | 0.5 كوب، 30 جرام |
| JSONB للحمولات؟ | نعم للمرن، لا للمالي | لا استعلام مالي من JSON |
| حذف ناعم أم صلب؟ | ناعم للمرجعي، صلب للمؤقت | سلامة تاريخية |
| RLS إلزامي؟ | نعم للجداول الحساسة | دفاع في العمق |
| قاعدة لكل محل؟ | لا | تكلفة وصيانة |
| Data residency؟ | منطقة واحدة قريبة (UAE/EU) | زمن استجابة وتكلفة |

---

## 11. المراجع

- القواعد المالية: [`03-product-mvp.md`](03-product-mvp.md) §8.
- المزامنة والبنية: [`04-architecture.md`](04-architecture.md) §4.
- خطة التنفيذ: [`06-roadmap-cost.md`](06-roadmap-cost.md).
