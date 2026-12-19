-- migration-phase: contract
-- -----------------------------------------------------------------------------
-- الغرض: إيقافُ جسرِ ربطِ الهويّةِ التلقائيِّ بـCORE (`move.identity.linked` ←→
--   `core.identity.linked`) — قرارُ المالك §6.2 (2026-12-19): هويّةٌ جديدةٌ مستقلّةٌ،
--   لا ربطَ تلقائيَّ بين المنتجات، ولا `legacy_id`. CORE يُزيلُ الحدثَين وعقدَيهما في
--   ADR 0037 (waslah-app/core، `fix/remove-legacy-identity`).
-- الحالة: منفّذ فعلياً — يُطبَّقُ على قاعدةِ التكاملِ المؤجَّلةِ فقط (ADR-W04).
--
-- ما تفعلُه: تحذفُ الدوالَّ الخمسَ التي تكتبُ الطلبَ أو تستهلكُ الجوابَ أو تُصالِحُ:
--   `enqueue_move_identity_linked` · `link_wasla_identity_to_core` ·
--   `link_wasla_identity_to_core_keyed` · `apply_core_identity_linked` ·
--   `reconcile_core_identity_links`. فلا كاتبَ لـ`move.identity.linked` يبقى، ولا
--   مستهلِكَ لـ`core.identity.linked`.
--
-- ما لا تفعلُه، عمداً:
--   * لا تحذفُ عموداً ولا صفّاً: `wasla_identities.core_identity_id` وفهرسُه الفريدُ،
--     وصفوفُ `move_event_outbox`/`core_event_inbox` التاريخيّةُ بالنوعَين، تبقى سجلّاً
--     تاريخيّاً (قرارُ المالك: يُحفَظُ سجلُّ التدقيقِ ولا تُحذَفُ بياناتٌ حقيقيّةٌ).
--   * لا تُضيِّقُ قيدَي `event_type`: تضييقُهما يرفضُ الصفوفَ التاريخيّةَ عندَ المصادقة.
--     القيدُ يقبلُ النوعَين ولا كاتبَ لهما؛ والبابُ التطبيقيُّ (`CONSUMED_CORE_EVENT_TYPES`)
--     يرفضُ `core.identity.linked` قبلَ الإيداعِ (`unsupported_event_type`).
-- العودة: إعادةُ تطبيقِ نصوصِ الدوالِّ من `20261213120000_i1_move_identity_linked.sql`
--   و`20261214120000_p17_core_identity_linked.sql` — بلا فقدِ بيانات.
-- -----------------------------------------------------------------------------
drop function if exists reconcile_core_identity_links(text, interval, integer, integer);
drop function if exists link_wasla_identity_to_core_keyed(uuid, text, text, text, text);
drop function if exists link_wasla_identity_to_core(uuid, text, text, text);
drop function if exists apply_core_identity_linked(uuid);
drop function if exists enqueue_move_identity_linked(text, text, text, text, text, text, timestamptz);
