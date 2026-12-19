// WR-NONE (2026-12-16) — تقاعدُ مخطّطِ Render.
// توجيهُ المالك: Render مستبعَدٌ من الخطّةِ النهائيّة، والهدفُ خادمٌ تملكُه وصلة (deploy/casaos).
// Render يكتشفُ Blueprint افتراضيًّا من `render.yaml` في جذرِ المستودع
// (https://render.com/docs/infrastructure-as-code)، فبقاؤُه هناك دعوةٌ مفتوحةٌ لمزامنةٍ تُنشئُ موارد.
// هذا الحاجزُ يفشلُ على main@814c45f (الملفُّ في الجذرِ وسيرُ عملِ الإيقاظِ يطرقُ onrender.com)
// وينجحُ بعدَ النقلِ إلى deploy/legacy/render/ — ويمنعُ عودتَه بصمت.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RETIRED_RENDER_MANIFEST,
  RETIRED_RENDER_STAGING_MANIFEST,
  RETIRED_ROOT_BLUEPRINT,
} from "../../scripts/lib/retired-render-manifest.ts";

const WORKFLOWS = ".github/workflows";

describe("تقاعدُ مخطّطِ Render", () => {
  test("لا render.yaml ولا render.yml في جذرِ المستودع", () => {
    expect(existsSync(RETIRED_ROOT_BLUEPRINT)).toBe(false);
    expect(existsSync("render.yml")).toBe(false);
  });

  test("لا مخطّطَ Render نشطًا في أيِّ موضعٍ آخرَ من deploy/ (الأرشيفُ وحدَه بامتدادِ .retired)", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
      );
    const active = walk("deploy").filter((p) => /render[^/]*\.ya?ml$/i.test(p));
    expect(active).toEqual([]);
  });

  test("لا سيرَ عملٍ في .github/workflows يطرقُ onrender.com", () => {
    const offenders = readdirSync(WORKFLOWS)
      .filter((f) => /\.ya?ml$/.test(f))
      .filter((f) =>
        /https?:\/\/[^\s"']*onrender\.com/.test(readFileSync(join(WORKFLOWS, f), "utf8")),
      );
    expect(offenders).toEqual([]);
  });

  test("التاريخُ محفوظٌ: الأرشيفُ موجودٌ ويحملُ إعلانَ التقاعد", () => {
    const prod = readFileSync(RETIRED_RENDER_MANIFEST, "utf8");
    expect(prod.split("\n")[0]).toContain("مُتقاعِد");
    expect(prod).toContain("name: waslah-gateway");
    expect(existsSync(RETIRED_RENDER_STAGING_MANIFEST)).toBe(true);
    expect(existsSync("deploy/legacy/render/README.md")).toBe(true);
  });
});
