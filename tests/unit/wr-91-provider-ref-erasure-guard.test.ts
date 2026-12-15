/**
 * WR-91: the erasure policy classifies the provider-subscription tables as `reference()`
 * on one written condition: no session writes `provider_ref` in this slice. This guard turns
 * that condition into a test. If any runtime source (apps, packages, services) calls a
 * function that writes or reads a subscription by `provider_ref`, the test fails until
 * the tables are reclassified as a financial contract kept on a legal basis (like
 * `subscriptions`) with an export section.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ERASURE_DISPOSITIONS, TABLE_ERASURE } from "../../packages/shared/config/erasure-policy";

const ROOT = join(import.meta.dir, "..", "..");
const RUNTIME_DIRS = ["apps", "packages", "services"];
const WRITERS = [
  "start_provider_subscription",
  "record_provider_subscription_payment",
  "change_provider_subscription",
  "run_provider_subscription_cycle",
  "consume_provider_usage",
  "provider_subscription_entitled",
];
const TABLES = [
  "provider_subscriptions",
  "provider_subscription_usage",
  "provider_subscription_payment_results",
  "provider_subscription_events",
  "provider_subscription_ledger_intents",
] as const;

function* sources(dir: string): Generator<string> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.test\.|\.spec\./.test(name)) yield p;
  }
}

function runtimeCallers(): string[] {
  const hits: string[] = [];
  for (const d of RUNTIME_DIRS) {
    for (const file of sources(join(ROOT, d))) {
      const text = readFileSync(file, "utf8");
      for (const fn of WRITERS) if (text.includes(fn)) hits.push(`${relative(ROOT, file)} → ${fn}`);
    }
  }
  return hits;
}

describe("WR-91 · provider_ref erasure condition", () => {
  test("no runtime code calls a provider-subscription function while the tables are reference()", () => {
    const allReference = TABLES.every(
      (t) => TABLE_ERASURE[t]?.disposition === ERASURE_DISPOSITIONS.notPersonal,
    );
    if (allReference) expect(runtimeCallers()).toEqual([]);
  });

  test("the guard watches every table the policy marks under WR-91", () => {
    for (const t of TABLES) expect(TABLE_ERASURE[t]).toBeDefined();
  });
});
