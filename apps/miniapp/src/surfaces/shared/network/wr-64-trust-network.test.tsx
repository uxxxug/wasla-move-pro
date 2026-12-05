/**
 * الغرض: إثباتُ شبكةِ الثقةِ في الواجهة — قراءةُ «شبكتي» وبطاقةِ الثقةِ والدائرةِ بلا تخمين، وتصنيفُ
 *   نتائجِ الأوامر، ورسمُ الطبقاتِ الثلاثِ مع تنبيهِ «ليست ضمانًا»، و«لم يُعثر» الواحدة، وأنّ الأفعالَ
 *   تتبعُ حكمَ الخادم (`can_endorse` · المستوى) — WR-64 (ADR 0326).
 * الحالة: اختبار فعلي.
 * ينتمي إلى: apps/miniapp/src/surfaces/shared/network
 *
 * حدٌّ معلَن (كما في `wr-62-network.test.tsx`): لا بيئةَ DOM في المستودع؛ يُقاسُ القرارُ وأوّلُ رسم.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MINIAPP_LANGUAGES,
  miniAppDictionary,
  miniAppTranslator,
} from "../../../../../../packages/shared/i18n/miniapp/index.ts";
import { arabicPartitionOf } from "../../../../../../packages/shared/i18n/miniapp/partitions.ts";
import { ApiError, ApiNetworkError } from "../../../api/client.ts";
import { commandMessageKey, PersonTrustView, type SheetState } from "./PersonTrustSheet.tsx";
import { type OverviewState, TrustNetworkView } from "./TrustNetworkPanel.tsx";
import {
  COMMAND_REJECTIONS,
  commandFailureOf,
  commandOutcomeOf,
  parseCircleOutcome,
  parsePersonOutcome,
  parseTrustOverview,
  RELATIONSHIP_LEVELS,
  type TrustOverview,
} from "./trust-network-api.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const CODE = "WSL-7K3M-9QXP-4";
const CIRCLE = "0b6f3c1e-2a4d-4e8f-9c1b-5d7e8f9a0b1c";

/** جسمُ `NetworkPersonView` كما تُرسِلُه البوابة (`presentPerson`). */
const PERSON = {
  found: true,
  self: false,
  wasla_code: CODE,
  first_name: "سارة",
  role_badge: "driver",
  relationship: { level: "CIRCLE_MEMBER", writable: true, visibility: "card", can_endorse: true },
  trust: {
    official_verification: { verified: true, city: "جدة", vehicle_summary: "sedan" },
    track_record: {
      role_scope: "driver",
      completed_count_with_viewer: 3,
      rating_average: 4.8,
      rating_count: 12,
      dimensions: null,
    },
    endorsement: {
      opt_in_endorsed_by_viewer: false,
      endorsed_by_circle_members: [
        { display_name: "أمل", endorser_consent_active: true, profile_owner_consent_active: true },
      ],
      disclaimer_key: "trust.endorsement.disclaimer",
    },
  },
};

const OVERVIEW = {
  contacts: [
    {
      wasla_code: CODE,
      first_name: "سارة",
      role: "driver",
      state: "saved",
      updated_at: "2026-11-30T09:00:00Z",
    },
  ],
  circles: [
    {
      id: CIRCLE,
      name: "العائلة",
      is_owner: true,
      active_members: 3,
      pending_invites: 1,
      created_at: "2026-11-30T09:00:00Z",
    },
  ],
  incoming_invites: [
    {
      circle_id: CIRCLE,
      circle_name: "الجيران",
      inviter_first_name: "خالد",
      note: null,
      expires_at: "2026-12-07T09:00:00Z",
    },
  ],
  endorsements_received: [
    { wasla_code: CODE, first_name: "سارة", displayed: false, endorsed_at: "2026-11-30T09:00:00Z" },
  ],
  endorsements_given: [],
  limits: {
    circles_max: 20,
    members_per_circle_max: 50,
    invites_per_day_max: 20,
    circles_owned: 1,
    invites_last_24h: 2,
  },
};

const noop = () => {};

function sheet(state: SheetState, language = "ar" as const, message: string | null = null) {
  return renderToStaticMarkup(
    <PersonTrustView
      state={state}
      circles={parseTrustOverview(OVERVIEW)?.circles ?? []}
      busy={false}
      message={message}
      act={noop}
      language={language}
    />,
  );
}

function panel(state: OverviewState, language: (typeof MINIAPP_LANGUAGES)[number] = "ar") {
  return renderToStaticMarkup(
    <TrustNetworkView
      state={state}
      language={language}
      busy={false}
      message={null}
      act={noop}
      openPerson={noop}
      openCircle={null}
      toggleCircle={noop}
      renderCircle={() => null}
      retry={noop}
    />,
  );
}

function ready(body: unknown): SheetState {
  const outcome = parsePersonOutcome(body);
  if (outcome === null) throw new Error("بطاقةٌ غيرُ مقروءة");
  return { kind: "ready", outcome };
}

describe("WR-64 — قراءةُ ردودِ شبكةِ الثقة", () => {
  it("بطاقةُ الثقةِ تُقرأُ بطبقاتِها الثلاثِ وحكمِ الخادم", () => {
    const outcome = parsePersonOutcome(PERSON);
    expect(outcome).toEqual({
      found: true,
      self: false,
      blocked: false,
      person: {
        waslaCode: CODE,
        firstName: "سارة",
        role: "driver",
        level: "CIRCLE_MEMBER",
        city: "جدة",
        verified: true,
        vehicleSummary: "sedan",
        completedWithViewer: 3,
        ratingAverage: 4.8,
        ratingCount: 12,
        endorsedByViewer: false,
        endorsers: ["أمل"],
        canEndorse: true,
      },
    });
  });

  it("«لم يُعثر» والنفسُ والمحظورُ بلا طبقات — وكلُّ شكلٍ غريبٍ `null` لا تخمين", () => {
    expect(parsePersonOutcome({ found: false })).toEqual({ found: false });
    expect(parsePersonOutcome({ found: true, self: true })).toEqual({ found: true, self: true });
    const blocked = {
      ...PERSON,
      relationship: { level: "BLOCKED", writable: false, visibility: "none", can_endorse: false },
      trust: null,
    };
    expect(parsePersonOutcome(blocked)).toEqual({
      found: true,
      self: false,
      blocked: true,
      waslaCode: CODE,
      firstName: "سارة",
      role: "driver",
    });
    // مخفيٌّ يحملُ طبقاتٍ ⇒ غريب؛ لا يُرسَمُ ما لا يجوزُ رؤيتُه.
    expect(parsePersonOutcome({ ...blocked, trust: PERSON.trust })).toBeNull();
    expect(
      parsePersonOutcome({ ...PERSON, relationship: { ...PERSON.relationship, level: "FRIEND" } }),
    ).toBeNull();
    expect(parsePersonOutcome({ ...PERSON, role_badge: "admin" })).toBeNull();
    expect(
      parsePersonOutcome({
        ...PERSON,
        trust: { ...PERSON.trust, track_record: { rating_count: -1 } },
      }),
    ).toBeNull();
    expect(parsePersonOutcome(null)).toBeNull();
    expect(parsePersonOutcome({ found: "yes" })).toBeNull();
  });

  it("المستوياتُ الستُّ ومشتقُّها `REQUEST_PENDING` كلُّها مقروءة", () => {
    for (const level of [...RELATIONSHIP_LEVELS, "NONE"]) {
      const visibility = level === "BLOCKED" ? "none" : "card";
      const body = {
        ...PERSON,
        relationship: { level, writable: true, visibility, can_endorse: false },
        trust: level === "BLOCKED" ? null : PERSON.trust,
      };
      expect(parsePersonOutcome(body)).not.toBeNull();
    }
  });

  it("«شبكتي» تُقرأُ كاملةً، وعنصرٌ واحدٌ غريبٌ يُسقِطُ الكلّ", () => {
    const overview = parseTrustOverview(OVERVIEW);
    expect(overview?.limits).toEqual({
      circlesMax: 20,
      membersPerCircleMax: 50,
      invitesPerDayMax: 20,
      circlesOwned: 1,
      invitesLast24h: 2,
    });
    expect(overview?.circles[0]).toEqual({
      id: CIRCLE,
      name: "العائلة",
      isOwner: true,
      activeMembers: 3,
      pendingInvites: 1,
    });
    expect(overview?.incomingInvites[0]?.inviterFirstName).toBe("خالد");
    expect(
      parseTrustOverview({ ...OVERVIEW, contacts: [{ ...OVERVIEW.contacts[0], state: "friend" }] }),
    ).toBeNull();
    expect(parseTrustOverview({ ...OVERVIEW, limits: undefined })).toBeNull();
    expect(parseTrustOverview([])).toBeNull();
  });

  it("الدائرةُ: الأعضاءُ بحالتِهم، و«لم يُعثر» واحدة", () => {
    const body = {
      found: true,
      circle: {
        id: CIRCLE,
        name: "العائلة",
        is_owner: false,
        owner_first_name: "خالد",
        my_notification_policy: "important",
        members: [
          {
            wasla_code: CODE,
            first_name: "سارة",
            role: "driver",
            status: "active",
            expires_at: null,
          },
        ],
      },
    };
    expect(parseCircleOutcome(body)).toEqual({
      found: true,
      circle: {
        id: CIRCLE,
        name: "العائلة",
        isOwner: false,
        ownerFirstName: "خالد",
        myNotificationPolicy: "important",
        members: [{ waslaCode: CODE, firstName: "سارة", role: "driver", status: "active" }],
      },
    });
    expect(parseCircleOutcome({ found: false })).toEqual({ found: false });
    expect(
      parseCircleOutcome({ ...body, circle: { ...body.circle, my_notification_policy: "loud" } }),
    ).toBeNull();
  });

  it("نتائجُ الأوامر: نجاحٌ، و«لم يُعثر» المحايدة، ورفضٌ معلومٌ برمزِه، وما سواها فشل", () => {
    expect(commandOutcomeOf({ ok: true, level: "SAVED_CONTACT" })).toEqual({ kind: "done" });
    expect(commandOutcomeOf({ found: false })).toEqual({ kind: "not_found" });
    expect(commandOutcomeOf({ ok: "maybe" })).toEqual({ kind: "failed", failure: "malformed" });
    for (const reason of COMMAND_REJECTIONS) {
      expect(commandFailureOf(new ApiError(409, reason, "x"))).toEqual({
        kind: "rejected",
        reason,
      });
    }
    expect(commandFailureOf(new ApiError(429, "RATE_LIMITED", "x"))).toEqual({
      kind: "failed",
      failure: "rate_limited",
    });
    // رمزٌ خارجَ القائمةِ لا يُعرَضُ نصُّه — فشلٌ عامّ.
    expect(commandFailureOf(new ApiError(403, "ACTOR_UNAVAILABLE", "x"))).toEqual({
      kind: "failed",
      failure: "failed",
    });
    expect(commandFailureOf(new ApiNetworkError("offline"))).toEqual({
      kind: "failed",
      failure: "failed",
    });
    expect(commandMessageKey({ kind: "done" })).toBeNull();
    expect(commandMessageKey({ kind: "not_found" })).toBe("network.trust.notFound");
  });
});

describe("WR-64 — رسمُ بطاقةِ الثقةِ و«شبكتي»", () => {
  for (const language of MINIAPP_LANGUAGES) {
    const t = miniAppTranslator(language);

    it(`الطبقاتُ الثلاثُ بترتيبِها وتنبيهُ «ليست ضمانًا» · ${language}`, () => {
      const html = sheet(ready(PERSON), language as "ar");
      const official = html.indexOf('data-trust-layer="official"');
      const track = html.indexOf('data-trust-layer="track"');
      const endorsement = html.indexOf('data-trust-layer="endorsement"');
      expect(official).toBeGreaterThan(-1);
      expect(track).toBeGreaterThan(official);
      expect(endorsement).toBeGreaterThan(track);
      expect(html).toContain(t("trust.endorsement.disclaimer"));
      expect(html).toContain("أمل");
      expect(html).toContain(t("network.trust.action.endorse"));
      expect(html).toContain(t("network.trust.action.block"));
    });

    it(`«لم يُعثر» رسالةٌ واحدةٌ بلا اسمٍ ولا فعل · ${language}`, () => {
      const html = sheet({ kind: "ready", outcome: { found: false } }, language as "ar");
      expect(html).toContain(t("network.trust.notFound"));
      expect(html).not.toContain("data-trust-layer");
      expect(html).not.toContain(t("network.trust.action.block"));
    });

    it(`«شبكتي»: الدعوةُ والدائرةُ والحصصُ والجهةُ والتزكيةُ الواردة · ${language}`, () => {
      const overview = parseTrustOverview(OVERVIEW) as TrustOverview;
      const html = panel({ kind: "ready", overview }, language);
      expect(html).toContain(t("network.trust.invites.accept"));
      expect(html).toContain(t("network.trust.invites.decline"));
      expect(html).toContain("العائلة");
      expect(html).toContain(t("network.trust.circle.create"));
      expect(html).toContain(t("network.trust.state.saved"));
      expect(html).toContain(t("network.trust.endorsements.display"));
      expect(html).toContain(t("trust.endorsement.disclaimer"));
    });
  }

  it("الأفعالُ تتبعُ حكمَ الخادم: لا «تزكية» حيثُ `can_endorse=false`، والمقيَّدُ بلا دعوة", () => {
    const ar = miniAppTranslator("ar");
    const noEndorse = {
      ...PERSON,
      relationship: { ...PERSON.relationship, level: "NONE", can_endorse: false },
    };
    // يُقاسُ الزرُّ لا النصّ: «التزكية» تردُ أيضًا في التنبيه.
    const button = (key: string) => `>${ar(key)}</button>`;
    expect(sheet(ready(noEndorse))).not.toContain(button("network.trust.action.endorse"));
    const restricted = {
      ...PERSON,
      relationship: {
        level: "RESTRICTED",
        writable: false,
        visibility: "card",
        can_endorse: false,
      },
    };
    const html = sheet(ready(restricted));
    expect(html).toContain(ar("network.trust.action.unrestrict"));
    expect(html).not.toContain(ar("network.trust.action.inviteTo"));
    expect(html).not.toContain(button("network.trust.action.endorse"));
  });

  it("المحظورُ مني: اسمُه وزرُّ رفعِ الحظرِ وحدَهما، بلا طبقات", () => {
    const ar = miniAppTranslator("ar");
    const html = sheet(
      ready({
        ...PERSON,
        relationship: { level: "BLOCKED", writable: false, visibility: "none", can_endorse: false },
        trust: null,
      }),
    );
    expect(html).toContain(ar("network.trust.action.unblock"));
    expect(html).not.toContain("data-trust-layer");
  });

  it("الحدُّ الأعلى للدوائرِ يُخفي نموذجَ الإنشاء (والخادمُ يرفضُ على أيِّ حال)", () => {
    const ar = miniAppTranslator("ar");
    const full = parseTrustOverview({
      ...OVERVIEW,
      limits: { ...OVERVIEW.limits, circles_owned: 20 },
    }) as TrustOverview;
    expect(panel({ kind: "ready", overview: full })).not.toContain(
      ar("network.trust.circle.create"),
    );
  });
});

describe("WR-64 — القاموسُ والعزل", () => {
  const source = [read("./PersonTrustSheet.tsx"), read("./TrustNetworkPanel.tsx")].join("\n");
  const keys = [...source.matchAll(/\bt\("([a-z]+\.[a-zA-Z0-9._]+)"\)/g)].map(
    (m) => m[1] as string,
  );
  const dynamic = [
    ...RELATIONSHIP_LEVELS.map((l) => `network.trust.level.${l}`),
    ...COMMAND_REJECTIONS.map((r) => `network.trust.reject.${r}`),
    "network.trust.member.active",
    "network.trust.member.invited",
    "network.trust.policy.all",
    "network.trust.policy.important",
    "network.trust.policy.none",
    "network.trust.state.saved",
    "network.trust.state.restricted",
    "network.trust.state.blocked",
  ];

  it("كلُّ مفتاحٍ مستعمَلٍ موجودٌ في اللغاتِ الثلاث، وكلُّها في جزءِ `wasla-network`", () => {
    for (const key of new Set([...keys, ...dynamic])) {
      for (const language of MINIAPP_LANGUAGES) {
        expect(miniAppDictionary(language)[key], `${language}:${key}`).toBeString();
      }
      expect(arabicPartitionOf(key), key).toBe("wasla-network");
    }
  });

  it("الأصنافُ الجديدةُ كلُّها تحتَ `[data-wasla-network]`، ولا شيءَ في `global.css`", () => {
    const css = read("../../../styles/wasla-network/network.css");
    for (const cls of [
      "wn__layers",
      "wn__layer",
      "wn__disclaimer",
      "wn__list",
      "wn__row",
      "wn__btn--danger",
      "wn__group",
    ]) {
      expect(css).toContain(`[data-wasla-network] .${cls}`);
    }
    const global = read("../../../styles/global.css");
    expect(global).not.toMatch(/\.wn[-_]/);
  });
});

describe("WR-77: عددُ أعضاءِ الدائرة بصيغةِ المفرد", () => {
  const one = parseTrustOverview({
    ...OVERVIEW,
    circles: [{ ...OVERVIEW.circles[0], active_members: 1, pending_invites: 1 }],
  });

  it("«1 member · 1 pending invite» لا «1 members»", () => {
    if (one === null) throw new Error("overview");
    const en = panel({ kind: "ready", overview: one }, "en");
    expect(en).toContain("1 member · 1 pending invite");
    expect(en).not.toMatch(/1 members|1 pending invites/);
  });

  it("كلُّ لغةٍ تحملُ مفتاحَي المفرد، والعربيّةُ «عضو واحد»", () => {
    if (one === null) throw new Error("overview");
    for (const language of MINIAPP_LANGUAGES) {
      const dict = miniAppDictionary(language) as Record<string, string>;
      expect(dict["network.trust.circle.members_one"], language).toBeTruthy();
      expect(dict["network.trust.circle.pending_one"], language).toBeTruthy();
      expect(panel({ kind: "ready", overview: one }, language)).not.toContain("{count}");
    }
    expect(panel({ kind: "ready", overview: one }, "ar")).toContain("عضو واحد");
  });

  it("الأعدادُ الأخرى تبقى بصيغةِ الجمع", () => {
    const many = parseTrustOverview(OVERVIEW);
    if (many === null) throw new Error("overview");
    expect(panel({ kind: "ready", overview: many }, "en")).toContain("3 members");
  });
});
