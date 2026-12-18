/**
 * الغرض: رحلةُ ربطِ الحسابِ بـCORE (`WR-87`) كاملةً على **خادمِ WASLA CORE حقيقيٍّ** وPostgreSQL حقيقيّة —
 *   لا بديلَ في الطريق: البوّابةُ الحقيقيّة، وجلسةٌ موقَّعة، و`initData` تيليجرامَ موقَّعٌ، وعميلُ CORE الحقيقيّ
 *   (`fetch` عبرَ بوّابةِ الخروج)، ومخزنُ المرآةِ الحقيقيّ، وCORE بقاعدتِه وهجراتِه واعتمادِ خدمةِ `wasla-move`.
 *   الرحلة: أ يربط (CORE `201`) ← يكرّر (CORE `200`، الربطُ نفسُه) ← أ يمحو حسابَه في Move (الإيصالُ يقولُ إنّ
 *   الربطَ باقٍ عندَ CORE؛ لا فكَّ آليّ) ← ب بتيليجرامَ نفسِه يطلبُ الربطَ فيُجيبُ CORE `409` ويفتحُ حالةَ مراجعةٍ
 *   مركزيّة (لا طابورَ في Move) ← Move لا يستطيعُ الحكمَ فيها (`403`) ← مراجِعُ CORE يُسنِدُ ويحكمُ `upheld` ←
 *   فعلُ المشغِّلِ الصريحُ يفكُّ ربطَ أ بمساواةِ المعرّف (لا تشابه) ← ب يربطُ بفعلِه فيأخذُ هويّةَ CORE نفسَها.
 * الحالة: اختبار فعلي — يتطلّب `TEST_DATABASE_URL` (قاعدةُ Move مهجَّرةٌ حتى `20261226100000`) و`CORE_LIVE_URL`
 *   و`CORE_LIVE_MOVE_TOKEN` و`CORE_LIVE_REVIEWER_TOKEN` من `scripts/ci/core-live-up.sh`.
 * ينتمي إلى: tests/core-live
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createServer } from "../../apps/gateway/src/server.ts";
import { unlinkAfterReview } from "../../packages/application/identity/core-account-link.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  createMiniAppSessionIssuer,
  createMiniAppSessionReader,
} from "../../packages/infrastructure/identity/miniapp-session.ts";
import { createPostgresCoreAccountLinkStore } from "../../packages/infrastructure/identity/postgres-core-account-link-store.ts";
import { createTelegramInitDataVerifier } from "../../packages/infrastructure/identity/telegram-init-data.ts";
import { createViewerAccountReader } from "../../packages/infrastructure/identity/viewer-account.ts";
import { createCoreAccountLinkClient } from "../../packages/infrastructure/wasla/core-account-link-client.ts";
import {
  buildInitData,
  FAKE_DRIVER_BOT_TOKEN,
  FAKE_RIDER_BOT_TOKEN,
} from "../support/telegram-init-data.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const CORE_URL = process.env.CORE_LIVE_URL;
const MOVE_TOKEN = process.env.CORE_LIVE_MOVE_TOKEN;
const REVIEWER_TOKEN = process.env.CORE_LIVE_REVIEWER_TOKEN;
const LIVE =
  DATABASE_URL !== undefined &&
  CORE_URL !== undefined &&
  MOVE_TOKEN !== undefined &&
  REVIEWER_TOKEN !== undefined;
const describeIf = LIVE ? describe : describe.skip;
const SESSION_SECRET = "integration-only-session-secret-0123456789abcdef";
const WEBHOOK_SECRET = "integration-secret";
const PATH = "/v1/move/identity/core-link";

let sql: Sql;
let cityId = "";
let app: ReturnType<typeof createServer>;
const telegramId = 8_100_000_000 + Math.floor(Math.random() * 10_000_000);

interface Reply {
  readonly status: number;
  // biome-ignore lint/suspicious/noExplicitAny: جوابُ JSON يُقرأُ بمساراتِه في الاختبار.
  readonly json: any;
}

async function insertUser(): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code)
    values (${telegramId}, ${cityId}, 'rider', ${`core-live-${telegramId}`}, 'ar')
    returning id`;
  if (row === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
  return row.id;
}

function bearer(): string {
  const issued = createMiniAppSessionIssuer({ secret: SESSION_SECRET }).issue(
    {
      telegramUserId: String(telegramId),
      bot: "rider",
      authDateSeconds: Math.floor(Date.now() / 1000),
    },
    Date.now(),
  );
  if (!issued.ok) throw new Error("إصدارٌ فاشل");
  return issued.value.accessToken;
}

function initData(): string {
  return buildInitData({
    botToken: FAKE_RIDER_BOT_TOKEN,
    authDateSeconds: Math.floor(Date.now() / 1000) - 5,
    user: { id: telegramId, first_name: "س" },
  });
}

async function move(method: "GET" | "POST", path: string, body?: unknown): Promise<Reply> {
  const headers: Record<string, string> = { authorization: `Bearer ${bearer()}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: res.status, json: await res.json() };
}

/** نداءٌ مباشرٌ لـCORE بالرمزِ المُسمّى — ليُقرأَ ما عندَ CORE لا ما تقولُه مرآتُنا. */
async function core(
  token: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<Reply> {
  const res = await fetch(`${CORE_URL}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, json: text === "" ? null : JSON.parse(text) };
}

function coreClient() {
  return createCoreAccountLinkClient({ baseUrl: CORE_URL ?? "", bearerToken: MOVE_TOKEN ?? "" });
}

beforeAll(async () => {
  if (!LIVE) return;
  // بوّابةُ الخروجِ تقبلُ مضيفَ CORE المضبوطَ؛ والاختبارُ يضبطُه كما يضبطُه الإنتاج.
  process.env.CORE_API_BASE_URL = CORE_URL;
  sql = createSql({ connectionString: DATABASE_URL as string });
  const [city] = await sql<{ id: string }[]>`select id from cities order by code limit 1`;
  if (city === undefined) throw new Error("لا مدينة");
  cityId = city.id;
  app = createServer({
    health: { now: () => new Date(), startedAt: new Date(), env: {} },
    webhook: { webhookSecret: WEBHOOK_SECRET, handler: { handle: async () => true } },
    moveCoreLink: {
      viewer: {
        sessions: createMiniAppSessionReader(SESSION_SECRET),
        accounts: createViewerAccountReader(sql),
        now: () => new Date(),
      },
      link: {
        store: createPostgresCoreAccountLinkStore(sql),
        core: coreClient(),
        verifier: createTelegramInitDataVerifier({
          bots: [
            { name: "driver", token: FAKE_DRIVER_BOT_TOKEN },
            { name: "rider", token: FAKE_RIDER_BOT_TOKEN },
          ],
        }),
        now: () => new Date(),
      },
    },
  });
});

afterAll(async () => {
  if (LIVE) await sql.end();
});

describeIf("WR-87 — رحلةُ الربطِ والتعارضِ والمراجعةِ المركزيّةِ على CORE حقيقيّ", () => {
  let accountA = "";
  let accountB = "";
  let linkA = "";
  let identity = "";
  let caseId = "";

  it("أ يربطُ بفعلٍ صريحٍ و`initData` موقَّع ⇒ CORE يُنشئُ الربطَ والهويّة، والمرآةُ تحملُ معرّفَي CORE", async () => {
    accountA = await insertUser();
    const linked = await move("POST", PATH, { initData: initData() });
    expect(linked.status).toBe(200);
    expect(linked.json.link.state).toBe("linked");
    linkA = linked.json.link.account_link_id;
    identity = linked.json.link.identity_id;
    const atCore = await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountA}`);
    expect(atCore.status).toBe(200);
    expect(atCore.json.account_link_id).toBe(linkA);
    expect(atCore.json.identity_id).toBe(identity);
    expect(atCore.json.system).toBe("wasla-move");
    expect(atCore.json.basis_channel_type).toBe("telegram");
    expect(atCore.json.status).toBe("active");

    const again = await move("POST", PATH, { initData: initData() });
    expect(again.status).toBe(200);
    expect(again.json.link.account_link_id).toBe(linkA);
    const [counts] = await sql<{ linked: number; repeated: number }[]>`
      select count(*) filter (where action = 'linked')::int as linked,
             count(*) filter (where action = 'link_repeated')::int as repeated
        from move_core_account_link_events e
        join move_core_account_links l on l.subject_ref = e.subject_ref
       where l.user_id = ${accountA}`;
    expect(counts).toEqual({ linked: 1, repeated: 1 });
  });

  it("أ يمحو حسابَه في Move ⇒ المرآةُ تُحذَف، والإيصالُ يقولُ إنّ محوَ CORE معلَّقٌ (WR-87) — والربطُ نشطٌ حتى يرسلَ العامل", async () => {
    const [erased] = await sql<{ r: Record<string, unknown> }[]>`
      select erase_my_account(${telegramId}::bigint) as r`;
    expect(erased?.r).toMatchObject({ ok: true, reason: "ERASED" });
    // biome-ignore lint/suspicious/noExplicitAny: إيصالُ JSON يُقرأُ بمساراتِه.
    const receipt = erased?.r.receipt as any;
    expect(receipt.erased.coreAccountLink).toBe(1);
    // 20261227100000: الطلبُ مودَعٌ والإرسالُ للعامل؛ فلا يُقالُ «مكتمل» ولا «باقٍ حتى فكٍّ صريح».
    expect(receipt.coreErasure).toMatchObject({ state: "pending", mode: "worker-after-commit" });
    const left = await sql`select 1 from move_core_account_links where user_id = ${accountA}`;
    expect(left.length).toBe(0);
    const atCore = await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountA}`);
    expect(atCore.status).toBe(200);
    expect(atCore.json.status).toBe("active");
  });

  it("ب بتيليجرامَ نفسِه ⇒ CORE `409` وحالةُ مراجعةٍ مركزيّة؛ المرآةُ تحفظُ الحالةَ والربطَ الحاجبَ عينَه", async () => {
    accountB = await insertUser();
    expect(accountB).not.toBe(accountA);
    const conflict = await move("POST", PATH, { initData: initData() });
    expect(conflict.status).toBe(409);
    expect(conflict.json.error).toBe("CORE_LINK_CONFLICT");
    expect(conflict.json.link.state).toBe("conflict");
    expect(conflict.json.link.blocking_account_link_id).toBe(linkA);
    expect(conflict.json.review.conflict_kind).toBe("identity_linked_elsewhere");
    expect(conflict.json.review.status).toBe("open");
    caseId = conflict.json.review.review_case_id;

    const atCore = await core(
      MOVE_TOKEN as string,
      "GET",
      `/v1/account-link-review-cases/${caseId}`,
    );
    expect(atCore.status).toBe(200);
    expect(atCore.json.account_id).toBe(accountB);
    expect(atCore.json.system).toBe("wasla-move");
    // لا طابورَ مراجعةٍ في Move: الحالةُ تعيشُ في CORE، وليس في قاعدتِنا جدولٌ لها.
    const queues = await sql`
      select table_name from information_schema.tables
       where table_schema = 'public' and table_name ilike '%review_case%'`;
    expect(queues.length).toBe(0);
    // ولا ربطَ لِـب عندَ CORE.
    expect((await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountB}`)).status).toBe(
      404,
    );
  });

  it("Move منتَجٌ لا مراجِع: لا يُسنِدُ ولا يحكم (`403`)، ولا يُفكُّ ربطُ أ قبلَ الحكم", async () => {
    const assign = await core(
      MOVE_TOKEN as string,
      "POST",
      `/v1/account-link-review-cases/${caseId}/assign`,
      {
        reviewer_principal_id: "00000000-0000-4000-8000-000000000000",
      },
    );
    expect(assign.status).toBe(403);
    const decide = await core(
      MOVE_TOKEN as string,
      "POST",
      `/v1/account-link-review-cases/${caseId}/decision`,
      {
        decision: "upheld",
        reason: "move cannot decide",
      },
    );
    expect(decide.status).toBe(403);
    const early = await unlinkAfterReview(
      { store: createPostgresCoreAccountLinkStore(sql), core: coreClient() },
      { reviewCaseId: caseId, blockingAccountId: accountA },
    );
    expect(early).toEqual({ ok: false, error: "REVIEW_CASE_NOT_UPHELD" });
    expect(
      (await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountA}`)).json.status,
    ).toBe("active");
  });

  it("مراجِعُ CORE يُسنِدُ ويحكمُ `upheld` ⇒ ب يرى الحكمَ حيًّا من CORE", async () => {
    const me = await core(REVIEWER_TOKEN as string, "GET", "/v1/sessions/current");
    expect(me.status).toBe(200);
    const principal = me.json.principal_id ?? me.json.principal?.id ?? me.json.id;
    expect(typeof principal).toBe("string");
    const assign = await core(
      REVIEWER_TOKEN as string,
      "POST",
      `/v1/account-link-review-cases/${caseId}/assign`,
      {
        reviewer_principal_id: principal,
      },
    );
    expect(assign.status).toBe(200);
    const decide = await core(
      REVIEWER_TOKEN as string,
      "POST",
      `/v1/account-link-review-cases/${caseId}/decision`,
      { decision: "upheld", reason: "same telegram owner; prior move account erased" },
    );
    expect(decide.status).toBe(200);
    const view = await move("GET", PATH);
    expect(view.status).toBe(200);
    expect(view.json.link.state).toBe("conflict");
    expect(view.json.review.status).toBe("resolved_upheld");
    expect(view.json.review.decision).toBe("upheld");
  });

  it("فعلُ المشغِّل: حسابٌ مُسمّى ليس صاحبَ الربطِ الحاجب ⇒ رفض؛ والصاحبُ عينُه ⇒ فكٌّ عندَ CORE وسطرُ `operator`", async () => {
    const deps = { store: createPostgresCoreAccountLinkStore(sql), core: coreClient() };
    const wrong = await unlinkAfterReview(deps, {
      reviewCaseId: caseId,
      blockingAccountId: accountB,
    });
    expect(wrong.ok).toBe(false);
    expect(
      (await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountA}`)).json.status,
    ).toBe("active");

    const done = await unlinkAfterReview(deps, {
      reviewCaseId: caseId,
      blockingAccountId: accountA,
    });
    expect(done).toEqual({
      ok: true,
      value: { unlinkedAccountId: accountA, requestingAccountId: accountB },
    });
    expect((await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountA}`)).status).toBe(
      404,
    );
    const [op] = await sql<
      { actor: string; reason_code: string; review_case_id: string; subject_ref: string | null }[]
    >`
      select actor, reason_code, review_case_id, subject_ref from move_core_account_link_events
       where review_case_id = ${caseId} and action = 'unlinked'`;
    expect(op).toEqual({
      actor: "operator",
      reason_code: "review_upheld",
      review_case_id: caseId,
      subject_ref: null,
    });
    // ولا يُعادُ ربطُ ب آليًّا.
    expect((await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountB}`)).status).toBe(
      404,
    );
  });

  it("ب يربطُ بفعلِه الصريح ⇒ CORE يربطُه بالهويّةِ نفسِها (الإنسانُ نفسُه بمعرّفِ تيليجرامَ المُتحقَّق)", async () => {
    const linked = await move("POST", PATH, { initData: initData() });
    expect(linked.status).toBe(200);
    expect(linked.json.link.state).toBe("linked");
    expect(linked.json.link.account_link_id).not.toBe(linkA);
    expect(linked.json.link.identity_id).toBe(identity);
    expect(linked.json.link.review_case_id).toBeNull();
    const atCore = await core(MOVE_TOKEN as string, "GET", `/v1/account-links/${accountB}`);
    expect(atCore.json.status).toBe("active");

    const [exported] = await sql<{ r: Record<string, unknown> }[]>`
      select export_my_data(${telegramId}::bigint) as r`;
    expect(JSON.stringify(exported?.r)).toContain(linked.json.link.account_link_id);
  });

  it("السجلُّ إلحاقيّ: لا تعديلَ ولا حذف", async () => {
    // سجلُّ الإلحاقِ يرفضُ التعديلَ والحذف — يُلتقَطُ الخطأُ ويُقاسُ نصُّه (ADR 0122).
    const refused = async (run: () => Promise<unknown>): Promise<string> => {
      try {
        await run();
        return "accepted";
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    };
    const update = await refused(async () => {
      await sql`update move_core_account_link_events set reason_code = 'account_request'`;
    });
    const remove = await refused(async () => {
      await sql`delete from move_core_account_link_events`;
    });
    expect(update).not.toBe("accepted");
    expect(remove).not.toBe("accepted");
  });
});
