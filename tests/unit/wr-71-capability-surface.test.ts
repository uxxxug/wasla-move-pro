/**
 * الغرض: `WR-71` (ADR 0333) — قبولُ شقِّ الخادمِ من جسرِ القدرات: اشتقاقٌ واحدٌ للسطحِ والقدرات،
 *   مستقلٌّ عن اسمِ البوت، بلا قدرةٍ مؤجَّلة، والحجبُ قبلَه، وجسمُ `/v1/me` متوافقٌ معَ مستهلكيه.
 * الحالة: اختبار فعلي — جلسةٌ موقَّعةٌ حقيقيّةٌ ومحوّلُ قراءةٍ مُصنَّع؛ والقاعدةُ الحقيقيّةُ في
 *   `tests/integration/wr-71-capability-bridge.test.ts`.
 * ينتمي إلى: tests/unit
 * يُتوقع أن يستخدمه لاحقاً: CI
 * ملاحظات مستقبلية: قدرةٌ جديدةٌ تُسقِطُ اختبارَ «الحصر» حتّى تُرفَعَ نسخةُ العقد ببندٍ وADR.
 */

import { describe, expect, it } from "bun:test";
import { mePayloadFrom } from "../../apps/gateway/src/routes/me.ts";
import { readAppContext } from "../../apps/miniapp/src/identity/capability-bridge.ts";
import type { ViewerAccount, ViewerIdentity } from "../../packages/application/identity/ports.ts";
import { resolveViewer } from "../../packages/application/identity/resolve-viewer.ts";
import {
  activeSurfaceFor,
  CAPABILITY_CONTRACT,
  capabilitiesFor,
  DEFERRED_CAPABILITIES,
  GRANTABLE_CAPABILITIES,
} from "../../packages/application/identity/viewer-capabilities.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { ok } from "../../packages/shared/result/index.ts";

const SECRET = "test-only-session-signing-secret-wr71-unit-01234";
const NOW = new Date("2027-03-01T09:00:00.000Z");

function token(bot: string): string {
  const issued = createMiniAppSessionIssuer({ secret: SECRET }).issue(
    { telegramUserId: "5557101", bot, authDateSeconds: Math.floor(NOW.getTime() / 1000) },
    NOW.getTime(),
  );
  if (!issued.ok) throw new Error("إصدار فاشل");
  return issued.value.accessToken;
}

function deps(account: ViewerAccount | null) {
  return {
    sessions: createMiniAppSessionReader(SECRET),
    accounts: { findByTelegramUserId: async () => ok(account) },
    now: () => NOW,
  };
}

const IDENTITY: ViewerIdentity = {
  userId: "7f1c2b4e-0000-4000-8000-000000000071",
  waslaCode: "WSL-0000-0000-0",
  hasRiderProfile: true,
  hasVerifiedDriverProfile: false,
};

describe("WR-71 (3): تغييرُ اسمِ البوتِ لا يغيّرُ الصلاحيّاتِ ولا الهويّة", () => {
  const accounts: readonly ViewerAccount[] = [
    { role: "rider", isBlocked: false, languageCode: "ar", identity: IDENTITY },
    {
      role: "driver",
      isBlocked: false,
      languageCode: "en",
      identity: { ...IDENTITY, hasRiderProfile: false, hasVerifiedDriverProfile: true },
    },
    {
      role: "driver",
      isBlocked: false,
      languageCode: "ur",
      identity: { ...IDENTITY, hasRiderProfile: false },
    },
    { role: "admin", isBlocked: false, languageCode: "ar" },
  ];

  for (const account of accounts) {
    it(`${account.role}/${account.languageCode}: البوتاتُ \`rider\` و\`driver\` وغيرُهما ⇒ الناتجُ نفسُه`, async () => {
      const outcomes = await Promise.all(
        ["rider", "driver", "renamed_bot_2027"].map((bot) =>
          resolveViewer({ accessToken: token(bot) }, deps(account)),
        ),
      );
      for (const outcome of outcomes) expect(outcome).toEqual(outcomes[0] as never);
    });
  }
});

describe("WR-71 (6): المحجوبُ لا يتجاوزُ الحجبَ عبرَ الجسر", () => {
  it("حسابٌ محجوبٌ ذو هويّةٍ وقدراتٍ ⇒ `ACCOUNT_BLOCKED` قبلَ أيِّ اشتقاقٍ، من كلِّ بوت", async () => {
    const blocked: ViewerAccount = {
      role: "driver",
      isBlocked: true,
      languageCode: "ar",
      identity: { ...IDENTITY, hasVerifiedDriverProfile: true },
    };
    for (const bot of ["rider", "driver"]) {
      const out = await resolveViewer({ accessToken: token(bot) }, deps(blocked));
      expect(out).toEqual({
        ok: false,
        error: { code: "VIEWER_NOT_RESOLVED", publicCode: "ACCOUNT_BLOCKED" },
      });
    }
  });
});

describe("WR-71 (7): لا قدرةَ تشغيليّةً للتاجرِ ولا لمقدّمِ الخدمة", () => {
  it("كلُّ تركيبةِ صفوفٍ لا تُخرِجُ إلّا قدراتِ النسخة 1", () => {
    for (const hasRiderProfile of [false, true]) {
      for (const hasVerifiedDriverProfile of [false, true]) {
        const caps = capabilitiesFor({ ...IDENTITY, hasRiderProfile, hasVerifiedDriverProfile });
        for (const cap of caps) expect(GRANTABLE_CAPABILITIES).toContain(cap);
        for (const deferred of DEFERRED_CAPABILITIES)
          expect(caps as string[]).not.toContain(deferred);
      }
    }
    expect(GRANTABLE_CAPABILITIES).toEqual(["rider", "driver"]);
  });

  it("لا سطحَ لتاجرٍ ولا لمقدّمِ خدمة، ولا سطحَ لغيرِ النشِط", () => {
    for (const role of ["rider", "driver", "admin", "support", "unknown"] as const) {
      expect(activeSurfaceFor(role, "unregistered")).toBeNull();
    }
    expect(activeSurfaceFor("support", "active")).toBeNull();
  });
});

describe("WR-71 (8): مستهلكو `/v1/me` الحاليّون يبقونَ متوافقين", () => {
  it("الحقولُ القديمةُ وحقولُ WR-60 كما هي، و`capability_contract` مُضافٌ لا مُبدِّل", async () => {
    const out = await resolveViewer(
      { accessToken: token("rider") },
      deps({ role: "rider", isBlocked: false, languageCode: "ur", identity: IDENTITY }),
    );
    if (!out.ok) throw new Error("متوقَّع نجاح");
    const payload = mePayloadFrom(out.value);
    expect(payload).toEqual({
      ok: true,
      role: "rider",
      status: "active",
      languageCode: "ur",
      identity_id: IDENTITY.userId,
      wasla_code: IDENTITY.waslaCode,
      active_surface: "rider",
      capabilities: ["rider"],
      capability_contract: CAPABILITY_CONTRACT,
    });
  });

  it("الجسمُ الذي تُخرِجُه البوابةُ لكلِّ حالةٍ يقبلُه جسرُ العميل (العقدُ متّسقٌ طرفًا لطرف)", async () => {
    const cases: readonly (ViewerAccount | null)[] = [
      null,
      { role: "rider", isBlocked: false, languageCode: "ar", identity: IDENTITY },
      { role: "rider", isBlocked: false, languageCode: "ar" },
      {
        role: "driver",
        isBlocked: false,
        languageCode: "ar",
        identity: { ...IDENTITY, hasVerifiedDriverProfile: true },
      },
      { role: "driver", isBlocked: false, languageCode: "ar", identity: { ...IDENTITY } },
      { role: "admin", isBlocked: false, languageCode: "en" },
      { role: "support", isBlocked: false, languageCode: "ar" },
    ];
    for (const account of cases) {
      const out = await resolveViewer({ accessToken: token("rider") }, deps(account));
      if (!out.ok) throw new Error("متوقَّع نجاح");
      const payload = JSON.parse(JSON.stringify(mePayloadFrom(out.value)));
      const bridged = readAppContext(payload, out.value.role, out.value.status);
      expect(bridged.ok).toBe(true);
      if (bridged.ok) expect(bridged.context.surface).toBe(out.value.activeSurface);
    }
  });
});
