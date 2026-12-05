# WR-82 — صفحتا `wasla-backup` لـGoogle OAuth Branding (2026-12-03)

## المطلوب من Google (مصدرُه: [Manage App Branding](https://support.google.com/cloud/answer/15549049))

- روابطُ الرئيسيّةِ وسياسةِ الخصوصيّةِ وشروطِ الخدمةِ مطلوبةٌ لكلِّ تطبيقٍ خارجيٍّ إنتاجيّ.
- الرئيسيّةُ على نطاقٍ مُتحقَّقٍ يملكُه المطوِّر، تصفُ التطبيق، ليست صفحةَ دخولٍ فقط، وتربطُ بسياسةِ الخصوصيّةِ نفسِها.
- السياسةُ على نطاقِ الرئيسيّةِ نفسِه ومربوطةٌ منها، وتعلنُ الوصولَ والاستخدامَ والحفظَ والمشاركةَ لبياناتِ مستخدمي Google.
- النطاقاتُ المعتمدةُ تُضافُ قبلَ الروابط، والتحقّقُ عبرَ Search Console.

## ما نُفِّذ

| المسار | الملفّ في `start-media` |
|---|---|
| `/wasla-backup` | `wasla-backup.html` |
| `/wasla-backup/privacy` | `wasla-backup-privacy.html` |
| `/wasla-backup.css` | `wasla-backup.css` |

- ملفّاتٌ ساكنةٌ بلا سكربت؛ CSP `default-src 'none'; style-src 'self'`؛ لا مرآةَ عدِّ زوّار.
- السياسةُ تطابقُ `OFFSITE-BACKUP.md`: نطاقُ `drive.file` وحدَه، تشفيرُ age وتوقيع، الرمزُ في `/etc/wasla` (root فقط)، وسائطُ المحادثةِ مستثناة، حذفُ النسخِ بعتباتِ `--min-age` الفعليّةِ في `offsite-backup.sh` (15 و57 و366 يومًا)، والرمزُ لا يُرسَلُ إلّا إلى OAuth لدى Google، والبيانُ غيرُ المشفّرِ معلَن، وسحبُ الإذنِ لا يحذفُ `rclone.conf*` تلقائيًّا.
- ملاحظة: جدولُ `OFFSITE-BACKUP.md` يقولُ 14 يومًا و8 أسابيع و12 شهرًا، والشيفرةُ تحذفُ بعدَ تجاوزِ 15 و57 و366 يومًا؛ السياسةُ تتبعُ الشيفرة.
- لا مساسَ بخدمةِ Waslah Publisher ولا بنوعِ المستخدمِ ونطاقاتِ OAuth.

## التحقّق

- `tests/unit/wr-82-wasla-backup-pages.test.ts` (9 حالات) ومعه اختباراتُ `partner-campaign` و`wr-34-chat-media` التي تقرأُ الملفَّ نفسَه: 60/60.
- `nginx -t` بالإعدادِ الجديدِ في حاويةٍ مؤقّتةٍ `nginx:1.29-alpine` على الخادم: ناجح.
- **النشر (2026-12-04، بعدَ دمجِ #822 في `523378bb`):** نسخةٌ احتياطيّةٌ `/opt/wasla/miniapp-nginx.conf.bak-20261204-wr82`، ونسخُ الملفّاتِ على المكانِ نفسِه (الـinode `20204481` ثابتٌ لأنّ الإعدادَ مركَّبٌ ملفًّا)، وبصماتُ الحاويةِ تطابقُ الدمج، و`nginx -t` ناجحٌ ثمّ `reload`.
- **الاختبارُ العامّ:** `/wasla-backup` و`/wasla-backup/privacy` ‏200 `text/html; charset=utf-8`، والشرطةُ الأخيرةُ 301 إلى المسارِ بلا شرطة، وCSP وHSTS وnosniff حاضرة؛ وبوكلاءِ Googlebot وGoogle-InspectionTool وGoogle-Site-Verification ‏200؛ والشهادةُ من الخادمِ (لا من بيئةِ الوكيلِ التي يعترضُها وسيطُ TLS): Let's Encrypt YE2 لـ`*.waslareev.dpdns.org` حتّى 2027-01-29، والتحقّقُ 0 (ok)، وTLS 1.3. و`/` و`/start` و`/partner` ‏200، و`publisher.../privacy.html` ‏200 لم يُمَسّ.
- **عيبٌ ظهرَ في الاختبارِ العامّ وأُصلِح هنا:** Cloudflare Email Obfuscation يحوّلُ روابطَ البريدِ إلى «[email protected]» ويحقنُ سكربتًا يحجبُه CSP، فلا يظهرُ عنوانُ التواصل؛ الإصلاحُ `<!--email_off-->` حولَ كلِّ رابط، بلا تغييرٍ في إعداداتِ Cloudflare.
- **ملاحظة:** `http://` يُخدَمُ 200 بلا تحويلٍ إلى HTTPS (إعدادُ «Always Use HTTPS» في Cloudflare)؛ الروابطُ المسجَّلةُ عندَ Google كلُّها `https://`، والتغييرُ إعدادٌ خارجيٌّ بقرارِ المالك.

## المتبقّي

- صفحةُ شروطِ الخدمة.
- تحقّقُ `waslareev.dpdns.org` في Search Console، وBranding، والشعار — بيدِ المالك.
