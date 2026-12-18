-- migration-phase: expand
-- ============================================================================
-- الغرض: SEC-10 (شطرُ الملكيّة) — فصلُ دورِ التشغيلِ عن دورِ الهجراتِ/المالك.
--
-- ## المشكلةُ المقيسة (قاعدةٌ نظيفةٌ، PostgreSQL 17.12 و18.7، 435 هجرةً)
--   • الخدمةُ تتّصلُ بـ`postgres` — **مالكِ** كلِّ جداولِ `public` (142) وتسلسلاتِها
--     ودوالِّها (`docs/evidence/security/SEC-10-20260917.md` §٦). والمالكُ يملكُ
--     `TRUNCATE` و`DROP` و`ALTER TABLE … DISABLE TRIGGER` على `ledger_entries`
--     و`audit_log` وغيرِهما بالملكيّةِ لا بمنحٍ يُسحَب.
--   • `service_role` يحملُ `TRUNCATE` و`TRIGGER` و`REFERENCES` على 21 جدولًا من
--     `grant all on all tables … to postgres, service_role`
--     (`20260809001000_phase_3_close_postgrest_surface_fix.sql` السطر 47) ومنحٍ لاحقة.
--
-- ## ما تفعلُه هذه الهجرة
--   ١) دورُ تشغيلٍ جديدٌ `wasla_move_runtime`: `NOLOGIN` هنا (الدخولُ وكلمةُ السرِّ
--      إجراءُ مالكٍ خارجَ المستودع)، `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`،
--      ولا يملكُ كائنًا واحدًا.
--      و`BYPASSRLS` **عن قصدٍ ومساواةً بالحالِ القائم**: 47 جدولًا عليها `RLS` بلا
--      سياسة، فدورٌ بلا `BYPASSRLS` يقرأُ صفرَ صفٍّ ويوقِفُ الخدمة. وتضييقُ `RLS`
--      شطرُ `SEC-10` الآخرُ ويبقى محجوزًا (`ADR 0006` · `ADR 0140`)؛ وهذه الهجرةُ لا
--      تُضيِّقُه ولا توسِّعُه.
--   ٢) منحُ DML وحدَه: `select, insert, update, delete` على الجداول، و`usage, select`
--      على التسلسلات، و`execute` على الدوال، و`usage` على `public` — والمنحُ
--      الافتراضيُّ نفسُه لما يُنشئُه `postgres` لاحقًا.
--   ٣) سحبُ `TRUNCATE` و`TRIGGER` و`REFERENCES` عن دورِ التشغيلِ وعن `service_role`
--      على كلِّ جداولِ `public`، ومن المنحِ الافتراضيِّ لـ`postgres`.
--   ٤) سحبُ `CREATE` على المخطّطِ `public` وعلى القاعدة، و`TEMPORARY` عن `PUBLIC`
--      (لا جدولَ مؤقّتًا في الشيفرةِ ولا في الهجرات — مقيسٌ بالبحث)؛ فلا DDL لدورِ التشغيل.
--
-- ## ما لا تفعلُه (حدودٌ مُعلَنة)
--   • لا تُغيِّرُ `DATABASE_URL` ولا تمنحُ دخولًا: الخدمةُ تبقى على `postgres` حتى
--     يُنفِّذَ المالكُ خطّةَ `deploy/casaos/DB-ROLES-ROLLOUT.md`.
--   • لا تمسُّ ملكيّةَ الدوال ولا `security definer`: الدوالُّ المالكةُ لـDDL المقصودِ
--     (`ensure_driver_location_partitions` · `location_archive_drop_day`) تبقى بابَه
--     الوحيدَ الضيّق.
--   • لا تسحبُ `UPDATE`/`DELETE` عن `ledger_entries`/`audit_log`: المحوُ بالتتالي
--     (`ledger_entries_driver_id_fkey … on delete cascade`) مسارُ إنفاذٍ قائم، وجعلُهما
--     للإلحاقِ فقط قرارُ مالك.
--   • تُعادُ في كلِّ تشغيلٍ بلا أثرٍ زائد (`create role` محروسٌ بـ`if not exists`،
--     و`grant`/`revoke` مسترجعان) ولا تمسُّ `LOGIN` ولا كلمةَ السرِّ إن ضبطَهما المالك.
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'wasla_move_runtime') then
    create role wasla_move_runtime
      nologin nosuperuser nocreatedb nocreaterole noreplication noinherit bypassrls;
  end if;
end
$$;

-- الصفاتُ تُفرَضُ في كلِّ تشغيلٍ (لا `login` ولا `password`: إجراءُ مالك).
alter role wasla_move_runtime nosuperuser nocreatedb nocreaterole noreplication noinherit bypassrls;

-- ٢) DML وحدَه.
grant usage on schema public to wasla_move_runtime;
grant select, insert, update, delete on all tables in schema public to wasla_move_runtime;
grant usage, select on all sequences in schema public to wasla_move_runtime;
grant execute on all functions in schema public to wasla_move_runtime;

alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to wasla_move_runtime;
alter default privileges for role postgres in schema public
  grant usage, select on sequences to wasla_move_runtime;
alter default privileges for role postgres in schema public
  grant execute on functions to wasla_move_runtime;

-- ٣) لا `TRUNCATE` ولا `TRIGGER` ولا `REFERENCES` لدورِ تشغيل.
revoke truncate, trigger, references on all tables in schema public
  from wasla_move_runtime, service_role, public;
alter default privileges for role postgres in schema public
  revoke truncate, trigger, references on tables from wasla_move_runtime, service_role, public;

-- ٤) لا DDL: لا `CREATE` على المخطّطِ ولا على القاعدة، ولا جداولَ مؤقّتة.
revoke create on schema public from wasla_move_runtime, service_role, public;

do $$
begin
  execute format(
    'revoke create, temporary on database %I from wasla_move_runtime, service_role, public',
    current_database()
  );
  execute format('grant connect on database %I to wasla_move_runtime', current_database());
end
$$;
