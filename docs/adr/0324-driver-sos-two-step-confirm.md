# 0324 — تأكيدُ استغاثةِ السائقِ بخطوتَين (مُلحَقٌ بـ ADR 0226)

| الحقلُ | القيمةُ |
|---|---|
| الحالةُ | مقبولٌ — اعتمدَه المالكُ في مراجعةِ PR #795 (`WR-61` · 2026-11-30): «اعتمد تأكيد SOS بخطوتين للسائق» |
| التاريخُ | 2026-11-30 |
| السياقُ | `WR-61` · FX-01 · Wasla Trust 1A · المجموعة 1 |
| المرتبطُ | `ADR 0226` (يُحدِّثُ حالاتِه ولا ينسخُه) · `DEC-29` · `F12-22` · `JobScreen.tsx` · `job-view.ts` · `tests/unit/driver-sos-button-view.test.ts` · `apps/miniapp/src/surfaces/driver/job/job-screen-behavior.test.tsx` |

## القرارُ

زرُّ استغاثةِ السائقِ في `JobScreen.tsx` **لا يُرسِلُ بلمسةٍ واحدة**: اللمسةُ الأولى تُسلِّحُ
(`armed`) وتعرضُ سؤالَ التأكيدِ وزرَّي «أرسِل» و«تراجع»، وزرُّ التأكيدِ وحدَه يستدعي
`POST /v1/driver/safety/sos`. وهوَ ما تفعلُه استغاثةُ الراكبِ (`SosCard.tsx`) أصلًا.

## الحالاتُ بعدَ هذا القرارِ

تُحدِّثُ قائمةَ `ADR 0226` §التصميم: كانت `idle → busy → sent | refused | failed`، وصارت:

```text
idle ──لمسة──▶ armed ──«أرسِل»──▶ busy ──▶ sent(created) | sent(alreadyOpen) | refused | failed
                 │
                 └──«تراجع» أو Escape──▶ idle
refused | failed ──لمسة──▶ armed            (لا إرسالَ مباشرٌ بعدَ رفضٍ أو فشلٍ)
```

| الحالةُ | `sosStateKey` | `isSosButtonDisabled` |
|---|---|---|
| `idle` | `null` | `false` |
| `armed` | `driver.job.sos.confirmQuestion` | `false` — زرُّ التأكيدِ هوَ الذي يُرسِل |
| `busy` | `null` | `true` |
| `sent` | `driver.job.sos.sent` أو `driver.job.sos.alreadyOpen` | `true` |
| `refused` | `driver.job.sos.refused` | `false` |
| `failed` | `driver.job.sos.failed` | `false` |

- **نموذجٌ واحدٌ**: `SosButtonState` في `job-view.ts` يحملُ `armed`، و`JobScreen.tsx` يستعملُه
  ويستعملُ `sosStateKey` و`isSosButtonDisabled` بدلَ نوعٍ محلّيٍّ ثانٍ.
- **لا مهلةَ إلغاءٍ تلقائيّة**: يبقى مُسلَّحًا حتّى يؤكِّدَ السائقُ أو يتراجع.
- **الوصوليّة**: عندَ التسليحِ ينتقلُ التركيزُ إلى زرِّ التأكيد، وهوَ موصوفٌ بالسؤالِ
  (`aria-describedby`) فيقولُه قارئُ الشاشةِ معه. و`Escape` على زرِّ التأكيدِ أو «تراجع» تراجعٌ كزرِّ
  «تراجع» الظاهر، وبعدَ التراجعِ يعودُ التركيزُ إلى زرِّ الاستغاثة. وزرُّ «جارٍ الإرسال» يحملُ
  `aria-busy="true"`. (لا `div role="group"`: حاجزُ Biome `useSemanticElements` يطلبُ `fieldset`،
  وإطارُه الافتراضيُّ يُغيِّرُ مظهرَ الشريط — والمالكُ طلبَ ألّا يُعادَ تصميمُه.)

## ما لا يتغيّرُ

- **عقدُ الـAPI ومسارُ الإرسالِ وسلوكُ الخادم**: النداءُ نفسُه (`triggerDriverSos` ← `POST
  /v1/driver/safety/sos` ← `trigger_sos`) مرّةً واحدةً بعدَ التأكيد.
- **ما تكتبُه القاعدة** (قراءةٌ لأحدثِ تعريفٍ لـ`trigger_sos(uuid, bigint, text, text)` في
  `supabase/migrations/20260920180000_pd_020_safety_channel.sql`، بلا تنفيذ): صفٌّ في
  `safety_incidents` وصفٌّ في `notification_outbox` (أو إعادةُ إيداعِ الإشعارِ وحدَه لبلاغٍ قائمٍ
  ضمنَ نافذةِ التكرار). **ولا تكتبُ في `audit_log`**. ومُشغِّلاتُ `notification_outbox` الخمسةُ
  (`set_updated_at` · `classify` · `backpressure_defer` · `set_request_id` · `record_in_center`) لا تكتبُ
  فيه، و`record_in_center` يخرجُ بلا كتابةٍ حينَ يغيبُ `recipient_user_id` — وهوَ غائبٌ في هذا الإيداع.
  ولا مُشغِّلَ على `safety_incidents` إلّا `set_updated_at` (قبلَ التحديث). وهذا القرارُ لا يُغيِّرُ ذلك.

## العواقبُ

- لمسةٌ عابرةٌ أثناءَ القيادةِ لا تُوقِظُ فريقَ الإسناد. والكلفةُ لمسةٌ ثانيةٌ في الطوارئِ الحقيقيّة،
  وزرُّ التأكيدِ في الموضعِ نفسِه ومُركَّزٌ فلا بحثَ عنه.
- الاختباراتُ: حالاتُ النموذجِ في `tests/unit/driver-sos-button-view.test.ts` (ومنها `armed`)،
  والتدفّقُ السلوكيُّ على الشاشةِ الحقيقيّةِ في `job-screen-behavior.test.tsx`.

## ملحق (2026-11-30 · `WR-63`): أثرُ تدقيقِ الاستغاثة — `safety_incidents` للاستقبالِ و`audit_log` لأفعالِ الموظفين

**الحالةُ:** مقبولٌ — قرارُ المالكِ «القرار 1» (الخيار 1) في
[`docs/trust-network/01-vision-architecture-v3.md`](../trust-network/01-vision-architecture-v3.md) §4.1،
وأمرَ بتوثيقِه في الدفعةِ 2 بعدَ دمجِ PR #797. **وثيقةٌ لا شيفرة**: لا يُمَسُّ `trigger_sos` ولا
`safety_incidents` ولا `audit_log` ولا مسارُ `/sos` ولا حاجزُ `check-sos-intake-isolation.ts`.

**القرار:**

1. **الاستقبالُ أثرُه `safety_incidents` وحدَه** (`20260813020000_safety_sos_outbox.sql`): صفٌّ واحدٌ
   بلحظةِ الاستقبالِ والمبلِّغِ ودورِه والسببِ والموقع، ومعَه إيداعُ `notification_outbox` لإيقاظِ
   الإسناد. ولا يكتبُ `trigger_sos` حدثَ استقبالٍ ثانيًا في `audit_log`.
2. **أفعالُ الموظفين على البلاغِ أثرُها `audit_log`** بموجبِ `SEC-12` (`ADR 0136` ·
   `20260916210100_sec12_safety_incident_audit_trail.sql`): `safety.incident_claimed` و
   `safety.incident_resolved` بـ`decision` و`reporter_blocked`، في المعاملةِ نفسِها مع الفعل.

**لماذا لا كتابةَ ثانيةٌ في الاستقبال:** `ADR 0077` (`F8-05`) أنزلَ نقاطَ إخفاقِ الاستقبالِ إلى انتظارٍ
واحدٍ هوَ `trigger_sos` نفسُه، وكتابةٌ إضافيّةٌ في `audit_log` داخلَه تُعيدُ نقطةَ إخفاقٍ ثانيةً قد
تُسقِطُ بلاغَ طوارئ، وتُكرِّرُ ما يحفظُه صفُّ `safety_incidents` أصلًا.

**فجوتانِ مُعلَنتانِ لا تُعالَجانِ هنا** (تُفتَحانِ في طلبِ دمجٍ أمنيٍّ مستقلٍّ إن ظهرَ متطلَّبٌ محدَّد):
الضغطاتُ المكرَّرةُ داخلَ نافذةِ المنعِ لا تتركُ أثرًا دائمًا خارجَ `notification_outbox`، وصفُّ
`safety_incidents` بلا `request_id` مباشر.
