/**
 * الغرض: `WR-71` (ADR 0333) — **جسرُ الهويّةِ والقدراتِ الموحَّد** في التطبيقِ المصغَّر: يحوِّلُ
 *   جسمَ `GET /v1/me` الموثوقَ (أو تضمينَه في إقلاعِ الجلسة) إلى سياقِ تطبيقٍ مغلق:
 *   سطحٌ واحدٌ + قدراتٌ للعرضِ + معرّفُ وصلة — أو رفضٌ مغلقٌ بسببٍ مصنَّف.
 * الحالة: منفّذ فعلياً — البند `WR-71` (المرحلة 6A).
 * ينتمي إلى: apps/miniapp/src/identity
 * يُستخدم من: `identity/viewer.ts` (الموضعُ الوحيدُ لقراءةِ `/v1/me`) ومنه `routing/role-route.ts`.
 * ملاحظات مستقبلية: قدرةٌ جديدةٌ (`merchant`/`service_provider` في المرحلة 4) تعني نسخةَ عقدٍ
 *   جديدةً على الخادمِ وهنا معًا ببندٍ وADR — لا توسيعَ صامتًا لقائمةٍ مقبولة.
 *
 * ## حدودُ المسؤوليّة
 *
 * **داخلَ النطاق:**
 *   ــ التحقّقُ من شكلِ حقولِ السطحِ والقدراتِ ونسخةِ عقدِها، واتّساقِها مع الدورِ والحالة.
 *   ــ تسليمُ `RoleRouter` سطحًا **قرّرَه الخادم** (`active_surface`) — لا يُشتقُّ هنا من الدور.
 *   ــ `hasCapability` للعرضِ وحدَه (إظهارُ مدخلٍ أو إخفاؤه).
 * **خارجَ النطاق (عن قصد):**
 *   ــ التفويض: كلُّ عمليّةٍ تُفوِّضُها البوابةُ من القاعدة؛ قدرةٌ هنا **ليست إذنًا**.
 *   ــ اسمُ البوتِ و`initData` وأيُّ قيمةٍ من العميل: لا تدخلُ الجسرَ أصلًا.
 *   ــ التخزينُ على الجهاز: السياقُ يُقرأُ من الخادمِ في كلِّ إقلاع.
 *   ــ التبديلُ العامُّ بينَ السطوحِ أو تحميلُ إضافاتٍ ديناميكيّة: سطحٌ واحدٌ لكلِّ إقلاع.
 *
 * ## الإخفاقُ المغلق
 *
 * أيُّ حقلٍ مفقودٍ أو تالفٍ أو نسخةٍ غيرِ معروفةٍ أو تعارضٍ بينَ السطحِ والدور ⇒ `ok: false`،
 * فيعرضُ الموجِّهُ شاشةَ «غيرُ متاح» بإعادةِ المحاولة. **لا سطحَ افتراضيَّ ولا قدرةَ افتراضيّة**:
 * قيمةٌ مجهولةٌ تُسقِطُ الجسمَ كلَّه ولا تُصفّى بصمتٍ (التصفيةُ تُخفي تلفًا وتُبقي ما جاورَه).
 */

/** نسخةُ العقدِ الوحيدةُ التي بُنيَ لها هذا الجسر — مرآةُ `CAPABILITY_CONTRACT` في الخادم. */
export const CAPABILITY_CONTRACT = 1;

export type AppSurface = "rider" | "driver" | "admin";
export type AppCapability = "rider" | "driver";

const SURFACES: readonly AppSurface[] = ["rider", "driver", "admin"];
const CAPABILITIES: readonly AppCapability[] = ["rider", "driver"];

/** دورُ الحسابِ وحالتُه كما قرأهما `viewer.ts` — لا يُعرَّفُ الدورُ هنا ثانيةً. */
export type BridgeRole = "rider" | "driver" | "support" | "admin" | "unknown";
export type BridgeStatus = "active" | "unregistered";

export interface AppContext {
  /** السطحُ الذي قرّرَه الخادم؛ `null` لغيرِ المسجَّلِ ولـ`support`. */
  readonly surface: AppSurface | null;
  /** قدراتٌ **للعرضِ وحدَه** — مرتّبةٌ بلا تكرار. */
  readonly capabilities: readonly AppCapability[];
  readonly waslaCode: string | null;
}

export type BridgeFailure = "missing" | "corrupt" | "incompatible" | "inconsistent";

export type BridgeOutcome =
  | { readonly ok: true; readonly context: AppContext }
  | { readonly ok: false; readonly reason: BridgeFailure };

const WASLA_CODE_SHAPE = /^WSL-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]$/;

function fail(reason: BridgeFailure): BridgeOutcome {
  return { ok: false, reason };
}

function has(payload: object, key: string): boolean {
  return Object.hasOwn(payload, key);
}

/** السطحُ الذي يتّسقُ مع الدورِ والحالة — فحصُ تلفٍ لا مصدرُ قرار. */
function consistentSurface(role: BridgeRole, status: BridgeStatus): AppSurface | null | undefined {
  if (status === "unregistered") return role === "unknown" ? null : undefined;
  if (role === "rider" || role === "driver" || role === "admin") return role;
  if (role === "support") return null;
  return undefined;
}

/**
 * يقرأُ حقولَ السطحِ والقدراتِ من جسمٍ مجهول. الدورُ والحالةُ مقروءانِ سلفًا ومُتحقَّقٌ منهما.
 */
export function readAppContext(
  payload: unknown,
  role: BridgeRole,
  status: BridgeStatus,
): BridgeOutcome {
  if (typeof payload !== "object" || payload === null) return fail("corrupt");
  if (!has(payload, "capability_contract")) return fail("missing");
  if (!has(payload, "active_surface") || !has(payload, "capabilities")) return fail("missing");

  const body = payload as {
    readonly capability_contract?: unknown;
    readonly active_surface?: unknown;
    readonly capabilities?: unknown;
    readonly wasla_code?: unknown;
  };
  if (body.capability_contract !== CAPABILITY_CONTRACT) return fail("incompatible");

  const rawSurface = body.active_surface;
  let surface: AppSurface | null;
  if (rawSurface === null) surface = null;
  else {
    const known = SURFACES.find((s) => s === rawSurface);
    if (known === undefined) return fail("corrupt");
    surface = known;
  }

  const rawCaps = body.capabilities;
  if (!Array.isArray(rawCaps)) return fail("corrupt");
  const capabilities: AppCapability[] = [];
  for (const value of rawCaps) {
    const known = CAPABILITIES.find((c) => c === value);
    if (known === undefined || capabilities.includes(known)) return fail("corrupt");
    capabilities.push(known);
  }

  const rawCode = has(payload, "wasla_code") ? body.wasla_code : null;
  if (rawCode !== null && !(typeof rawCode === "string" && WASLA_CODE_SHAPE.test(rawCode))) {
    return fail("corrupt");
  }

  const expected = consistentSurface(role, status);
  if (expected === undefined || expected !== surface) return fail("inconsistent");
  // غيرُ المسجَّلِ لا هويّةَ له فلا قدرةَ له: قدرةٌ معَه تلفٌ لا منحة.
  if (status === "unregistered" && capabilities.length > 0) return fail("inconsistent");

  return {
    ok: true,
    context: {
      surface,
      capabilities: CAPABILITIES.filter((c) => capabilities.includes(c)),
      waslaCode: rawCode,
    },
  };
}

/** للعرضِ وحدَه — البوابةُ تُفوِّضُ كلَّ عمليّةٍ بنفسِها. */
export function hasCapability(context: AppContext, capability: AppCapability): boolean {
  return context.capabilities.includes(capability);
}
