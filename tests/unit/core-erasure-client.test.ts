/**
 * الغرض: `WR-87` — عميلُ مسارَي المحوِ عندَ CORE: المسارُ والاعتمادُ والجسمُ، وقراءةُ الجوابِ حرفًا
 *   كما في `contracts/openapi/core-v1.yaml` (Core #153)، وتصنيفُ الحالات، ولا نصَّ خامٌ يُحفَظ.
 * الحالة: اختبارُ وحدةٍ فعليّ بـ`fetch` مزدوج؛ لا شبكة.
 * ينتمي إلى: tests/unit · `WR-87` · CORE ADR 0035.
 */

import { describe, expect, it } from "bun:test";
import {
  CORE_ACCOUNT_LINK_ERASE_PATH,
  CORE_LEGACY_IDENTITY_ERASE_PATH,
  createCoreErasureClient,
  errorCodeOf,
  parseAccountBasisErasure,
  parseLegacyIdentityErasure,
  retryAfterSeconds,
} from "../../packages/infrastructure/wasla/core-erasure-client.ts";

const BASE = "https://core.example.test";
const ACCOUNT = "4f1c2a90-0000-4000-8000-000000000001";
const LINK = "9b0f4c7e-1111-4111-8111-111111111111";

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function client(respond: (seen: Seen) => Response) {
  const seen: Seen[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const s: Seen = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    };
    seen.push(s);
    return respond(s);
  }) as typeof fetch;
  const prev = process.env.CORE_API_BASE_URL;
  process.env.CORE_API_BASE_URL = BASE;
  const c = createCoreErasureClient({ baseUrl: BASE, bearerToken: "test-token", fetchImpl });
  if (prev === undefined) delete process.env.CORE_API_BASE_URL;
  else process.env.CORE_API_BASE_URL = prev;
  return { c, seen };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const accountBody = (over: Record<string, unknown> = {}) => ({
  account_id: ACCOUNT,
  system: "wasla-move",
  link_ended: true,
  erased_account_links: 1,
  erased_review_cases: 0,
  erasure_complete: true,
  erased_identity_links: [{ identity_link_id: LINK, channel_type: "telegram" }],
  retained_identity_links: [],
  ...over,
});

describe("core-erasure-client — الطلب", () => {
  it("account_link ⇒ POST /v1/account-links/erase {account_id, reason} بـBearer وبلا Idempotency-Key", async () => {
    process.env.CORE_API_BASE_URL = BASE;
    const { c, seen } = client(() => json(200, accountBody()));
    const out = await c.erase("account_link", ACCOUNT, "move_account_erased", "corr-1");
    expect(out.kind).toBe("ok");
    expect(seen[0]?.url).toBe(`${BASE}${CORE_ACCOUNT_LINK_ERASE_PATH}`);
    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.headers.authorization).toBe("Bearer test-token");
    expect(seen[0]?.headers["x-correlation-id"]).toBe("corr-1");
    expect(seen[0]?.headers["idempotency-key"]).toBeUndefined();
    expect(seen[0]?.body).toEqual({ account_id: ACCOUNT, reason: "move_account_erased" });
  });

  it("legacy_identity ⇒ POST /v1/legacy-identities/erase {legacy_id, reason}", async () => {
    process.env.CORE_API_BASE_URL = BASE;
    const { c, seen } = client(() =>
      json(200, {
        legacy_released: true,
        erasure_complete: true,
        erased_identity_links: [],
        retained_identity_links: [],
      }),
    );
    const out = await c.erase("legacy_identity", ACCOUNT, "move_account_erased");
    expect(out).toEqual({
      kind: "ok",
      status: 200,
      value: { erasureComplete: true, legacyReleased: true, erased: [], retained: [] },
    });
    expect(seen[0]?.url).toBe(`${BASE}${CORE_LEGACY_IDENTITY_ERASE_PATH}`);
    expect(seen[0]?.body).toEqual({ legacy_id: ACCOUNT, reason: "move_account_erased" });
  });

  it("رفضٌ محليٌّ قبلَ الشبكة: مفتاحٌ فارغ أو بادئةُ erased: أو سببٌ أطولُ من 500", async () => {
    process.env.CORE_API_BASE_URL = BASE;
    const { c, seen } = client(() => json(200, {}));
    for (const [key, reason] of [
      ["", "r"],
      ["erased:abc", "r"],
      [ACCOUNT, "x".repeat(501)],
    ] as const) {
      expect(await c.erase("legacy_identity", key, reason)).toEqual({
        kind: "rejected",
        status: 0,
        code: "LOCAL_VALIDATION",
      });
    }
    expect(seen).toHaveLength(0);
  });
});

describe("core-erasure-client — التصنيف", () => {
  const cases: [number, "retry" | "rejected"][] = [
    [429, "retry"],
    [503, "retry"],
    [502, "retry"],
    [504, "retry"],
    [500, "rejected"],
    [400, "rejected"],
    [401, "rejected"],
    [403, "rejected"],
    [404, "rejected"],
  ];
  for (const [status, kind] of cases) {
    it(`HTTP ${status} ⇒ ${kind}`, async () => {
      process.env.CORE_API_BASE_URL = BASE;
      const { c } = client(() =>
        json(
          status,
          { code: "unavailable", message: "phone +966500000000" },
          { "retry-after": "30" },
        ),
      );
      const out = await c.erase("account_link", ACCOUNT, "r");
      expect(out.kind).toBe(kind);
      // النصُّ لا يُنسَخ: الرمزُ وحدَه.
      expect(JSON.stringify(out)).not.toContain("966");
      if (out.kind === "retry") expect(out.retryAfterSeconds).toBe(30);
    });
  }

  it("شبكةٌ ساقطة ⇒ retry NETWORK", async () => {
    process.env.CORE_API_BASE_URL = BASE;
    const { c } = client(() => {
      throw new TypeError("connection refused");
    });
    expect(await c.erase("account_link", ACCOUNT, "r")).toEqual({
      kind: "retry",
      status: 0,
      code: "NETWORK",
      retryAfterSeconds: null,
    });
  });

  it("200 بجسمٍ مخالف ⇒ rejected CONTRACT_MISMATCH لا اكتمال", async () => {
    process.env.CORE_API_BASE_URL = BASE;
    const { c } = client(() => json(200, { ok: true }));
    expect(await c.erase("legacy_identity", ACCOUNT, "r")).toEqual({
      kind: "rejected",
      status: 200,
      code: "CONTRACT_MISMATCH",
    });
  });
});

describe("core-erasure-client — قراءةُ الجوابِ حرفًا", () => {
  it("AccountBasisErasure: محتجَزٌ بسببٍ من المفردات ⇒ erasureComplete=false", () => {
    const r = parseAccountBasisErasure(
      accountBody({
        erasure_complete: false,
        retained_identity_links: [
          { identity_link_id: LINK, channel_type: "telegram", reason: "active_link:wasla-market" },
        ],
      }),
      ACCOUNT,
    );
    expect(r?.erasureComplete).toBe(false);
    expect(r?.retained).toEqual([
      { identityLinkId: LINK, channelType: "telegram", reason: "active_link:wasla-market" },
    ]);
  });

  it("مخالفات: نظامٌ غيرُ wasla-move، حسابٌ آخر، سببٌ مجهول، مكتملٌ مع محتجَز، معرّفٌ غيرُ uuid", () => {
    expect(parseAccountBasisErasure(accountBody({ system: "wasla-trust" }), ACCOUNT)).toBeNull();
    expect(parseAccountBasisErasure(accountBody(), "other")).toBeNull();
    expect(
      parseAccountBasisErasure(
        accountBody({
          erasure_complete: false,
          retained_identity_links: [
            { identity_link_id: LINK, channel_type: "telegram", reason: "x" },
          ],
        }),
        ACCOUNT,
      ),
    ).toBeNull();
    expect(
      parseAccountBasisErasure(
        accountBody({
          retained_identity_links: [
            { identity_link_id: LINK, channel_type: "telegram", reason: "legacy_id" },
          ],
        }),
        ACCOUNT,
      ),
    ).toBeNull();
    expect(
      parseAccountBasisErasure(
        accountBody({
          erased_identity_links: [{ identity_link_id: "1", channel_type: "telegram" }],
        }),
        ACCOUNT,
      ),
    ).toBeNull();
  });

  it("LegacyIdentityErasure: `legacy_id` ليسَ سببًا مقبولًا هنا، وweb/partner_api قناتان مقبولتان", () => {
    const base = {
      legacy_released: true,
      erasure_complete: false,
      erased_identity_links: [{ identity_link_id: LINK, channel_type: "partner_api" }],
      retained_identity_links: [
        { identity_link_id: LINK, channel_type: "web", reason: "active_link:wasla-trust" },
      ],
    };
    expect(parseLegacyIdentityErasure(base)?.retained).toHaveLength(1);
    expect(
      parseLegacyIdentityErasure({
        ...base,
        retained_identity_links: [
          { identity_link_id: LINK, channel_type: "web", reason: "legacy_id" },
        ],
      }),
    ).toBeNull();
    // تكرارٌ أو مفتاحٌ مجهول: 200 بأصفار.
    expect(
      parseLegacyIdentityErasure({
        legacy_released: false,
        erasure_complete: true,
        erased_identity_links: [],
        retained_identity_links: [],
      }),
    ).toEqual({ erasureComplete: true, legacyReleased: false, erased: [], retained: [] });
  });

  it("errorCodeOf وretryAfterSeconds", () => {
    expect(errorCodeOf('{"code":"forbidden","message":"x"}', 403)).toBe("forbidden");
    expect(errorCodeOf('{"code":"has space"}', 403)).toBe("HTTP_403");
    expect(errorCodeOf("<html>", 500)).toBe("HTTP_500");
    expect(retryAfterSeconds("12", 0)).toBe(12);
    expect(retryAfterSeconds(null, 0)).toBeNull();
    expect(retryAfterSeconds("Thu, 01 Jan 1970 00:01:00 GMT", 0)).toBe(60);
    expect(retryAfterSeconds("soon", 0)).toBeNull();
  });
});
