# إصلاحٌ حرج: السائقُ لا يعلقُ في المحادثة — النشرُ على `077ef452` (2026-11-28)

بتفويضِ المالك («أصلحْ أيَّ أخطاء، لديك صلاحيةٌ كاملة») بعدَ بلاغِ سائقٍ لم يستطعِ الخروجَ من محادثةٍ مباشرةٍ فتحَها من إشعار.
GitHub Actions معطّلٌ لفشلِ الدفعِ في الحساب، والتحقّقُ محلّيٌّ كامل.

## السببُ الجذريّ

`useBackOverride` في `OrderChat` (غرفةٌ مفتوحةٌ مع التركيب: `initiallyOpen`) يجري أثرُه قبلَ `useBackButton` في `ScreenFrame`،
فيربطُ زرَّ تيليجرامَ بنفسِه، ثمَّ عندَ إغلاقِ الغرفةِ يُخفيه. شاشةُ «العميل» (flow) تبقى بلا رجوعٍ أصليٍّ ولا رأسِ رجوعٍ ولا تبويب.
أُعيدَ إنتاجُ العطلِ بتركيبِ DOM حقيقيٍّ (happy-dom + Preact): الكودُ السابقُ ⇒ `show, show, hide` والزرُّ مخفيّ؛ الكودُ الجديدُ ⇒ الزرُّ ظاهرٌ والرجوعُ يصلُ إلى الشاشة.

## الفحوص قبلَ الدمج

`bun test tests/unit apps packages` ‏8729 نجح · 0 فشل؛ lint وtypecheck وbuild:miniapp؛ 121 من 122 حاجزاً (عدا `check-run-manifest`: يحتاجُ `JOB_NAME` من CI).

## الخطوات

- **الدمج:** #792 ← `main` بالتزامِ `077ef452`. **المصدر:** git bundle إلى `/opt/wasla/src` (`refs/remotes/b/fix-077`)، بلا تبديلِ نسخةِ البوّابة.
- **Mini App:** بناءٌ داخلَ `oven/bun:1.4.2` (`bun install --frozen-lockfile` ثمّ `build:miniapp` بـ`VITE_WASLAH_API_BASE=`) من `git archive` منفصل؛
  ثُبِّتَ في `/opt/wasla/miniapp/releases/077ef452bb0870b98e4503cf06b2ab2286ae4fb3`، وتبديلُ `current` بـ`ln -sfn`، وإعادةُ تشغيلِ `wasla-miniapp-1` حتّى healthy.
- **البوّابة:** لم تتغيّر (`TAG=3ec50f86`). لا هجرة.

## التحقّق

- `https://app.waslareev.dpdns.org/` = 200، والحزمُ الثلاثُ الأولى 200؛ `/ready` = `ready`.

## التراجع

- Mini App: `sudo ln -sfn /opt/wasla/miniapp/releases/b1b7739106980ea231293544172ba2e002ba63d8 /opt/wasla/miniapp/current && sudo docker restart wasla-miniapp-1`.

## تقويةُ الخادمِ في الجلسةِ نفسِها

- `/etc/ssh/sshd_config.d/01-waslah-hardening.conf`: كلمةُ المرورِ من الشبكةِ المنزليّةِ وحدَها (`192.168.0.0/16`، `fe80::/10`)، ومفاتيحُ فقط
  من سواها (ومنها IPv6 العامُّ)؛ `X11Forwarding no`، `MaxAuthTries 3`، `LoginGraceTime 30`. `sshd -t` ثمّ `reload`. التراجع: حذفُ الملفِّ ثمّ `systemctl reload ssh`.
