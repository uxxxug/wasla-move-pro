/**
 * الغرض: قياسُ عميلِ طبقةِ ربطِ الحساباتِ في CORE (`ADR 0341` §3 الدفعة 2): بناءُ الطلبِ كما في العقدِ المنقول
 *    (`docs/contracts/core/transport/core-v1.yaml` عندَ `b8fc6df`)، وتصنيفُ كلِّ ردٍّ، والرفضُ المحليُّ قبلَ الشبكة.
 * ينتمي إلى: tests/unit
 * ملاحظة: `fetch` يُحَلُّ وسيطًا. هذا قياسٌ للحكمِ لا للتكامل، ولا يُدَّعى به ربطٌ حيٌّ مع CORE.
 */

import { describe, expect, it } from "bun:test";
import {
  createCoreAccountLinkClient,
  parseAccountLink,
  parseReviewCase,
  reviewCaseIdFromConflict,
  validateLinkInput,
} from "../../packages/infrastructure/wasla/core-account-link-client.ts";

const LINK = {
  account_link_id: "0b6c1f5e-5d1a-4f2b-9a7e-1f2d3c4b5a60",
  identity_id: "0b6c1f5e-5d1a-4f2b-9a7e-1f2d3c4b5a61",
  system: "wasla-move",
  account_id: "user-42",
  basis_channel_type: "telegram",
  basis_verified_at: "2026-12-12T08:00:00.000Z",
  status: "active",
  linked_at: "2026-12-12T08:00:01.000Z",
  unlinked_at: null,
};

interface Capture {
  url?: string;
  init?: RequestInit;
  calls: number;
}

function respondWith(status: number, body: unknown, capture: Capture = { calls: 0 }): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    capture.calls += 1;
    capture.url = String(url);
    capture.init = init;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

function client(fetchImpl: typeof fetch) {
  return createCoreAccountLinkClient({
    baseUrl: "https://core.example/",
    bearerToken: "tok",
    fetchImpl,
  });
}

const INPUT = {
  accountId: "user-42",
  channelType: "telegram" as const,
  externalId: "123456789",
  verifiedAt: "2026-12-12T08:00:00.000Z",
};

describe("core account links — request shape", () => {
  it("POST /v1/account-links carries only the contract's four fields and a bearer", async () => {
    const cap: Capture = { calls: 0 };
    const out = await client(
      respondWith(201, { ...LINK, created: true, identity_created: true }, cap),
    ).link({
      ...INPUT,
      correlationId: "corr-1",
    });
    expect(out.kind).toBe("ok");
    expect(cap.url).toBe("https://core.example/v1/account-links");
    expect(cap.init?.method).toBe("POST");
    const headers = cap.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer tok");
    expect(headers["x-correlation-id"]).toBe("corr-1");
    // لا حقلَ منتجٍ في الجسم: CORE يستنبطُه من الاعتماد.
    expect(JSON.parse(String(cap.init?.body))).toEqual({
      account_id: "user-42",
      channel_type: "telegram",
      external_id: "123456789",
      verified_at: "2026-12-12T08:00:00.000Z",
    });
  });

  it("GET encodes the account id into the path", async () => {
    const cap: Capture = { calls: 0 };
    await client(respondWith(200, LINK, cap)).read("a/b c");
    expect(cap.url).toBe("https://core.example/v1/account-links/a%2Fb%20c");
    expect(cap.init?.method).toBe("GET");
  });

  it("unlink posts account_id and reason", async () => {
    const cap: Capture = { calls: 0 };
    const out = await client(
      respondWith(200, { ...LINK, status: "unlinked", unlinked_at: LINK.linked_at }, cap),
    ).unlink("user-42", "user request");
    expect(out.kind).toBe("ok");
    expect(cap.url).toBe("https://core.example/v1/account-links/unlink");
    expect(JSON.parse(String(cap.init?.body))).toEqual({
      account_id: "user-42",
      reason: "user request",
    });
  });
});

describe("core account links — verdicts", () => {
  it("200 repeat with the same facts is ok and reports created=false", async () => {
    const out = await client(
      respondWith(200, { ...LINK, created: false, identity_created: false }),
    ).link(INPUT);
    expect(
      out.kind === "ok" && out.value.created === false && out.value.identityCreated === false,
    ).toBe(true);
  });

  it("409 is a conflict for human review — never retried, never auto-merged", async () => {
    const cap: Capture = { calls: 0 };
    const out = await client(respondWith(409, { code: "ACCOUNT_LINK_CONFLICT" }, cap)).link(INPUT);
    expect(out.kind).toBe("conflict");
    expect(cap.calls).toBe(1);
  });

  it("404 on read/unlink is not_found", async () => {
    expect((await client(respondWith(404, {})).read("user-42")).kind).toBe("not_found");
    expect((await client(respondWith(404, {})).unlink("user-42", "r")).kind).toBe("not_found");
  });

  for (const status of [400, 401, 403]) {
    it(`${status} is rejected (no retry)`, async () => {
      const out = await client(respondWith(status, { code: "X" })).link(INPUT);
      expect(out.kind === "rejected" && out.status === status).toBe(true);
    });
  }

  for (const status of [429, 500, 503]) {
    it(`${status} is retry`, async () => {
      expect((await client(respondWith(status, "busy")).link(INPUT)).kind).toBe("retry");
    });
  }

  it("a host other than CORE_API_BASE_URL is refused by the egress gate, not retried", async () => {
    const before = process.env.CORE_API_BASE_URL;
    process.env.CORE_API_BASE_URL = "https://core.wasla-configured.net";
    try {
      const cap: Capture = { calls: 0 };
      // `.example` محجوزٌ ومسموحٌ بتصميمِ البوّابة، فالقياسُ على مضيفٍ عامٍّ غيرِ المضبوط.
      const out = await createCoreAccountLinkClient({
        baseUrl: "https://core.wasla-other.net",
        bearerToken: "tok",
        fetchImpl: respondWith(200, LINK, cap),
      }).read("user-42");
      expect(out.kind === "rejected" && out.detail.startsWith("EGRESS_DENIED")).toBe(true);
      expect(cap.calls).toBe(0);
    } finally {
      if (before === undefined) delete process.env.CORE_API_BASE_URL;
      else process.env.CORE_API_BASE_URL = before;
    }
  });

  it("network failure is retry", async () => {
    const failing = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const out = await client(failing).read("user-42");
    expect(out.kind === "retry" && out.detail.startsWith("NETWORK")).toBe(true);
  });

  it("a success body that breaks the contract is rejected, not trusted", async () => {
    const out = await client(respondWith(200, { ...LINK, system: "wasla-core" })).read("user-42");
    expect(out.kind === "rejected" && out.detail.startsWith("CONTRACT_MISMATCH")).toBe(true);
    const missing = await client(respondWith(201, LINK)).link(INPUT);
    expect(missing.kind).toBe("rejected");
  });
});

describe("core account links — no linking without proof", () => {
  it("refuses locally, before any network call, a link without a verified instant", async () => {
    const cap: Capture = { calls: 0 };
    const out = await client(respondWith(201, {}, cap)).link({ ...INPUT, verifiedAt: "yesterday" });
    expect(out.kind === "rejected" && out.status === 0).toBe(true);
    expect(cap.calls).toBe(0);
  });

  it("validates channel and sizes from the contract", () => {
    expect(validateLinkInput(INPUT)).toBeNull();
    expect(validateLinkInput({ ...INPUT, accountId: "" })).not.toBeNull();
    expect(validateLinkInput({ ...INPUT, externalId: "x".repeat(201) })).not.toBeNull();
    expect(validateLinkInput({ ...INPUT, channelType: "name" as never })).not.toBeNull();
  });

  it("parseAccountLink rejects missing fields and accepts the contract shape", () => {
    expect(parseAccountLink(LINK)?.accountLinkId).toBe(LINK.account_link_id);
    const { identity_id: _drop, ...rest } = LINK;
    expect(parseAccountLink(rest)).toBeNull();
    expect(parseAccountLink(null)).toBeNull();
  });
});

const CASE = {
  review_case_id: "4d2c8a3e-1b9f-4c7d-8e6a-5f4b3c2d1e0a",
  system: "wasla-move",
  account_id: "user-42",
  conflict_kind: "identity_linked_elsewhere",
  status: "open",
  decision: null,
  decision_reason: null,
  assigned: false,
  opened_at: "2026-12-13T08:00:00.000Z",
  updated_at: "2026-12-13T08:00:00.000Z",
  resolved_at: null,
};

describe("WR-87 — the conflict carries CORE's central review case", () => {
  it("409 exposes details.review_case_id and nothing guessed", async () => {
    const out = await client(
      respondWith(409, {
        code: "conflict",
        message: "identity linked elsewhere",
        details: { account_link_id: LINK.account_link_id, review_case_id: CASE.review_case_id },
        retryable: false,
        correlation_id: "c-1",
      }),
    ).link(INPUT);
    expect(out.kind === "conflict" && out.reviewCaseId === CASE.review_case_id).toBe(true);
    expect(out.kind === "conflict" && out.blockingAccountLinkId === LINK.account_link_id).toBe(
      true,
    );
  });

  it("a 409 without a well-formed case id reports null, not a fabricated id", () => {
    expect(reviewCaseIdFromConflict("not json")).toBeNull();
    expect(reviewCaseIdFromConflict(JSON.stringify({ details: {} }))).toBeNull();
    expect(
      reviewCaseIdFromConflict(JSON.stringify({ details: { review_case_id: "x" } })),
    ).toBeNull();
  });

  it("reads the case from CORE's review API with the service bearer", async () => {
    const cap: Capture = { calls: 0 };
    const out = await client(respondWith(200, CASE, cap)).readReviewCase(
      CASE.review_case_id,
      "corr-1",
    );
    expect(cap.url).toBe(
      `https://core.example/v1/account-link-review-cases/${CASE.review_case_id}`,
    );
    expect(cap.init?.method).toBe("GET");
    expect(out.kind === "ok" && out.value.status === "open" && out.value.decision === null).toBe(
      true,
    );
  });

  it("refuses a malformed case id before the network and a body off-contract", async () => {
    const cap: Capture = { calls: 0 };
    const local = await client(respondWith(200, CASE, cap)).readReviewCase("../admin");
    expect(local.kind === "rejected" && local.status === 0).toBe(true);
    expect(cap.calls).toBe(0);
    expect(parseReviewCase({ ...CASE, status: "closed" })).toBeNull();
    expect(parseReviewCase({ ...CASE, decision: "merged" })).toBeNull();
    const notOurs = await client(respondWith(404, {})).readReviewCase(CASE.review_case_id);
    expect(notOurs.kind).toBe("not_found");
  });
});
