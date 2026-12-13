/**
 * الغرض: يثبتُ لغةَ سماتِ الأنواعِ وآلةَ حالةِ العرضِ حكمًا صرفًا (WR-89). والتكافؤُ معَ
 *   `service_attributes_error` في القاعدةِ يُثبَتُ في `tests/integration/service-catalog-db.test.ts`.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import {
  attributeSpecError,
  attributesError,
  canTransitionOffering,
  OFFERING_STATUSES,
  OFFERING_TRANSITIONS,
} from "../../packages/domain/catalog/service-catalog.ts";

const FLATBED = {
  max_vehicle_kg: { type: "number", min: 1, max: 20000, required: true },
  winch: { type: "boolean" },
  bays: { type: "integer", min: 1, max: 3 },
  equipment: { type: "enum_set", values: ["straps", "dolly"] },
} as const;

describe("WR-89 — لغةُ السماتِ", () => {
  it("نوعٌ جديدٌ (سطحة) يُوصَفُ بالبياناتِ ويُقبَلُ عرضُه الصالح", () => {
    expect(attributeSpecError(FLATBED)).toBeNull();
    expect(attributesError(FLATBED, { max_vehicle_kg: 3500, winch: true, bays: 2 })).toBeNull();
    expect(attributesError({}, {})).toBeNull();
  });

  it("يرفضُ المطلوبَ الغائبَ والمفتاحَ المجهولَ والنوعَ الخطأَ والحدودَ والتكرار", () => {
    expect(attributesError(FLATBED, {})).toBe("INVALID_ATTRIBUTES");
    expect(attributesError(FLATBED, { max_vehicle_kg: 10, note: "x" })).toBe("INVALID_ATTRIBUTES");
    expect(attributesError(FLATBED, { max_vehicle_kg: "10" })).toBe("INVALID_ATTRIBUTES");
    expect(attributesError(FLATBED, { max_vehicle_kg: 0 })).toBe("INVALID_ATTRIBUTES");
    expect(attributesError(FLATBED, { max_vehicle_kg: 10, bays: 1.5 })).toBe("INVALID_ATTRIBUTES");
    expect(attributesError(FLATBED, { max_vehicle_kg: 10, winch: "yes" })).toBe(
      "INVALID_ATTRIBUTES",
    );
    expect(attributesError(FLATBED, { max_vehicle_kg: 10, equipment: ["straps", "straps"] })).toBe(
      "INVALID_ATTRIBUTES",
    );
    expect(attributesError(FLATBED, { max_vehicle_kg: 10, equipment: ["crane"] })).toBe(
      "INVALID_ATTRIBUTES",
    );
    expect(attributesError(FLATBED, [])).toBe("INVALID_ATTRIBUTES");
  });

  it("لا `string` حرّ ولا مواصفةٌ متناقضة", () => {
    expect(attributeSpecError({ note: { type: "string" } })).toBe("INVALID_ATTRIBUTE_SPEC");
    expect(attributeSpecError({ a: { type: "number", min: 5, max: 1 } })).toBe(
      "INVALID_ATTRIBUTE_SPEC",
    );
    expect(attributeSpecError({ a: { type: "enum_set", values: [] } })).toBe(
      "INVALID_ATTRIBUTE_SPEC",
    );
    expect(attributeSpecError({ A: { type: "boolean" } })).toBe("INVALID_ATTRIBUTE_SPEC");
    expect(attributeSpecError([])).toBe("INVALID_ATTRIBUTE_SPEC");
    expect(attributesError({ a: { type: "string" } }, {})).toBe("INVALID_ATTRIBUTE_SPEC");
  });
});

describe("WR-89 — آلةُ حالةِ العرض", () => {
  it("الأرشيفُ نهائيّ، ولا رجوعَ إلى المسوّدة، والإيقافُ يُستأنَف", () => {
    expect(OFFERING_TRANSITIONS.archived).toEqual([]);
    for (const from of OFFERING_STATUSES) {
      expect(canTransitionOffering(from, "draft")).toBe(false);
      expect(canTransitionOffering(from, from)).toBe(false);
    }
    expect(canTransitionOffering("draft", "published")).toBe(true);
    expect(canTransitionOffering("draft", "paused")).toBe(false);
    expect(canTransitionOffering("paused", "published")).toBe(true);
    expect(canTransitionOffering("published", "archived")).toBe(true);
  });
});
