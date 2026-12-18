# F-RLS-4 — سطحُ `TRUNCATE` لدورِ `anon`: قياسٌ على قاعدةٍ معزولةٍ لا محاكاةُ كتالوج

**التاريخ:** 2026-12-16
**البند:** `F-RLS-4` (توجيهُ المالكِ 2026-12-16 §7.3) · `WR-NONE` في خارطةِ التنفيذ
**الأصلُ المقيس:** `main` عندَ `a3daff7d` (435 هجرةً في `supabase/migrations`)
**المرتبة:** محلّيّ فقط (§5 من `AGENTS.md`). لا إنتاجَ، ولا قاعدةَ Supabase حيّة، ولا متصفّح.

---

## ١. الادّعاءُ المفحوص

> «تدقيقٌ سابقٌ لمحاكاةِ grants في Supabase سمحَ لـanon بـTRUNCATE على 97 جدولًا.»

والسؤالُ: هل تُنتِجُ سلسلةُ الهجراتِ اليومَ أيَّ صلاحيةٍ لـ`anon` أو `authenticated` على أيِّ جدول — ومنها `TRUNCATE` الذي **لا يحميه `RLS` أصلًا** لأنَّه صلاحيةُ جدولٍ لا صفّ؟

## ٢. البيئةُ (قاعدتانِ معزولتان)

| | `ci` | `supabase-faithful` |
|---|---|---|
| الخادم | PostgreSQL 17.12 (نسخةُ CI الكبرى: `postgis/postgis:17-3.5`) + PostGIS 3 | نفسُه |
| الأدوار | خطوةُ CI «أدوار Supabase التي تفترضها الهجرات» حرفيًّا (`anon`/`authenticated` `noinherit`، `service_role` `bypassrls`) | قالبُ Supabase `00000000000000-initial-schema.sql`: الأدوارُ نفسُها + `authenticator` عضوٌ فيها + `supabase_admin` |
| المنحُ الافتراضيّة | لا شيء | `alter default privileges … in schema public grant all on tables/functions/sequences to anon, authenticated, service_role` لـ`postgres` ولـ`supabase_admin`، و`grant usage on schema public to anon, authenticated` |
| التطبيق | `bun run scripts/migrate.ts` (435/435) | نفسُه (435/435) |

## ٣. النتيجة — الادّعاءُ **مدحوضٌ** على السلسلةِ الحاليّة

الجدولُ يقيسُ 124 جدولًا تطبيقيًّا (دونَ أقسامِ `driver_location_history_*` و`spatial_ref_sys`)، والمحاولةُ الحيّةُ تُنفَّذُ بـ`set local role` ثمَّ العبارةُ نفسُها في معاملةٍ فرعيّةٍ، والمعاملةُ كلُّها تُلغى.

| القياس | `ci` | `supabase-faithful` |
|---|---|---|
| `anon` — `TRUNCATE` / `TRUNCATE … CASCADE` / `DELETE` / `UPDATE` / `SELECT` مسموح | **0/124** لكلٍّ منها (كلُّها `42501`) | **0/124** لكلٍّ منها |
| `authenticated` — مثلُه | **0/124** | **0/124** |
| صلاحياتٌ جدوليّةٌ أو تسلسليّةٌ لـ`anon`/`authenticated` (`has_table_privilege`/`has_sequence_privilege`، وتشملُ `PUBLIC`) على 134 علاقةً (124 جدولًا + 3 عروض + 7 تسلسلات) | **0** | **0** |
| منحٌ لـ`PUBLIC` في ACL أيِّ علاقة | 0 | 0 |
| `USAGE` على `public` لـ`anon`/`authenticated` | لا | لا |
| `EXECUTE` لـ`anon`/`authenticated` على دوالِّ `public` غيرِ الامتداديّة (531) | 0 | 0 |
| دوالُّ `security definer` بلا `search_path` مُثبَّت | 0 من 444 | 0 من 444 |
| منحٌ افتراضيٌّ لـ`anon`/`authenticated`/`PUBLIC` من `postgres` في `public` | لا شيء | لا شيء (أزالَته `20260809000000` و`20260809001000`) |

**أين كانَ الانكشافُ تاريخيًّا:** طبّقْتُ الهجراتِ واحدةً واحدةً على `supabase-faithful` حتّى `20260810170000`. أقصى ما بلغَه `anon` قبلَ إغلاقِ السطحِ هو **6/20** جداولَ بـ`TRUNCATE` بعدَ `20260808180000_phase_3_agent_measurement.sql`، ثمَّ **0/20** بعدَ `20260809000000_phase_3_close_postgrest_surface.sql`، وسقطَت `USAGE` بعدَ `20260809001000`. فرقمُ 97 **لا تُنتِجُه السلسلة**. والقياسُ الذي يقتربُ منه هوَ إعادةُ منحِ قالبِ Supabase يدويًّا بعدَ السلسلة (الضابطُ م4 أدناه): عندَها ينجحُ `TRUNCATE` من `anon` على **101** جدولٍ نجاحًا تامًّا (`00000`)، ويتجاوزُ فحصَ الصلاحيةِ على **142** جدولًا. ولم أجدْ في المستودعِ أثرًا للمحاكاةِ الأصليّة (`rg "97"` في `docs/evidence/security` فارغ)، فلا أستطيعُ إعادةَ إنتاجِها بعينِها.

## ٤. ما يبقى ولا يغلقُه هذا الطلب (يُسجَّلُ بأسمائِه)

1. **الحمايةُ اليومَ طبقاتٌ لا طبقة:** غيابُ `USAGE` (الطبقة ٣) **وغيابُ** المنحِ الجدوليِّ (الطبقة ٥ الجديدة) كلٌّ منهما يكفي وحدَه لصدِّ `anon`. وقبلَ هذا الطلبِ لم يكنْ في الاختباراتِ ما يقيسُ الثانيةَ: منحٌ جدوليٌّ لـ`anon` كانَ يمرُّ أخضرَ ما بقيَت `USAGE` مسحوبةً (الضابطُ م1).
2. **`service_role` (قياسٌ منفصلٌ كما يشترطُ §7.3):** `TRUNCATE` على **142/142** جدولًا في `supabase-faithful` مقابلَ **21/142** في `ci`، لأنَّ CI لا يُحاكي منحَ Supabase الافتراضيَّ لـ`service_role`. ومنها `TRUNCATE … CASCADE` ناجحٌ على `audit_log` و`ledger_entries` و`commission_ledger` و`webhook_events`. والمُطلِقُ يرفضُ (`P0001`) على جدولَين فقط: `booking_rating_audit` و`provider_subscription_events`. وهذا لا يُبلَغُ عبرَ PostgREST (لا عمليّةَ `TRUNCATE` فيه، ولا دالّةَ في المخطّطِ تُنفِّذُ `truncate`). وتضييقُه يمسُّ نطاقَ `SEC-10` المحجوزَ للمالك (`ROADMAP.md`: «`SEC-10` خارجُ النطاقِ ولا يُدَّعى إغلاقُه»)، فلا يُغيَّرُ هنا. **قرارُ مالك.**
   - **تحديثٌ بعدَ دمجِ main `45d6e3e2` (SEC-10، #76) في هذا الفرع (2026-12-18):** بإقلاعِ CI حرفيًّا على PostgreSQL 18.7 محلّيًّا وبالهجراتِ كلِّها (439)، صارَ `service_role` بلا `TRUNCATE` على **0/146** جدولًا في `public` (`has_table_privilege`)، لأنَّ هجرةَ `20261228100000_sec_10_runtime_role_least_privilege.sql` تسحبُه. **لم يُعَدْ قياسُ** إقلاعِ `supabase-faithful` بعدَ SEC-10 (UNVERIFIED). وطبقاتُ هذا الطلبِ (٥–٧) تخصُّ `anon`/`authenticated` ولم تتغيّر، و`database-privilege-surface` 9/9 و`runtime-role-least-privilege` 9/9 ناجحةٌ على القاعدةِ نفسِها.
3. **منحُ `supabase_admin` الافتراضيّ:** يبقى في `supabase-faithful` `ALL` لـ`anon`/`authenticated` على كلِّ جدولٍ يُنشئُه `supabase_admin` في `public` (مثلًا امتدادٌ يُفعَّلُ من لوحةِ Supabase). ولا تملكُ هجرةٌ تعملُ بدورِ `postgres` تعديلَه. ويحمي منه اليومَ غيابُ `USAGE` وحدَه، والطبقتانِ ٥ و٦ تكشفانِه عندَ ظهورِه.
4. **دوالٌّ جديدةٌ تولدُ مفتوحةً لـ`PUBLIC`:** الافتراضيُّ المدمجُ في PostgreSQL يمنحُ `EXECUTE` لـ`PUBLIC`. و`alter default privileges in schema public revoke … from public` لا يُلغيه لأنَّه يُطبَّقُ على المستوى العامِّ لا مستوى المخطّط. والحارسُ القائمُ هوَ الطبقةُ ٢، دالّةً دالّة.
5. **249 دالّةَ `security definer` مسارُها `search_path=public` بلا `pg_temp` في آخرِه:** فيُبحَثُ في `pg_temp` أوّلًا عن العلاقات. ولا يُبلَغُ ذلكَ من `anon`/`authenticated`، إذ لا `EXECUTE` لهما. أولويّتُه P3.
6. **عرضانِ بلا `security_invoker`:** `v_latest_backup` و`provider_subscriptions_legacy_driver`. لا منحَ عليهما لـ`anon`/`authenticated`.

## ٥. الإصلاحُ: حراسةٌ، لا هجرة

لا انكشافَ لـ`anon`/`authenticated` يستدعي `revoke`، وهجرةٌ تسحبُ ما لم يُمنَحْ لا تُغيِّرُ شيئًا، فلا هجرةَ في هذا الطلب. والمُضافُ ثلاثُ حالاتٍ في `tests/integration/database-privilege-surface.test.ts` تعملُ في وظيفةِ «تكامل على PostgreSQL حقيقي»:

- **الطبقة ٥:** لا صلاحيةَ جدوليّةَ ولا تسلسليّةَ لـ`anon` ولا `authenticated` على أيِّ علاقةٍ في `public`. وتشملُ `TRUNCATE` و`TRIGGER` و`REFERENCES`، والمنحُ لـ`PUBLIC` محسوبٌ فيها.
- **الطبقة ٦:** محاولةُ `TRUNCATE` حقيقيّةٌ بالدورَين على كلِّ جدولٍ في `public`، ويجبُ أن تُرفَضَ بـ`42501` وحدَه. وأيُّ رمزٍ آخرَ (`00000` أو `0A000` قيدٌ أجنبيٌّ أو `P0001` مُطلِق) يعني أنَّ فحصَ الصلاحيةِ مرَّ، فيُعَدُّ تسرُّبًا.
- **الطبقة ٧:** لا منحَ افتراضيَّ لـ`anon`/`authenticated`/`PUBLIC` من دورِ الهجراتِ على جداولِ `public` وتسلسلاتِها.

## ٦. الضوابطُ السلبيّة (قبل/بعد)

كلُّ ضابطٍ على نسخةٍ من قاعدةِ `ci` المُهاجَرة (`create database … template`)، ثمَّ `bun test tests/integration/database-privilege-surface.test.ts`:

| الضابط | المزروع | النتيجة |
|---|---|---|
| — | لا شيء | **9/9 ناجحة** (`ci` و`supabase-faithful`) |
| م1 | `grant all on table public.orders to anon` | الطبقة ٥ تسقط: `anon public.orders: SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER`؛ و**الطبقاتُ القائمةُ قبلَه كلُّها خضراء** (8/9) |
| م2 | `grant usage on schema public to anon; grant truncate on table public.audit_log, public.orders to anon` | الطبقات ٣ و٥ و٦ تسقط؛ الطبقةُ ٦: `anon public.audit_log: 0A000` · `anon public.orders: 0A000` (6/9) |
| م3 | `alter default privileges in schema public grant truncate on tables to anon` | الطبقة ٧ تسقط: `r anon TRUNCATE` (8/9) |
| م4 | ملفُّ هجرةٍ مؤقّتٌ `20261224100001_…` يُعيدُ قالبَ Supabase (`grant usage …; grant all on all tables … to anon, authenticated`) مُطبَّقٌ بـ`scripts/migrate.ts` على قاعدةٍ جديدة (436) | 6/9، والطبقةُ ٦ تُسمّي **142** جدولًا لـ`anon`: 101 `00000` · 39 `0A000` · 2 `P0001` |

وأُزيلَ كلُّ ضابطٍ بعدَ قياسِه، فلا ملفَّ هجرةٍ مُضافًا في الطلب.

## ٧. الطوابعُ المؤرَّخةُ في المستقبل (`DB-MIG-1`)

في `supabase/migrations` **9** ملفّاتِ SQL طوابعُها بعدَ 2026-12-16، من `20261220120000_wr_96_real_resource_bookings.sql` إلى `20261224100000_wr_91_provider_subscriptions.sql`. والسجلُّ عدَّها 10 لأنَّه احتسبَ `README.md`. وهذا **مقصودٌ لا عطب**: منذُ `WR-81` صارَت الطوابعُ أرقامًا تسلسليّةً، و`scripts/check-migration-order.ts` يرفضُ أيَّ ملفٍّ مُضافٍ لا يتجاوزُ أكبرَ طابعٍ في الأصل. والخطرُ الباقي سباقُ دمج: طلبانِ فُرِّعا من أصلٍ واحدٍ يتجاوزُ كلٌّ منهما أكبرَ طابعٍ فيه، فإن دُمِجَ صاحبُ الطابعِ الأكبرِ أوّلًا وطُبِّقَ في الإنتاجِ ثمَّ دُمِجَ الآخرُ، تخطّاه `migrate.ts --from <الأكبر>` صامتًا. فحصُ الترتيبِ يقرأُ أصلَ الطلبِ وقتَ تشغيلِه، فلا يمسكُ هذا السباقَ ما لم يُفرَضْ تحديثُ الفرعِ قبلَ الدمج. والعلاجُ ضبطُ إعداداتِ المستودع، وهذا خارجُ صلاحيةِ المنفِّذ.

## ٨. ما لم يُقَس

- قاعدةُ الإنتاجِ وأيُّ مشروعِ Supabase حيٍّ: لم يُمَسّا، والمنحُ الفعليّةُ فيهما **غيرُ مقيسة**.
- `supabase-faithful` تقريبٌ لقالبِ Supabase المنشور (أدوارُه ومنحُه الافتراضيّةُ و`authenticator`)، لا نسخةٌ من صورةِ Supabase. وفيه `postgres` دورٌ خارقٌ، وهوَ في Supabase المستضافِ ليسَ كذلك.
- `MAINTAIN` (PostgreSQL 17) قيسَ في الجرد، لا في الاختبار، لتبقى الحالةُ صالحةً على نسخٍ أقدم.
