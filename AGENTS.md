# نقطةُ الدخول — لكلِّ مبرمجٍ أو وكيلٍ يستلمُ المستودع

اقرأْ هذا الملفَّ أوّلًا، ثمَّ تحقّقْ من الحالةِ بنفسِك (§4) قبلَ أيِّ إجراء.

> **خارطةُ التنفيذِ الحاكمة (`DEC-25`، 2026-10-12) — إلزاميّةٌ قبلَ أيِّ عمل:** اقرأْ [`docs/roadmap/execution/ORDER-20261012.md`](docs/roadmap/execution/ORDER-20261012.md) وجدولَ حالتِها [`docs/roadmap/execution/STATUS.md`](docs/roadmap/execution/STATUS.md)، وراجعْ حالةَ البنودِ وأدلّتَها قبلَ اختيارِ المهمّةِ التالية. نفِّذْ وفقَها ووفقَ القراراتِ المعتمَدة لا وفقَ افتراضِك، وحدِّثْ صفَّ البندِ **في طلبِ الدمجِ نفسِه** الذي ينفّذُه، ولا تُعلِنْ بندًا منجزًا بلا دليل. ويُسقِطُ CI (`Execution roadmap`) كلَّ تغييرٍ تنفيذيٍّ لا يُعلِنُ بندَه ولا يُحدِّثُ صفَّه. التفاصيل: [`docs/roadmap/execution/README.md`](docs/roadmap/execution/README.md) و[`CONTRIBUTING.md`](CONTRIBUTING.md). هذا الملفُّ **دليلٌ إلى المصادر**: لا يحلُّ محلَّها، ولا يُسجَّلُ فيه تقدُّمُ عمل.

## 1. المشروعُ باختصار

**«وَصْلة (WASLA)»**: منصّةُ مشاويرَ وتوصيلٍ واجهتُها Mini App، والبوتاتُ قناةُ دخولٍ وإشعاراتٍ فقط لا واجهةَ أعمال (ADR 0286، تنفيذيٌّ 2026-10-16؛ وكانت «طبقةً رقيقة» في ADR 0213). ومدنُ الإطلاقِ في `README.md`. وهي **قبلَ الإطلاقِ التجاريّ**، ومنفصلةٌ عن `wasla-core` و`wasla-market` بتعليمةِ المالك `O-7` (والمستودعاتُ الثلاثةُ تبقى منفصلةً، والتوحيدُ عبرَ Core والعقودِ والأحداث بتعليمةِ المالك `O-8`، [ADR 0339](docs/adr/0339-integration-through-core-separate-repositories.md)) (`README.md`).

| المكوّن | المسار | ملاحظة |
|---|---|---|
| البوّابة (HTTP + webhooks + Socket.IO + `/admin`) | `apps/gateway` | **منصّةُ التشغيلِ المستهدفة: خادمُ CasaOS** (`deploy/casaos/`، ADR 0292/0293/0295): نسختانِ خلفَ HAProxy، والعاملُ داخلَ `gateway-1`، والنطاقُ `waslareev.dpdns.org` (`app`/`api` ← `:8443`، `admin` ← `:8444`). ملفّاتُ Render مُتقاعِدةٌ في `deploy/legacy/render/` (لا `render.yaml` في الجذر، ولا تُستعمَلُ للنشر) |
| الـMini App | `apps/miniapp` | Vite + Preact (`preact/compat`، ADR 0258). موقعٌ ساكنٌ `waslah-miniapp` |
| العاملُ ولوحتا الإدارة | `apps/workers` · `apps/admin` · `apps/admin-dashboard` | |
| المنطق | `packages/{domain,application,infrastructure,shared,maps,tracking,agent-core}` | |
| القاعدة | `supabase/migrations` | Supabase، `ap-southeast-2` |
| الاختبارات | `tests/{unit,integration,e2e,real-redis,…}` + ملفّاتُ `*.test.ts` بجوارِ الكود | |
| المؤجَّل عمدًا | `deferred/` | ليسَ كودًا مهجورًا: `deferred/core-integration/README.md` |

## 2. مصادرُ الحقيقة — مرجعٌ واحدٌ لكلِّ سؤال

| السؤال | المرجعُ المعتمَد | ملاحظة |
|---|---|---|
| هل الإنتاجُ جاهز؟ وما المحجوبُ ولماذا؟ | `docs/governance/PRODUCTION_READINESS_GATE.md` | **الحالاتُ تتغيّرُ هنا وحدَه، وبدليلٍ يستوفي شرطَ البند** |
| أسئلةٌ تنتظرُ قرارَ المالك | `docs/governance/OWNER-QUESTIONS-20261009.md` | |
| ما الحالةُ الراهنةُ لكلِّ بندٍ هندسيّ، وسجلُّ ما نُفِّذ | `docs/SYSTEM_STATE.md` | سجلٌّ تراكميّ: الأحدثُ قربَ الأعلى |
| **قاعدةُ التوثيقِ في الدفعةِ نفسِها** (ما الوثيقةُ الواجبُ تحديثُها لكلِّ نوعِ تغيير) | `tools/doc-gate/README.md` · `tools/doc-gate/policy.json` · [`wasla-core/docs/governance/DOCUMENTATION_RULE.md`](https://github.com/uxxxug/wasla-core/blob/main/docs/governance/DOCUMENTATION_RULE.md) | **Core ADR 0023: الحالةُ `doc-gate` تُسقِطُ كلَّ طلبٍ لا يحدّثُ وثيقةَ تصنيفِه تحديثاً حقيقياً؛ الاستثناءُ الطارئُ في `docs/governance/DOC_GATE_OVERRIDES.md`** |
| **خارطةُ التنفيذِ الحاكمة وحالةُ بنودِها** | `docs/roadmap/execution/ORDER-20261012.md` · `docs/roadmap/execution/STATUS.md` | **`DEC-25`: ملزمةٌ لكلِّ عمل؛ الحالةُ تتغيّرُ في PR التنفيذِ نفسِه ويفرضُها `check-execution-roadmap.ts` (ADR 0262)** |
| خارطةُ البنودِ السابقةِ ومعاييرُ قبولِها | `docs/ROADMAP-MASTER.md` · `docs/ROADMAP-PRODUCT-DEBT.md` (زيادةٌ لها) | سارية؛ وعندَ التداخلِ يحكمُ أمرُ المالكِ الأحدث (`DEC-25`) |
| سجلُّ التنفيذِ المرتبطُ بالتغييرات | `ROADMAP.md` | يفرضُه `check-roadmap.mjs` على كلِّ تغييرٍ في الكود |
| لماذا اتُّخذَ قرارٌ معماريّ | `docs/adr/NNNN-*.md` | الترقيمُ يفرضُه `check-adr-numbering.ts` |
| قراراتُ المالكِ التجاريّةُ والتشغيليّة | `docs/decisions/DEC-*.md` | |
| شبكةُ ثقةِ وصلة: الرؤيةُ والمعماريّةُ وتسليمُ 1A–1B ومخطّطُ PR 2 | `docs/trust-network/README.md` | مرجعٌ لا دليلُ تنفيذ: الحالةُ من خارطةِ التنفيذِ والكود. ودليلُ الوصولِ والأسرارِ يبقى خارجَ Git |
| أدلّةُ التحقّق | `docs/evidence/**` (الإنتاج: `docs/evidence/production/`) | يُحفَظُ ولا يُحذَف |
| مُلزِماتُ العمل | `docs/MASTER_DIRECTIVE.md` · `docs/UI_UX_CANONICAL_DIRECTIVE.md` | |
| واجهاتُ API | `docs/api.md`، والكودُ هو الحكَم: `apps/gateway/src/routes/` | |
| التشغيلُ والحوادثُ والتراجع | `docs/runbook.md` · `docs/rollback.md` · `docs/render-deployment-vars.md` | |
| بيئةُ التطويرِ المحلّيّة | `docs/runtime-prerequisites.md` | |
| حزمةُ كلِّ تغيير (الملفّاتُ والوثائقُ المتأثّرة) | `docs/work-packets/*.json` | يفرضُها `check-state-sync.ts` |
| تدقيقاتٌ مؤرَّخة | `docs/audits/` | دليلٌ تدقيقيٌّ يُحفَظ، لا قائمةُ مهامّ. وحالةُ ما وجدَته في `ROADMAP-MASTER`، و`docs/technical-debt/20260917-audit-debt-registry.md`، و`ROADMAP-PRODUCT-DEBT` |
| طبقةُ الوكيل (`AGENT_CORE_*`) | `docs/agent-core-activation.md` | متغيّراتُها وتفعيلُها وتراجعُها. وقسمُ «أين نحن الآن» فيها تاريخيّ: انظر ملاحظةَ 2026-10-11 في رأسِها |
| ما هو تاريخيٌّ فقط | `docs/archive/` | **ليسَ مرجعًا للحالةِ الراهنة** |

## 3. القيودُ النافذة

- **`PRD-010` — تجميدُ الميزاتِ الجديدة:** نافذ. واستثناءاه المعتمَدان: إحلالُ مكتبةِ العرض (Preact، ADR 0258)، و**بنودُ خارطةِ التنفيذ** (`DEC-25`) لا سواها. وإصلاحُ الأعطالِ ليسَ ميزة.
- **الدمجُ والنشرُ بموافقةٍ صريحةٍ من المالك:**
  - `DEC-25` موافقةٌ صريحةٌ على دمجِ PR ينفّذُ بندًا من خارطةِ التنفيذِ ونشرِ ما يمسُّه، **بشرطِ CI أخضر**. وما سوى ذلك (قرارٌ تجاريٌّ جديد، كتابةٌ مدمّرةٌ على الإنتاج، فتحُ رفعِ الوثائق) يُرفَعُ إلى المالك.
  - `main` غيرُ محميٍّ تقنيًّا، والقيدُ إجرائيٌّ لا تقنيّ.
  - و`autoDeploy: false` للخدمتَين، فالنشرُ يدويٌّ دائمًا.
- **لا تغييرَ لبياناتِ الإنتاجِ بغرضِ الاختبار:** ولا عرضَ لأسرار، ولا وضعَ لـ`initData` أو رموزِ جلسةٍ حقيقيّةٍ في المستودعِ أو السجلّات.
- **حالاتُ البنود:**
  - لا يُرفَعُ بندٌ إلى `Verified` إلّا بدليلٍ يستوفي شرطَه.
  - نجاحُ CI أو النشرِ ليسَ تحقّقًا من عميلِ تيليجرامَ حقيقيّ.
  - ولا يُختلَقُ نتيجةُ جهازٍ لم يُختبَر.

## 4. كيفَ تبدأ — تحقّقْ ولا تفترض

```bash
# حالةُ GitHub: رأسُ main، والطلباتُ المفتوحة، والفروع
git fetch --prune origin && git log --oneline -1 origin/main
gh pr list --repo uxxxug/wasla-move-pro --state open   # ‏uxxxug/ceezr يُحالُ اليومَ إلى الأرشيفِ waslah-move
git branch -r

# الإنتاج (قراءةٌ عامّة لا تغيّرُ شيئًا)
curl -s https://api.waslareev.dpdns.org/ready     # المتوقَّع: "status":"ready" (CasaOS)
# ما الـcommitُ المنشور؟ من الخادم: TAG في /opt/wasla/.env وصورةُ wasla/gateway:<TAG>، لا من الوثائق.
# (لقطةُ 2026-10-13 أدناه تاريخيّةٌ من عهدِ Render، وخدمةُ Render موقوفةٌ ولا تُستعمَل.)

# الفحوصُ المحلّيّةُ نفسُها التي يشغّلُها CI
bun install
bun run ci          # lint + typecheck + build + الحواجز + الاختبارات
```

ثمَّ اقرأْ ما يمسُّ مهمّتَك فقط من §2. وإن وجدْتَ تعارضًا بينَ وثيقةٍ والكود، **فالكودُ والدليلُ الحيُّ يحكمان**، وصحِّحِ الوثيقةَ في التغييرِ نفسِه.

### لقطةٌ موثَّقة — 2026-10-13 مساءً (أعِدْ حسابَها بالأوامرِ أعلاه، فقد تتقادم)

| | القيمة | كيفَ تُحقِّقُها |
|---|---|---|
| `main` | `df81182e` (#552) | `git log -1 origin/main` |
| الإنتاج — gateway | **موقوفةٌ من Render منذ 12:24:59Z** (`suspenders: billing`، تجاوزُ حصّةِ البياناتِ المجانيّة، `OPS-EGRESS-01`). آخرُ نسخةٍ عملت: `099c1076` (#548) — `dep-db6qtc59fdbs73e0nam0`؛ رفعُ وثائقِ السائقِ موقوفٌ حتّى `DRIVER_DOCUMENT_UPLOADS=enabled`، والفرقُ حتّى `e4ff68d8` لا يمسُّ الخادم | Render deploys + سجلُّ الإقلاع `driver_documents.uploads_paused` |
| الإنتاج — miniapp | **موقوفٌ معها** (`billing`). آخرُ نسخة: `e4ff68d8` (#549) — `dep-db6shs3l550s739v0gt0` (`docs/evidence/production/WR-verify-20261013-099c1076.md`) | Render deploys |
| staging | `waslah-miniapp-staging` **موقوف** (suspended). ولا بيئةَ staging عاملة (`PRD-201` Blocked) | Render |
| `/ready` | **HTTP 503 `Service Suspended`** حتّى يضيفَ المالكُ وسيلةَ دفعٍ في Render أو يبدأَ الشهر. و#551 و#552 (جانبُ البوّابة) غيرُ منشورَين فيها | `curl` |
| بنودُ الجاهزيّة | Verified: 001 · 002 · 003 · 102 · 103 · 104 · 106. ADR-Closed: 004–007 · 105. Ready: 010. **Blocked**: 008 · 009 · 101 · 201–205 | البوّابةُ (§2) |
| مراقبُ البوّابة | `gateway-watchdog` الإصدار 5 من `df81182e` (`OPS-ALERT-02`): إيقافُ Render يُنبَّهُ عنه كلَّ ساعة | `deploy/watchdog/README.md` |
| طلباتٌ مفتوحة | لا شيءَ من عملِ الإقلاعِ ولا القاعدة (#484 #486 #488 منشورة، و#489 مُطبَّق) | `gh pr list` |
| النسخُ الاحتياطيّ | ليليٌّ `verified` من `ceezr-backups`؛ **بايتاتُ Storage غيرُ منسوخة** (`db_backups…manifest.storage.status = not_configured`)؛ وGoogle Drive وأرشيفُ المواقعِ غيرُ عاملين | `docs/evidence/production/BACKUP-STORAGE-20261011.md` |
| المدنُ الخمس | كلُّها `is_active = true` بقروباتِها (قراءةٌ من الإنتاج، `select` فقط؛ أُعيدَت 2026-10-11 مساءً: 5/5) | `docs/agent-core-activation.md` (رأسُها) |
| بلاغاتُ SOS | أربعةٌ بلا قرار: `open` × 1 (منذ 2026-09-30) و`received` × 3 — قرارُ المشرفين، ولا تُغلَقُ آليًّا | `select status, count(*) from safety_incidents group by 1` |
| `AGENT_CORE_ENABLED` | **غيرُ مُتحقَّقٍ منه**: ليسَ في `render.yaml`، وقراءةُ متغيّراتِ Render تكشفُ أسرارًا | قرارُ المالك |

**تصحيحٌ لما تقادمَ من اللقطةِ أعلاه (2026-11-02، قياسٌ حيٌّ بالقراءةِ فقط):** الإنتاجُ انتقلَ من Render إلى CasaOS. البوّابتانِ `wasla/gateway:78841453` خلفَ HAProxy، وMini App عندَ `387d235a`، و`/ready` العامّ 200، والعاملُ في `gateway-1` وحدها. **رفعُ وثائقِ السائقين مفعَّلٌ** (`DRIVER_DOCUMENT_UPLOADS=enabled` مقيسًا حيًّا في النسختَين — فُتحَ بنشرِ `25932d35` في 2026-10-30 بعدَ `drill-PASS`). والنسخُ الليليُّ إلى الخادمِ `active` ويشملُ بايتاتِ Storage. التفاصيلُ: `docs/evidence/production/WR-27-state-verification-20261102.md`.

## 5. عندَ كلِّ تغيير — ما يُحدَّثُ وأين

0. **كلُّ تغييرٍ تنفيذيٍّ يُعلِنُ بندَه من خارطةِ التنفيذ** في وصفِ PR (`بنود الخارطة: WR-NN`، أو `WR-NONE: سبب`)، ويُحدِّثُ صفَّه في `docs/roadmap/execution/STATUS.md` في الطلبِ نفسِه بحالةٍ لا تتجاوزُ دليلَها. والمتطلّبُ المكتشَفُ يُضافُ صفًّا في الطلبِ الذي يعالجُه. ويفرضُه `scripts/check-execution-roadmap.ts --range`.
1. **تغييرٌ في `apps/` أو `packages/` أو `scripts/` أو `supabase/`:**
   - حزمةٌ في `docs/work-packets/`.
   - وصفٌّ في `docs/SYSTEM_STATE.md`.
   - وملاحظةٌ في `ROADMAP.md`.
   - والحواجزُ ترفضُ الدمجَ بدونها.
2. **قرارٌ معماريّ:** ADR جديدٌ بالرقمِ التالي. لا تُعدَّلُ ADRاتٌ نافذةٌ لتطابقَ ما بُني، بل يُكتَبُ ADR يحلُّ محلَّها.
3. **دليلُ تحقّق:** في `docs/evidence/<المجال>/`. ويفصلُ بينَ أربعِ مراتب:
   - محلّيّ.
   - متصفّحٌ آليّ.
   - تيليجرامُ حقيقيّ.
   - إنتاج.
   - ويذكرُ ما لم يُقَس.
4. **تغيّرُ حالةِ بندِ جاهزيّة:** في البوّابةِ وحدَها، مع رابطِ الدليل.
5. **تقريرُ وكيلٍ أو ملخّصُ جلسة لا يُضافُ وثيقةً في `docs/`.** ما فيه من قرارٍ يذهبُ إلى ADR، وما فيه من دليلٍ يذهبُ إلى `docs/evidence/`، وما فيه من حالةٍ يذهبُ إلى `SYSTEM_STATE`. ويفرضُ ذلك `scripts/check-docs-hygiene.ts`:
   - لا ملفَّ جديدًا في جذرِ `docs/` خارجَ القائمةِ المعتمدة.
   - لا رابطَ داخليًّا مكسورًا.
   - ولكلِّ مرجعٍ في §2 وجود.
6. **الفروع:** يُحذَفُ الفرعُ بعدَ دمجِ طلبِه، وما يُترَكُ دونَ دمجٍ يُحفَظُ وسمًا `archive/<الفرع>` قبلَ حذفِه.

## 6. قراءةُ الملفّاتِ الكبيرة — ولماذا لا تُقسَّم

`docs/SYSTEM_STATE.md` (≈7.4 ألفِ سطر)، و`ROADMAP.md` (≈9.4 ألف)، و`docs/ROADMAP-MASTER.md` (≈2.1 ألف): سجلّاتٌ تراكميّةٌ لا تُقرأُ كاملة.

| الملفّ | ما يُقرأُ للحالةِ الراهنة | ما سواه |
|---|---|---|
| `SYSTEM_STATE.md` | الجدولُ المؤرَّخُ في الرأس، والأحدثُ أوّلًا، وسطرا «آخر تحديث» و«الـcommit» | الأقسامُ §0–§17 ومنها «CURRENT STATE SNAPSHOT — 2026-08-26»: لقطاتٌ موسومةٌ `Historical Snapshot` |
| `ROADMAP.md` | الملاحظاتُ `>` في الرأس | سجلُّ تنفيذٍ زمنيٌّ لكلِّ تغيير |
| `ROADMAP-MASTER.md` | جداولُ البنودِ وحالاتُها `[ ]`/`[~]`/`[x]` | §27 فما بعدُ: سجلُّ تغيير |

**لماذا لا تُقسَّم:** الحواجزُ تقرأُ هذه المساراتِ وبُنيتَها مباشرةً:
- `check-system-state.ts`: سطرُ «آخر تحديث»، ويسقطُ بعدَ 14 يومًا.
- `check-roadmap.mjs` و`check-state-sync.ts`: تغييرُ `ROADMAP.md` و`SYSTEM_STATE.md` معَ كلِّ تغيير.
- `docs-budget`: يعاملُها سجلّات.

ويشيرُ إليها 36 و11 و21 سكربتًا واختبارًا، وأكثرُ من 100 وثيقةٍ لكلٍّ منها. وتقسيمُها يكسرُ هذه المراجعَ ولا يزيدُ وضوحًا على هذا الجدول. وإن قُسِّمَت يومًا، فبـADR يُحدِّثُ الحواجزَ معها.
