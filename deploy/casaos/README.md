# نسختانِ من البوابةِ على خادمِ CasaOS وبابُها العامّ (ADR 0292 · ADR 0293)

مقطعُ compose وإعدادُ HAProxy لنشرِ نسختَين من البوابةِ خلفَ موزِّعٍ على المنفذِ الذي كانت تنشرُه النسخةُ الواحدةُ (`127.0.0.1:8080`). لا منفذَ جديدٌ ولا مساسَ بحاوياتِ المالك.

## الملفّات

| الملفّ | مكانُه على الخادم |
|---|---|
| `compose.gateways.yml` | يحلُّ محلَّ الخدمةِ `gateway` في `/opt/wasla/compose.yml` |
| `haproxy.cfg` | `/opt/wasla/haproxy.cfg` |
| — | `/etc/wasla/signal.env` (600): `INTERNAL_SIGNAL_SECRET` عشوائيٌّ يُولَّدُ على الخادمِ ولا يُطبَع |

## الشروط (يرفضُ الإقلاعُ بدونها)

- `PROCESS_TOPOLOGY=multi-process` و`SESSION_STORE=redis`.
- `GATEWAY_INTERNAL_URL` بعنوانَي النسختَين، و`INTERNAL_SIGNAL_SECRET` بطولِ 16 حرفاً فأكثر (`MULTI_PROCESS_WITHOUT_PEER_SIGNAL`).
- `RUN_WORKER_IN_GATEWAY=true` في `gateway-1` وحدَها.
- الصورةُ تعملُ بالمستخدمِ `bun` (uid 1000) لا الجذر منذ 2026-12-16 (`USER bun` في `docker/Dockerfile.*`). البوّابةُ بلا مجلّدٍ مركَّبٍ تكتبُ فيه؛ فإن رُكِّبَ مجلّدٌ لاحقًا (مثل `BACKUP_LOCAL_DIR`) وجبَ أن يكونَ قابلًا للكتابةِ لـuid 1000. **لم يُبنَ الإصدارُ الجديدُ على الخادمِ بعد** — أوّلُ بناءٍ بعدَ الدمجِ يتحقّقُ من `/ready` كالمعتاد، والعودةُ بالوسمِ السابق.

## النشر

1. نسخةٌ احتياطيّة: `compose.yml` و`gateway.env` و`pg_dump -Fc` في `/opt/wasla/backups/pre-multi-<ts>/`، والتحقّقُ منها بـ`pg_restore -l`.
2. بناءُ الصورةِ من `/opt/wasla/src` عندَ الالتزامِ المدموج: `wasla/gateway:<sha>`.
3. كتابةُ `signal.env` و`haproxy.cfg`، واستبدالُ مقطعِ `gateway` في `compose.yml`.
4. `docker compose up -d --remove-orphans gateway-1 gateway-2 lb`، ثمّ التحقّقُ من:
   - `/ready` عبرَ الموزِّع = 200، والنسختانِ صحّيّتان.
   - نبضُ العاملِ في `job_heartbeats` من `gateway-1` وحدَها.
   - غيابُ `SINGLE_INSTANCE_INVARIANT` من السجلّ.

## العودة

```sh
sudo cp /opt/wasla/backups/pre-multi-<ts>/compose.yml /opt/wasla/compose.yml
sudo docker compose -f /opt/wasla/compose.yml up -d --remove-orphans
```

`--remove-orphans` يُزيلُ `gateway-1` و`gateway-2` و`lb`، ويُعيدُ `gateway` الواحدةَ على `127.0.0.1:8080`.

## البابُ العامّ (ADR 0293)

- نفقٌ سريعٌ (`tunnel/wasla-public-tunnel.service`) إلى `127.0.0.1:8443`، وهي الواجهةُ العامّةُ `public_front` في `haproxy.cfg`. لا منفذَ خارجيٌّ ولا DNS.
- الواجهةُ العامّةُ ترفضُ ما لا يحملُ `Cf-Connecting-Ip`، وتحجبُ `/internal` و`/metrics` و`/admin`، وتُمرِّرُ إلى البوّابةِ القائمةَ البيضاءَ فقط. وما عداها يذهبُ إلى `miniapp` (`miniapp-nginx.conf`).
- Mini App تُبنى بـ`VITE_WASLAH_API_BASE=` (الأصلُ نفسُه) في `/opt/wasla/miniapp/releases/<sha>`، والرابطُ `current` يشيرُ إلى الإصدارِ المنشور. **وبعدَ تبديلِ `current` أعِدْ `docker restart wasla-miniapp-1`**: ربطُ المجلّدِ يحلُّ الرابطَ الرمزيَّ عندَ الإقلاع، فتبقى الحاويةُ تخدمُ الإصدارَ القديمَ حتّى تُعاد (مقيس 2026-11-01).
- `wasla-tunnel-sync.timer` (60ث) ينسخُ رابطَ النفقِ إلى `/etc/wasla/public.env` (`MINIAPP_URL`)، ويُعيدُ `gateway-1` ثمّ `gateway-2`، ويضبطُ webhook البوتين.
- تثبيت: انسخ ملفّاتِ `tunnel/*.service` و`*.timer` إلى `/etc/systemd/system/`، والسكربتَ إلى `/usr/local/sbin/`، ثمّ نفّذ `systemctl enable --now wasla-public-tunnel wasla-tunnel-sync.timer`.

## النطاقُ الثابتُ ولوحةُ الإدارة (ADR 0295)

- نفقُ Cloudflare المسمّى (تطبيقُ CasaOS `cloudflared`، شبكةُ المضيف) يوجّه: `app.waslareev.dpdns.org` و`api.waslareev.dpdns.org` ← `http://192.168.0.135:8443`، و`admin.waslareev.dpdns.org` ← `http://192.168.0.135:8444`. **`http://` لا `https://`**: المنفذانِ يتكلّمانِ HTTP، وTLS عند Cloudflare.
- `8443` و`8444` منشورانِ على `0.0.0.0`، وHAProxy يرفضُ (403) كلَّ مصدرٍ غيرِ المضيفِ (`acl from_host`) قبلَ فحصِ `Cf-Connecting-Ip`.
- «الشبكاتُ الموثوقةُ» في `from_host` هيَ loopback وعنوانُ المضيفِ المحلّيّ ونطاقا شبكاتِ wasla نفسِها (`172.21.0.0/16` لـinternal و`172.22.0.0/16` لـegress، يُثبِّتُهما مقطعُ `networks:` أعلاه في compose.gateways.yml) — **لا `172.16.0.0/12`** التي كانت تثقُ بكلِّ حاوياتِ المضيفِ أياً كانَ تطبيقُها. حارسٌ ثابتٌ في CI: `tests/haproxy-trusted-acl-test.sh` (سيرُ `haproxy-trusted-acl`).
- نشرُ التضييقِ (بعدَ دمجِه): تثبيتُ النطاقَينِ في قسمِ `networks:` بـ`/opt/wasla/compose.yml` كما في التعليقِ أعلى compose.gateways.yml، ونسخُ `haproxy.cfg` المحدَّثِ إلى `/opt/wasla/haproxy.cfg`، ثمّ `sudo docker compose -f /opt/wasla/compose.yml up -d lb` — لا يُمسُّ سوى `lb`. والتحقّقُ بعدها: `https://api.waslareev.dpdns.org/ready` = 200 (كلامُ cloudflared عبرَ جسرِ egress لم يَنكسِر).
- `admin_front` (`:8444`) لا يمرّرُ إلّا `/admin`، و`/` ← `/admin`، وما سواهما 404. الدخولُ: `/admin/login` برمزٍ يصلُ إلى حسابِ المسؤولِ في تيليجرام.
- `/etc/wasla/ingress.env` بسطر `PUBLIC_BASE_URL=https://app.waslareev.dpdns.org` يجعلُ `wasla-tunnel-sync` يكتبُ النطاقَ الثابتَ بدلَ رابطِ النفقِ السريع. بعدَ تغييرِه: `systemctl start wasla-tunnel-sync.service`.

## تفعيلُ مدينةٍ أثناءَ التشغيل

العاملُ يعيدُ حسابَ مهامِّ المدنِ كلَّ 60 ثانية (`embedded_worker.jobs_reconciled` في السجلّ). لكن بينَ التفعيلِ وأوّلِ شوطٍ لمهامِّ المدينة، قد يبقى `/ready` فاشلًا في النسختَين حتّى دقيقةٍ أو أكثرَ قليلًا («لا نبضةَ لها»)، ويُخرجُهما HAProxy خلالَها. **فعِّلِ المدنَ قبلَ فتحِ التجربةِ أو في وقتٍ هادئ.** وإيقافُ مدينةٍ لا يُزيلُ مهامَّها إلّا بإعادةِ `gateway-1`:

```sh
sudo docker compose -f /opt/wasla/compose.yml restart gateway-1
```

## العاملُ نقطةُ فشلٍ مفردة

إيقافُ `gateway-1` لا يُسقِطُ الخدمة: `gateway-2` تخدمُ بحالةِ `degraded`. لكنّ انتهاءَ العروضِ وإعادةَ التوزيعِ والجدولةَ تتوقّفُ حتى تعود. فلا تُوقِفْها أثناءَ التجربةِ إلّا للنشر.

## عودةُ البابِ العامّ

```sh
sudo systemctl disable --now wasla-tunnel-sync.timer wasla-public-tunnel
sudo cp /opt/wasla/compose.yml.bak-pre-ingress /opt/wasla/compose.yml
sudo cp /opt/wasla/haproxy.cfg.bak-pre-ingress /opt/wasla/haproxy.cfg
sudo docker compose -f /opt/wasla/compose.yml up -d --remove-orphans
```

## النسخةُ خارجَ الموقع (ADR 0297 · ADR 0298)

age ← Google Drive المالك، ببيانٍ يوقّعُه الخادم، وتحقّقٍ بعدَ كلِّ رفع، وتمرينِ استعادةٍ يُقارَنُ بلقطةِ الصفوفِ في النسخةِ نفسِها: [`OFFSITE-BACKUP.md`](OFFSITE-BACKUP.md).

- حقيبةُ اللابتوب: `bash laptop/build-kit.sh OUT.zip` (حتميّة، ودليلُها [`laptop/README-AR.md`](laptop/README-AR.md)).
  - تثبّتُ مفتاحَ SSH للخادمِ بتحقّقٍ مستقلٍّ من المالكِ قبلَ أيِّ اتصال (`laptop/wasla-laptop-lib.sh`، [ADR 0299](../../docs/adr/0299-casaos-offsite-laptop-ssh-host-key-pinning.md)).
- `shim-overlay/Dockerfile`: نسخةٌ من `/opt/wasla/shim-overlay/Dockerfile` في الإنتاج، ليُعادَ بناؤه عندَ الاستعادةِ على خادمٍ جديد.
- الاختبارات (على الخادم، لا تمسُّ الإنتاج): `sudo bash tests/offsite-selftest.sh OUT`. واتصالٌ حقيقيٌّ من اللابتوب: `tests/offsite-laptop-e2e-server.sh up|down` على الخادم مع `tests/offsite-laptop-e2e-client.sh` على اللابتوب. وللقراءةِ فقط من الإنتاجِ إلى «Drive» محلّيّ: `sudo bash tests/offsite-prod-readonly-sim.sh OUT`. وحقيبةُ اللابتوبِ على Windows (Git Bash، age وrclone أصليّان، خادمٌ محاكًى): مسارُ CI `.github/workflows/offsite-kit-windows.yml` يشغّلُ `tests/offsite-kit-windows-test.sh` على حقيبةٍ مبنيّةٍ بـ`build-kit.sh` وأدلّةٍ من `tests/offsite-kit-fixtures.sh`.

## Image pins (WR-NONE · 2026-12-17 · PR #90)

Every public image in `deploy/casaos/compose.*.yml`, `deploy/casaos/storage-restore-drill.sh` and `docker/**/Dockerfile*` is pinned `tag@sha256:<digest>`; `tests/unit/deploy-image-pins.test.ts` fails on any unpinned reference. Pinned: `postgres:17-alpine@sha256:af0fdbc8…8428`, `haproxy:3.2-alpine@sha256:b3e936bc…6e98721`, `nginx:1.29-alpine@sha256:56168782…b830de`, `oven/bun:1.4.5@sha256:3aa040e5…62b2ee18`. To move a pin: resolve the new digest, change tag and digest together, run `bun test tests/unit/deploy-image-pins.test.ts`.
