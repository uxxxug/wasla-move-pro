#!/usr/bin/env bun
/**
 * الغرض: حارسُ CI — لا يتركُ اختبارُ تكاملٍ مدينةً خلفَه.
 * الاستعمال:
 *   bun run scripts/check-integration-city-leaks.ts snapshot <ملف>   (قبلَ `bun run test:integration`)
 *   bun run scripts/check-integration-city-leaks.ts verify <ملف>     (بعدَه، حتى لو فشلَت الاختبارات)
 * يقرأ `TEST_DATABASE_URL`. الحكمُ في `scripts/lib/integration-city-leaks.ts`.
 * الحالة: منفَّذ — 2026-12-16.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createSql } from "../packages/infrastructure/db/client.ts";
import { describeLeaks, leakedCities } from "./lib/integration-city-leaks.ts";

const [mode, file] = process.argv.slice(2);
const url = process.env.TEST_DATABASE_URL;
if ((mode !== "snapshot" && mode !== "verify") || file === undefined || url === undefined) {
  console.error(
    "::error::check-integration-city-leaks: snapshot|verify <file> مع TEST_DATABASE_URL",
  );
  process.exit(2);
}

const sql = createSql({ connectionString: url });
try {
  const rows = await sql<{ code: string }[]>`select code from cities order by code`;
  const codes = rows.map((r) => r.code);
  if (mode === "snapshot") {
    writeFileSync(file, `${codes.join("\n")}\n`);
    console.log(`✓ check-integration-city-leaks: ${codes.length} مدينةً قبلَ الاختبارات.`);
  } else {
    const before = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.length > 0);
    const leaks = leakedCities(before, codes);
    if (leaks.length > 0) {
      console.error(`::error::check-integration-city-leaks: ${describeLeaks(leaks)}`);
      process.exitCode = 1;
    } else {
      console.log(`✓ check-integration-city-leaks: لا مدينةَ متروكة (${codes.length} قبلَ وبعد).`);
    }
  }
} finally {
  await sql.end({ timeout: 3 });
}
