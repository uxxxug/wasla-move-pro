#!/usr/bin/env bash
# action-pins-check.sh — لا إجراءَ بعيداً بمرجعٍ متحرّك.
#
# القاعدة: كلُّ `uses:` لإجراءٍ بعيدٍ يُثبَّتُ على **SHA كاملٍ من 40 خانةً**، ويُسجَّلُ الوسمُ
# المقابلُ له في تعليقٍ على السطرِ نفسِه. الوسمُ (`@v4` · `@v7` · `@main`) يتحرّكُ بلا إشعار،
# وSHA لا يتحرّك. الإجراءاتُ المحلّيّةُ (`./…`) مستثناةٌ: لا تُسحَبُ من الخارج.
#
# الاستخدام:
#   bash scripts/action-pins-check.sh            # يفحص .github/workflows/**
#   bash scripts/action-pins-check.sh --self-test  # يثبتُ أنّ الكشفَ يعملُ (اختبارٌ سالب)
#
# الخروج: 0 = كلُّ الإجراءاتِ مثبَّتة · 1 = مرجعٌ متحرّكٌ أو صيغةٌ غيرُ مقروءة.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

# ملفاتُ البوابةِ المُثبَّتةُ بالبصمة لا تُفحَصُ هنا: بروتوكولُ الخطوتَينِ يحكُمُها ببصمةٍ كاملةٍ
# (`doc-gate-integrity` · تحقّق ١)، وفحصُها هنا يُدخِلُ الطلبَ في حلقةٍ: تثبيتُها يغيّرُها،
# وتغييرُها يحتاجُ بصمةً معتمَدةً سلفاً. والاستثناءُ مرئيٌّ ومُعلَن، لا صامت.
pinned_paths() {
  local json="$1/tools/doc-gate/WORKFLOW_PINS.json"
  [ -f "$json" ] || return 0
  node -e '
    const fs = require("node:fs");
    const p = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    for (const k of Object.keys(p.pinned || {})) console.log(k.replace(/^\.\//, ""));
  ' "$json" 2>/dev/null || true
}

check_tree() {
  local root="$1" bad=0 total=0 file line ref rel skip
  local -A pinned=()
  while IFS= read -r skip; do [ -n "$skip" ] && pinned["$skip"]=1; done < <(pinned_paths "$root")
  while IFS= read -r file; do
    rel="${file#"$root"/}"
    if [ -n "${pinned[$rel]:-}" ]; then
      printf '  ↷ %s: مُدرَجٌ في pins.pinned — تُحكِمُه بصمةُ الطبقةِ المستقلّة\n' "$rel"
      continue
    fi
    while IFS= read -r line; do
      # استخرِجُ المرجعَ بعد آخرِ @ في سطرِ uses
      ref="${line##*@}"
      ref="${ref%%[[:space:]]*}"
      total=$((total + 1))
      if [[ ! "$ref" =~ ^[0-9a-f]{40}$ ]]; then
        printf '  ✗ %s: مرجعٌ متحرّكٌ «%s»\n' "$rel" "$ref"
        bad=$((bad + 1))
      fi
    done < <(grep -hoE 'uses:[[:space:]]*[^[:space:]#]+' "$file" | sed -E 's/^uses:[[:space:]]*//' | grep -v '^\./')
  done < <(find "$root/.github/workflows" -type f \( -name '*.yml' -o -name '*.yaml' \) | sort)
  printf '  الإجراءاتُ البعيدةُ المفحوصة: %d · غيرُ المثبَّتة: %d\n' "$total" "$bad"
  return $(( bad > 0 ? 1 : 0 ))
}

if [[ "${1:-}" == "--self-test" ]]; then
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  mkdir -p "$tmp/.github/workflows"
  printf 'jobs:\n  a:\n    steps:\n      - uses: actions/checkout@v4\n' > "$tmp/.github/workflows/bad.yml"
  if check_tree "$tmp" >/dev/null 2>&1; then
    echo '✗ الاختبارُ السالبُ فشل: مرجعٌ متحرّكٌ مرّ بلا كشف.'; exit 1
  fi
  printf 'jobs:\n  a:\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4\n      - uses: ./.github/actions/local\n' > "$tmp/.github/workflows/good.yml"
  rm "$tmp/.github/workflows/bad.yml"
  if ! check_tree "$tmp" >/dev/null 2>&1; then
    echo '✗ الاختبارُ السالبُ فشل: SHA مثبَّتٌ رُفِض.'; exit 1
  fi
  mkdir -p "$tmp/tools/doc-gate"
  printf '{"version": 1, "pinned": {".github/workflows/gate.yml": ["deadbeef"]}}\n' > "$tmp/tools/doc-gate/WORKFLOW_PINS.json"
  printf 'jobs:\n  g:\n    steps:\n      - uses: actions/checkout@v4\n' > "$tmp/.github/workflows/gate.yml"
  if ! check_tree "$tmp" >/dev/null 2>&1; then
    echo '✗ الاختبارُ السالبُ فشل: ملفٌّ مُدرَجٌ في pins.pinned عُوقِبَ هنا — الحلقةُ عادت.'; exit 1
  fi
  printf 'jobs:\n  g:\n    steps:\n      - uses: actions/checkout@v4\n' > "$tmp/.github/workflows/other.yml"
  if check_tree "$tmp" >/dev/null 2>&1; then
    echo '✗ الاختبارُ السالبُ فشل: ملفٌّ غيرُ مُدرَجٍ مرَّ بمرجعٍ متحرّك.'; exit 1
  fi
  rm "$tmp/.github/workflows/other.yml"
  echo '✓ الاختبارُ السالبُ نجح: المتحرّكُ يُكشَفُ، والمثبَّتُ يمرّ، والمُدرَجُ في pins.pinned يُحالُ إلى الطبقةِ المستقلّة.'
  exit 0
fi

echo 'فحصُ تثبيتِ الإجراءاتِ على SHA كامل:'
check_tree "$(pwd)" || { echo '✗ إجراءٌ بمرجعٍ متحرّك — التثبيتُ إلزاميّ.'; exit 1; }
echo '✓ كلُّ الإجراءاتِ البعيدةِ مثبَّتةٌ على SHA كامل.'
