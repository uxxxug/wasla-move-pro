/**
 * الغرض: `WR-71` (ADR 0333) — اختباراتُ قبولِ جسرِ الهويّةِ والقدراتِ في التطبيقِ المصغَّر: سطحٌ من
 *   الخادمِ وحدَه، وإخفاقٌ مغلقٌ لكلِّ جسمٍ مفقودٍ أو تالفٍ أو غيرِ متوافق، ولا مسارَ قرارٍ ثانٍ.
 * الحالة: اختبار فعلي — دوالُّ نقيّةٌ ومسحُ مصادر؛ لا DOM ولا Telegram WebView.
 * ينتمي إلى: apps/miniapp/src/identity
 * يُتوقع أن يستخدمه لاحقاً: CI
 * ملاحظات مستقبلية: قدرةٌ جديدةٌ تعني نسخةَ عقدٍ جديدةً — يسقطُ اختبارُ «النسخة غير المعروفة» حتّى يُقرَّر.
 */

import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { routeForViewer } from "../routing/role-route.ts";
import {
  type AppContext,
  type BridgeFailure,
  CAPABILITY_CONTRACT,
  hasCapability,
  readAppContext,
} from "./capability-bridge.ts";
import type { ViewerView } from "./viewer.ts";

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    role: "rider",
    status: "active",
    languageCode: "ar",
    identity_id: "7f1c2b4e-0000-4000-8000-000000000001",
    wasla_code: "WSL-0000-0000-0",
    active_surface: "rider",
    capabilities: ["rider"],
    capability_contract: CAPABILITY_CONTRACT,
    ...overrides,
  };
}

function viewerWith(
  role: "rider" | "driver" | "admin" | "support",
  context: AppContext,
): ViewerView {
  return { kind: "viewer", role, status: "active", languageCode: "ar", context };
}

describe("WR-71 (1): الراكبُ يحصلُ على سطحِه وقدراتِه", () => {
  it("جسمُ راكبٍ ⇒ سطحُ `rider` وقدرةُ `rider` ومعرّفُ وصلة، والموجِّهُ يفتحُ سطحَ الراكب", () => {
    const out = readAppContext(body(), "rider", "active");
    expect(out).toEqual({
      ok: true,
      context: { surface: "rider", capabilities: ["rider"], waslaCode: "WSL-0000-0000-0" },
    });
    if (!out.ok) throw new Error("متوقَّع قبول");
    expect(routeForViewer(viewerWith("rider", out.context))).toEqual({ surface: "rider" });
    expect(hasCapability(out.context, "rider")).toBe(true);
    expect(hasCapability(out.context, "driver")).toBe(false);
  });
});

describe("WR-71 (2): السائقُ بلا قدرةِ `driver` قبلَ التوثيقِ على الخادم", () => {
  it("سائقٌ غيرُ موثَّقٍ: سطحُ السائقِ (لوثائقِه) بلا قدرةِ `driver`", () => {
    const out = readAppContext(
      body({ role: "driver", active_surface: "driver", capabilities: [] }),
      "driver",
      "active",
    );
    if (!out.ok) throw new Error("متوقَّع قبول");
    expect(out.context.surface).toBe("driver");
    expect(hasCapability(out.context, "driver")).toBe(false);
  });

  it("الجسرُ لا يُرقّي: لا قدرةَ لم يُرسِلْها الخادمُ ولو كانَ السطحُ سطحَ السائق", () => {
    const out = readAppContext(
      body({ role: "driver", active_surface: "driver", capabilities: ["rider"] }),
      "driver",
      "active",
    );
    expect(out.ok && out.context.capabilities).toEqual(["rider"]);
  });
});

describe("WR-71 (4): العميلُ لا يمنحُ نفسَه قدرةً ولا ينتقلُ إلى سطحٍ غيرِ مأذون", () => {
  it("سطحٌ يخالفُ الدورَ (راكبٌ بسطحِ مشرفٍ أو سائق) ⇒ رفضٌ مغلق لا ترقية", () => {
    for (const surface of ["admin", "driver"]) {
      expect(readAppContext(body({ active_surface: surface }), "rider", "active")).toEqual({
        ok: false,
        reason: "inconsistent",
      });
    }
  });

  it("الجسرُ لا يقرأُ إلّا الجسم: حقولٌ دخيلةٌ (`surface`/`grant`/`bot`) لا تغيّرُ شيئًا", () => {
    const out = readAppContext(
      body({ surface: "admin", grant: ["driver"], bot: "driver", start_param: "driver" }),
      "rider",
      "active",
    );
    expect(out.ok && out.context).toEqual({
      surface: "rider",
      capabilities: ["rider"],
      waslaCode: "WSL-0000-0000-0",
    });
  });

  it("السياقُ مُجمَّدُ الشكل: الموجِّهُ يقرأُ `context.surface` وحدَه", () => {
    const context: AppContext = { surface: "rider", capabilities: ["rider"], waslaCode: null };
    expect(routeForViewer(viewerWith("rider", context))).toEqual({ surface: "rider" });
    expect(
      routeForViewer(viewerWith("support", { surface: null, capabilities: [], waslaCode: null })),
    ).toEqual({ surface: "none", reason: "no_surface_yet" });
  });
});

describe("WR-71 (5): القدراتُ المفقودةُ أو التالفةُ لا تمنحُ شيئًا افتراضيًّا", () => {
  const cases: readonly [string, Record<string, unknown>, BridgeFailure][] = [
    ["بلا نسخةِ عقد (بوّابةٌ أقدم)", { capability_contract: undefined }, "missing"],
    ["بلا سطح", { active_surface: undefined }, "missing"],
    ["بلا قدرات", { capabilities: undefined }, "missing"],
    ["نسخةُ عقدٍ مجهولة", { capability_contract: 2 }, "incompatible"],
    ["نسخةُ عقدٍ نصّيّة", { capability_contract: "1" }, "incompatible"],
    ["قدراتٌ ليست مصفوفة", { capabilities: "rider" }, "corrupt"],
    ["قدرةٌ غيرُ نصّيّة", { capabilities: ["rider", 7] }, "corrupt"],
    ["قدرةٌ مكرَّرة", { capabilities: ["rider", "rider"] }, "corrupt"],
    ["سطحٌ مجهول", { active_surface: "earn" }, "corrupt"],
    ["معرّفُ وصلةَ مشوَّه", { wasla_code: "not-a-code" }, "corrupt"],
  ];
  for (const [name, overrides, reason] of cases) {
    it(`${name} ⇒ \`${reason}\``, () => {
      const payload = body();
      for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete payload[key];
        else payload[key] = value;
      }
      expect(readAppContext(payload, "rider", "active")).toEqual({ ok: false, reason });
    });
  }

  it("جسمٌ ليسَ كائنًا ⇒ `corrupt`", () => {
    for (const raw of [null, "rider", 1, ["rider"]]) {
      expect(readAppContext(raw, "rider", "active").ok).toBe(false);
    }
  });

  it("غيرُ المسجَّلِ بقدرةٍ أو بسطح ⇒ `inconsistent` (لا قدرةَ لمن لا هويّةَ له)", () => {
    const unregistered = body({
      role: "unknown",
      status: "unregistered",
      active_surface: null,
      capabilities: [],
      wasla_code: null,
    });
    expect(readAppContext(unregistered, "unknown", "unregistered").ok).toBe(true);
    expect(
      readAppContext({ ...unregistered, capabilities: ["rider"] }, "unknown", "unregistered"),
    ).toEqual({ ok: false, reason: "inconsistent" });
    expect(
      readAppContext({ ...unregistered, active_surface: "rider" }, "unknown", "unregistered"),
    ).toEqual({ ok: false, reason: "inconsistent" });
  });

  it("نشِطٌ بدورٍ مجهولٍ ⇒ `inconsistent` لا سطحَ بالسهو", () => {
    expect(readAppContext(body({ active_surface: null }), "unknown", "active")).toEqual({
      ok: false,
      reason: "inconsistent",
    });
  });
});

describe("WR-71 (7): لا قدراتٍ تشغيليّةً للتاجرِ ولا لمقدّمِ الخدمة", () => {
  it("`merchant` و`service_provider` قدرةً أو سطحًا ⇒ رفضٌ مغلقٌ للجسمِ كلِّه", () => {
    for (const value of ["merchant", "service_provider"]) {
      expect(readAppContext(body({ capabilities: ["rider", value] }), "rider", "active").ok).toBe(
        false,
      );
      expect(readAppContext(body({ active_surface: value }), "rider", "active").ok).toBe(false);
    }
  });
});

const SRC = join(import.meta.dir, "..");

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sources(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

describe("WR-71 (9): لا مساراتِ واجهةٍ متعارضةً تقرّرُ الصلاحيّاتِ بطرقٍ مختلفة", () => {
  const files = sources(SRC).map((file) => ({
    file: file.slice(SRC.length + 1),
    text: readFileSync(file, "utf8"),
  }));

  it("`readAppContext` يُنادى من `identity/viewer.ts` وحدَه", () => {
    const callers = files
      .filter((f) => f.text.includes("readAppContext("))
      .map((f) => f.file)
      .filter((f) => f !== "identity/capability-bridge.ts");
    expect(callers).toEqual(["identity/viewer.ts"]);
  });

  it("`routeForViewer` يُنادى من الموجِّهِ وحدَه", () => {
    const callers = files
      .filter((f) => /routeForViewer\(/.test(f.text))
      .map((f) => f.file)
      .filter((f) => f !== "routing/role-route.ts");
    expect(callers).toEqual(["routing/RoleRouter.tsx"]);
  });

  it("لا سطحَ يستوردُ المشاهدَ أو الجسر: السطوحُ تتلقّى خصائصَ من الموجِّهِ ولا تقرّرُ بالدور", () => {
    const importers = files
      .filter((f) => /from "[^"]*identity\/(?:viewer|capability-bridge)(?:\.ts)?"/.test(f.text))
      .map((f) => f.file)
      .sort();
    expect(importers).toEqual([
      "App.tsx",
      "routing/RoleRouter.tsx",
      "routing/role-route.ts",
      "shell/identity-port.ts",
    ]);
  });
});
