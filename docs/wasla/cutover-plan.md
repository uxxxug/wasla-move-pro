# سجلُّ خطواتِ التحوُّلِ والاسترجاعِ — مُولَّدٌ

> **لا تُحرَّرْ يداً.** هذه الوثيقةُ تُولَّدُ بـ
> `bun run scripts/check-cutover-plan.ts --write` من `scripts/lib/wasla-cutover-plan.ts`،
> وهوَ يشتقُّها من `scripts/lib/wasla-migration-matrix.ts` ومن حالةِ الحواجزِ في
> `ROADMAP.md`. والحاجزُ يُخفِقُ إن اختلفَت.

**ولا تمرينَ جرى، ولا موجةَ نُفِّذَت، ولا صفَّ كُتِبَ.** التمرينُ مرفوضٌ
بالإنشاءِ ما دامَ حاجزٌ من `B-5` · `B-3` · `DEP-CORE-007` · `B-1`
مفتوحاً، وأقصى ما يُنتِجُه المُنفِّذُ حينَ تُغلَقُ كلُّها هوَ مِسبارُ قراءةٍ —
لا شهادةٌ على تحوُّلٍ.

عددُ الخطواتِ: **49**. وترتيبُ الاسترجاعِ **عكسُ** ترتيبِ التحوُّلِ حرفاً بحرفٍ.

## الخطواتُ بترتيبِ التنفيذِ

| # | الخطوةُ | الموجةُ | الطورُ | الآليّةُ | يستعيدُ بياناتٍ؟ | محجوبةٌ بـ |
|---|---|---|---|---|---|---|
| 1 | `1.001-admin_login_codes` | 1 | dual-read | READ_THROUGH_CORE | لا | `B-1` · `B-2` · `B-3` |
| 2 | `1.002-admin_sessions` | 1 | dual-read | READ_THROUGH_CORE | لا | `B-1` · `B-2` · `B-3` |
| 3 | `1.003-circle_consent_log` | 1 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 4 | `1.004-circle_members` | 1 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 5 | `1.005-circles` | 1 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 6 | `1.006-network_endorsements` | 1 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 7 | `1.007-network_relationships` | 1 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 8 | `1.008-riders` | 1 | expand | SPLIT_TABLE | لا | `B-1` · `B-2` · `B-3` |
| 9 | `1.009-users` | 1 | dual-read | READ_THROUGH_CORE | لا | `B-1` · `B-2` · `B-3` |
| 10 | `1.010-wasla_code_tombstones` | 1 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 11 | `1.011-wasla_identities` | 1 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 12 | `2.012-cities` | 2 | dual-read | EVENT_PROJECTION | لا | `DEP-CORE-003` |
| 13 | `3.013-ledger_entries` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` · `DEP-CORE-002` |
| 14 | `3.014-payment_transactions` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` · `DEP-CORE-002` |
| 15 | `3.015-platform_settings` | 3 | contract | COLUMN_SPLIT | نعم | `B-4` · `DEP-CORE-002` |
| 16 | `3.016-provider_refunds` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` · `DEP-CORE-002` |
| 17 | `3.017-provider_subscription_events` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 18 | `3.018-provider_subscription_ledger_intents` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 19 | `3.019-provider_subscription_payment_results` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 20 | `3.020-provider_subscription_plans` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 21 | `3.021-provider_subscription_usage` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 22 | `3.022-provider_subscriptions` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 23 | `3.023-subscription_invoices` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 24 | `3.024-subscription_refunds` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 25 | `3.025-subscription_wallet_entries` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `DEP-CORE-002` |
| 26 | `3.026-subscription_wallets` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `DEP-CORE-002` |
| 27 | `3.027-subscriptions` | 3 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-4` · `DEP-CORE-002` |
| 28 | `3.028-unsubscribed_claims` | 3 | contract | COLUMN_SPLIT | نعم | `DEP-CORE-002` |
| 29 | `3.029-unsubscribed_negotiations` | 3 | contract | COLUMN_SPLIT | نعم | `B-4` · `DEP-CORE-002` |
| 30 | `3.030-webhook_events` | 3 | dual-read | READ_THROUGH_CORE | لا | `DEP-CORE-002` |
| 31 | `4.031-drivers` | 4 | contract | COLUMN_SPLIT | نعم | `B-1` · `B-2` · `B-3` |
| 32 | `4.032-identity_hash_pepper` | 4 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 33 | `4.033-identity_marks` | 4 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 34 | `4.034-ratings` | 4 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` |
| 35 | `5.035-audit_log` | 5 | expand | SPLIT_TABLE | لا | `B-1` · `DEP-CORE-004` |
| 36 | `5.036-broadcast_campaigns` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `B-1` · `DEP-CORE-004` |
| 37 | `5.037-broadcast_recipients` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `B-1` · `DEP-CORE-004` |
| 38 | `5.038-notification_kind_policy` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `DEP-CORE-004` |
| 39 | `5.039-notification_outbox` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `DEP-CORE-004` |
| 40 | `5.040-safety_incident_deliveries` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `DEP-CORE-004` |
| 41 | `5.041-saved_places` | 5 | dual-read | READ_THROUGH_CORE | لا | `B-1` · `B-2` · `B-3` · `DEP-CORE-004` · `DEP-CORE-008` |
| 42 | `5.042-subscription_notices` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `DEP-CORE-002` · `DEP-CORE-004` |
| 43 | `5.043-support_tickets` | 5 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` · `DEP-CORE-004` |
| 44 | `5.044-telegram_update_jobs` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `DEP-CORE-004` |
| 45 | `5.045-telegram_update_receipts` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `DEP-CORE-004` |
| 46 | `5.046-ticket_messages` | 5 | cutover | HANDOVER_WITH_OPAQUE_REFERENCE | لا | `B-1` · `B-2` · `B-3` · `DEP-CORE-004` |
| 47 | `5.047-user_consents` | 5 | dual-read | READ_THROUGH_CORE | لا | `B-1` · `B-2` · `B-3` · `DEP-CORE-004` · `DEP-CORE-008` |
| 48 | `5.048-user_notifications` | 5 | cutover | DELEGATE_TO_CORE_CHANNEL | لا | `DEP-CORE-004` |
| 49 | `6.049-orders` | 6 | expand | SPLIT_TABLE | لا | `B-1` · `O-1` |

## شكلُ العودةِ لكلِّ آليّةٍ

- `READ_THROUGH_CORE`: الجدولُ المحليُّ يبقى قائماً ومكتوباً فيه حتّى تُقرأَ الواجهةُ صادقةً في الإنتاجِ؛ فالعودةُ إرجاعُ القارئِ إلى المحليِّ بلا استرجاعِ بياناتٍ.
- `HANDOVER_WITH_OPAQUE_REFERENCE`: المرجعُ المُعتِمُ يُكتَبُ **قبلَ** إطفاءِ الجدولِ المحليِّ، فالعودةُ إعادةُ القراءةِ من المحليِّ الذي لم يُحذَف بعدُ؛ ولا حذفَ إلّا بعدَ مطابقةٍ مقيسةٍ صفّاً بصفٍّ.
- `SPLIT_TABLE`: الشطرُ يبدأُ نسخاً مزدوجَ الكتابةِ (المحليُّ مصدرُ الحقيقةِ) فالعودةُ إسقاطُ الكتابةِ الثانيةِ؛ ولا يُقلَبُ مصدرُ الحقيقةِ إلّا بمطابقةٍ مقيسةٍ.
- `EVENT_PROJECTION`: الإسقاطُ يُجمَّدُ على آخرِ لقطةٍ صحيحةٍ وتُستأنَفُ الكتابةُ المحليّةُ — ولا يُحذَفُ الإسقاطُ لأنَّ حذفَه يُوقِفُ التنفيذَ الميدانيَّ كلَّه.
- `COLUMN_SPLIT`: النزعُ طورٌ متأخِّرٌ (`contract`) بعدَ طورِ توسيعٍ يُضيفُ المرجعَ؛ فالعودةُ قبلَ النزعِ إرجاعُ القارئِ، وبعدَه استرجاعُ العمودِ من نسخةِ CORE لا من نسخةٍ محليّةٍ محذوفةٍ.
- `DELEGATE_TO_CORE_CHANNEL`: مسارُ التسليمِ المحليُّ يبقى مُعطَّلاً لا محذوفاً حتّى يُقاسَ تسليمُ CORE؛ فالعودةُ إعادةُ تفعيلِ العاملِ المحليِّ بضبطٍ لا بهجرةٍ.

## العكسُ والمِسبارُ لكلِّ خطوةٍ

### `1.001-admin_login_codes` — الجدولُ `admin_login_codes` · الطورُ dual-read · الرتبةُ 1 · `READ_THROUGH_CORE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.001-admin_login_codes`): لا صفَّ يُنقَلُ ألبتّةَ: الرمزُ عمرُه دقائقُ، فالهجرةُ إطفاءُ إصدارٍ لا نقلُ بياناتٍ. والعودةُ إعادةُ تفعيلِ مسارِ الإصدارِ المحليِّ بضبطٍ، وصفوفُ الرموزِ السابقةِ تُترَكُ لتنتهيَ بمهلتِها.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'admin_login_codes') as declared, (select count(*) from public.admin_login_codes) as rows`
- **يُقرأُ «تمَّت» بـ**: لا استدعاءَ لدالّةِ إصدارِ الرمزِ المحليّةِ في أيِّ مسارٍ (يُقاسُ بحاجزٍ ساكنٍ)، ودخولُ لوحةِ إدارةٍ حقيقيٌّ يتمُّ برمزٍ أصدرَه CORE في اختبارِ تكاملٍ.

### `1.002-admin_sessions` — الجدولُ `admin_sessions` · الطورُ dual-read · الرتبةُ 2 · `READ_THROUGH_CORE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.002-admin_sessions`): الجلساتُ لا تُنقَلُ: تُترَكُ لتنتهيَ بمهلتِها ويُطلَبُ دخولٌ جديدٌ. فالعودةُ إرجاعُ التحقُّقِ إلى الجدولِ المحليِّ الذي لم يُحذَف، بلا استرجاعِ صفٍّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'admin_sessions') as declared, (select count(*) from public.admin_sessions) as rows`
- **يُقرأُ «تمَّت» بـ**: `GET /v1/sessions/current` هوَ الطريقُ الوحيدُ للتحقُّقِ في اختبارِ تكاملٍ، ولا قراءةَ من `admin_sessions` في أيِّ مسارٍ — يُقاسُ بحاجزٍ ساكنٍ لا بمراجعةٍ.

### `1.003-circle_consent_log` — الجدولُ `circle_consent_log` · الطورُ cutover · الرتبةُ 3 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.003-circle_consent_log`): يُسلَّمُ مع `wasla_identities` في الموجةِ نفسِها: الصلاتُ مربوطةٌ بمعرّفاتِ مستخدمينَ لا برموزٍ مطبوعة، فتُنسَخُ صفوفُها بالمرجعِ المُعتِمِ (`core_identity_id`) والجدولُ المحليُّ مصدرُ الحقيقةِ حتّى تُقاسَ المطابقة؛ والعودةُ إرجاعُ القارئِ إلى المحليّ (WR-64، ADR 0326).
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'circle_consent_log') as declared, (select count(*) from public.circle_consent_log) as rows`
- **يُقرأُ «تمَّت» بـ**: عددُ الصفوفِ متساوٍ في الطرفَين، **والحظرُ ههنا حظرٌ هناك** (مَن حظرَ لا يظهرُ للمحظورِ في الطرفَين)، ومحوُ الحسابِ يمحو صِلاتِه في الطرفَينِ معاً — يُقاسُ في اختبارِ تكاملٍ لا بإعلان.

### `1.004-circle_members` — الجدولُ `circle_members` · الطورُ cutover · الرتبةُ 4 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.004-circle_members`): يُسلَّمُ مع `wasla_identities` في الموجةِ نفسِها: الصلاتُ مربوطةٌ بمعرّفاتِ مستخدمينَ لا برموزٍ مطبوعة، فتُنسَخُ صفوفُها بالمرجعِ المُعتِمِ (`core_identity_id`) والجدولُ المحليُّ مصدرُ الحقيقةِ حتّى تُقاسَ المطابقة؛ والعودةُ إرجاعُ القارئِ إلى المحليّ (WR-64، ADR 0326).
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'circle_members') as declared, (select count(*) from public.circle_members) as rows`
- **يُقرأُ «تمَّت» بـ**: عددُ الصفوفِ متساوٍ في الطرفَين، **والحظرُ ههنا حظرٌ هناك** (مَن حظرَ لا يظهرُ للمحظورِ في الطرفَين)، ومحوُ الحسابِ يمحو صِلاتِه في الطرفَينِ معاً — يُقاسُ في اختبارِ تكاملٍ لا بإعلان.

### `1.005-circles` — الجدولُ `circles` · الطورُ cutover · الرتبةُ 5 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.005-circles`): يُسلَّمُ مع `wasla_identities` في الموجةِ نفسِها: الصلاتُ مربوطةٌ بمعرّفاتِ مستخدمينَ لا برموزٍ مطبوعة، فتُنسَخُ صفوفُها بالمرجعِ المُعتِمِ (`core_identity_id`) والجدولُ المحليُّ مصدرُ الحقيقةِ حتّى تُقاسَ المطابقة؛ والعودةُ إرجاعُ القارئِ إلى المحليّ (WR-64، ADR 0326).
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'circles') as declared, (select count(*) from public.circles) as rows`
- **يُقرأُ «تمَّت» بـ**: عددُ الصفوفِ متساوٍ في الطرفَين، **والحظرُ ههنا حظرٌ هناك** (مَن حظرَ لا يظهرُ للمحظورِ في الطرفَين)، ومحوُ الحسابِ يمحو صِلاتِه في الطرفَينِ معاً — يُقاسُ في اختبارِ تكاملٍ لا بإعلان.

### `1.006-network_endorsements` — الجدولُ `network_endorsements` · الطورُ cutover · الرتبةُ 6 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.006-network_endorsements`): يُسلَّمُ مع `wasla_identities` في الموجةِ نفسِها: الصلاتُ مربوطةٌ بمعرّفاتِ مستخدمينَ لا برموزٍ مطبوعة، فتُنسَخُ صفوفُها بالمرجعِ المُعتِمِ (`core_identity_id`) والجدولُ المحليُّ مصدرُ الحقيقةِ حتّى تُقاسَ المطابقة؛ والعودةُ إرجاعُ القارئِ إلى المحليّ (WR-64، ADR 0326).
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'network_endorsements') as declared, (select count(*) from public.network_endorsements) as rows`
- **يُقرأُ «تمَّت» بـ**: عددُ الصفوفِ متساوٍ في الطرفَين، **والحظرُ ههنا حظرٌ هناك** (مَن حظرَ لا يظهرُ للمحظورِ في الطرفَين)، ومحوُ الحسابِ يمحو صِلاتِه في الطرفَينِ معاً — يُقاسُ في اختبارِ تكاملٍ لا بإعلان.

### `1.007-network_relationships` — الجدولُ `network_relationships` · الطورُ cutover · الرتبةُ 7 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.007-network_relationships`): يُسلَّمُ مع `wasla_identities` في الموجةِ نفسِها: الصلاتُ مربوطةٌ بمعرّفاتِ مستخدمينَ لا برموزٍ مطبوعة، فتُنسَخُ صفوفُها بالمرجعِ المُعتِمِ (`core_identity_id`) والجدولُ المحليُّ مصدرُ الحقيقةِ حتّى تُقاسَ المطابقة؛ والعودةُ إرجاعُ القارئِ إلى المحليّ (WR-64، ADR 0326).
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'network_relationships') as declared, (select count(*) from public.network_relationships) as rows`
- **يُقرأُ «تمَّت» بـ**: عددُ الصفوفِ متساوٍ في الطرفَين، **والحظرُ ههنا حظرٌ هناك** (مَن حظرَ لا يظهرُ للمحظورِ في الطرفَين)، ومحوُ الحسابِ يمحو صِلاتِه في الطرفَينِ معاً — يُقاسُ في اختبارِ تكاملٍ لا بإعلان.

### `1.008-riders` — الجدولُ `riders` · الطورُ expand · الرتبةُ 8 · `SPLIT_TABLE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.008-riders`): الشطرُ يبدأُ بمرجعٍ مُعتِمٍ إلى مبدأِ CORE مضافاً (توسيعٌ)، والصفُّ المحليُّ يبقى. فالعودةُ إرجاعُ القراءةِ إلى المحليِّ. **ولا دمجَ هويّاتٍ آليٌّ ألبتّةَ** قبلَ حسمِ `B-2`.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'riders') as declared, (select count(*) from public.riders) as rows`
- **يُقرأُ «تمَّت» بـ**: كلُّ راكبٍ حيٍّ له مبدأٌ واحدٌ في CORE، **والمكرَّراتُ مُعدَّدةٌ ومحسومةٌ سطراً سطراً** لا مُدمَجةٌ آليّاً؛ ولا يُقرأُ الشطرُ تامّاً ما دامَ `orders.rider_id` مُعلَناً في سجلِّ اختراقاتِ الحدِّ.

### `1.009-users` — الجدولُ `users` · الطورُ dual-read · الرتبةُ 9 · `READ_THROUGH_CORE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.009-users`): **أخطرُ سطرٍ في المصفوفةِ**: كلُّ جدولٍ تنفيذيٍّ يرجعُ إلى هويّةٍ. فالطورُ الأوّلُ إضافةُ مرجعِ مبدأِ CORE (توسيعٌ محضٌ) والصفُّ المحليُّ مصدرُ الحقيقةِ؛ ولا يُقلَبُ المصدرُ إلّا بعدَ مطابقةٍ مقيسةٍ، **ولا يُنزَعُ عمودٌ في هذه الموجةِ ألبتّةَ**. فالعودةُ إرجاعُ القارئِ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'users') as declared, (select count(*) from public.users) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ مستخدمٍ حيٍّ مبدأٌ واحدٌ في CORE، **والمكرَّراتُ مُعدَّدةٌ ومحسومةٌ بسياسةِ `B-2` سطراً سطراً لا آليّاً**، ورحلةٌ كاملةٌ تجري على هويّةِ CORE في اختبارِ e2e.

### `1.010-wasla_code_tombstones` — الجدولُ `wasla_code_tombstones` · الطورُ cutover · الرتبةُ 10 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.010-wasla_code_tombstones`): يُسلَّمُ مع `wasla_identities` في الموجةِ نفسِها ولا يُفصَلُ عنه: التجزئاتُ تُنسَخُ حرفاً (الفلفلُ نفسُه أو تجزئةٌ يُعادُ اشتقاقُها لا تُوجَدُ — فلا رمزَ خامَّ يُشتقُّ منه)، والجدولُ المحليُّ يبقى مصدرَ الرفضِ حتّى تُقاسَ المطابقة؛ والعودةُ إرجاعُ الفاحصِ إلى المحليِّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'wasla_code_tombstones') as declared, (select count(*) from public.wasla_code_tombstones) as rows`
- **يُقرأُ «تمَّت» بـ**: عددُ التجزئاتِ متساوٍ في الطرفَين، **ورمزٌ ممحوٌّ ههنا يُرفَضُ إسنادُه هناك** — يُقاسُ في اختبارِ تكاملٍ لا بإعلان.

### `1.011-wasla_identities` — الجدولُ `wasla_identities` · الطورُ cutover · الرتبةُ 11 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `1.011-wasla_identities`): **لا عودةَ بتوليدٍ جديدٍ**: المعرّفُ مطبوعٌ في رموزِ QR وفي أيدي الناس، فرمزٌ جديدٌ يُبطِلُ كلَّ ما وُزِّعَ. فالتسليمُ نسخُ `wasla_code` و`qr_token_version` حرفاً إلى `identity_public_handle` وملءُ `core_identity_id`، والصفُّ المحليُّ مصدرُ الحقيقةِ حتّى تُقاسَ المطابقة؛ والعودةُ إرجاعُ القارئِ إلى المحليِّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'wasla_identities') as declared, (select count(*) from public.wasla_identities) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ مستخدمٍ حيٍّ معرّفٌ واحدٌ **يساوي حرفاً** نظيرَه في CORE، وعدُّ الصفوفِ متساوٍ، وإصدارُ QR نفسُه في الطرفَين؛ ومحوُ الحسابِ يمحوه في الطرفَينِ معاً — يُقاسُ في اختبارِ تكاملٍ لا بإعلان.

### `2.012-cities` — الجدولُ `cities` · الطورُ dual-read · الرتبةُ 12 · `EVENT_PROJECTION`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `2.012-cities`): الإسقاطُ يُجمَّدُ على آخرِ لقطةٍ ويُستأنَفُ التحريرُ المحليُّ. **ولا يُحذَفُ الجدولُ في أيِّ حالٍ**: القاعدةُ 0.4 تجعلُ `city_id` في كلِّ جدولٍ مفتاحاً أجنبيّاً إليه، فحذفُه إسقاطٌ للمخطَّطِ كلِّه لا تراجعٌ عن موجةٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'cities') as declared, (select count(*) from public.cities) as rows`
- **يُقرأُ «تمَّت» بـ**: تعطيلُ مدينةٍ في CORE يُرى في `cities` عندَ MOVE في نافذةٍ مقيسةٍ، **وكتابةٌ محليّةٌ على الجدولِ تُرفَضُ** — يُقاسُ بمحاولةِ كتابةٍ مزروعةٍ في اختبارِ تكاملٍ لا بمراجعةِ شيفرةٍ.

### `3.013-ledger_entries` — الجدولُ `ledger_entries` · الطورُ cutover · الرتبةُ 13 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.013-ledger_entries`): **قيدُ الدفترِ لا يُحذَفُ ولا يُعدَّلُ أبداً** — مزدوجُ القيدِ يُصحَّحُ بقيدٍ مضادٍّ لا بمحوٍ. فالعودةُ إيقافُ الكتابةِ في CORE وإرجاعُ القراءةِ إلى المحليِّ، والصفوفُ في الطرفَينِ تبقى ويُوثَّقُ الفرقُ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'ledger_entries') as declared, (select count(*) from public.ledger_entries) as rows`
- **يُقرأُ «تمَّت» بـ**: مجموعُ المدينِ يساوي مجموعَ الدائنِ في الطرفَينِ، وكلُّ قيدٍ محليٍّ له نظيرٌ في CORE بمرجعٍ مُعتِمٍ — مطابقةٌ صفّاً بصفٍّ على أرقامِ الإنتاجِ (`B-1`)، لا عيّنةٌ.

### `3.014-payment_transactions` — الجدولُ `payment_transactions` · الطورُ cutover · الرتبةُ 14 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.014-payment_transactions`): **لا صفَّ معاملةٍ يُحذَفُ**: المرجعُ المُعتِمُ يُكتَبُ في طورِ توسيعٍ، والقراءةُ تُحوَّلُ، والجدولُ يبقى للقراءةِ التاريخيّةِ. فالعودةُ إرجاعُ القراءةِ، وهي بلا فقدٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'payment_transactions') as declared, (select count(*) from public.payment_transactions) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ معاملةٍ محليّةٍ تصريحُ دفعٍ في CORE بالحالةِ نفسِها والمبلغِ نفسِه، ومطابقةٌ مقيسةٌ تُخفِقُ على فرقٍ واحدٍ — والمالُ لا يُطابَقُ بعيّنةٍ.

### `3.015-platform_settings` — الجدولُ `platform_settings` · الطورُ contract · الرتبةُ 15 · `COLUMN_SPLIT`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.015-platform_settings`): الجدولُ يبقى في MOVE، والمُهاجَرُ **مفاتيحُ** السياسةِ التجاريّةِ (سعرٌ واشتراكٌ) لا الجدولُ. فالعودةُ إرجاعُ قراءةِ المفتاحِ إلى الصفِّ المحليِّ الذي لم يُحذَف.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'platform_settings') as declared, (select count(*) from public.platform_settings) as rows`
- **يُقرأُ «تمَّت» بـ**: لا مفتاحَ سياسةٍ تجاريّةٍ يُقرأُ من هذا الجدولِ في أيِّ مسارٍ (حاجزٌ ساكنٌ)، والحدودُ التقنيّةُ تبقى ههنا صراحةً — والفرقُ بينَ الصنفَينِ مُعلَنٌ في سجلٍّ يقرؤه الحاجزُ لا في مراجعةٍ.

### `3.016-provider_refunds` — الجدولُ `provider_refunds` · الطورُ cutover · الرتبةُ 16 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.016-provider_refunds`): يتبعُ `payment_transactions` في الموجةِ نفسِها: **لا صفَّ استردادٍ يُحذَفُ**، والمحاولاتُ المحسومةُ تبقى للقراءةِ التاريخيّةِ والتدقيق. فالعودةُ إرجاعُ القراءةِ، وهي بلا فقدٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'provider_refunds') as declared, (select count(*) from public.provider_refunds) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ استردادٍ `succeeded` هنا حدثُ `move.payment.provider_refunded.v1` مقبولٌ في CORE بالمبلغِ والعملةِ نفسَيهما، ولا محاولةَ `requested`/`pending` عندَ القطع.

### `3.017-provider_subscription_events` — الجدولُ `provider_subscription_events` · الطورُ cutover · الرتبةُ 17 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.017-provider_subscription_events`): لا اشتراكَ يُقطَع: يُنشَأُ نظيرُه في CORE (`POST /v1/subscriptions`) ويُكتَبُ `core_subscription_id`، والقراءةُ تُحوَّلُ بعدَ مطابقة؛ فالعودةُ إرجاعُ قراءةِ الاستحقاقِ إلى الصفِّ المحلّيّ بلا فقد.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'provider_subscription_events') as declared, (select count(*) from public.provider_subscription_events) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ انتقالٍ هنا حدثُ `core.subscription.*.v1` مقابلٌ في CORE، والسجلُّ المحلّيُّ يبقى للقراءةِ التاريخيّة.

### `3.018-provider_subscription_ledger_intents` — الجدولُ `provider_subscription_ledger_intents` · الطورُ cutover · الرتبةُ 18 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.018-provider_subscription_ledger_intents`): النيّةُ لا تُحذَف: تُسلَّمُ إلى دفترِ `move_pro` في CORE بمفتاحِها الفريدِ مرّةً واحدة؛ فالعودةُ إيقافُ التسليمِ والنيّاتُ باقية.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'provider_subscription_ledger_intents') as declared, (select count(*) from public.provider_subscription_ledger_intents) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ نيّةٍ `posted` قيدٌ متوازنٌ واحدٌ في دفترِ `move_pro` بالمبلغِ والعملةِ ومفتاحِ اللا-تكرارِ نفسِها، ولا نيّةَ `pending` عندَ القطع.

### `3.019-provider_subscription_payment_results` — الجدولُ `provider_subscription_payment_results` · الطورُ cutover · الرتبةُ 19 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.019-provider_subscription_payment_results`): لا اشتراكَ يُقطَع: يُنشَأُ نظيرُه في CORE (`POST /v1/subscriptions`) ويُكتَبُ `core_subscription_id`، والقراءةُ تُحوَّلُ بعدَ مطابقة؛ فالعودةُ إرجاعُ قراءةِ الاستحقاقِ إلى الصفِّ المحلّيّ بلا فقد.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'provider_subscription_payment_results') as declared, (select count(*) from public.provider_subscription_payment_results) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ نتيجةٍ ناجحةٍ دورةٌ `settled` في CORE بمرجعِ التفويضِ نفسِه.

### `3.020-provider_subscription_plans` — الجدولُ `provider_subscription_plans` · الطورُ cutover · الرتبةُ 20 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.020-provider_subscription_plans`): الخطّةُ تُنشَرُ في CORE (`POST /v1/plans` ثمّ `activate`) ويُكتَبُ `core_plan_id`؛ فالعودةُ إرجاعُ قراءةِ الشروطِ إلى الصفِّ المحلّيّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'provider_subscription_plans') as declared, (select count(*) from public.provider_subscription_plans) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ خطّةٍ مفعّلةٍ هنا خطّةٌ `active` في CORE بالسعرِ والعملةِ والمنحِ نفسِها (`null` بلا عدّاد، `0` لا شيء).

### `3.021-provider_subscription_usage` — الجدولُ `provider_subscription_usage` · الطورُ cutover · الرتبةُ 21 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.021-provider_subscription_usage`): لا اشتراكَ يُقطَع: يُنشَأُ نظيرُه في CORE (`POST /v1/subscriptions`) ويُكتَبُ `core_subscription_id`، والقراءةُ تُحوَّلُ بعدَ مطابقة؛ فالعودةُ إرجاعُ قراءةِ الاستحقاقِ إلى الصفِّ المحلّيّ بلا فقد.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'provider_subscription_usage') as declared, (select count(*) from public.provider_subscription_usage) as rows`
- **يُقرأُ «تمَّت» بـ**: مجموعُ الاستخدامِ لكلِّ دورةٍ ومقياسٍ يطابقُ `usage_record` في CORE.

### `3.022-provider_subscriptions` — الجدولُ `provider_subscriptions` · الطورُ cutover · الرتبةُ 22 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.022-provider_subscriptions`): لا اشتراكَ يُقطَع: يُنشَأُ نظيرُه في CORE (`POST /v1/subscriptions`) ويُكتَبُ `core_subscription_id`، والقراءةُ تُحوَّلُ بعدَ مطابقة؛ فالعودةُ إرجاعُ قراءةِ الاستحقاقِ إلى الصفِّ المحلّيّ بلا فقد.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'provider_subscriptions') as declared, (select count(*) from public.provider_subscriptions) as rows`
- **يُقرأُ «تمَّت» بـ**: الاستحقاقُ يُقرأُ من CORE في زمنٍ مقيس، ولكلِّ اشتراكٍ حيٍّ نظيرٌ بالحالةِ والدورةِ نفسِها.

### `3.023-subscription_invoices` — الجدولُ `subscription_invoices` · الطورُ cutover · الرتبةُ 23 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.023-subscription_invoices`): كـ`payment_transactions`: توسيعٌ ثمَّ تحويلُ قراءةٍ، ولا حذفَ — فالعودةُ بلا فقدٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'subscription_invoices') as declared, (select count(*) from public.subscription_invoices) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ فاتورةٍ محليّةٍ نظيرٌ في CORE بالمبلغِ والحالةِ والدورةِ نفسِها، ومطابقةٌ مقيسةٌ تُخفِقُ على فرقٍ واحدٍ.

### `3.024-subscription_refunds` — الجدولُ `subscription_refunds` · الطورُ cutover · الرتبةُ 24 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.024-subscription_refunds`): كـ`subscription_invoices`، ولا حذفَ لصفِّ ردٍّ ألبتّةَ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'subscription_refunds') as declared, (select count(*) from public.subscription_refunds) as rows`
- **يُقرأُ «تمَّت» بـ**: لكلِّ ردٍّ محليٍّ قيدٌ مضادٌّ في دفترِ CORE، ومجموعُ الردودِ متساوٍ في الطرفَينِ.

### `3.025-subscription_wallet_entries` — الجدولُ `subscription_wallet_entries` · الطورُ cutover · الرتبةُ 25 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.025-subscription_wallet_entries`): كقيدِ الدفترِ: لا محوَ ولا تعديلَ، والتصحيحُ بقيدٍ مضادٍّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'subscription_wallet_entries') as declared, (select count(*) from public.subscription_wallet_entries) as rows`
- **يُقرأُ «تمَّت» بـ**: رصيدُ كلِّ محفظةٍ محسوباً من القيودِ متساوٍ في الطرفَينِ، صفّاً بصفٍّ.

### `3.026-subscription_wallets` — الجدولُ `subscription_wallets` · الطورُ cutover · الرتبةُ 26 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.026-subscription_wallets`): المحفظةُ تُنشَأُ في CORE ويُكتَبُ مرجعُها المُعتِمُ محليّاً (توسيعٌ)، والرصيدُ المحليُّ يبقى مقروءاً. فالعودةُ إرجاعُ القراءةِ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'subscription_wallets') as declared, (select count(*) from public.subscription_wallets) as rows`
- **يُقرأُ «تمَّت» بـ**: رصيدٌ واحدٌ لكلِّ محفظةٍ يُقرأُ من CORE، **ولا حسابَ رصيدٍ محليٌّ ثانٍ** — يُقاسُ بحاجزٍ ساكنٍ يمنعُ الجمعَ المحليَّ، لا بمراجعةٍ.

### `3.027-subscriptions` — الجدولُ `subscriptions` · الطورُ cutover · الرتبةُ 27 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.027-subscriptions`): الاشتراكُ الجاريُ لا يُقطَعُ: يُنشَأُ نظيرُه في CORE ويُكتَبُ المرجعُ، والقراءةُ تُحوَّلُ بعدَ مطابقةٍ. فالعودةُ إرجاعُ قراءةِ الاستحقاقِ إلى الصفِّ المحليِّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'subscriptions') as declared, (select count(*) from public.subscriptions) as rows`
- **يُقرأُ «تمَّت» بـ**: قراءةُ الاستحقاقِ في المسارِ الساخنِ تأتي من CORE في زمنٍ **مقيسٍ** لا يُبطِّئُ التوزيعَ، ولكلِّ اشتراكٍ حيٍّ نظيرٌ بالحالةِ والدورةِ نفسِها.

### `3.028-unsubscribed_claims` — الجدولُ `unsubscribed_claims` · الطورُ contract · الرتبةُ 28 · `COLUMN_SPLIT`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.028-unsubscribed_claims`): الجدولُ تنفيذيٌّ ويبقى؛ والمُهاجَرُ قراءةُ الاستحقاقِ التي تحكمُ فتحَ المطالبةِ. فالعودةُ إرجاعُ القراءةِ إلى الاشتراكِ المحليِّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'unsubscribed_claims') as declared, (select count(*) from public.unsubscribed_claims) as rows`
- **يُقرأُ «تمَّت» بـ**: قرارُ فتحِ مطالبةٍ يُتَّخَذُ على استحقاقٍ مقروءٍ من CORE في اختبارِ تكاملٍ، ولا قراءةَ محليّةً للاشتراكِ في هذا المسارِ (حاجزٌ ساكنٌ).

### `3.029-unsubscribed_negotiations` — الجدولُ `unsubscribed_negotiations` · الطورُ contract · الرتبةُ 29 · `COLUMN_SPLIT`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.029-unsubscribed_negotiations`): كسابقِه: العودةُ إرجاعُ قراءةٍ لا استرجاعُ صفوفٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'unsubscribed_negotiations') as declared, (select count(*) from public.unsubscribed_negotiations) as rows`
- **يُقرأُ «تمَّت» بـ**: حدُّ المفاوضةِ وسعرُها يُقرآنِ من مصدرٍ واحدٍ، **ولا رقمَ تجاريَّ في الشيفرةِ** — وحاجزُ القيمِ التجاريّةِ القائمُ هوَ القياسُ.

### `3.030-webhook_events` — الجدولُ `webhook_events` · الطورُ dual-read · الرتبةُ 30 · `READ_THROUGH_CORE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `3.030-webhook_events`): أحداثُ المزوّدِ لا تُنقَلُ: الجدولُ يبقى سجلَّ منعِ تكرارٍ تاريخيّاً، والجديدُ يُستقبَلُ في CORE. فالعودةُ إعادةُ توجيهِ نقطةِ المزوّدِ — ضبطٌ لا هجرةٌ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'webhook_events') as declared, (select count(*) from public.webhook_events) as rows`
- **يُقرأُ «تمَّت» بـ**: حدثُ دفعٍ يُستقبَلُ في CORE ولا يُنشئُ أثراً ثانياً عندَ إعادتِه، ولا كتابةَ جديدةَ محليّاً — والصفرُ مقيسٌ في نافذةٍ.

### `4.031-drivers` — الجدولُ `drivers` · الطورُ contract · الرتبةُ 31 · `COLUMN_SPLIT`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `4.031-drivers`): الجدولُ يبقى في MOVE بحكمِ الجردِ، والمُهاجَرُ ثلاثةُ أعمدةٍ (`user_id` · `rating_average` · `rating_count`) لكلٍّ سطرُه في خطّةِ الأعمدةِ. فالعودةُ على مستوى العمودِ لا الجدولِ، ولا طورَ نزعٍ قبلَ أن يُقاسَ القارئُ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'drivers') as declared, (select count(*) from public.drivers) as rows`
- **يُقرأُ «تمَّت» بـ**: لا مخالفةَ باقيةٌ لهذا الجدولِ في `WASLA_COLUMN_CONCERNS` بعدَ نزعِ الأعمدةِ الثلاثةِ — أي أنَّ حاجزَ `check-boundary-audit` هوَ القياسُ، فلا يُقرأُ الجدولُ تامّاً وفيه عمودٌ مُعلَنٌ.

### `4.032-identity_hash_pepper` — الجدولُ `identity_hash_pepper` · الطورُ cutover · الرتبةُ 32 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `4.032-identity_hash_pepper`): **لا عودةَ بتوليدٍ جديدٍ ألبتّةَ**: الفِلفِلُ يُكتَبُ مرّةً ولا يُدوَّرُ، وفِلفِلٌ جديدٌ يُبطِلُ مطابقةَ كلِّ أثرٍ قديمٍ — أي **عفوٌ جماعيٌّ عن كلِّ محظورٍ** بلا قرارٍ ولا سجلٍّ. فالعودةُ إبقاءُ القيمةِ نفسِها في الطرفَينِ حتّى تُقاسَ المطابقةُ، ثمَّ إسقاطُ القراءةِ من CORE لا إسقاطُ الصفِّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'identity_hash_pepper') as declared, (select count(*) from public.identity_hash_pepper) as rows`
- **يُقرأُ «تمَّت» بـ**: تجزئةُ مُدخَلٍ ثابتٍ في CORE تُساوي تجزئتَه محليّاً حرفاً بحرفٍ على عيّنةٍ من الآثارِ القائمةِ — **تُقاسُ بالمطابقةِ لا بإعلانِ نسخٍ**؛ وصفٌّ واحدٌ يبقى مفرَداً في الطرفَينِ، والقراءةُ ممنوعةٌ عن كلِّ دورٍ في الطرفَينِ.

### `4.033-identity_marks` — الجدولُ `identity_marks` · الطورُ cutover · الرتبةُ 33 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `4.033-identity_marks`): الآثارُ تُنسَخُ إلى CORE ولا تُحذَفُ محليّاً حتّى يُقاسَ الإنفاذُ، فالعودةُ إرجاعُ المطابقةِ إلى المحليِّ. **ولا تُنقَلُ قبلَ الفِلفِلِ ولا بمعزِلٍ عنه** — أثرٌ بلا فِلفِلِه رمادٌ لا يُطابِقُ شيئاً. **ولا يُسقَطُ مُشغِّلُ `before insert` عن `users` قبلَ أن يُثبَتَ بديلُه**: لحظةَ يسقطُ يصيرُ التسجيلُ بابَ تنصُّلٍ مفتوحاً بلا أن يُخفِقَ فحصٌ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'identity_marks') as declared, (select count(*) from public.identity_marks) as rows`
- **يُقرأُ «تمَّت» بـ**: محظورٌ يُحذَفُ حسابَه ثمَّ يُسجِّلُ بمعرِّفِه الحقيقيِّ فيُقاسُ `is_blocked` **من قاعدةِ MOVE ومن CORE كلتَيهما** فيكونُ صادقاً في الطرفَينِ، وعدُّ الآثارِ ومجموعُ التقييماتِ متساويانِ، والمطابقةُ **لا تُصفّى بالمدينةِ** في الطرفَينِ — تُقاسُ بحظرٍ في مدينةٍ وتسجيلٍ في أخرى كما يُقاسُ اليومَ في `identity-bar-survives-erasure`.

### `4.034-ratings` — الجدولُ `ratings` · الطورُ cutover · الرتبةُ 34 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `4.034-ratings`): التقييماتُ تُنسَخُ إلى CORE ولا تُحذَفُ محليّاً حتّى تُقاسَ المطابقةُ؛ فالعودةُ إرجاعُ الحسابِ إلى المحليِّ. **ولا يُعادُ حسابُ متوسّطٍ من نسخةٍ ناقصةٍ** — متوسّطٌ من عيّنةٍ رقمٌ صحيحُ الشكلِ كاذبُ المعنى.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'ratings') as declared, (select count(*) from public.ratings) as rows`
- **يُقرأُ «تمَّت» بـ**: عددُ التقييماتِ ومتوسّطُها لكلِّ سائقٍ متساويانِ في الطرفَينِ، وسباقُ تقييمَينِ متزامنَينِ لا يُنتِجُ متوسّطاً مكرَّراً — يُقاسُ على قاعدةٍ حقيقيّةٍ كما يُقاسُ اليومَ في `race-rating-average`.

### `5.035-audit_log` — الجدولُ `audit_log` · الطورُ expand · الرتبةُ 35 · `SPLIT_TABLE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.035-audit_log`): الشطرُ يبدأُ بكتابةٍ مزدوجةٍ والمحليُّ مصدرُ الحقيقةِ، فالعودةُ إسقاطُ الإرسالِ إلى CORE وحدَه. ولا صفٌّ يُحذَفُ محليّاً في هذه الموجةِ ألبتّةَ — سجلُّ التدقيقِ أوّلُ ما يُطلَبُ عندَ حادثةٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'audit_log') as declared, (select count(*) from public.audit_log) as rows`
- **يُقرأُ «تمَّت» بـ**: تصنيفُ كلِّ نوعِ حدثٍ في السجلِّ إلى «تنفيذيٍّ» أو «مشتركٍ» بسجلٍّ مغلقٍ يقرؤه حاجزٌ، ثمَّ مطابقةٌ مقيسةٌ: عددُ الأحداثِ المشتركةِ في CORE يساوي عددَها محليّاً في نافذةٍ واحدةٍ.

### `5.036-broadcast_campaigns` — الجدولُ `broadcast_campaigns` · الطورُ cutover · الرتبةُ 36 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.036-broadcast_campaigns`): الحملةُ الجاريةُ لا تُهاجَرُ وسطَها: الإطفاءُ يقعُ على الحملاتِ الجديدةِ وحدَها والقديمةُ تُكمِلُ محليّاً. فالعودةُ إعادةُ توجيهِ الحملةِ الجديدةِ إلى المسارِ المحليِّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'broadcast_campaigns') as declared, (select count(*) from public.broadcast_campaigns) as rows`
- **يُقرأُ «تمَّت» بـ**: حملةٌ تُنشَأُ في CORE وتُسلَّمُ إلى مستقبِلٍ حقيقيٍّ في اختبارِ تكاملٍ، ولا كتابةَ في `broadcast_campaigns` بعدَها — والصفرُ يُقاسُ لا يُفترَضُ.

### `5.037-broadcast_recipients` — الجدولُ `broadcast_recipients` · الطورُ cutover · الرتبةُ 37 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.037-broadcast_recipients`): كسابقِه: الصفوفُ القائمةُ تُترَكُ لتُستنزَفَ، والعودةُ ضبطٌ لا هجرةٌ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'broadcast_recipients') as declared, (select count(*) from public.broadcast_recipients) as rows`
- **يُقرأُ «تمَّت» بـ**: حالةُ التسليمِ لكلِّ مستقبِلٍ تُقرأُ من CORE في اختبارِ تكاملٍ، وحاجزٌ ساكنٌ يمنعُ أيَّ كتابةٍ جديدةٍ في الجدولِ.

### `5.038-notification_kind_policy` — الجدولُ `notification_kind_policy` · الطورُ cutover · الرتبةُ 38 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.038-notification_kind_policy`): السياسةُ إعلانٌ لا بياناتٌ متراكمةٌ، فالعودةُ إرجاعُ القراءةِ إلى الجدولِ المحليِّ. **ولا يُنزَعُ قبلَ أن يقبلَ CORE كلَّ نوعٍ فيه**: نوعٌ بلا سياسةٍ في CORE يعني إشعاراً بلا قناةٍ مُعلَنةٍ، وهو ما يمنعُه حاجزُ `F6-05` اليومَ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'notification_kind_policy') as declared, (select count(*) from public.notification_kind_policy) as rows`
- **يُقرأُ «تمَّت» بـ**: كلُّ نوعٍ في السجلِّ المحليِّ له سياسةٌ مقروءةٌ في CORE، ويُقاسُ بمطابقةٍ آليّةٍ بينَ السجلَّينِ لا بمراجعةٍ — والفرقُ واحدٌ يُسقِطُ البناءَ.

### `5.039-notification_outbox` — الجدولُ `notification_outbox` · الطورُ cutover · الرتبةُ 39 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.039-notification_outbox`): الصندوقُ طابورٌ صامدٌ: يُستنزَفُ ولا يُحذَفُ، والعاملُ المحليُّ يُعطَّلُ بضبطٍ لا بهجرةٍ. فالعودةُ إعادةُ تفعيلِه، والصفوفُ غيرُ المنتهيةِ تُلتقَطُ في الشوطِ التالي بلا فقدٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'notification_outbox') as declared, (select count(*) from public.notification_outbox) as rows`
- **يُقرأُ «تمَّت» بـ**: عمقُ الطابورِ المحليِّ يبلغُ صفراً ويبقى صفراً في نافذةٍ مقيسةٍ بعدَ تحويلِ المُنتِجِ، وإشعارٌ حقيقيٌّ يُسلَّمُ عبرَ CORE في اختبارِ تكاملٍ — الصفرُ **مقيسٌ** لا مفترَضٌ.

### `5.040-safety_incident_deliveries` — الجدولُ `safety_incident_deliveries` · الطورُ cutover · الرتبةُ 40 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.040-safety_incident_deliveries`): **مسارُ الاستغاثةِ آخرُ ما يُحوَّلُ وأوّلُ ما يُرَدُّ**: العودةُ إعادةُ تفعيلِ التسليمِ المحليِّ بضبطٍ يُقرأُ في ثانيةٍ، ولا تُحوَّلُ حتّى يُقاسَ تسليمُ CORE في زمنٍ مقبولٍ لحادثةٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'safety_incident_deliveries') as declared, (select count(*) from public.safety_incident_deliveries) as rows`
- **يُقرأُ «تمَّت» بـ**: بلاغُ استغاثةٍ يُسلَّمُ عبرَ CORE في زمنٍ مقيسٍ لا يزيدُ على الزمنِ المحليِّ المقيسِ اليومَ، **وعزلُ مسارِ الاستقبالِ (`F8-05`) لا يُنقَضُ** — وهو حاجزٌ قائمٌ يُقاسُ لا وعدٌ.

### `5.041-saved_places` — الجدولُ `saved_places` · الطورُ dual-read · الرتبةُ 41 · `READ_THROUGH_CORE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.041-saved_places`): الجدولُ المحليُّ يبقى مكتوباً فيه حتّى لا يبقى قارئٌ للمحليِّ؛ فالعودةُ إرجاعُ القارئِ ولا استرجاعَ صفوفٍ. **ولا حذفَ صفٍّ عندَ قلبِ القارئِ**: المكانُ كتابةُ المستخدمِ لا نسخةُ قراءةٍ، وإتلافُه يُكلِّفُه إعادةَ كتابتِه.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'saved_places') as declared, (select count(*) from public.saved_places) as rows`
- **يُقرأُ «تمَّت» بـ**: مكانٌ حُفِظَ في MOVE يُقرأُ من CORE **بلافتتِه ونقطتِه وختمِ تحديثِه الأصليِّ** في اختبارِ تكاملٍ، ويبقى الفهرسُ الفريدُ الجزئيُّ نافذاً على الجانبِ الجديدِ فلا منزلانِ لمستخدمٍ واحدٍ. وما لا يُقبَلُ دليلاً: تطابقُ الأعدادِ وحدَه — نقطةٌ مُبدَّلةٌ تُنتِجُ العددَ عينَه وتُرسِلُ الراكبَ إلى غيرِ بيتِه.

### `5.042-subscription_notices` — الجدولُ `subscription_notices` · الطورُ cutover · الرتبةُ 42 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.042-subscription_notices`): إشعارٌ لا بياناتٌ محفوظةٌ: العودةُ ضبطٌ يُعيدُ الإرسالَ المحليَّ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'subscription_notices') as declared, (select count(*) from public.subscription_notices) as rows`
- **يُقرأُ «تمَّت» بـ**: إشعارُ اشتراكٍ حقيقيٌّ يُسلَّمُ عبرَ CORE، ولا كتابةَ جديدةَ في الجدولِ — الصفرُ مقيسٌ.

### `5.043-support_tickets` — الجدولُ `support_tickets` · الطورُ cutover · الرتبةُ 43 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.043-support_tickets`): التذاكرُ المفتوحةُ لا تُنقَلُ وسطَها: الجديدُ يُفتَحُ في CORE والقديمُ يُغلَقُ محليّاً. فالعودةُ إعادةُ فتحِ الجديدِ محليّاً، بلا فقدٍ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'support_tickets') as declared, (select count(*) from public.support_tickets) as rows`
- **يُقرأُ «تمَّت» بـ**: لا تذكرةَ جديدةٌ تُكتَبُ محليّاً (يُقاسُ صفراً في نافذةٍ)، وتذكرةٌ تُفتَحُ وتُغلَقُ عبرَ CORE في اختبارِ تكاملٍ.

### `5.044-telegram_update_jobs` — الجدولُ `telegram_update_jobs` · الطورُ cutover · الرتبةُ 44 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.044-telegram_update_jobs`): **لا يُلمَسُ مسارُ الاستلامِ إلّا بعدَ أن يُقاسَ محوّلُ CORE صامداً**: الحاملُ والإيصالُ مقيدانِ ١:١ ومسارُ الوفاءِ «مرّةً على الأقلّ» قائمٌ عليهما. فالعودةُ إعادةُ توجيهِ الويبهوكِ إلى البوّابةِ المحليّةِ — تغييرُ نقطةٍ عندَ تلغرام لا هجرةٌ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'telegram_update_jobs') as declared, (select count(*) from public.telegram_update_jobs) as rows`
- **يُقرأُ «تمَّت» بـ**: تحديثٌ حقيقيٌّ يصلُ عبرَ محوّلِ CORE ويُعالَجُ مرّةً واحدةً، **وإعادةُ إرسالٍ من تلغرام لا تُنتِجُ أثراً ثانياً** — يُقاسُ بعمليّتَينِ منفصلتَينِ كما يُقاسُ اليومَ في `BUG-002`، لا في عمليّةٍ واحدةٍ.

### `5.045-telegram_update_receipts` — الجدولُ `telegram_update_receipts` · الطورُ cutover · الرتبةُ 45 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.045-telegram_update_receipts`): كحاملِ الحمولةِ، والاثنانِ يُرَدّانِ معاً أو لا يُرَدُّ أحدُهما: القيدُ بينَهما ١:١.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'telegram_update_receipts') as declared, (select count(*) from public.telegram_update_receipts) as rows`
- **يُقرأُ «تمَّت» بـ**: منعُ التكرارِ يبقى **في قاعدةٍ** لا في ذاكرةِ عمليّةٍ بعدَ التحويلِ — يُقاسُ بعمليّتَينِ منفصلتَينِ، وسقوطُه على نسخةٍ ثانيةٍ عطبٌ لا تفصيلٌ.

### `5.046-ticket_messages` — الجدولُ `ticket_messages` · الطورُ cutover · الرتبةُ 46 · `HANDOVER_WITH_OPAQUE_REFERENCE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.046-ticket_messages`): رسائلُ التذاكرِ تتبعُ التذاكرَ: تُنقَلُ معها ولا تُفرَّقُ عنها.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'ticket_messages') as declared, (select count(*) from public.ticket_messages) as rows`
- **يُقرأُ «تمَّت» بـ**: لا رسالةَ جديدةٌ تُكتَبُ محليّاً، ورسالةٌ تُكتَبُ وتُقرَأُ عبرَ CORE في اختبارِ تكاملٍ.

### `5.047-user_consents` — الجدولُ `user_consents` · الطورُ dual-read · الرتبةُ 47 · `READ_THROUGH_CORE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.047-user_consents`): الجدولُ المحليُّ **لا يُحذَفُ ولا صفٌّ منه** ألبتّةَ حتّى بعدَ قلبِ القارئِ: الصفُّ دليلٌ قانونيٌّ لا نسخةُ قراءةٍ، وحذفُه يُتلِفُ ما يُثبِتُ أنَّ الموافقةَ كانت. فالعودةُ إرجاعُ القارئِ إلى المحليِّ وحدَه، وهيَ مُتاحةٌ دائماً لأنَّ المحليَّ كاملٌ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'user_consents') as declared, (select count(*) from public.user_consents) as rows`
- **يُقرأُ «تمَّت» بـ**: موافقةٌ مسجَّلةٌ في MOVE تُقرأُ من CORE **بإصدارِها وختمِها الأصليِّ لا بختمِ النقلِ** في اختبارِ تكاملٍ؛ وحاجزُ `scripts/check-consent-documents.ts` يبقى نافذاً على سجلِّ الوثائقِ الجديدِ ولا يُلغى معَ الجدولِ. وما لا يُقبَلُ دليلاً: مطابقةُ أعدادِ الصفوفِ وحدَها — ختمٌ مُبدَّلٌ يُنتِجُ العددَ عينَه ويُتلِفُ الدليلَ.

### `5.048-user_notifications` — الجدولُ `user_notifications` · الطورُ cutover · الرتبةُ 48 · `DELEGATE_TO_CORE_CHANNEL`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `5.048-user_notifications`): سجلُّ إشعارٍ يُقرأُ ولا يُكتَبُ بعدَ التحويلِ؛ فالعودةُ إعادةُ الكتابةِ المحليّةِ.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'user_notifications') as declared, (select count(*) from public.user_notifications) as rows`
- **يُقرأُ «تمَّت» بـ**: إشعارُ مستخدمٍ يُقرأُ من CORE في اختبارِ تكاملٍ، ولا نوعَ إشعارٍ بلا قناةٍ مُعلَنةٍ — حاجزُ `F6-05` يبقى نافذاً على السجلِّ الجديدِ لا يُلغى معَ الجدولِ.

### `6.049-orders` — الجدولُ `orders` · الطورُ expand · الرتبةُ 49 · `SPLIT_TABLE`
- **خطوةُ الاسترجاعِ العكسيّةُ** (عكسُ `6.049-orders`): الشطرُ توسيعٌ محضٌ أوّلاً: `operational_jobs` يُكتَبُ فيه بالتزامنِ مع `orders` و`orders` مصدرُ الحقيقةِ، فالعودةُ إسقاطُ الكتابةِ الثانيةِ. **ولا يُقلَبُ مصدرُ الحقيقةِ ولا يُحذَفُ عمودٌ من `orders` في هذه الموجةِ**.
- **مِسبارُ التحقُّقِ (قراءةٌ فقط)**: `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'orders') as declared, (select count(*) from public.orders) as rows`
- **يُقرأُ «تمَّت» بـ**: كلُّ صفٍّ تنفيذيٍّ حيٍّ في `orders` له نظيرٌ في `operational_jobs` بحالةٍ مكافئةٍ، ورحلةٌ كاملةٌ تجري على النموذجِ الجديدِ في اختبارِ e2e — ولا يُقرأُ الشطرُ تامّاً ما دامَ `orders.rider_id` مُعلَناً في سجلِّ اختراقاتِ الحدِّ.

## ترتيبُ الاسترجاعِ (معكوسٌ)

1. عكسُ `6.049-orders`
2. عكسُ `5.048-user_notifications`
3. عكسُ `5.047-user_consents`
4. عكسُ `5.046-ticket_messages`
5. عكسُ `5.045-telegram_update_receipts`
6. عكسُ `5.044-telegram_update_jobs`
7. عكسُ `5.043-support_tickets`
8. عكسُ `5.042-subscription_notices`
9. عكسُ `5.041-saved_places`
10. عكسُ `5.040-safety_incident_deliveries`
11. عكسُ `5.039-notification_outbox`
12. عكسُ `5.038-notification_kind_policy`
13. عكسُ `5.037-broadcast_recipients`
14. عكسُ `5.036-broadcast_campaigns`
15. عكسُ `5.035-audit_log`
16. عكسُ `4.034-ratings`
17. عكسُ `4.033-identity_marks`
18. عكسُ `4.032-identity_hash_pepper`
19. عكسُ `4.031-drivers`
20. عكسُ `3.030-webhook_events`
21. عكسُ `3.029-unsubscribed_negotiations`
22. عكسُ `3.028-unsubscribed_claims`
23. عكسُ `3.027-subscriptions`
24. عكسُ `3.026-subscription_wallets`
25. عكسُ `3.025-subscription_wallet_entries`
26. عكسُ `3.024-subscription_refunds`
27. عكسُ `3.023-subscription_invoices`
28. عكسُ `3.022-provider_subscriptions`
29. عكسُ `3.021-provider_subscription_usage`
30. عكسُ `3.020-provider_subscription_plans`
31. عكسُ `3.019-provider_subscription_payment_results`
32. عكسُ `3.018-provider_subscription_ledger_intents`
33. عكسُ `3.017-provider_subscription_events`
34. عكسُ `3.016-provider_refunds`
35. عكسُ `3.015-platform_settings`
36. عكسُ `3.014-payment_transactions`
37. عكسُ `3.013-ledger_entries`
38. عكسُ `2.012-cities`
39. عكسُ `1.011-wasla_identities`
40. عكسُ `1.010-wasla_code_tombstones`
41. عكسُ `1.009-users`
42. عكسُ `1.008-riders`
43. عكسُ `1.007-network_relationships`
44. عكسُ `1.006-network_endorsements`
45. عكسُ `1.005-circles`
46. عكسُ `1.004-circle_members`
47. عكسُ `1.003-circle_consent_log`
48. عكسُ `1.002-admin_sessions`
49. عكسُ `1.001-admin_login_codes`
