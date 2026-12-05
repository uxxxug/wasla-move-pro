# عقود البيانات والـ API المعتمدة — Wasla Trust Network (v2.3.0 · متزامنة مع `main @ 4b029627`)

> **معيار التصنيف الصارم:** يُفصل أدناه بدقة بين **[منفّذ ومُدمَج في `main`]** و**[معتمد للتنفيذ في PR 2 (`WR-62`)]** و**[مؤجّل لـ PR 3 / PR 4 / 1B]**. يُمنع خلط العقود المؤجّلة داخل `PR 2`.

---

## 1. عقد `GET /v1/me` — **[منفّذ ومُدمَج في المرحلة 0 (`ceezr #794` / `WR-60` · `ADR 0322`)]**
- يصدر `wasla_code` من جدول `wasla_identities` في `ceezr` بصيغة `WSL-XXXX-XXXX-C` (`Crockford Base32` من `gen_random_bytes(5)` + حرف تحقق `Luhn mod 32` مع إعادة محاولة حتى 8 مرات ثم `WASLA_CODE_EXHAUSTED`، مثال صالح رياضيًا: `WSL-7421-K9M3-E`).
- يمنع جدول `wasla_code_tombstones` إعادة استخدام أي رمز محذوف **عالميًا** عبر جميع المدن (يحفظ `identity_hash(wasla_code)` فقط بـ HMAC واحد للمنظومة دون رمز خام أو `user_id`، مع قيد `^[0-9a-f]{64}$` وRLS و`REVOKE ALL`).
- `identity_id = users.id` حاليًا، و`core_identity_id = null` (قرار `O-7` قائم؛ لا تكامل تشغيلي حي مع `wasla-core`).
- `active_surface` مُشتق من `users.role` وليس من البوت (`ADR 0322 §2`)؛ والتبديل الصريح للسطح عبر `capabilities` مؤجّل لما بعد `1A`.
- الحساب المحظور يستمر في تلقي `403`.

```ts
export type Capability = "rider" | "driver" | "merchant" | "service_provider";

export interface MeResponsePhase0 {
  readonly identity_id: string;        // users.id في المرحلة 0 و1A
  readonly wasla_code: string;         // WSL-XXXX-XXXX-C (Crockford Base32 + Luhn mod 32)
  readonly role: "rider" | "driver" | "support" | "admin"; // توافق خلفي
  readonly active_surface: "rider" | "driver" | "admin";   // مشتق من users.role
  readonly capabilities: readonly Capability[];            // merchant/service_provider مغلقة حتى المرحلة 4
  readonly status: "active" | "unregistered" | "blocked";
  readonly languageCode: "ar" | "en" | "ur";
}
```

---

## 2. عقود `PR 1` — **[منفّذة ومُدمَجة في `main` (`ceezr #795` / `WR-61` @ `4b029627`)]**
- `single-flight.ts` لقراءة `GET /v1/driver/job`: انضمام `read()` للطلب الجاري، و`refresh()` يرفع `dirty flag` لتنفيذ طلب لاحق واحد فقط مع حارس تسلسلي يمنع ردًا أقدم من الطغيان على أحدث، وبلا مؤقتات أو polling أو retry أو تخزين دائم.
- `SosButtonState` في `apps/miniapp/src/surfaces/driver/job/job-view.ts` يضم حالة `armed` (تأكيد بخطوتين بلا مهلة إلغاء تلقائية، موثّق في `ADR 0324`).
- `trigger_sos` (قرار `Decision #1`): يكتب في `safety_incidents` و`notification_outbox` فقط (حماية عزل `F8-05` وحاجز `check-sos-intake-isolation`)؛ أفعال الموظفين (`claim` / `resolve`) مدقّقة في `audit_log` عبر `SEC-12`. **لا يُمس في `PR 2`.**

---

## 3. مسارات `PR 2 (WR-62)` — **[معتمدة للتنفيذ الآن]**

### 3.1 `GET /v1/me/wasla-card`
- **المصادقة:** جلسة صالحة؛ قراءة واحدة من `wasla_identities` بالمفتاح الأساسي `user_id` عبر `service_role`.
- **حد المعدّل المعتمد (`apps/gateway/src/rate-limit/policy.ts`):** `60` طلبًا/دقيقة لكل مستخدم.
  - **تنبيه صارم:** حد `120/دقيقة` لكل IP **غير معتمد ولا يُضاف**. إن فرض حاجز `check-rate-limit-coverage` حد IP لمسار البطاقة أو التدوير، توقّف واستأذن المالك بالرقم بدل اختراعه.
- **الفشل المغلق (`Fail-Closed`):** عند غياب `WASLA_QR_SIGNING_SECRET` أو فشل `readWaslaQrSigningSecret`، يُعيد `503 Service Unavailable` بالرمز `WASLA_QR_UNAVAILABLE` دون fallback ودون كشف سبب داخلي.
- **بيانات ممنوع تسريبها:** لا يُعيد `users.id` ولا `telegram_id`.

```ts
export interface WaslaCardResponse {
  readonly wasla_code: string;           // WSL-XXXX-XXXX-C
  readonly qr_token: string;             // WQ1.<wasla_code>.<version>.<sig> (بموقّع المرحلة 0 القائم)
  readonly qr_token_version: number;     // يبدأ من 1 ويزيد ذرّيًا عند التدوير
  readonly qr_rotated_at: string | null; // ISO-8601
}
```

### 3.2 `POST /v1/me/wasla-card/rotate`
- **المصادقة:** جلسة صالحة.
- **حد المعدّل المعتمد:** `5` طلبات/ساعة لكل مستخدم.
- **الفشل المغلق قبل التدوير:** يُفحص `WASLA_QR_SIGNING_SECRET` **قبل** استدعاء قاعدة البيانات حتى لا تُدوَّر بطاقة يتعذر توقيعها؛ عند غيابه يُعيد `503 WASLA_QR_UNAVAILABLE`.
- **الذرّية:** نداء واحد لدالة PostgreSQL الجديدة `rotate_wasla_qr_token(p_user_id uuid) returns table(qr_token_version int, qr_rotated_at timestamptz)` (`security definer`، `set search_path`، `revoke all from public, anon, authenticated`، `grant execute to service_role`) ترفع `qr_token_version = qr_token_version + 1` وتحدّث `qr_rotated_at = now()` في عبارة `UPDATE ... RETURNING` ذرّية واحدة، ثم تُعيد `WaslaCardResponse` موقّعًا بالنسخة الجديدة.

### 3.3 `POST /v1/network/resolve`
- **المصادقة:** جلسة صالحة.
- **حدود المعدّل المعتمدة:** `20` طلبًا/دقيقة و`200` طلب/يوم لكل مستخدم، و`60` طلبًا/دقيقة لكل IP.
- **المدخل:** إمّا `{ wasla_code: string }` أو `{ qr_token: string }` حصريًا (رفض التحقق إن وُجدا معًا أو غابا معًا).
- **سلوك غياب سر التوقيع (`Decision #6`):**
  - البحث النصي `{ wasla_code }`: **يستمر بالعمل طبيعيًا** (لا يعتمد على السر).
  - البحث بـ `{ qr_token }`: يُعيد `503 WASLA_QR_UNAVAILABLE` دون fallback.
- **الحد الأقصى للبيانات عند العثور (`Decision #5`):**
  - `first_name`: الكلمة الأولى من `users.full_name` (مع معالجة آمنة إن كان `full_name` فارغًا).
  - `role_badge`: `"rider"` أو `"driver"` فقط (من `users.role`).
  - `verification`: حالة التوثيق من `drivers.verification_status` للسائق، و`null` للراكب.
  - `city`: اسم المدينة.
  - **ممنوع تمامًا:** رقم الهاتف، الاسم الكامل، سجل الرحلات، العلاقات، تفاصيل الثقة، `users.id`، أو `telegram_id`.
- **قاعدة `No Block Oracle` الصارمة:**
  - تُعيد جميع الحالات الـ7 التالية ردًا متطابقًا بايتًا ببايت `200 OK` مع الجسم `{ "found": false }` وبالرؤوس نفسها وبعدد استعلامات ثابت لمسارات فحص القاعدة:
    1. رمز غير موجود؛
    2. رمز ممحو مسجّل في `wasla_code_tombstones`؛
    3. حساب محظور (`users.is_blocked = true`)؛
    4. حساب ممحو/مجهّل؛
    5. `qr_token` بتوقيع غير صالح؛
    6. `qr_token` بإصدار أقدم من `qr_token_version` الحالي (مُبطَل بالتدوير)؛
    7. أي حساب بدور خارج `rider` / `driver` (مثل `admin` أو `support`) لمنع كشف حسابات الطاقم.
- **نطاق التنفيذ في `PR 2`:** قراءة ومعاينة فقط بلا migration جديدة؛ لا يكتب أي علاقة (إضافة الجهات والعلاقات عمل `PR 3`).

```ts
export type NetworkResolveRequest =
  | { readonly wasla_code: string; readonly qr_token?: never }
  | { readonly qr_token: string; readonly wasla_code?: never };

export interface NetworkResolveContact {
  readonly first_name: string;
  readonly role_badge: "rider" | "driver";
  readonly verification: string | null;
  readonly city: string;
}

export type NetworkResolveResponse =
  | { readonly found: true; readonly contact: NetworkResolveContact }
  | { readonly found: false };
```

---

## 4. عقود `PR 3` — **[مؤجّلة لما بعد `PR 2` — العلاقات والدوائر والثقة والتزكيات]**
- جداول `network_relationships`، `circles`، `circle_members`، `circle_consent_log`، وجداول التزكيات تُنشأ في `ceezr` بتصنيف `CORE` ووجهة `MOVE_TO_CORE` مع RLS و`REVOKE ALL` وتغطية كاملة في `erasure-policy.ts` و`retention-policy.ts`.
- **المستويات المشتقة (`VERIFIED_COUNTERPART`, `ACTIVE_ENGAGEMENT`):** تُشتق في الخادم فقط من `orders` ولا تُقبل كمدخل من العميل.
- **قاعدة `Fail-Closed`:** أي حالة غير معروفة أو متضاربة تعيد `writable: false, visibility: "none"` مع سبب صريح.
- **الموافقة المزدوجة في التزكيات (`Opt-in`):** موافقة صاحب التزكية على إظهار اسمه منفصلة تمامًا عن موافقة صاحب الملف على عرض التزكية، وكلتاهما قابلتان للسحب وموثّقتان في سجل قابل للتدقيق، ولا تُعد التزكية ضمانًا للسلامة أو ضمانًا ماليًا.

```ts
export type RelationshipLevel =
  | "SAVED_CONTACT"
  | "REQUEST_PENDING"
  | "CIRCLE_MEMBER"
  | "VERIFIED_COUNTERPART"  // Server-derived only
  | "ACTIVE_ENGAGEMENT"     // Server-derived only
  | "RESTRICTED"
  | "BLOCKED";

export interface TrustLayersView {
  readonly official_verification: {
    readonly verified: boolean;
    readonly city: string | null;
    readonly vehicle_summary: string | null;
  };
  readonly track_record: {
    readonly role_scope: "driver" | "rider";
    readonly completed_count_with_viewer: number;
    readonly rating_average: number | null;
    readonly rating_count: number;
    readonly dimensions: Readonly<Record<string, number>> | null;
  };
  readonly endorsement: {
    readonly opt_in_endorsed_by_viewer: boolean;
    readonly endorsed_by_circle_members: readonly {
      readonly display_name: string;
      readonly endorser_consent_active: true;
      readonly profile_owner_consent_active: true;
    }[];
    readonly disclaimer_key: "trust.endorsement.disclaimer";
  };
}
```

---

## 5. عقود `PR 4` — **[مؤجّلة لما بعد `PR 3` — «اطلب من دائرتي أولًا»]**
```ts
export interface CircleFirstOption {
  readonly enabled: boolean;
  readonly circle_id: string | null;
  readonly available_drivers_now: number; // لحظي من الخادم (لا بيانات قديمة)
  readonly priority_window_seconds: 20;   // ثابتة 20 ثانية — جولة أولوية مسبقة (جولة 0) لا تُخصم من حد الجولات العام
  readonly auto_fallback_to_market: true;
}
```
- **قيد هندسي حرج (`ride-soak`):** صفر قراءات إضافية على المسار العادي عند عدم تفعيل الدائرة، والتحقق المبكر من عدم إضافة أي قراءة في `GET /v1/quote` لراكب بلا دوائر.

---

## 6. عقود المرحلة `1B` — **[مؤجّلة بالكامل خارج `1A` — وحدة الروتين اليومي]**
```ts
export type RoutineRunState =
  | "SCHEDULED"
  | "CHECKIN_OPEN"
  | "DRIVER_CONFIRMED"
  | "HANDED_OFF_TO_MOVE"
  | "COMPLETED"
  | "SKIPPED"
  | "CANCELLED_WITH_REASON";

export type MemberAttendance = "CONFIRMED_PRESENT" | "EXCUSED_ABSENT" | "UNCONFIRMED_AFTER_CUTOFF";

export interface RoutineMemberEntry {
  readonly member_id: string;
  readonly kind: "independent_identity" | "managed_dependent";
  readonly guardian_identity_id: string | null;
  readonly display_name: string;
  readonly attendance: MemberAttendance;
}
```
