/**
 * الغرض: كتالوجُ القدرةِ في سوقِ Move — لغةُ سماتِ الأنواعِ (`attribute_spec`) وحكمُ
 *   سماتِ العرضِ مقابلَها، وآلةُ حالةِ العرض (البند `WR-89` · `docs/wasla-pro/20-move-marketplace.md` §٥).
 * الحالة: منفَّذ فعلياً.
 * ينتمي إلى: packages/domain/catalog
 * يُستخدم من: `packages/infrastructure/catalog/postgres-catalog-repository.ts` (تحقّقٌ مسبقٌ
 *   يُعطي رمزًا مفهومًا قبلَ النداء) · `tests/integration/service-catalog-db.test.ts`
 *   (اختبارُ تكافؤٍ معَ `service_attributes_error` في القاعدة).
 * يُتوقع أن يستخدمه لاحقاً: نموذجُ إنشاءِ العرضِ في واجهةِ المزوّد.
 *
 * ## الحكمُ النهائيُّ في القاعدة
 *   `service_attributes_error` في `20261215140000_wr_89_service_catalog.sql` هيَ الحَكَم؛
 *   هذه نسختُها الصرفةُ، والتطابقُ بينهما مُختبَرٌ على جدولِ حالاتٍ مشترك. أيُّ تغييرٍ
 *   في أحدِهما بلا الآخرِ يُسقِطُ اختبارَ التكافؤ.
 *
 * ## لغةُ السماتِ مغلقة
 *   أربعةُ أنواعٍ فقط: `integer` · `number` · `boolean` · `enum_set`. لا `string` حرّ:
 *   النصُّ الحرُّ من المزوّدِ بيانةٌ شخصيّةٌ محتمَلةٌ تستوجبُ قسمَ تنزيل (سياسةُ المحو).
 *   ولا سعرَ ولا رسومَ (§2.1).
 */

import { err, ok, type Result } from "../../shared/result/index.ts";

export const ATTRIBUTE_TYPES = ["integer", "number", "boolean", "enum_set"] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

export interface AttributeRule {
  readonly type: AttributeType;
  readonly min?: number;
  readonly max?: number;
  readonly required?: boolean;
  readonly values?: readonly string[];
}

export type AttributeSpec = Readonly<Record<string, AttributeRule>>;
export type AttributeValue = number | boolean | readonly string[];
export type OfferingAttributes = Readonly<Record<string, AttributeValue>>;

export const OFFERING_STATUSES = ["draft", "published", "paused", "archived"] as const;
export type OfferingStatus = (typeof OFFERING_STATUSES)[number];

/** `archived` نهائيّة؛ والنشرُ يُعيدُ فحصَ السماتِ مقابلَ مواصفةِ النوعِ الحاليّة. */
export const OFFERING_TRANSITIONS: Readonly<Record<OfferingStatus, readonly OfferingStatus[]>> = {
  draft: ["published", "archived"],
  published: ["paused", "archived"],
  paused: ["published", "archived"],
  archived: [],
};

export const CATALOG_ERROR_CODES = [
  "INVALID_REQUEST",
  "UNKNOWN_DOMAIN",
  "UNKNOWN_KIND",
  "INVALID_ATTRIBUTE_SPEC",
  "INVALID_ATTRIBUTES",
  "OFFERING_NOT_FOUND",
  "OFFERING_PROVIDER_MISMATCH",
  "ILLEGAL_OFFERING_TRANSITION",
  "KIND_INACTIVE",
  "OFFERING_NOT_BOOKABLE",
] as const;
export type CatalogErrorCode = (typeof CATALOG_ERROR_CODES)[number];

export interface ServiceKind {
  readonly cityId: string;
  readonly code: string;
  readonly domainCode: string;
  readonly labelAr: string;
  readonly attributeSpec: AttributeSpec;
  readonly bookable: boolean;
  readonly isActive: boolean;
}

export interface ServiceOffering {
  readonly id: string;
  readonly cityId: string;
  readonly providerRef: string;
  readonly kindCode: string;
  readonly attributes: OfferingAttributes;
  readonly status: OfferingStatus;
  readonly resourceRef: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** ما يراه «استكشف»: بلا `providerRef` — مرجعُ المزوّدِ ليسَ للعامّة. */
export interface ExploreOffering {
  readonly id: string;
  readonly cityId: string;
  readonly kindCode: string;
  readonly domainCode: string;
  readonly labelAr: string;
  readonly attributes: OfferingAttributes;
  readonly bookable: boolean;
  readonly createdAt: Date;
}

const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
export const CODE_RE = /^[a-z][a-z0-9_]{1,63}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isOfferingStatus(value: unknown): value is OfferingStatus {
  return typeof value === "string" && (OFFERING_STATUSES as readonly string[]).includes(value);
}

export function canTransitionOffering(from: OfferingStatus, to: OfferingStatus): boolean {
  return from !== to && OFFERING_TRANSITIONS[from].includes(to);
}

/**
 * يُعيدُ `INVALID_ATTRIBUTE_SPEC` أو `null` — نسخةُ الشطرِ الأوّلِ من
 * `service_attributes_error(spec, null)`. خصائصُ القاعدةِ غيرُ المعروفةِ (مثلُ `min`
 * على `boolean`) تُتجاهَلُ في الطرفَينِ معًا.
 */
export function attributeSpecError(spec: unknown): "INVALID_ATTRIBUTE_SPEC" | null {
  if (!isPlainObject(spec)) return "INVALID_ATTRIBUTE_SPEC";
  for (const [key, rule] of Object.entries(spec)) {
    if (!KEY_RE.test(key) || !isPlainObject(rule)) return "INVALID_ATTRIBUTE_SPEC";
    const type = rule.type;
    if (typeof type !== "string" || !(ATTRIBUTE_TYPES as readonly string[]).includes(type)) {
      return "INVALID_ATTRIBUTE_SPEC";
    }
    if ("required" in rule && typeof rule.required !== "boolean") return "INVALID_ATTRIBUTE_SPEC";
    if (type === "integer" || type === "number") {
      if ("min" in rule && !isFiniteNumber(rule.min)) return "INVALID_ATTRIBUTE_SPEC";
      if ("max" in rule && !isFiniteNumber(rule.max)) return "INVALID_ATTRIBUTE_SPEC";
      if (isFiniteNumber(rule.min) && isFiniteNumber(rule.max) && rule.min > rule.max) {
        return "INVALID_ATTRIBUTE_SPEC";
      }
    }
    if (type === "enum_set") {
      const values = rule.values;
      if (!Array.isArray(values) || values.length === 0) return "INVALID_ATTRIBUTE_SPEC";
      for (const item of values) {
        if (typeof item !== "string" || !KEY_RE.test(item)) return "INVALID_ATTRIBUTE_SPEC";
      }
    }
  }
  return null;
}

/**
 * سماتُ عرضٍ مقابلَ مواصفةِ نوعِه — نسخةُ `service_attributes_error(spec, attrs)`.
 * مفتاحٌ غيرُ مُعرَّفٍ في المواصفةِ مرفوض، والمطلوبُ الغائبُ مرفوض، ومجموعةُ القيمِ
 * بلا تكرار.
 */
export function attributesError(
  spec: unknown,
  attributes: unknown,
): "INVALID_ATTRIBUTE_SPEC" | "INVALID_ATTRIBUTES" | null {
  const specError = attributeSpecError(spec);
  if (specError !== null) return specError;
  const rules = spec as Record<string, Record<string, unknown>>;
  if (!isPlainObject(attributes)) return "INVALID_ATTRIBUTES";
  for (const key of Object.keys(attributes)) {
    if (!Object.hasOwn(rules, key)) return "INVALID_ATTRIBUTES";
  }
  for (const [key, rule] of Object.entries(rules)) {
    if (!Object.hasOwn(attributes, key)) {
      if (rule.required === true) return "INVALID_ATTRIBUTES";
      continue;
    }
    const value = attributes[key];
    if (rule.type === "integer" || rule.type === "number") {
      if (!isFiniteNumber(value)) return "INVALID_ATTRIBUTES";
      if (rule.type === "integer" && !Number.isInteger(value)) return "INVALID_ATTRIBUTES";
      if (isFiniteNumber(rule.min) && value < rule.min) return "INVALID_ATTRIBUTES";
      if (isFiniteNumber(rule.max) && value > rule.max) return "INVALID_ATTRIBUTES";
    } else if (rule.type === "boolean") {
      if (typeof value !== "boolean") return "INVALID_ATTRIBUTES";
    } else if (rule.type === "enum_set") {
      if (!Array.isArray(value)) return "INVALID_ATTRIBUTES";
      const allowed = rule.values as readonly string[];
      for (const item of value) {
        if (typeof item !== "string" || !allowed.includes(item)) return "INVALID_ATTRIBUTES";
      }
      if (new Set(value).size !== value.length) return "INVALID_ATTRIBUTES";
    }
  }
  return null;
}

/** مرجعُ المزوّدِ المعتمُ: نصٌّ مُقشَّرٌ بطولِ 1..200 كما في القاعدة. */
export function normalizeProviderRef(
  value: string,
): Result<string, { readonly code: "INVALID_REQUEST" }> {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 200) return err({ code: "INVALID_REQUEST" });
  return ok(normalized);
}
