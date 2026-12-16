/**
 * الغرض: `SEC-10` (شطرُ الملكيّة) — دورُ التشغيلِ `wasla_move_runtime` يكتبُ ويقرأُ
 *   ولا يملكُ، ولا يُفرِّغُ، ولا يُغيِّرُ مخطّطًا، ولا يُطفئُ زنادًا. يُقاسُ **بالمحرِّكِ**
 *   لا بنصِّ الهجرة: كلُّ رفضٍ محاولةٌ حقيقيّةٌ تُرفَضُ بـ`42501`، وكلُّ إذنٍ كتابةٌ
 *   حقيقيّةٌ تنجحُ — في معاملةٍ تُرتَدُّ، فالقاعدةُ بعدَ الاختبارِ كما قبلَه.
 *
 * لماذا: الخدمةُ اليومَ تتّصلُ بـ`postgres` مالكِ كلِّ جدولٍ، والمالكُ يملكُ
 *   `TRUNCATE` و`DROP` و`ALTER TABLE … DISABLE TRIGGER` على `ledger_entries` و`audit_log`
 *   بالملكيّةِ لا بمنحٍ يُسحَب. والهجرةُ
 *   `20261225100000_sec_10_runtime_role_least_privilege.sql` تُنشئُ الدورَ البديل،
 *   وهذا الملفُّ يُثبِتُ أنّه يكفي لعملِ الخدمةِ ولا يزيدُ عليه.
 *
 * الحالة: اختبارُ تكاملٍ فعليٌّ — يتطلّبُ TEST_DATABASE_URL بدورٍ خارقٍ (CI) كي
 *   يُبدِّلَ الدورَ بـ`set local role`؛ والتبديلُ يُسقِطُ صفاتِ الخارقِ فيُقاسُ الدورُ
 *   نفسُه لا مَن بدّلَ إليه.
 * ينتمي إلى: tests/integration · `SEC-10` · `ADR 0343`.
 * ملاحظات مستقبلية: لو أضافَت هجرةٌ قادمةٌ `grant all … to service_role` عادَ
 *   `TRUNCATE` فسقطَت الحالةُ الثالثة؛ ولو أنشأَ جدولًا دورٌ غيرُ `postgres` لم يرثِ
 *   المنحَ الافتراضيَّ فسقطَت الحالةُ نفسُها بالاسم.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { TransactionSql } from "postgres";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";
import {
  judgeDbRolePosture,
  readDbRolePosture,
} from "../../packages/infrastructure/db/runtime-role-posture.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const RUNTIME = "wasla_move_runtime";
/** الجدولانِ اللذانِ سمّاهما توجيهُ المالكِ (§10–§11) بالاسم. */
const NAMED = ["ledger_entries", "audit_log"] as const;

let sql: Sql;

const describeIf = DATABASE_URL === undefined ? describe.skip : describe;
if (DATABASE_URL === undefined) {
  console.warn("⚠️  اختبارُ دورِ التشغيلِ الأدنى مُتخطّىً: عيّن TEST_DATABASE_URL.");
}

/** ترجيعُ المعاملةِ عن قصدٍ: لا أثرَ يبقى من القياس. */
class Rollback extends Error {}

async function asRuntime(body: (tx: TransactionSql) => Promise<void>): Promise<void> {
  await sql
    .begin(async (tx) => {
      await tx.unsafe(`set local role ${RUNTIME}`);
      await body(tx);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

/** يُجرِّبُ العبارةَ في نقطةِ حفظٍ ويُعيدُ رمزَ الرفض، أو `"00000"` إن نجحَت. */
async function attempt(tx: TransactionSql, statement: string): Promise<string> {
  try {
    await tx.savepoint(async (sp) => {
      await sp.unsafe(statement);
    });
    return "00000";
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : "unknown";
  }
}

async function publicTables(): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`
    select c.relname as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
    order by 1
  `;
  return rows.map((row) => row.name);
}

describeIf("SEC-10 — دورُ التشغيلِ يكتبُ ولا يملكُ ولا يُفرِّغُ ولا يُغيِّرُ المخطّط", () => {
  beforeAll(() => {
    sql = createSql({ connectionString: DATABASE_URL as string, max: 2 });
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("صفاتُ الدورِ: لا خارقَ ولا إنشاءَ قواعدَ أو أدوارٍ ولا تكرارَ ولا عضويّةَ، و`BYPASSRLS` مساواةً بالحالِ", async () => {
    const rows = await sql<
      {
        rolsuper: boolean;
        rolcreatedb: boolean;
        rolcreaterole: boolean;
        rolreplication: boolean;
        rolbypassrls: boolean;
        memberships: string;
      }[]
    >`
      select r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
             (select count(*) from pg_auth_members m where m.member = r.oid)::text as memberships
      from pg_roles r where r.rolname = ${RUNTIME}
    `;
    expect(rows.length).toBe(1);
    const role = rows[0];
    if (role === undefined) throw new Error("الدورُ غيرُ موجود");
    expect(role.rolsuper).toBe(false);
    expect(role.rolcreatedb).toBe(false);
    expect(role.rolcreaterole).toBe(false);
    expect(role.rolreplication).toBe(false);
    // 47 جدولًا عليها RLS بلا سياسة: بلا هذا يقرأُ الدورُ صفرَ صفٍّ. تضييقُه شطرُ SEC-10 الآخر.
    expect(role.rolbypassrls).toBe(true);
    // عضويّةٌ في `postgres` أو `service_role` تُعيدُ ما سُحِبَ من بابٍ خلفيّ.
    expect(role.memberships).toBe("0");
  });

  it("لا يملكُ كائنًا واحدًا: لا جدولَ ولا دالّةَ ولا مخطّطَ ولا نوعَ ولا قاعدة", async () => {
    const rows = await sql<{ kind: string; name: string }[]>`
      select 'relation' as kind, c.oid::regclass::text as name from pg_class c
        where c.relowner = (select oid from pg_roles where rolname = ${RUNTIME})
      union all select 'function', p.oid::regprocedure::text from pg_proc p
        where p.proowner = (select oid from pg_roles where rolname = ${RUNTIME})
      union all select 'schema', n.nspname::text from pg_namespace n
        where n.nspowner = (select oid from pg_roles where rolname = ${RUNTIME})
      union all select 'type', t.oid::regtype::text from pg_type t
        where t.typowner = (select oid from pg_roles where rolname = ${RUNTIME})
      union all select 'database', d.datname::text from pg_database d
        where d.datdba = (select oid from pg_roles where rolname = ${RUNTIME})
    `;
    expect(rows.map((row) => `${row.kind}:${row.name}`)).toEqual([]);
  });

  it("صلاحيّاتُ الكتالوج: DML كاملٌ على كلِّ جدولٍ، ولا TRUNCATE/TRIGGER/REFERENCES له ولا لـservice_role", async () => {
    const tables = await publicTables();
    expect(tables.length).toBeGreaterThan(100);
    for (const name of NAMED) expect(tables).toContain(name);

    const rows = await sql<{ name: string; role: string; missing: string[]; extra: string[] }[]>`
      select c.relname as name, r.rolname as role,
        array_remove(array[
          case when r.rolname = ${RUNTIME} and not has_table_privilege(r.oid, c.oid, 'SELECT') then 'SELECT' end,
          case when r.rolname = ${RUNTIME} and not has_table_privilege(r.oid, c.oid, 'INSERT') then 'INSERT' end,
          case when r.rolname = ${RUNTIME} and not has_table_privilege(r.oid, c.oid, 'UPDATE') then 'UPDATE' end,
          case when r.rolname = ${RUNTIME} and not has_table_privilege(r.oid, c.oid, 'DELETE') then 'DELETE' end
        ], null) as missing,
        array_remove(array[
          case when has_table_privilege(r.oid, c.oid, 'TRUNCATE') then 'TRUNCATE' end,
          case when has_table_privilege(r.oid, c.oid, 'TRIGGER') then 'TRIGGER' end,
          case when has_table_privilege(r.oid, c.oid, 'REFERENCES') then 'REFERENCES' end
        ], null) as extra
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join pg_roles r
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
        and r.rolname in (${RUNTIME}, 'service_role')
    `;
    const problems = rows
      .filter((row) => row.missing.length > 0 || row.extra.length > 0)
      .map((row) => `${row.role} ${row.name}: missing=${row.missing} extra=${row.extra}`);
    expect(problems).toEqual([]);
    expect(rows.length).toBe(tables.length * 2);
  });

  it("لا CREATE على المخطّطِ ولا على القاعدةِ ولا TEMPORARY، وكلُّ دالّةٍ لنا قابلةٌ للتنفيذ", async () => {
    const rows = await sql<
      { schema_create: boolean; db_create: boolean; db_temp: boolean; not_executable: string[] }[]
    >`
      select has_schema_privilege(${RUNTIME}, 'public', 'CREATE') as schema_create,
             has_database_privilege(${RUNTIME}, current_database(), 'CREATE') as db_create,
             has_database_privilege(${RUNTIME}, current_database(), 'TEMPORARY') as db_temp,
             coalesce((
               select array_agg(p.oid::regprocedure::text order by 1)
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public'
                 and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
                 and not has_function_privilege(${RUNTIME}, p.oid, 'EXECUTE')
             ), '{}') as not_executable
    `;
    expect(rows[0]).toEqual({
      schema_create: false,
      db_create: false,
      db_temp: false,
      not_executable: [],
    });
  });

  it("DML حقيقيٌّ يمرُّ: سلسلةُ مستخدمٍ وسائقٍ ودفعٍ وقيدِ دفترٍ وأثرِ تدقيقٍ تُكتَبُ وتُقرأُ وتُعدَّلُ وتُحذَف", async () => {
    await asRuntime(async (tx) => {
      const [city] = await tx<{ id: string }[]>`select id from cities order by code limit 1`;
      if (city === undefined) throw new Error("لا مدينةَ مبذورة");
      const [user] = await tx<{ id: string }[]>`
        insert into users (city_id, role) values (${city.id}, 'driver') returning id`;
      if (user === undefined) throw new Error("لم يُكتَب المستخدم");
      const [driver] = await tx<{ id: string }[]>`
        insert into drivers (city_id, user_id) values (${city.id}, ${user.id}) returning id`;
      if (driver === undefined) throw new Error("لم يُكتَب السائق");
      const [payment] = await tx<{ id: string }[]>`
        insert into payment_transactions (city_id, payer_driver_id, amount_minor, currency, provider, idempotency_key)
        values (${city.id}, ${driver.id}, 1000, 'SAR', 'moyasar', ${`sec10-${user.id}`}) returning id`;
      if (payment === undefined) throw new Error("لم تُكتَب الدفعة");
      const [entry] = await tx<{ id: string }[]>`
        insert into ledger_entries (city_id, transaction_id, driver_id, entry_type, amount_minor, currency)
        values (${city.id}, ${payment.id}, ${driver.id}, 'debit', 1000, 'SAR') returning id`;
      if (entry === undefined) throw new Error("لم يُكتَب القيد");
      const [audit] = await tx<{ id: string }[]>`
        insert into audit_log (city_id, actor_user_id, action, entity_type, entity_id)
        values (${city.id}, ${user.id}, 'sec10.runtime_probe', 'driver', ${driver.id}) returning id`;
      if (audit === undefined) throw new Error("لم يُكتَب الأثر");

      const read = await tx<{ n: string }[]>`
        select count(*)::text as n from ledger_entries where id = ${entry.id}`;
      expect(read[0]?.n).toBe("1");
      const updated = await tx`
        update audit_log set payload = '{"probe": true}'::jsonb where id = ${audit.id} returning id`;
      expect(updated.length).toBe(1);
      const deleted = await tx`delete from ledger_entries where id = ${entry.id} returning id`;
      expect(deleted.length).toBe(1);
      // بابُ الـDDL المقصودِ الوحيدُ دالّةٌ مالكةٌ (`security definer`)، والدورُ يُناديها.
      const [maintenance] = await tx<{ result: { ok?: boolean } }[]>`
        select ensure_driver_location_partitions(1) as result`;
      expect(maintenance?.result.ok).toBe(true);
    });
  });

  it("TRUNCATE حقيقيٌّ يُرفَضُ بـ42501 على كلِّ جدولٍ في public — وبالاسمِ على ledger_entries وaudit_log", async () => {
    const tables = await publicTables();
    const leaks: string[] = [];
    await asRuntime(async (tx) => {
      for (const name of tables) {
        const code = await attempt(tx, `truncate table public.${name}`);
        if (code !== "42501") leaks.push(`${name}: ${code}`);
      }
      for (const name of NAMED) {
        expect(await attempt(tx, `truncate table public.${name} restart identity cascade`)).toBe(
          "42501",
        );
      }
    });
    expect(leaks).toEqual([]);
  });

  it("DDL وإطفاءُ الزنادِ ونقلُ الملكيّةِ تُرفَضُ كلُّها بـ42501", async () => {
    const statements = [
      "create table public.sec10_probe (id int)",
      "create schema sec10_probe",
      "create temporary table sec10_probe_tmp (id int)",
      "create function public.sec10_probe() returns int language sql as 'select 1'",
      "create index sec10_probe_idx on public.audit_log (action)",
      "alter table public.audit_log add column sec10_probe int",
      "alter table public.ledger_entries drop column request_id",
      "alter table public.ledger_entries disable trigger all",
      "alter table public.ledger_entries disable trigger ledger_entries_set_request_id",
      "alter table public.audit_log disable trigger audit_log_set_request_id",
      "alter table public.audit_log disable row level security",
      `alter table public.ledger_entries owner to ${RUNTIME}`,
      "drop table public.audit_log",
      "create trigger sec10_probe before insert on public.audit_log for each row execute function set_request_id()",
      // التفافٌ معروفٌ على الزنادِ بلا `alter table`: يحتاجُ خارقًا أو منحًا على المعامل.
      "set session_replication_role = replica",
    ];
    const outcomes: string[] = [];
    await asRuntime(async (tx) => {
      for (const statement of statements)
        outcomes.push(`${await attempt(tx, statement)} ${statement}`);
    });
    expect(outcomes).toEqual(statements.map((statement) => `42501 ${statement}`));
  });
  it("قياسُ الإقلاع: `postgres` يُحكَمُ مخالفًا، و`wasla_move_runtime` نظيفٌ (runtime-role-posture)", async () => {
    const owner = await readDbRolePosture(sql);
    expect(owner.superuser).toBe(true);
    expect(judgeDbRolePosture(owner)).toContain("SUPERUSER");
    expect(judgeDbRolePosture(owner)).toContain("OWNS_PUBLIC_TABLES");
    await asRuntime(async (tx) => {
      const runtime = await readDbRolePosture(tx);
      expect(runtime.role).toBe(RUNTIME);
      expect(runtime.superuser).toBe(false);
      expect(runtime.ownedPublicTables).toBe(0);
      expect(runtime.truncatablePublicTables).toBe(0);
      expect(runtime.canCreateInPublic).toBe(false);
      expect(judgeDbRolePosture(runtime)).toEqual([]);
    });
  });

  it("قياسُ الإقلاع: عضوٌ بلا وراثةٍ في دورِ المالكِ يُحكَمُ مالكًا (يستطيعُ `set role` إليه)", async () => {
    // عضويّةٌ `noinherit` لا تمنحُ صلاحيّاتِ المالكِ مباشرةً (فلا يظهرُ TRUNCATE)، لكنّها
    // تسمحُ بـ`set role` إلى المالكِ ثمّ DDL/TRUNCATE. فمقارنةُ `relowner` بالدورِ نفسِه تُفوِّتُها.
    const probe = "sec10_owner_member_probe";
    const owner = (
      await sql<{ owner: string }[]>`
      select pg_get_userbyid(c.relowner) as owner from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'audit_log'`
    )[0]?.owner;
    expect(owner).toBeDefined();
    await sql
      .begin(async (tx) => {
        await tx.unsafe(`create role ${probe} nologin noinherit`);
        await tx.unsafe(`grant "${owner}" to ${probe} with inherit false`);
        await tx.unsafe(`set local role ${probe}`);
        const posture = await readDbRolePosture(tx);
        expect(posture.superuser).toBe(false);
        expect(posture.truncatablePublicTables).toBe(0);
        expect(posture.ownedPublicTables).toBeGreaterThan(0);
        expect(judgeDbRolePosture(posture)).toContain("OWNS_PUBLIC_TABLES");
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
  });
});
