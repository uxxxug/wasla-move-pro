#!/usr/bin/env bash
# scripts/ci/core-live-up.sh — خادمُ WASLA CORE حقيقيٌّ على loopback لرحلةِ ربطِ الحسابِ (WR-87).
#
# ينشئُ بأوراقِ اعتمادٍ مؤقّتةٍ تُسَكُّ هنا ولا توجدُ قبلَه:
#   1. قاعدةَ CORE الخاصّةَ (`$CORE_LIVE_DB`، افتراضيًّا `movepro_core_live`) مهجَّرةً بمُطبِّقِ CORE نفسِه؛
#   2. منظّمةً، واعتمادَ خدمةٍ `wasla-move` بدورِ `service` (ما يستعملُه Move في الإنتاج)، واعتمادَ
#      `platform_admin` يُنشئُ مراجِعًا بشريًّا بدورِ `support_agent` (مراجِعُ حالاتِ الربطِ في CORE) — بأوامرِ CORE نفسِها؛
#   3. واجهةَ CORE (`node dist/server.js` بـ`NODE_ENV=production` فيرفضُ CORE الخلفيّةَ الذاكريّة).
#
# المخرَج: `$CORE_LIVE_WORK/env` (KEY=VALUE، وضعُ 600)، وتحتَ GitHub Actions الأسطرُ نفسُها في
# `$GITHUB_ENV` بعدَ إخفاءِ كلِّ رمز. لا شيءَ هنا يطبعُ رمزًا.
#
# يرفضُ أيَّ مضيفِ قاعدةٍ غيرَ loopback: لا يُوجَّهُ إلى قاعدةٍ مشتركةٍ ولا إنتاجيّةٍ أبدًا.
#
# المطلوب: CORE_DIR (نسخةٌ مبنيّةٌ من wasla-core)، PG_ADMIN_URL (postgres://user:pass@127.0.0.1:5432 بلا قاعدة).
# النمطُ منقولٌ من `wasla-trust/scripts/ci/core-live/up.sh`.
set -euo pipefail

: "${CORE_DIR:?CORE_DIR مطلوب (نسخةٌ مبنيّةٌ من wasla-core)}"
: "${PG_ADMIN_URL:?PG_ADMIN_URL مطلوب (postgres://user:pass@127.0.0.1:5432)}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="${CORE_LIVE_WORK:-$ROOT/.core-live}"
CORE_PORT="${CORE_LIVE_PORT:-18091}"
CORE_DB_NAME="${CORE_LIVE_DB:-movepro_core_live}"
mkdir -p "$WORK/logs"

host="$(printf '%s' "$PG_ADMIN_URL" | sed -E 's#^[a-z]+://([^@]*@)?([^:/]+).*#\2#')"
case "$host" in
  127.0.0.1|localhost) ;;
  *) echo "core-live: يُرفَضُ مضيفُ قاعدةٍ غيرُ loopback '$host'" >&2; exit 2 ;;
esac
case "$CORE_DB_NAME" in
  movepro_*) ;;
  *) echo "core-live: اسمُ قاعدةِ CORE يجبُ أن يبدأ بـ movepro_ ('$CORE_DB_NAME')" >&2; exit 2 ;;
esac

log() { printf 'core-live: %s\n' "$*"; }
psql_admin() { PGOPTIONS="-c client_min_messages=warning" psql "$PG_ADMIN_URL/postgres" -v ON_ERROR_STOP=1 -qAtc "$1"; }

psql_admin "DROP DATABASE IF EXISTS $CORE_DB_NAME WITH (FORCE)"
psql_admin "CREATE DATABASE $CORE_DB_NAME"
CORE_DB="$PG_ADMIN_URL/$CORE_DB_NAME"

log "هجراتُ CORE ($(git -C "$CORE_DIR" rev-parse HEAD))"
( cd "$CORE_DIR" && DATABASE_URL="$CORE_DB" node scripts/db-migrate.mjs up ) >"$WORK/logs/core-migrate.log"
tail -n 1 "$WORK/logs/core-migrate.log"

json_field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s)[process.argv[1]];if(v===undefined){process.exit(3)}process.stdout.write(String(v))})' "$1"; }

ORG="$(cd "$CORE_DIR" && DATABASE_URL="$CORE_DB" node dist/platform/bootstrap/organization-main.js --key movepro-core-live --name "Move Pro Core Live" --country SA | json_field organization_id)"
credential() {
  ( cd "$CORE_DIR" && DATABASE_URL="$CORE_DB" node dist/platform/bootstrap/main.js --service-name "$1" --organization "$ORG" --roles "$2" ) | json_field access_token
}
MOVE_TOKEN="$(credential wasla-move service)"
ADMIN_TOKEN="$(credential movepro-core-live-admin platform_admin)"

if [ -f "$WORK/core-api.pid" ]; then kill "$(cat "$WORK/core-api.pid")" 2>/dev/null || true; fi
( env -C "$CORE_DIR" NODE_ENV=production DATABASE_URL="$CORE_DB" PORT="$CORE_PORT" node dist/server.js >"$WORK/logs/core-api.log" 2>&1 & echo $! >"$WORK/core-api.pid" )
for _ in $(seq 1 120); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$CORE_PORT/health" 2>/dev/null; then up=1; break; fi
  sleep 0.5
done
if [ -z "${up:-}" ]; then
  echo "core-live: لم يقمْ CORE على :$CORE_PORT" >&2
  tail -n 50 "$WORK/logs/core-api.log" >&2 || true
  exit 1
fi

# مراجِعُ CORE **إنسانٌ** لا خدمة (CORE يرفضُ إسنادَ حالةٍ لمبدأِ خدمة): هويّةٌ بقناةِ `partner_api`، ثمّ عضويّةُ
# `support_agent` يمنحُها اعتمادُ `platform_admin`، ثمّ جلسةٌ له — كلُّها عبرَ واجهةِ CORE العامّة.
api() { curl -fsS -X POST -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' -d "$2" "http://127.0.0.1:$CORE_PORT$1"; }
REVIEWER_PRINCIPAL="$(curl -fsS -X POST -H 'content-type: application/json' \
  -d '{"channel_type":"partner_api","external_id":"movepro-core-live-reviewer","display_name":"Move Pro core-live reviewer"}' \
  "http://127.0.0.1:$CORE_PORT/v1/identities" | json_field principal_id)"
api /v1/memberships "{\"principal_id\":\"$REVIEWER_PRINCIPAL\",\"organization_id\":\"$ORG\",\"roles\":[\"support_agent\"]}" >/dev/null
REVIEWER_TOKEN="$(api /v1/sessions "{\"principal_id\":\"$REVIEWER_PRINCIPAL\",\"channel_type\":\"partner_api\"}" | json_field access_token)"

ENV_FILE="$WORK/env"
umask 077
{
  echo "CORE_LIVE_URL=http://127.0.0.1:$CORE_PORT"
  echo "CORE_LIVE_MOVE_TOKEN=$MOVE_TOKEN"
  echo "CORE_LIVE_REVIEWER_TOKEN=$REVIEWER_TOKEN"
  echo "CORE_LIVE_REVIEWER_PRINCIPAL=$REVIEWER_PRINCIPAL"
  echo "CORE_LIVE_SHA=$(git -C "$CORE_DIR" rev-parse HEAD)"
} >"$ENV_FILE"
chmod 600 "$ENV_FILE"
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "::add-mask::$MOVE_TOKEN"
  echo "::add-mask::$REVIEWER_TOKEN"
  echo "::add-mask::$ADMIN_TOKEN"
  cat "$ENV_FILE" >>"$GITHUB_ENV"
fi
log "CORE على http://127.0.0.1:$CORE_PORT — الرموزُ في $ENV_FILE (لا تُطبَع)"
