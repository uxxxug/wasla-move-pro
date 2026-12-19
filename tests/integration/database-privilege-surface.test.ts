/**
 * الغرض: حراسة دائمة على سطح الصلاحيات في قاعدة البيانات، بقياسه من القاعدة
 *   نفسها لا بقراءة ملفات الهجرات. سبب وجود هذا الملف أن المرحلة ١ كشفت أن
 *   ملف هجرة كامل (`20260811160000_payment_rls_policies`) كُتب على افتراض أن
 *   RLS مُفعَّل، ولم يكن مُفعَّلاً، فبقيت سياساته خاملة بلا أن يفشل شيء. ولأن
 *   PostgreSQL يمنح PUBLIC صلاحية تنفيذ كل دالة جديدة تلقائياً، فكل هجرة
 *   قادمة تُنشئ دالة `security definer` تُعيد فتح الثقب صامتةً ما لم يمنعها
 *   اختبار يقيس الحالة الفعلية.
 *
 *   الاختبارات الثلاثة أدناه تصف الثلاث طبقات التي يجب أن تبقى قائمة معاً:
 *     الطبقة ١: RLS مُفعَّل على كل جدول من جداولنا.
 *     الطبقة ٢: لا دالة من دوالّنا قابلة للتنفيذ من anon أو authenticated.
 *     الطبقة ٣: لا USAGE على مخطط public لأيٍّ من الدورين.
 *   سقوط أي طبقة وحدها لا يعني اختراقاً فورياً، لكنه يعني أن الحماية صارت
 *   معلّقة على نقطة واحدة — وهذا بالضبط ما لا يجوز في نظام يمسّ المال والموقع.
 *
 * الحالة: اختبار تكامل فعلي — يتطلب TEST_DATABASE_URL.
 * ينتمي إلى: tests/integration
 * يُتوقع أن يستخدمه لاحقاً: CI (خدمة postgis)، وكل هجرة تضيف جدولاً أو دالة
 * ملاحظات مستقبلية: دوال الامتدادات (postgis) مستثناة عمداً عبر pg_depend،
 *   وسحب التنفيذ منها يكسر التطبيق. لا توسّع المرشِّح ليشملها.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createSql, type Sql } from "../../packages/infrastructure/db/client.ts";

const DATABASE_URL = process.env.TEST_DATABASE_URL;

let sql: Sql;

const describeIf = DATABASE_URL === undefined ? describe.skip : describe;
if (DATABASE_URL === undefined) {
  console.warn(
    "⚠️  اختبارات التكامل مُتخطّاة: عيّن TEST_DATABASE_URL لقاعدة PostgreSQL بها الهجرات مطبَّقة.",
  );
}

/** الجداول التي لا نملكها ولا نستطيع تفعيل RLS عليها من دور غير خارق. */
const EXTENSION_TABLES = new Set(["spatial_ref_sys"]);

describeIf("سطح صلاحيات قاعدة البيانات", () => {
  beforeAll(() => {
    sql = createSql({ connectionString: DATABASE_URL ?? "" });
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("الطبقة ١: كل جدول من جداولنا عليه RLS مُفعَّل", async () => {
    const rows = await sql<{ relname: string }[]>`
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'r'
        and c.relrowsecurity = false
      order by c.relname
    `;

    const unprotected = rows
      .map((row) => row.relname)
      .filter((name) => !EXTENSION_TABLES.has(name));

    // رسالة الفشل تسمّي الجداول كي لا يضطر أحد إلى التنقيب عن السبب.
    expect(unprotected).toEqual([]);
  });

  it("الطبقة ٢: لا دالة من دوالّنا قابلة للتنفيذ من anon أو authenticated", async () => {
    const rows = await sql<{ sig: string; anon_exec: boolean; auth_exec: boolean }[]>`
      select
        p.oid::regprocedure::text as sig,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and not exists (
          select 1 from pg_depend d
          where d.objid = p.oid
            and d.classid = 'pg_proc'::regclass
            and d.deptype = 'e'
        )
      order by 1
    `;

    // وجود دوال أصلاً شرط لصحة الاختبار: قائمة فارغة تجعله يمرّ زوراً.
    expect(rows.length).toBeGreaterThan(0);

    const reachable = rows.filter((row) => row.anon_exec || row.auth_exec).map((row) => row.sig);
    expect(reachable).toEqual([]);
  });

  it("الطبقة ٤: كلُّ دالّةٍ من دوالّنا مسارُ بحثِها مُثبَّت (SEC-DB-SEARCH-PATH)", async () => {
    // `create or replace function` بلا `set search_path` يُعيدُ الدالّةَ إلى مسارِ
    // الجلسة، فيتغيّرُ ما تُحَلُّ إليه أسماؤها بتغيّرِ الدورِ أو أداةِ الاستعادة.
    const rows = await sql<{ sig: string; pinned: boolean }[]>`
      select
        p.oid::regprocedure::text as sig,
        exists (
          select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c
          where c like 'search_path=%'
        ) as pinned
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and not exists (
          select 1 from pg_depend d
          where d.objid = p.oid
            and d.classid = 'pg_proc'::regclass
            and d.deptype = 'e'
        )
      order by 1
    `;

    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => !row.pinned).map((row) => row.sig)).toEqual([]);
  });

  it("الطبقة ٤: المسارُ المُثبَّتُ يحلُّ الأسماءَ حتّى بمسارِ جلسةٍ فارغ (كما تفعلُ أداةُ الاستعادة)", async () => {
    const result = await sql.begin(async (tx) => {
      await tx`set local search_path = ''`;
      const [row] = await tx<{ hash: string; qr: string; due: Date }[]>`
        select
          public.zatca_invoice_hash('x') as hash,
          public.zatca_simplified_invoice_qr('s', '3', now(), 115, 15) as qr,
          public.pdpl_right_request_deadline(now()) as due
      `;
      return row;
    });
    expect(typeof result?.hash).toBe("string");
    expect((result?.hash ?? "").length).toBeGreaterThan(0);
    expect((result?.qr ?? "").length).toBeGreaterThan(0);
    expect(result?.due).toBeInstanceOf(Date);
  });

  it("الطبقة ٣: لا USAGE على مخطط public لدور anon ولا authenticated", async () => {
    const [row] = await sql<{ anon_usage: boolean; auth_usage: boolean }[]>`
      select
        has_schema_privilege('anon', 'public', 'USAGE') as anon_usage,
        has_schema_privilege('authenticated', 'public', 'USAGE') as auth_usage
    `;

    expect(row?.anon_usage).toBe(false);
    expect(row?.auth_usage).toBe(false);
  });

  // ── F-RLS-4 (2026-12-16) ────────────────────────────────────────────────
  // الطبقة ٣ وحدَها (لا USAGE) هي ما يمنعُ anon اليومَ من بلوغِ الجداول. و`RLS`
  // لا يحمي `TRUNCATE` ولا `TRIGGER` ولا `REFERENCES` أصلاً: هي صلاحياتُ جدولٍ لا
  // صفّ. فلو أُعيدَت USAGE يوماً (قالبُ Supabase يمنحُها ويمنحُ ALL على كلِّ جدولٍ
  // جديدٍ افتراضيّاً) لصارَ كلُّ منحٍ جدوليٍّ باقٍ ثقباً فوريّاً. لذلك تُقاسُ هنا
  // ثلاثُ طبقاتٍ أخرى مستقلّةٍ عن الطبقة ٣:
  //   الطبقة ٥: لا صلاحيةَ جدوليّةَ ولا تسلسليّةَ لـanon ولا authenticated (ومنها PUBLIC).
  //   الطبقة ٦: `TRUNCATE` يُرفَضُ فعلاً بـ42501 على كلِّ جدولٍ بدورَي anon وauthenticated.
  //   الطبقة ٧: لا منحَ افتراضيَّ لهما ولا لـPUBLIC من دورِ الهجراتِ على جداولِ public وتسلسلاتِها.
  // الدليلُ والجردُ: docs/evidence/security/F-RLS-4-anon-truncate-surface-20261216.md

  it("الطبقة ٥: لا صلاحيةَ لـanon ولا authenticated على أيِّ جدولٍ أو عرضٍ أو تسلسلٍ (F-RLS-4)", async () => {
    const rows = await sql<{ rel: string; role: string; privs: string[] }[]>`
      with rels as (
        select c.oid, c.relkind, format('%I.%I', n.nspname, c.relname) as rel
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
      ), roles(role) as (values ('anon'), ('authenticated'))
      select r.rel, roles.role,
        array_remove(
          case when r.relkind = 'S' then array[
            case when has_sequence_privilege(roles.role, r.oid, 'USAGE') then 'USAGE' end,
            case when has_sequence_privilege(roles.role, r.oid, 'SELECT') then 'SELECT' end,
            case when has_sequence_privilege(roles.role, r.oid, 'UPDATE') then 'UPDATE' end]
          else array[
            case when has_table_privilege(roles.role, r.oid, 'SELECT') then 'SELECT' end,
            case when has_table_privilege(roles.role, r.oid, 'INSERT') then 'INSERT' end,
            case when has_table_privilege(roles.role, r.oid, 'UPDATE') then 'UPDATE' end,
            case when has_table_privilege(roles.role, r.oid, 'DELETE') then 'DELETE' end,
            case when has_table_privilege(roles.role, r.oid, 'TRUNCATE') then 'TRUNCATE' end,
            case when has_table_privilege(roles.role, r.oid, 'REFERENCES') then 'REFERENCES' end,
            case when has_table_privilege(roles.role, r.oid, 'TRIGGER') then 'TRIGGER' end]
          end, null) as privs
      from rels r cross join roles
      order by 1, 2
    `;

    // جدولٌ واحدٌ على الأقلِّ شرطٌ لصحّةِ الاختبار: قائمةٌ فارغةٌ تُمرِّرُه زوراً.
    expect(rows.length).toBeGreaterThan(0);
    const granted = rows
      .filter((row) => row.privs.length > 0)
      .map((row) => `${row.role} ${row.rel}: ${row.privs.join(",")}`);
    expect(granted).toEqual([]);
  });

  it("الطبقة ٦: TRUNCATE يُرفَضُ فعلاً (42501) على كلِّ جدولٍ بدورَي anon وauthenticated (F-RLS-4)", async () => {
    // المحاولةُ حقيقيّةٌ لا استنتاجٌ من الكتالوج: كلُّ `truncate` في معاملةٍ فرعيّةٍ
    // داخلَ معاملةٍ تُلغى كلُّها، فلا يُمسُّ صفٌّ حتّى لو نجحَت محاولةٌ.
    // والنتيجةُ تخرجُ من كتلةِ `do` عبرَ إعدادٍ محلّيٍّ للمعاملة.
    const outcome = await sql
      .begin(async (tx) => {
        await tx.unsafe(`
          do $probe$
          declare
            t record; r text; tried int := 0; leaked text[] := '{}';
          begin
            for t in
              select format('%I.%I', n.nspname, c.relname) as rel
              from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind in ('r', 'p')
              order by 1
            loop
              foreach r in array array['anon', 'authenticated'] loop
                tried := tried + 1;
                begin
                  execute format('set local role %I', r);
                  execute 'truncate ' || t.rel;
                  leaked := leaked || (r || ' ' || t.rel || ': 00000');
                  raise exception using errcode = 'P0099';
                exception
                  when insufficient_privilege then null;
                  when sqlstate 'P0099' then null;
                  when others then
                    -- أيُّ خطأٍ غيرِ 42501 يعني أنَّ فحصَ الصلاحيةِ مرَّ (قيدٌ أجنبيٌّ
                    -- أو مُطلِقُ «إلحاقٍ فقط» يأتيانِ بعدَه) — فهو تسرُّبٌ أيضاً.
                    leaked := leaked || (r || ' ' || t.rel || ': ' || sqlstate);
                end;
                reset role;
              end loop;
            end loop;
            perform set_config('wasla.probe_tried', tried::text, true);
            perform set_config('wasla.probe_leaked', array_to_string(leaked, ' | '), true);
          end
          $probe$;
        `);
        const [row] = await tx<{ tried: string; leaked: string }[]>`
          select current_setting('wasla.probe_tried') as tried,
                 current_setting('wasla.probe_leaked') as leaked
        `;
        throw Object.assign(new Error("probe-rollback"), { probe: row });
      })
      .catch((error: { probe?: { tried: string; leaked: string } }) => {
        if (error.probe === undefined) throw error;
        return error.probe;
      });

    expect(Number(outcome.tried)).toBeGreaterThan(0);
    expect(outcome.leaked === "" ? [] : outcome.leaked.split(" | ")).toEqual([]);
  });

  it("الطبقة ٧: لا منحَ افتراضيَّ لـanon ولا authenticated ولا PUBLIC من دورِ الهجراتِ على جداولِ public وتسلسلاتِها (F-RLS-4)", async () => {
    // `pg_default_acl` لدورِ الهجراتِ (`current_user`: postgres في CI وفي Supabase).
    // ومنحُ `supabase_admin` الافتراضيُّ لا تملكُه هجرةٌ فلا يُقاسُ هنا — والطبقاتُ
    // ٣ و٥ و٦ هي ما يحمي منه. والدوالُّ تحرسُها الطبقة ٢ دالّةً دالّةً.
    const rows = await sql<{ objtype: string; grantee: string; privilege: string }[]>`
      select d.defaclobjtype::text as objtype,
             case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as grantee,
             a.privilege_type as privilege
      from pg_default_acl d
      cross join lateral aclexplode(d.defaclacl) a
      where d.defaclrole = current_user::regrole
        and d.defaclobjtype in ('r', 'S')
        and (d.defaclnamespace = 0 or d.defaclnamespace = 'public'::regnamespace)
        and (a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole))
      order by 1, 2, 3
    `;
    expect(rows.map((row) => `${row.objtype} ${row.grantee} ${row.privilege}`)).toEqual([]);
  });

  it("سياسات جداول المال قائمة ونافذة معاً — لا سياسة على جدول بلا RLS", async () => {
    const rows = await sql<{ tablename: string; rls: boolean; policies: number }[]>`
      select
        c.relname as tablename,
        c.relrowsecurity as rls,
        (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'r'
        and c.relname in ('payment_transactions', 'ledger_entries', 'webhook_events', 'db_backups')
      order by c.relname
    `;

    expect(rows.length).toBe(4);
    for (const row of rows) {
      expect({ table: row.tablename, rls: row.rls }).toEqual({ table: row.tablename, rls: true });
      expect({ table: row.tablename, hasPolicies: row.policies > 0 }).toEqual({
        table: row.tablename,
        hasPolicies: true,
      });
    }
  });
});
