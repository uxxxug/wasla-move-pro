/**
 * الغرض: شبكةُ الثقةِ على قاعدةٍ حقيقيّة (`WR-64` · ADR 0326) — ما لا تقيسُه الوحدة:
 *   ــ المستوياتُ الستُّ بأولويّتِها الثابتة: `BLOCKED` ثمَّ `RESTRICTED` ثمَّ `CIRCLE_MEMBER` ثمَّ
 *      `REQUEST_PENDING` ثمَّ `SAVED_CONTACT` ثمَّ `NONE`، كما تحكمُ بها `network_relationship_level`.
 *   ــ `No Block Oracle`: مَن حظرَني يعودُ لي `{found:false}` نفسَه في البطاقةِ وفي المعاينةِ
 *      (`NETWORK_CONTACT_SQL`) وفي كلِّ أمرٍ برمزِه — ولا يعلمُ أنّي حاولت.
 *   ــ التقييدُ يُخفي الدعوةَ الواردةَ عن المقيِّدِ ولا يُخبرُ الداعي، ويُسقِطُ تزكيةَ الداعي صامتًا.
 *   ــ الحدودُ في القاعدة: 20 دائرةً، و50 عضوًا للدائرة، و20 دعوةً في 24 ساعةً من السجلّ.
 *   ــ التزكيةُ بموافقتينِ منفصلتين قابلتينِ للسحب: لا تظهرُ لثالثٍ إلّا بعدَ قبولِ صاحبِ الملفّ،
 *      وسحبُ المزكّي يُسقِطُها، وإعادتُها تطلبُ موافقةَ صاحبِ الملفِّ من جديد.
 *   ــ سجلُّ الموافقاتِ إلحاقيٌّ: الحذفُ والتعديلُ مرفوضانِ إلّا إفراغَ معرّف.
 *   ــ حقوقُ البيانات: `export_my_data` يُصدِّرُ الأقسامَ الأربعة، و`erase_my_account` يمحو العلاقاتِ
 *      والدوائرَ والتزكياتِ من الطرفينِ ويُجهِّلُ السجلَّ، والإيصالُ يعدُّها.
 * الحالة: اختبار تكامل فعلي — يتطلّبُ `TEST_DATABASE_URL`.
 * ينتمي إلى: tests/integration
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resolveNetworkContact } from "../../packages/application/identity/resolve-network-contact.ts";
import {
  type NetworkCommand,
  readNetworkCircle,
  readNetworkOverview,
  readNetworkPerson,
  runNetworkCommand,
  type TrustNetworkDeps,
} from "../../packages/application/network/trust-network.ts";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  createNetworkContactDirectory,
  createWaslaQrSigner,
} from "../../packages/infrastructure/identity/wasla-card-adapters.ts";
import { createTrustNetworkStore } from "../../packages/infrastructure/network/trust-network-adapters.ts";
import { judgeWaslaQrSecret } from "../../packages/shared/config/wasla-qr-secret.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeIf = DATABASE_URL === undefined ? describe.skip : describe;

const QR_SECRET = "q7Vd2LkP9xRw4ZtN8bHs3MfJ6cYg1QaE5uWn0iKoXrTzBvGh";
const CITY_CODE = "wr64c";

/** معرّفاتٌ موجبةٌ عاليةٌ خاصّةٌ بهذا الملفِّ (المجالُ السالبُ محجوزٌ للمحو). */
const TG = {
  amal: 991_640_001,
  badr: 991_640_002,
  khalid: 991_640_003,
  dana: 991_640_004,
  iyad: 991_640_005,
  fahad: 991_640_006,
} as const;
type Who = keyof typeof TG;
/** أعضاءُ حدِّ الخمسين: مجالٌ منفصلٌ كي لا يتقاطعَ مع الأسماءِ أعلاه. */
const FILLER_BASE = 991_641_000;

let sql: Sql;
let cityId = "";
const ids = {} as Record<Who, string>;
const codes = {} as Record<Who, string>;

function deps(): TrustNetworkDeps {
  const judged = judgeWaslaQrSecret(QR_SECRET);
  if (!judged.ok) throw new Error(judged.error);
  const signer = createWaslaQrSigner(judged.value);
  return { store: createTrustNetworkStore(sql), signer: () => signer };
}

async function insertUser(telegramId: number, role: string, fullName: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (telegram_id, city_id, role, full_name, language_code)
    values (${telegramId}, ${cityId}, ${role}, ${fullName}, 'ar')
    returning id
  `;
  if (row === undefined) throw new Error("تعذّرَ بذرُ المستخدم");
  return row.id;
}

async function codeOf(userId: string): Promise<string> {
  const [row] = await sql<
    { c: string }[]
  >`select wasla_code as c from wasla_identities where user_id = ${userId}`;
  if (row === undefined) throw new Error("لا هويّةَ للمستخدم");
  return row.c;
}

async function run(who: Who, command: NetworkCommand) {
  return runNetworkCommand(deps(), ids[who], command);
}

async function person(viewer: Who, target: Who) {
  const result = await readNetworkPerson(
    deps(),
    { userId: ids[viewer], languageCode: "ar" },
    { kind: "code", waslaCode: codes[target] },
  );
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

async function levelBetween(viewer: Who, target: Who): Promise<string> {
  const [row] = await sql<
    { l: string }[]
  >`select network_relationship_level(${ids[viewer]}, ${ids[target]}) as l`;
  return row?.l ?? "";
}

async function createCircle(owner: Who, name: string): Promise<string> {
  const created = await run(owner, { command: "circle.create", name });
  if (!created.ok || !("circle_id" in created.value) || created.value.circle_id === undefined) {
    throw new Error(`تعذّرَ إنشاءُ الدائرة: ${JSON.stringify(created)}`);
  }
  return created.value.circle_id;
}

/** الرسالةُ إن رُفِضَ النداء، أو `""` إن نجح — بانتظارٍ صريحٍ لا بـ`rejects` على استعلامٍ كسول. */
async function failure(query: () => Promise<unknown>): Promise<string> {
  try {
    await query();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function cleanup(): Promise<void> {
  if (cityId === "") return;
  // السجلُّ إلحاقيٌّ بمُشغِّلٍ يرفضُ الحذف — والتنظيفُ وحدَه يتخطّاه بدورِ النسخِ في معاملةٍ محليّة.
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from circle_consent_log where city_id = ${cityId}`;
  });
  const rows = await sql<{ id: string }[]>`select id from users where city_id = ${cityId}`;
  const all = rows.map((r) => r.id);
  if (all.length > 0) {
    await sql`delete from network_endorsements where city_id = ${cityId}`;
    await sql`delete from circle_members where city_id = ${cityId}`;
    await sql`delete from circles where city_id = ${cityId}`;
    await sql`delete from network_relationships where city_id = ${cityId}`;
    for (const id of all) {
      await sql`delete from user_consents where user_id = ${id}`;
      await sql`delete from audit_log where actor_user_id = ${id}`;
      await sql`delete from drivers where user_id = ${id}`;
      await sql`delete from riders where user_id = ${id}`;
      await sql`delete from wasla_identities where user_id = ${id}`;
      await sql`delete from users where id = ${id}`;
    }
  }
  await sql`delete from wasla_code_tombstones where city_id = ${cityId}`;
}

describeIf("شبكةُ الثقةِ على قاعدةٍ حقيقيّة (WR-64)", () => {
  beforeAll(async () => {
    sql = createSql({ connectionString: DATABASE_URL as string });
    const [city] = await sql<{ id: string }[]>`
      insert into cities (code, name_ar, name_en, is_active)
      values (${CITY_CODE}, 'مدينة اختبار WR-64', 'WR-64 Test City', false)
      on conflict (code) do update set name_ar = excluded.name_ar
      returning id
    `;
    if (city === undefined) throw new Error("تعذّرَ تهيئةُ مدينةِ الاختبار");
    cityId = city.id;
    await cleanup();
    ids.amal = await insertUser(TG.amal, "rider", "أمل السالم");
    ids.badr = await insertUser(TG.badr, "rider", "بدر");
    ids.khalid = await insertUser(TG.khalid, "driver", "خالد العتيبي");
    await sql`insert into drivers (user_id, city_id, verification_status) values (${ids.khalid}, ${cityId}, 'verified')`;
    ids.dana = await insertUser(TG.dana, "rider", "دانة");
    ids.iyad = await insertUser(TG.iyad, "rider", "إياد");
    ids.fahad = await insertUser(TG.fahad, "rider", "فهد الحربي");
    for (const who of Object.keys(TG) as Who[]) codes[who] = await codeOf(ids[who]);
  });

  afterAll(async () => {
    if (process.env.WR64_KEEP === "1") return void (await sql.end());
    await cleanup();
    await sql`delete from identity_marks where city_id = ${cityId}`;
    await sql`delete from cities where code = ${CITY_CODE}`;
    await sql.end();
  });

  it("الدوالُّ الأربعُ لدورِ الخدمةِ وحدَه، والجداولُ الخمسةُ بأمانِ صفوفٍ ولا صلاحيّةَ للعامّة", async () => {
    for (const fn of [
      "network_person(uuid, text)",
      "network_overview(uuid)",
      "network_circle(uuid, uuid)",
      "network_command(uuid, text, jsonb)",
    ]) {
      const [row] = await sql<{ anon: boolean; auth: boolean; service: boolean }[]>`
        select has_function_privilege('anon', ${fn}, 'execute') as anon,
               has_function_privilege('authenticated', ${fn}, 'execute') as auth,
               has_function_privilege('service_role', ${fn}, 'execute') as service
      `;
      expect({ fn, ...row }).toEqual({ fn, anon: false, auth: false, service: true });
    }
    const tables = await sql<{ relname: string; rls: boolean; anon: boolean }[]>`
      select c.relname, c.relrowsecurity as rls,
             has_table_privilege('anon', c.oid, 'select') as anon
        from pg_class c
       where c.relname in ('network_relationships', 'circles', 'circle_members',
                           'circle_consent_log', 'network_endorsements')
       order by c.relname
    `;
    expect(tables).toHaveLength(5);
    for (const t of tables)
      expect({ t: t.relname, rls: t.rls, anon: t.anon }).toEqual({
        t: t.relname,
        rls: true,
        anon: false,
      });
  });

  it("البطاقةُ بطبقاتِها الثلاثِ المنفصلة، والذاتُ تُعرَفُ بلا طبقات", async () => {
    const card = await person("amal", "khalid");
    if (!card.found || card.self) throw new Error("بطاقةٌ مفقودة");
    expect(card.first_name).toBe("خالد");
    expect(card.role_badge).toBe("driver");
    expect(card.relationship).toEqual({
      level: "NONE",
      writable: true,
      visibility: "card",
      can_endorse: false,
    });
    expect(card.trust?.official_verification).toEqual({
      verified: true,
      city: "مدينة اختبار WR-64",
      vehicle_summary: card.trust?.official_verification.vehicle_summary ?? null,
    });
    expect(card.trust?.track_record).toMatchObject({
      role_scope: "driver",
      completed_count_with_viewer: 0,
      dimensions: null,
    });
    expect(card.trust?.endorsement).toEqual({
      opt_in_endorsed_by_viewer: false,
      endorsed_by_circle_members: [],
      disclaimer_key: "trust.endorsement.disclaimer",
    });
    expect(await person("amal", "amal")).toEqual({ found: true, self: true });
  });

  it("الحفظُ ثمَّ التقييدُ ثمَّ المسحُ: المستوى يتبعُ الأولويّة، والسجلُّ يشهدُ لكلِّ خطوة", async () => {
    const saved = await run("amal", {
      command: "relationship.set",
      wasla_code: codes.badr,
      state: "saved",
    });
    expect(saved.ok && saved.value).toEqual({ ok: true, level: "SAVED_CONTACT" });
    const restricted = await run("amal", {
      command: "relationship.set",
      wasla_code: codes.badr,
      state: "restricted",
    });
    expect(restricted.ok && restricted.value).toEqual({ ok: true, level: "RESTRICTED" });
    const card = await person("amal", "badr");
    expect(card.found && !card.self && card.relationship).toEqual({
      level: "RESTRICTED",
      writable: false,
      visibility: "card",
      can_endorse: false,
    });
    const cleared = await run("amal", {
      command: "relationship.set",
      wasla_code: codes.badr,
      state: "none",
    });
    expect(cleared.ok && cleared.value).toEqual({ ok: true, level: "NONE" });
    const log = await sql<{ action: string }[]>`
      select action from circle_consent_log where actor_user_id = ${ids.amal} order by id
    `;
    expect(log.map((r) => r.action)).toEqual([
      "relationship.saved",
      "relationship.restricted",
      "relationship.cleared",
    ]);
    expect(
      await run("amal", { command: "relationship.set", wasla_code: codes.amal, state: "saved" }),
    ).toEqual({
      ok: false,
      error: "SELF",
    });
  });

  it("الدعوةُ ثمَّ القبول: REQUEST_PENDING للطرفينِ ثمَّ CIRCLE_MEMBER، والتزكيةُ تصيرُ ممكنة", async () => {
    const circle = await createCircle("amal", "  العائلة  ");
    const invited = await run("amal", {
      command: "circle.invite",
      circle_id: circle,
      wasla_code: codes.khalid,
      note: "ابن عمّي",
    });
    expect(invited.ok && invited.value).toEqual({ ok: true });
    expect(await levelBetween("amal", "khalid")).toBe("REQUEST_PENDING");
    expect(await levelBetween("khalid", "amal")).toBe("REQUEST_PENDING");
    expect(
      await run("amal", { command: "circle.invite", circle_id: circle, wasla_code: codes.khalid }),
    ).toEqual({
      ok: false,
      error: "ALREADY_INVITED",
    });

    const incoming = await readNetworkOverview(deps(), ids.khalid);
    const invites =
      (incoming.ok && (incoming.value as { incoming_invites?: unknown[] }).incoming_invites) || [];
    expect(invites).toHaveLength(1);
    expect(JSON.stringify(invites)).toContain("العائلة");

    const accepted = await run("khalid", {
      command: "circle.respond",
      circle_id: circle,
      action: "accept",
    });
    expect(accepted.ok && accepted.value).toEqual({ ok: true });
    expect(await levelBetween("amal", "khalid")).toBe("CIRCLE_MEMBER");
    const card = await person("amal", "khalid");
    expect(card.found && !card.self && card.relationship.can_endorse).toBe(true);
    expect(
      await run("amal", { command: "circle.invite", circle_id: circle, wasla_code: codes.khalid }),
    ).toEqual({
      ok: false,
      error: "ALREADY_MEMBER",
    });

    // العضوُ يقرأُ الدائرة، والغريبُ يعودُ له «لا دائرة» نفسُه كمعرّفٍ لا وجودَ له.
    const asMember = await readNetworkCircle(deps(), ids.khalid, circle);
    expect(asMember.ok).toBe(true);
    expect(await readNetworkCircle(deps(), ids.badr, circle)).toEqual({
      ok: false,
      error: "CIRCLE_NOT_FOUND",
    });
    expect(
      await readNetworkCircle(deps(), ids.badr, "00000000-0000-4000-8000-000000000000"),
    ).toEqual({
      ok: false,
      error: "CIRCLE_NOT_FOUND",
    });
    // غيرُ المالكِ لا يدعو ولا يحذف — بالجوابِ نفسِه.
    expect(
      await run("khalid", { command: "circle.invite", circle_id: circle, wasla_code: codes.badr }),
    ).toEqual({
      ok: false,
      error: "CIRCLE_NOT_FOUND",
    });
    const policy = await run("khalid", {
      command: "circle.notification_policy",
      circle_id: circle,
      policy: "important",
    });
    expect(policy.ok && policy.value).toEqual({ ok: true });
  });

  it("No Block Oracle: مَن حظرَني يعودُ {found:false} في البطاقةِ والمعاينةِ والأوامر — كرمزٍ لا صاحبَ له", async () => {
    const blocked = await run("dana", {
      command: "relationship.set",
      wasla_code: codes.amal,
      state: "blocked",
    });
    expect(blocked.ok && blocked.value).toEqual({ ok: true, level: "BLOCKED" });
    expect(await person("amal", "dana")).toEqual({ found: false });

    for (const command of [
      { command: "relationship.set", wasla_code: codes.dana, state: "saved" },
      { command: "endorsement.give", wasla_code: codes.dana },
    ] as const) {
      expect(await run("amal", command)).toEqual({ ok: true, value: { found: false } });
    }
    const circle = await createCircle("amal", "الجيران");
    expect(
      await run("amal", { command: "circle.invite", circle_id: circle, wasla_code: codes.dana }),
    ).toEqual({
      ok: true,
      value: { found: false },
    });
    // المعاينةُ (WR-62) بعبارتِها الواحدة: المُعرِّفُ بالسائلِ يُرشِّحُ مَن حظرَه.
    const resolve = {
      viewer: undefined as never,
      directory: createNetworkContactDirectory(sql),
      signer: () => null,
    };
    const asAmal = await resolveNetworkContact(
      resolve,
      { kind: "code", waslaCode: codes.dana },
      "ar",
      ids.amal,
    );
    const asBadr = await resolveNetworkContact(
      resolve,
      { kind: "code", waslaCode: codes.dana },
      "ar",
      ids.badr,
    );
    expect(asAmal).toEqual({ ok: true, value: { found: false } });
    expect(asBadr.ok && asBadr.value.found).toBe(true);

    // والحاظرُ يرى المحظورَ ببطاقةٍ مخفيّةِ الطبقات: المستوى وحدَه بلا تواصل — ورفعُ الحظرِ أمرُ علاقةٍ.
    const fromDana = await person("dana", "amal");
    expect(fromDana.found && !fromDana.self && fromDana.relationship).toEqual({
      level: "BLOCKED",
      writable: false,
      visibility: "none",
      can_endorse: false,
    });
    expect(fromDana.found && !fromDana.self && fromDana.trust).toBeNull();
  });

  it("الحظرُ يقطعُ العضويّاتِ والتزكياتِ القائمةَ في الاتّجاهين", async () => {
    const circle = await createCircle("fahad", "الأصدقاء");
    await run("fahad", { command: "circle.invite", circle_id: circle, wasla_code: codes.badr });
    await run("badr", { command: "circle.respond", circle_id: circle, action: "accept" });
    expect(await levelBetween("badr", "fahad")).toBe("CIRCLE_MEMBER");
    const gave = await run("badr", { command: "endorsement.give", wasla_code: codes.fahad });
    expect(gave.ok && gave.value).toEqual({ ok: true });
    await run("badr", { command: "relationship.set", wasla_code: codes.fahad, state: "blocked" });
    const [counts] = await sql<{ members: number; endorsements: number }[]>`
      select (select count(*)::int from circle_members where circle_id = ${circle}) as members,
             (select count(*)::int from network_endorsements
               where endorser_user_id = ${ids.badr} and subject_user_id = ${ids.fahad}) as endorsements
    `;
    expect(counts).toEqual({ members: 0, endorsements: 0 });
    await run("badr", { command: "relationship.set", wasla_code: codes.fahad, state: "none" });
  });

  it("No Block Oracle في القوائم: مَن حظرَني يغيبُ عن جهاتي وعن أعضاءِ دائرةِ ثالثٍ نشاركُها", async () => {
    const circle = await createCircle("khalid", "الثلاثة");
    for (const who of ["dana", "fahad"] as const) {
      await run("khalid", { command: "circle.invite", circle_id: circle, wasla_code: codes[who] });
      await run(who, { command: "circle.respond", circle_id: circle, action: "accept" });
    }
    await run("fahad", { command: "relationship.set", wasla_code: codes.dana, state: "saved" });
    const membersSeenBy = async (who: Who) => {
      const read = await readNetworkCircle(deps(), ids[who], circle);
      const members = read.ok ? (read.value as { members: { wasla_code: string }[] }).members : [];
      return members.map((m) => m.wasla_code).sort();
    };
    const contactsOf = async (who: Who) => {
      const read = await readNetworkOverview(deps(), ids[who]);
      return read.ok
        ? (read.value as { contacts: { wasla_code: string }[] }).contacts.map((c) => c.wasla_code)
        : [];
    };
    expect(await membersSeenBy("fahad")).toEqual([codes.dana, codes.fahad].sort());
    expect(await contactsOf("fahad")).toEqual([codes.dana]);

    await run("dana", { command: "relationship.set", wasla_code: codes.fahad, state: "blocked" });
    expect(await membersSeenBy("fahad")).toEqual([codes.fahad]);
    expect(await contactsOf("fahad")).toEqual([]);
    expect(await person("fahad", "dana")).toEqual({ found: false });
    // والحاظرُ لا يُحرَمُ رؤيةَ المحظورِ في الدائرةِ المشتركة — الحجبُ لمن حُظِر.
    expect(await membersSeenBy("dana")).toEqual([codes.dana, codes.fahad].sort());

    await run("dana", { command: "relationship.set", wasla_code: codes.fahad, state: "none" });
    await run("fahad", { command: "relationship.set", wasla_code: codes.dana, state: "none" });
    await run("khalid", { command: "circle.delete", circle_id: circle });
  });

  it("التقييد: الدعوةُ تُخفى عن المقيِّدِ والداعي لا يعلم، وتزكيةُ الداعي تسقطُ صامتة", async () => {
    await run("iyad", { command: "relationship.set", wasla_code: codes.amal, state: "restricted" });
    const circle = await createCircle("amal", "العمل");
    const invite = await run("amal", {
      command: "circle.invite",
      circle_id: circle,
      wasla_code: codes.iyad,
    });
    expect(invite.ok && invite.value).toEqual({ ok: true });
    const overview = await readNetworkOverview(deps(), ids.iyad);
    expect(
      overview.ok && (overview.value as { incoming_invites: unknown[] }).incoming_invites,
    ).toEqual([]);
    expect(
      await run("iyad", { command: "circle.respond", circle_id: circle, action: "accept" }),
    ).toEqual({
      ok: false,
      error: "CIRCLE_NOT_FOUND",
    });
    expect(await levelBetween("iyad", "amal")).toBe("RESTRICTED");
    // الداعي يرى «طلبًا قائمًا» كأيِّ دعوةٍ — لا يُكشَفُ التقييد.
    expect(await levelBetween("amal", "iyad")).toBe("REQUEST_PENDING");
  });

  it("التزكيةُ بموافقتين: لا تظهرُ لثالثٍ قبلَ قبولِ صاحبِ الملفّ، وسحبُها وإعادتُها تطلبُ موافقةً جديدة", async () => {
    // أمل وخالد في «العائلة»؛ بدرٌ يُدعى إليها ويقبلُ فيصيرُ ثالثًا يشاركُ أمل دائرة.
    const [family] = await sql<
      { id: string }[]
    >`select id from circles where owner_user_id = ${ids.amal} and name = 'العائلة'`;
    const circle = family?.id ?? "";
    await run("amal", { command: "circle.invite", circle_id: circle, wasla_code: codes.badr });
    await run("badr", { command: "circle.respond", circle_id: circle, action: "accept" });

    expect(await run("badr", { command: "endorsement.give", wasla_code: codes.fahad })).toEqual({
      ok: false,
      error: "NOT_ELIGIBLE",
    });
    const gave = await run("amal", { command: "endorsement.give", wasla_code: codes.khalid });
    expect(gave.ok && gave.value).toEqual({ ok: true });
    const mine = await person("amal", "khalid");
    expect(mine.found && !mine.self && mine.trust?.endorsement.opt_in_endorsed_by_viewer).toBe(
      true,
    );

    const endorsersSeenByBadr = async () => {
      const card = await person("badr", "khalid");
      return card.found && !card.self
        ? card.trust?.endorsement.endorsed_by_circle_members
        : undefined;
    };
    expect(await endorsersSeenByBadr()).toEqual([]);

    const shown = await run("khalid", { command: "endorsement.display", wasla_code: codes.amal });
    expect(shown.ok && shown.value).toEqual({ ok: true });
    expect(await endorsersSeenByBadr()).toEqual([
      { display_name: "أمل", endorser_consent_active: true, profile_owner_consent_active: true },
    ]);

    await run("khalid", { command: "endorsement.hide", wasla_code: codes.amal });
    expect(await endorsersSeenByBadr()).toEqual([]);
    await run("khalid", { command: "endorsement.display", wasla_code: codes.amal });
    expect(await endorsersSeenByBadr()).toHaveLength(1);

    await run("amal", { command: "endorsement.revoke", wasla_code: codes.khalid });
    expect(await endorsersSeenByBadr()).toEqual([]);
    expect(await run("khalid", { command: "endorsement.display", wasla_code: codes.amal })).toEqual(
      {
        ok: false,
        error: "ENDORSEMENT_NOT_FOUND",
      },
    );
    // إعادةُ التزكيةِ لا تُحيي موافقةَ صاحبِ الملفِّ القديمة.
    await run("amal", { command: "endorsement.give", wasla_code: codes.khalid });
    expect(await endorsersSeenByBadr()).toEqual([]);
    await run("khalid", { command: "endorsement.display", wasla_code: codes.amal });
    expect(await endorsersSeenByBadr()).toHaveLength(1);
  });

  it("السجلُّ إلحاقيّ: الحذفُ والتعديلُ مرفوضان، وإفراغُ المعرّفِ وحدَه مقبول", async () => {
    const [row] = await sql<
      { id: number }[]
    >`select id from circle_consent_log where city_id = ${cityId} order by id limit 1`;
    const id = row?.id ?? 0;
    expect(
      await failure(async () => sql`delete from circle_consent_log where id = ${id}`),
    ).toContain("APPEND_ONLY");
    expect(
      await failure(
        async () => sql`update circle_consent_log set action = 'circle.leave' where id = ${id}`,
      ),
    ).toContain("APPEND_ONLY");
    expect(
      await failure(
        async () => sql`update circle_consent_log set actor_user_id = ${ids.badr} where id = ${id}`,
      ),
    ).toContain("APPEND_ONLY");
    const [subject] = await sql<{ id: number }[]>`
      select id from circle_consent_log where city_id = ${cityId} and subject_user_id is not null order by id limit 1
    `;
    await sql`update circle_consent_log set subject_user_id = null where id = ${subject?.id ?? 0}`;
  });

  it("الحدود: 20 دائرةً لكلِّ مالك", async () => {
    const [row] = await sql<
      { n: number }[]
    >`select count(*)::int as n from circles where owner_user_id = ${ids.badr}`;
    for (let i = row?.n ?? 0; i < 20; i++) await createCircle("badr", `دائرة ${i + 1}`);
    expect(await run("badr", { command: "circle.create", name: "الحادية والعشرون" })).toEqual({
      ok: false,
      error: "CIRCLE_LIMIT",
    });
  });

  it("الحدود: 20 دعوةً في 24 ساعةً تُعَدُّ من السجلّ، و50 عضوًا للدائرة", async () => {
    // ما مضى عليه يومٌ لا يُعَدّ — يُقاسُ بإزاحةِ الصفوفِ في الزمنِ بتخطّي المُشغِّلِ في معاملةٍ محليّة.
    const ageInvites = () =>
      sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update circle_consent_log set created_at = now() - interval '25 hours'
                  where actor_user_id = ${ids.khalid} and action = 'circle.invite'`;
      });
    await ageInvites();
    const circle = await createCircle("khalid", "الركّاب");
    const fillers: string[] = [];
    for (let i = 0; i < 50; i++)
      fillers.push(await insertUser(FILLER_BASE + i, "rider", `عضو ${i}`));
    const fillerCodes: string[] = [];
    for (const id of fillers) fillerCodes.push(await codeOf(id));

    for (let i = 0; i < 20; i++) {
      const sent = await run("khalid", {
        command: "circle.invite",
        circle_id: circle,
        wasla_code: fillerCodes[i] as string,
      });
      expect(sent.ok).toBe(true);
    }
    expect(
      await run("khalid", {
        command: "circle.invite",
        circle_id: circle,
        wasla_code: fillerCodes[20] as string,
      }),
    ).toEqual({ ok: false, error: "DAILY_INVITE_LIMIT" });

    await ageInvites();
    // تُملأُ الدائرةُ إلى خمسين: عشرون مدعوًّا قائمًا وثلاثون عضوًا نشطًا مباشرةً.
    for (const id of fillers.slice(20, 50)) {
      await sql`insert into circle_members (circle_id, member_user_id, city_id, status, joined_at)
                values (${circle}, ${id}, ${cityId}, 'active', now())`;
    }
    expect(
      await run("khalid", { command: "circle.invite", circle_id: circle, wasla_code: codes.fahad }),
    ).toEqual({
      ok: false,
      error: "MEMBER_LIMIT",
    });
    // الدعوةُ المنتهيةُ لا تحجزُ مقعدًا.
    await sql`update circle_members set expires_at = now() - interval '1 minute'
               where circle_id = ${circle} and member_user_id = ${fillers[0] as string}`;
    const freed = await run("khalid", {
      command: "circle.invite",
      circle_id: circle,
      wasla_code: codes.fahad,
    });
    expect(freed.ok && freed.value).toEqual({ ok: true });
  });

  it("التصدير: الأقسامُ الأربعةُ بالمعرّفِ العامِّ وحدَه، وما فعلَه غيري بي لا يُصدَّر", async () => {
    const [row] = await sql<
      { r: { sections: Record<string, unknown> } }[]
    >`select export_my_data(${TG.amal}::bigint) as r`;
    const sections = row?.r.sections ?? {};
    const text = JSON.stringify({
      a: sections.networkRelationships,
      b: sections.networkCircles,
      c: sections.networkEndorsements,
      d: sections.networkConsentLog,
    });
    for (const id of Object.values(ids)) expect(text).not.toContain(id);
    const circles = sections.networkCircles as {
      owned: { name: string }[];
      memberships: unknown[];
    };
    expect(circles.owned.map((c) => c.name).sort()).toEqual(["الجيران", "العائلة", "العمل"].sort());
    const endorsements = sections.networkEndorsements as {
      given: { subject_wasla_code: string }[];
    };
    expect(endorsements.given.map((e) => e.subject_wasla_code)).toEqual([codes.khalid]);
    expect((sections.networkConsentLog as unknown[]).length).toBeGreaterThan(0);
    // حظرُ دانة لأمل ليس بيانةَ أمل.
    expect(sections.networkRelationships).toEqual([]);
  });

  it("المحو: العلاقاتُ والدوائرُ والتزكياتُ تُمحى من الطرفين، والسجلُّ يُجهَّل، والإيصالُ يعدُّها", async () => {
    const [row] = await sql<
      {
        r: {
          ok: boolean;
          receipt: { erased: Record<string, number>; anonymized: Record<string, number> };
        };
      }[]
    >`
      select erase_my_account(${TG.amal}::bigint) as r
    `;
    expect(row?.r.ok).toBe(true);
    const receipt = row?.r.receipt;
    expect(receipt?.erased.networkCircles).toBeGreaterThanOrEqual(3);
    expect(receipt?.erased.networkEndorsements).toBe(1);
    expect(receipt?.erased.networkRelationships).toBe(2);
    expect(receipt?.anonymized.networkConsentLog).toBeGreaterThan(0);
    const [left] = await sql<
      { rel: number; circ: number; mem: number; end: number; log: number }[]
    >`
      select (select count(*)::int from network_relationships
               where owner_user_id = ${ids.amal} or counterpart_user_id = ${ids.amal}) as rel,
             (select count(*)::int from circles where owner_user_id = ${ids.amal}) as circ,
             (select count(*)::int from circle_members
               where member_user_id = ${ids.amal} or invited_by_user_id = ${ids.amal}) as mem,
             (select count(*)::int from network_endorsements
               where endorser_user_id = ${ids.amal} or subject_user_id = ${ids.amal}) as "end",
             (select count(*)::int from circle_consent_log
               where actor_user_id = ${ids.amal} or subject_user_id = ${ids.amal}) as log
    `;
    expect(left).toEqual({ rel: 0, circ: 0, mem: 0, end: 0, log: 0 });
    // والممحوُّ لا يظهرُ لأحد — ولا يفعلُ شيئًا.
    expect(
      await readNetworkPerson(
        deps(),
        { userId: ids.khalid, languageCode: "ar" },
        { kind: "code", waslaCode: codes.amal },
      ),
    ).toEqual({
      ok: true,
      value: { found: false },
    });
    expect(await run("amal", { command: "circle.create", name: "بعدَ المحو" })).toEqual({
      ok: false,
      error: "ACTOR_UNAVAILABLE",
    });
  });
});
