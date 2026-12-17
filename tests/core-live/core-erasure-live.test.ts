/**
 * الغرض: عميلُ المحوِ في Move Pro (`core-erasure-client.ts`) أمامَ **خادمِ WASLA CORE حقيقيٍّ** عندَ التزامِ دمجِ
 *   Core #153 (ADR 0035) — لا بديلَ في الطريق: `fetch` عبرَ بوّابةِ الخروج، واعتمادُ خدمةِ `wasla-move` الحقيقيّ.
 *   يثبتُ أنّ مُحلِّلَي `AccountBasisErasure` و`LegacyIdentityErasure` يقبلانِ ما يُجيبُ به CORE فعلًا (لا ما
 *   يقولُه ملفُّ العقدِ فقط)، وأنّ الاحتجازَ والتحريرَ والتكرارَ والرفضَ كما في العقد.
 * الحالة: اختبار فعلي — يتطلّب `CORE_LIVE_URL` و`CORE_LIVE_MOVE_TOKEN` و`CORE_LIVE_REVIEWER_TOKEN`
 *   من `scripts/ci/core-live-up.sh`. لا يمسُّ قاعدةَ Move.
 * ينتمي إلى: tests/core-live
 */

import { beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { createCoreAccountLinkClient } from "../../packages/infrastructure/wasla/core-account-link-client.ts";
import { createCoreErasureClient } from "../../packages/infrastructure/wasla/core-erasure-client.ts";

const CORE_URL = process.env.CORE_LIVE_URL;
const MOVE_TOKEN = process.env.CORE_LIVE_MOVE_TOKEN;
const REVIEWER_TOKEN = process.env.CORE_LIVE_REVIEWER_TOKEN;
const LIVE = CORE_URL !== undefined && MOVE_TOKEN !== undefined && REVIEWER_TOKEN !== undefined;
const describeIf = LIVE ? describe : describe.skip;
const REASON = "core-live: subject erased in Move Pro";

function erasure(token: string) {
  return createCoreErasureClient({ baseUrl: CORE_URL ?? "", bearerToken: token });
}

function links() {
  return createCoreAccountLinkClient({ baseUrl: CORE_URL ?? "", bearerToken: MOVE_TOKEN ?? "" });
}

function telegramExternalId(): string {
  return String(8_200_000_000 + Math.floor(Math.random() * 90_000_000));
}

/** هويّةٌ يعرفُها CORE بمفتاحِ Move القديم (`source_system` + `legacy_id`) — كما يُسجِّلُها مسارُ الترحيل. */
async function legacyIdentity(externalId: string, legacyId: string): Promise<void> {
  const res = await fetch(`${CORE_URL}/v1/identities`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      channel_type: "telegram",
      external_id: externalId,
      source_system: "wasla-move",
      legacy_id: legacyId,
    }),
  });
  expect([200, 201]).toContain(res.status);
}

beforeAll(() => {
  if (!LIVE) return;
  // بوّابةُ الخروجِ تقبلُ مضيفَ CORE المضبوطَ وحدَه؛ يُضبَطُ كما في الإنتاج.
  process.env.CORE_API_BASE_URL = CORE_URL;
});

describeIf("ADR 0035 — عميلُ المحوِ في Move Pro أمامَ CORE حقيقيّ", () => {
  it("حسابٌ مربوطٌ يُمحى أساسُه كاملًا، والتكرارُ يُجيبُ 200 مكتملًا بلا قناةٍ ممحوّة", async () => {
    const accountId = randomUUID();
    const linked = await links().link({
      accountId,
      channelType: "telegram",
      externalId: telegramExternalId(),
      verifiedAt: new Date().toISOString(),
    });
    expect(linked.kind).toBe("ok");

    const first = await erasure(MOVE_TOKEN as string).erase("account_link", accountId, REASON);
    expect(first.kind).toBe("ok");
    if (first.kind !== "ok") return;
    expect(first.value.erasureComplete).toBe(true);
    expect(first.value.legacyReleased).toBeNull();
    expect(first.value.retained).toEqual([]);
    expect(first.value.erased.map((l) => l.channelType)).toEqual(["telegram"]);

    const again = await erasure(MOVE_TOKEN as string).erase("account_link", accountId, REASON);
    expect(again.kind).toBe("ok");
    if (again.kind !== "ok") return;
    expect(again.value.erasureComplete).toBe(true);
    expect(again.value.erased).toEqual([]);
  });

  it("حسابٌ لم يرَه CORE ⇒ 200 مكتملٌ بلا شيء", async () => {
    const out = await erasure(MOVE_TOKEN as string).erase("account_link", randomUUID(), REASON);
    expect(out).toMatchObject({
      kind: "ok",
      value: { erasureComplete: true, erased: [], retained: [] },
    });
  });

  it("مفتاحُ Move القديم يُحرَّرُ وتُمحى قناتُه، والتكرارُ ⇒ `legacy_released: false` مكتملًا", async () => {
    const legacyId = randomUUID();
    await legacyIdentity(telegramExternalId(), legacyId);

    const first = await erasure(MOVE_TOKEN as string).erase("legacy_identity", legacyId, REASON);
    expect(first.kind).toBe("ok");
    if (first.kind !== "ok") return;
    expect(first.value.legacyReleased).toBe(true);
    expect(first.value.erasureComplete).toBe(true);
    expect(first.value.erased.map((l) => l.channelType)).toEqual(["telegram"]);

    const again = await erasure(MOVE_TOKEN as string).erase("legacy_identity", legacyId, REASON);
    expect(again).toMatchObject({
      kind: "ok",
      value: { legacyReleased: false, erasureComplete: true, erased: [], retained: [] },
    });
  });

  it("قناةٌ يربطُها حسابٌ نشطٌ ⇒ تحريرُ المفتاحِ القديمِ يحتجزُها (`active_link:wasla-move`) ولا يدّعي الاكتمال، ثمّ محوُ الحسابِ يُكملُ", async () => {
    const externalId = telegramExternalId();
    const legacyId = randomUUID();
    const accountId = randomUUID();
    await legacyIdentity(externalId, legacyId);
    const linked = await links().link({
      accountId,
      channelType: "telegram",
      externalId,
      verifiedAt: new Date().toISOString(),
    });
    expect(linked.kind).toBe("ok");

    const legacy = await erasure(MOVE_TOKEN as string).erase("legacy_identity", legacyId, REASON);
    expect(legacy.kind).toBe("ok");
    if (legacy.kind !== "ok") return;
    expect(legacy.value.legacyReleased).toBe(true);
    expect(legacy.value.erasureComplete).toBe(false);
    expect(legacy.value.retained.map((l) => [l.channelType, l.reason])).toEqual([
      ["telegram", "active_link:wasla-move"],
    ]);

    const account = await erasure(MOVE_TOKEN as string).erase("account_link", accountId, REASON);
    expect(account).toMatchObject({ kind: "ok", value: { erasureComplete: true, retained: [] } });
    if (account.kind === "ok")
      expect(account.value.erased.map((l) => l.channelType)).toEqual(["telegram"]);
  });

  it("اعتمادٌ غيرُ خدمةِ `wasla-move` ⇒ CORE يرفضُ (403) والعميلُ لا يُعيد", async () => {
    const out = await erasure(REVIEWER_TOKEN as string).erase(
      "legacy_identity",
      randomUUID(),
      REASON,
    );
    expect(out).toMatchObject({ kind: "rejected", status: 403 });
  });
});
