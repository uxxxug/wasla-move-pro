/**
 * WR-89/WR-90: وثيقةُ العقدِ `docs/wasla-pro/21-move-api.md` تُطابِقُ الشيفرةَ حرفًا —
 * جدولُ المساراتِ = مساراتُ `createMoveMarketRoutes`، وجدولُ رموزِ الخطأ = `MOVE_STATUS`،
 * وجدولُ الأوامر = `MOVE_COMMANDS`. فوثيقةٌ تتأخّرُ عن الشيفرةِ تُسقِطُ CI لا تُضلِّلُ العميل.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { createMoveMarketRoutes, MOVE_STATUS } from "../../apps/gateway/src/routes/move-market.ts";
import { MOVE_COMMANDS, MOVE_REASONS } from "../../packages/application/catalog/move-market.ts";

const DOC = readFileSync(new URL("../../docs/wasla-pro/21-move-api.md", import.meta.url), "utf8");

describe("عقدُ واجهةِ سوقِ Move — الوثيقةُ تُطابِقُ الشيفرة", () => {
  it("جدولُ المساراتِ = مساراتُ الموجِّه", () => {
    const documented = [...DOC.matchAll(/^\| `(GET|POST)` \| `(\/v1\/move\/[^`]*)` \|/gm)]
      .map((m) => `${m[1]} ${m[2]}`)
      .sort();
    const mounted = createMoveMarketRoutes({})
      .routes.map((r) => `${r.method} ${r.path}`)
      .sort();
    expect(documented).toEqual(mounted);
    expect(mounted).toHaveLength(6);
  });

  it("جدولُ رموزِ الخطأ = MOVE_STATUS رمزًا ورقمًا", () => {
    const documented = Object.fromEntries(
      [...DOC.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \| (\d{3}) \|$/gm)].map((m) => [
        m[1],
        Number(m[2]),
      ]),
    );
    expect(documented).toEqual({ ...MOVE_STATUS });
  });

  it("كلُّ سببٍ من القاعدةِ له رقمُ حالةٍ معلَن", () => {
    for (const reason of MOVE_REASONS) expect(MOVE_STATUS[reason]).toBeDefined();
  });

  it("جدولُ الأوامر = MOVE_COMMANDS", () => {
    const documented = [...DOC.matchAll(/^\| `([a-z_]+)` \| `[a-zA-Z]/gm)].map((m) => m[1]).sort();
    expect(documented).toEqual([...MOVE_COMMANDS].sort());
  });
});
