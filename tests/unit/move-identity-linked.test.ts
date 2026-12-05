/**
 * الغرض: إثباتُ عقدِ `move.identity.linked` — أنَّ بانيَ الحمولةِ يرفضُ ما يرفضُه
 *   CORE (قناةً خارجَ مفرداتِه، ورمزاً غيرَ قانونيٍّ، ولحظةً غيرَ `date-time`)،
 *   وأنَّ المغلَّفَ المبنيَّ يمرُّ مُدقِّقَنا، **وأنَّ حاجزَ التطابقِ يُخفِقُ عندَ
 *   تشويهِ الهجرةِ** لا يُصادِقُ عليها. `ADR-W09` · `ADR 0339 I1`.
 *
 *   والحاجزُ الأخضرُ على كلِّ إدخالٍ حاجزٌ معدوم: فههنا تُشوَّهُ الهجرةُ نسخاً في
 *   الذاكرةِ (قناةٌ محذوفةٌ، وقناةٌ مُخترَعةٌ، ونوعُ حدثٍ مبدَّلٌ، ومفتاحُ منعِ
 *   تكرارٍ مقلوبٌ، ودالّةٌ مُعادةُ التسميةِ) ويُتحقَّقُ أنَّ كلَّ تشويهٍ يُرصَد.
 *
 * الحالة: اختبار وحدة فعلي — لا يحتاج قاعدةً ولا شبكة.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildIdentityLinkedPayload,
  CORE_IDENTITY_CHANNELS,
  identityLinkDedupKey,
  isCoreIdentityChannel,
  MOVE_IDENTITY_LINKED_EVENT_TYPE,
} from "../../packages/domain/identity/core-link.ts";
import { validateEnvelope } from "../../packages/domain/wasla/event-envelope.ts";
import { compareIdentityLink } from "../../scripts/check-core-contract-parity.ts";

const I1 = readFileSync(
  "deferred/core-integration/migrations/20261213120000_i1_move_identity_linked.sql",
  "utf8",
);

/** رمزٌ قانونيٌّ حقيقيٌّ (حرفُ تحقّقِه صحيحٌ — يُفحَصُ في اختبارِ `wasla-code`). */
const CANONICAL_CODE = "WSL-7Q2M-9XKD-E";

describe("باني حمولة move.identity.linked", () => {
  it("يبني الحمولةَ كما ينصُّ العقدُ", () => {
    const built = buildIdentityLinkedPayload({
      legacyId: "  4711  ",
      channelType: "telegram",
      externalId: " 812345678 ",
      displayName: "سالم",
      waslaCode: CANONICAL_CODE,
      linkedAt: "2026-12-04T09:00:00.000Z",
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value).toEqual({
      legacy_id: "4711",
      channel_type: "telegram",
      external_id: "812345678",
      display_name: "سالم",
      wasla_code: CANONICAL_CODE,
      linked_at: "2026-12-04T09:00:00.000Z",
    });
  });

  it("يقبل غيابَ الرمزِ (إنسانٌ لم يُصدَرْ له بعد) ويُصرِّحُ بـnull", () => {
    const built = buildIdentityLinkedPayload({
      legacyId: "4712",
      channelType: "web",
      externalId: "a@b.c",
      linkedAt: "2026-12-04T09:05:00.000Z",
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.wasla_code).toBeNull();
    expect(built.value.display_name).toBeNull();
  });

  it("يرفض قناةً خارج مفردات CORE", () => {
    const built = buildIdentityLinkedPayload({
      legacyId: "4711",
      channelType: "pigeon",
      externalId: "x",
      linkedAt: "2026-12-04T09:00:00.000Z",
    });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error).toEqual({ code: "UNKNOWN_CHANNEL", channel: "pigeon" });
  });

  it("يرفض رمزاً شكله صحيحٌ وحرفُ تحقّقِه خاطئ", () => {
    const built = buildIdentityLinkedPayload({
      legacyId: "4711",
      channelType: "telegram",
      externalId: "x",
      waslaCode: "WSL-7Q2M-9XKD-A",
      linkedAt: "2026-12-04T09:00:00.000Z",
    });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error.code).toBe("NON_CANONICAL_WASLA_CODE");
  });

  it("يرفض معرّفاتٍ فارغةً ولحظةً غير date-time", () => {
    const base = {
      legacyId: "4711",
      channelType: "telegram",
      externalId: "x",
      linkedAt: "2026-12-04T09:00:00.000Z",
    };
    expect(buildIdentityLinkedPayload({ ...base, legacyId: "   " })).toMatchObject({
      ok: false,
      error: { code: "EMPTY_LEGACY_ID" },
    });
    expect(buildIdentityLinkedPayload({ ...base, externalId: "" })).toMatchObject({
      ok: false,
      error: { code: "EMPTY_EXTERNAL_ID" },
    });
    for (const bad of ["2026-12-04", "2026-12-04 09:00:00", "04/12/2026 09:00"]) {
      expect(buildIdentityLinkedPayload({ ...base, linkedAt: bad })).toMatchObject({
        ok: false,
        error: { code: "BAD_INSTANT" },
      });
    }
  });

  it("مفردات القناة هي مفردات CORE الخمس حرفاً", () => {
    expect([...CORE_IDENTITY_CHANNELS]).toEqual([
      "telegram",
      "phone",
      "email",
      "web",
      "partner_api",
    ]);
    expect(isCoreIdentityChannel("partner_api")).toBe(true);
    expect(isCoreIdentityChannel("Partner_API")).toBe(false);
  });

  it("مفتاح منع التكرار واحد لكل إنسان لا لكل قناة", () => {
    expect(identityLinkDedupKey("4711")).toBe(`${MOVE_IDENTITY_LINKED_EVENT_TYPE}:4711`);
  });
});

describe("مغلَّفُ الحدثِ يمرُّ مُدقِّقَنا", () => {
  it("الحمولةُ المبنيّةُ تُكوِّن مغلَّفاً صالحاً", () => {
    const built = buildIdentityLinkedPayload({
      legacyId: "4711",
      channelType: "telegram",
      externalId: "812345678",
      displayName: "سالم",
      waslaCode: CANONICAL_CODE,
      linkedAt: "2026-12-04T09:00:00.000Z",
    });
    if (!built.ok) throw new Error("البناءُ فشلَ في اختبارٍ يُفترَضُ نجاحُه");

    const envelope = {
      event_id: "11111111-1111-4111-8111-111111111111",
      event_type: MOVE_IDENTITY_LINKED_EVENT_TYPE,
      version: 1,
      producer: "wasla-move",
      occurred_at: "2026-12-04T09:00:00.500Z",
      correlation_id: "corr-1",
      causation_id: null,
      entity_type: "identity",
      entity_id: "4711",
      payload: built.value,
    };
    expect(validateEnvelope(envelope)).toEqual([]);
  });

  it("حقلٌ زائدٌ في الحمولةِ يُرفَضُ — CORE يمنعُ الزائدَ كذلك", () => {
    const built = buildIdentityLinkedPayload({
      legacyId: "4711",
      channelType: "telegram",
      externalId: "812345678",
      linkedAt: "2026-12-04T09:00:00.000Z",
    });
    if (!built.ok) throw new Error("البناءُ فشلَ");
    const issues = validateEnvelope({
      event_id: "11111111-1111-4111-8111-111111111111",
      event_type: MOVE_IDENTITY_LINKED_EVENT_TYPE,
      version: 1,
      producer: "wasla-move",
      occurred_at: "2026-12-04T09:00:00.500Z",
      correlation_id: "corr-1",
      causation_id: null,
      entity_type: "identity",
      entity_id: "4711",
      payload: { ...built.value, phone: "+966500000000" },
    });
    expect(issues.length).toBeGreaterThan(0);
  });
});

describe("حاجزُ التطابقِ مع هجرةِ I1 يُخفِقُ عندَ التشويه", () => {
  it("الهجرةُ الحقيقيّةُ خاليةٌ من الانفراط", () => {
    expect(compareIdentityLink(I1)).toEqual([]);
  });

  it("حذفُ قناةٍ من القيدِ يُرصَد", () => {
    const mutated = I1.replace("'partner_api'", "'partner'");
    const breaches = compareIdentityLink(mutated);
    expect(breaches.some((b) => b.why.includes("partner_api"))).toBe(true);
  });

  it("إضافةُ قناةٍ ليست في الشيفرةِ تُرصَد (قيدٌ أوسعُ يمرِّرُ ما نرفضُه)", () => {
    const mutated = I1.replace(
      "not in ('telegram', 'phone', 'email', 'web', 'partner_api')",
      "not in ('telegram', 'phone', 'email', 'web', 'partner_api', 'sms')",
    );
    const breaches = compareIdentityLink(mutated);
    expect(breaches.some((b) => b.why.includes("sms"))).toBe(true);
  });

  it("تبديلُ نوعِ الحدثِ أو مفتاحِ منعِ التكرارِ يُرصَد", () => {
    expect(
      compareIdentityLink(I1.replaceAll("'move.identity.linked'", "'move.identity.link'")).length,
    ).toBeGreaterThan(0);
    expect(
      compareIdentityLink(I1.replace("'move.identity.linked:'", "'move.identity.linked/'")).length,
    ).toBeGreaterThan(0);
  });

  it("إعادةُ تسميةِ إحدى الدالّتَينِ تُرصَد", () => {
    const mutated = I1.replaceAll("enqueue_move_identity_linked", "enqueue_identity_link");
    const breaches = compareIdentityLink(mutated);
    expect(breaches.some((b) => b.why.includes("enqueue_move_identity_linked"))).toBe(true);
  });
});
