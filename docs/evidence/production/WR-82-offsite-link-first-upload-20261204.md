# WR-82 · ربطُ النسخِ الخارجيِّ بـGoogle Drive وتفعيلُه — 2026-12-04

لا أسرارَ في هذا الملفّ (لا client secret ولا رمزَ تحديثٍ ولا مفتاحَ age خاصّ).

## الحالةُ عندَ الاستلام
- السكربتاتُ في `/opt/wasla` تطابقُ `main` (sha256)، عدا `OFFSITE-BACKUP.md` (أقدم).
- `offsite-setup.sh --status` → `stage=unlinked`؛ لا `offsite.env` ولا `rclone.conf`. النسخُ الليليُّ محلّيٌّ فقط.
- مشروعُ OAuth `wasla-backup-516702`: الحالةُ **Testing**، صفحتا Homepage/Privacy فارغتان، ولا نطاقاتٍ في Data Access.

## OAuth
- Branding: Homepage `https://app.waslareev.dpdns.org/wasla-backup`، Privacy `https://app.waslareev.dpdns.org/wasla-backup/privacy` (PR #822/#823، HTTP 200)، النطاقُ المعتمدُ `waslareev.dpdns.org`.
- Data Access: `https://www.googleapis.com/auth/drive.file` وحدَه (non-sensitive).
- Publish → **In production** (External). العميلُ نفسُه (Desktop) أُبقيَ، وأُعيدَت تسميتُه `wasla-backup-desktop`. لم يُنشأ عميلٌ جديد.
- سرٌّ جديدٌ للعميلِ نفسِه (****ymFY) لأنّ الأصليَّ لم يكن متاحاً؛ القديمُ (****c3p1) معطَّل.
- التفويضُ تمَّ بعدَ النشر (05:47 UTC)، فرمزُ التحديثِ لا ينتهي بعدَ 7 أيّام.

## الربطُ وأوّلُ رفع
```
setup link-ok remote=wasla-gdrive folder=WASLA-Backups uploads=0
offsite-first-ok name=wasla-20261204T033525Z.tar.age bytes=6954856 sha256=7c80019a3c009e99 signed=yes drive_md5=ok drive_sha256=ok tiers=daily
```
بصمةُ مفتاحِ التوقيعِ المثبَّتةُ على اللابتوب: `SHA256:Z/8ZRUIQet6LuLUO49sg0kpbhUufBo/HnyqkbfGzZIo`.

## اختبارُ الاستعادة (من Drive إلى بيئةٍ معزولة)
`fetch md5 ok · provenance-ok · sha256 ok · decrypt-ok · tar-ok members=12 · integrity-ok files=11 · config-ok files=12 · storage-tar-ok files=8`
App DB: 153/153 جدولاً، 44242 صفّاً، فروق 0 → MATCH. Storage DB: 10 جداول، 86 صفّاً → MATCH.
`drill-PASS` · `offsite-drill-PASS backup=20261204T033525Z` · EXIT=0.

## التفعيلُ الليليّ
```
setup nightly-enabled first_upload=20261204T033525Z   → stage=enabled nightly=on
wasla-backup.timer: 03:30 UTC, RandomizedDelaySec=10m, Persistent=true
```
تشغيلٌ يدويٌّ للخدمةِ نفسِها (مسارُ المؤقّت):
```
offsite-ok name=wasla-20261204T055406Z.tar.age bytes=6954856 sha256=5a9da628ce1239da signed=yes drive_md5=ok drive_sha256=ok tiers=daily,weekly,monthly(seed)
remote_counts: daily=2 weekly=1 monthly=1 · Result=success
```
اختبارُ فشلٍ (`RCLONE_CONFIG_FILE=/nonexistent`): `offsite-fail stage=credential_changed`، `status=1/FAILURE`، و`last-ok.json` لم يتغيّر.

## الاحتفاظ
المصدرُ التشغيليُّ `offsite-backup.sh`: `--min-age 15d / 57d / 366d`، وهي نفسُها في سياسةِ الخصوصيّةِ المنشورة. الوثائقُ كانت تقولُ 14 يوماً / 8 أسابيع / 12 شهراً؛ صُحِّحَت الوثائقُ لتطابقَ الكود، ولم تُغيَّر أيُّ قيمةٍ تشغيليّة. الاحتفاظُ المحلّيُّ 14 يوماً كما هو.
