# سجلُّ المعرّفاتِ الموروثة — Legacy identifiers register

> **الاسمُ الحاليّ:** **WASLA Move Pro** (المستودع `uxxxug/wasla-move-pro`). **«Ceezr» اسمٌ سابق** (formerly Ceezr)،
> ولا يُستعمَلُ اسمًا حاليًّا في وثيقةٍ أو واجهةٍ أو نصِّ ترجمة. المرجعُ: [`DEC-26`](../decisions/DEC-26-20261212-master-completion-directive.md)، البابُ 1 «الاسم» · البند `WR-86`.
>
> هذا السجلُّ يحصرُ كلَّ معرّفٍ تقنيٍّ ما زالَ يحملُ الاسمَ السابقَ ولا يُغيَّرُ بلا هجرةٍ أو تنسيقٍ خارجيّ، ولماذا، وما شرطُ
> تغييرِه. المعرّفُ الذي لا يقعُ هنا ويحملُ الاسمَ السابقَ في نصٍّ يوحي بأنّه الاسمُ الحاليّ **عيبٌ يُصلَح**.

## 1. مستودعاتُ GitHub — تنبيهٌ لا يُتجاهَل

| المعرّف | ماذا يعني اليوم | الحكم |
|---|---|---|
| `uxxxug/ceezr` (روابطُ PR وActions و`gh --repo`) | **يُحالُ اليومَ إلى المستودعِ القديمِ `uxxxug/waslah-move`** (المشروعُ القديم، قراءةٌ فقط بأمرِ المالك) — قيسَ بـ`gh repo view uxxxug/ceezr` في 2026-12-12 (والمستودعُ **غيرُ مؤرشَفٍ على GitHub** `isArchived=false`؛ فـ«قراءةٌ فقط» أمرُ المالك لا قفلٌ تقنيّ، وأرشفتُه على GitHub إجراءُ مالك). فأرقامُ PR حتّى #8xx وتشغيلاتُ Actions المذكورةُ في الأدلّةِ والـADR **تعيشُ هناك** وليست في هذا المستودع | **الروابطُ التاريخيّةُ صحيحةٌ تاريخيًّا** وتبقى كما هي (`ح-2`: الدليلُ لا يُعدَّل). **وكلُّ أمرٍ تشغيليٍّ حاليّ** (`gh pr list`، `git clone` للنشرِ أو الاستعادة) يجبُ أن يشيرَ إلى `uxxxug/wasla-move-pro` — صُحِّحَ في `AGENTS.md` و`docs/trust-network/README.md` و`deploy/casaos/OFFSITE-BACKUP.md` في `WR-86` |
| **تاريخُ الالتزامات** | `uxxxug/wasla-move-pro` بدأَ لقطةً **بلا تاريخٍ سابقٍ** من `waslah-move@0b0bc807` (أوّلُ التزامٍ `b33012e`، 2026-12-05). فكلُّ SHA قبلَها (منها وسومُ صورِ الإنتاجِ المنشورة مثلَ `78841453` و`554cb670`، وأساسُ وسيطِ Redis `099c1076`) **لا يوجدُ إلّا في الأرشيف** | الاستعادةُ والتراجعُ لوسمٍ أقدمَ من اللقطةِ يستنسخانِ من `uxxxug/waslah-move` قراءةً؛ ويُكتَبُ ذلك في `deploy/casaos/OFFSITE-BACKUP.md`. وأوّلُ نشرٍ من هذا المستودعِ يُنهي الاعتمادَ على الأرشيفِ للنشرِ الجاري (لا للتاريخ) |
| `noor-seez/ceezr` | اسمٌ أقدمُ للمستودعِ نفسِه في الأدلّةِ القديمة | تاريخيّ؛ يبقى |
| `uxxxug/ceezr-backups` | **مستودعٌ حقيقيٌّ قائمٌ بهذا الاسم** (خاصّ) يشغّلُ النسخَ الليليَّ المشفَّر وأسرارُه فيه | معرّفٌ تقنيٌّ حيّ. إعادةُ تسميتِه تمسُّ أسرارَ Actions والجداولَ وروابطَ الاستعادة؛ **لا يُعادُ تسميتُه إلّا بقرارِ المالكِ** وبخطّةٍ تُحدِّثُ `docs/runbook.md` و`deploy/casaos/OFFSITE-BACKUP.md` معًا |
| `ceezr.onrender.com` | خدمةُ Render قديمة | تاريخيّ؛ Render خارجَ الاستعمال (الإنتاجُ على CasaOS) |

## 2. معرّفاتٌ في الشيفرةِ والقاعدة

| المعرّف | أين | لماذا لا يُغيَّرُ الآن | شرطُ التغيير |
|---|---|---|---|
| `application_name` = `ceezr:gatewayRequest` · `ceezr:gatewayDispatch` · `ceezr:adminRequest` · `ceezr:workerJobs` · `ceezr:workerLocks` | `apps/gateway/src/container.ts` · `apps/admin/src/container.ts` · `apps/workers/src/container.ts` | تمييزُ خلفيّاتِ PostgreSQL في `pg_stat_activity`؛ أداةُ تعافي PG تقتلُ `application_name like 'ceezr:%'` وحدَها (`tests/unit/pg-recovery-contract.test.ts`)، وأدواتُ القياسِ وميزانيّةُ الموارد (`tests/integration/resource-usage-budget.test.ts`) ولوحاتُ المراقبةِ على الخادمِ تقرأُ البادئة | تغييرٌ ذرّيٌّ واحدٌ للبادئةِ في الشيفرةِ والاختباراتِ وأداةِ التعافي ولوحاتِ المراقبة، ونشرٌ للخدماتِ الثلاث معًا؛ ولا يُقبَلُ نصفُ تغيير (أداةٌ تقتلُ ما لا يوجد) |
| `Symbol("ceezr.requestEventAt")` | `apps/gateway/src/realtime/http-bridge.ts` | وصفُ رمزٍ داخليٍّ لا يُرى | يُغيَّرُ متى لُمِسَ الملفّ؛ بلا أثرٍ خارجيّ |
| تعليقُ `CEEZR D7` | `patches/postgres@3.4.9.patch` | الرُّقعةُ مُثبَّتةٌ ببصمتِها في `bun.lock`؛ تعديلُ نصِّها يُغيِّرُ البصمة | مع ترقيةِ `postgres` التالية |
| نصٌّ تاريخيٌّ في تعليقِ هجرة `20261129120000_wr_60_wasla_identities.sql` ووصفِ `scripts/lib/wasla-boundary-registry.ts` | `supabase/migrations/` · `scripts/lib/` | الهجرةُ المطبَّقةُ لا تُعدَّل (`check-migration-safety`)؛ والسجلُّ يقابلُ نصًّا في Core | لا يُغيَّرُ نصُّ الهجرة؛ ويُقرأُ «ceezr» فيه بمعنى «المستودع، الاسمُ السابق» |
| `ceezrseat.slice` · `/home/user/workspace/ceezr` · `/srv/ceezr-cap-20261016/` | `.github/workflows/load01-*.yml` · `deploy/capacity-run/**` | مساراتُ مقعدِ قياسِ السعةِ على مشغّلٍ ذاتيٍّ ومجلّداتُ أسرارِه؛ سيرُ العملِ يُشغَّلُ يدويًّا لإعادةِ تجربةٍ مسجّلة، وتغييرُ المسارِ يكسرُ إعادةَ إنتاجِها | تُغيَّرُ معَ إعادةِ تجهيزِ المقعد؛ وما دامَ لم يُجهَّز تبقى |
| `ceezrsbx2` | `docs/work-packets/cap-20261016-continuation.json` · `docs/roadmap/capacity/` | اسمُ بيئةِ اختبارٍ معزولةٍ تاريخيّة | تاريخيّ |
| `waslah` (اسمُ الحزمةِ في `package.json`) · `waslah-miniapp` · `waslah-gateway` | `package.json` · `render.yaml` · `deploy/` | اسمُ «وَصْلة» السابقُ في الكتابةِ اللاتينيّة، لا «Ceezr»؛ مساحةُ عملٍ وأسماءُ خدمات | ليسَ اسمًا سابقًا للمنتجِ بل كتابةٌ لاتينيّةٌ لاسمِ WASLA؛ يبقى ما لم يُقرَّرْ توحيدُه |

## 3. الوثائقُ التاريخيّة

- `docs/evidence/**` (≈24,700 ذكرًا في ≈1,490 ملفًّا) و`deploy/capacity-run/**` و`docs/archive/**` و`docs/audits/**`
  و`docs/trust-network/history/**`: **أدلّةٌ وسجلّاتٌ تاريخيّة** تُحفَظُ ولا تُعدَّل (`ح-2`، `docs/evidence/README.md`).
  كلُّ «ceezr» فيها يعني «هذا المستودع باسمِه السابق» أو «المستودعُ القديمُ الآن `waslah-move`».
- `docs/roadmap/execution/ORDER-20261012.md`: نصُّ أمرِ المالكِ منقولٌ كما هو ولا يُعدَّل (`DEC-25`).
- `ROADMAP.md` و`docs/SYSTEM_STATE.md` و`docs/ROADMAP-MASTER.md`: سجلّاتٌ تراكميّة؛ المُدخَلاتُ القديمةُ تبقى، والجديدةُ تستعملُ
  الاسمَ الحاليّ.
- العناوينُ التي كانت توحي بأنّ «Ceezr» اسمٌ حاليٌّ صُحِّحَت بوسمِ «الاسمُ السابق» في `WR-86`: `CONTRIBUTING.md`،
  `docs/roadmap/execution/STATUS.md`، `docs/product/monthly-driver/spec-part-1.md`، `README.md`، `AGENTS.md`.

## 4. كيفَ يُفحَصُ هذا السجلّ

```bash
rg -i -n ceezr -g '!docs/evidence/**' -g '!deploy/capacity-run/**' -g '!docs/archive/**'
```

كلُّ نتيجةٍ يجبُ أن تكونَ (أ) معرّفًا في §1–§2، أو (ب) وثيقةً تاريخيّةً في §3، أو (ج) ذكرًا موسومًا «الاسمُ السابق / formerly».
