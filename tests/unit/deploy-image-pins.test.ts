/**
 * WR-NONE (2026-12-17): every third-party image the CasaOS host bundle and the
 * service Dockerfiles pull is pinned by a full `@sha256:` digest.
 *
 * A tag (`postgres:17-alpine`, `haproxy:3.2-alpine`, `oven/bun:1.4.5`) is a
 * pointer the registry can move; the image a host pulls tomorrow is then not
 * the image CI built and measured today. Exempt, and only these: an earlier
 * build stage of the same Dockerfile, and images this repository builds itself
 * (`wasla/…`, built from `docker/` on the host — `build:` in the compose file).
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

const DIGEST = /@sha256:[0-9a-f]{64}$/;
const SELF_BUILT = /^wasla\//;

const COMPOSE = ["deploy/casaos/compose.gateways.yml", "deploy/casaos/compose.storage.yml"];
const DOCKERFILES = [
  "docker/Dockerfile.admin",
  "docker/Dockerfile.gateway",
  "docker/Dockerfile.worker",
  "docker/upstash-rest-shim/Dockerfile",
  "deploy/casaos/shim-overlay/Dockerfile",
];

export function composeProblems(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((raw, i) => {
    const m = raw.replace(/\s+#.*$/, "").match(/^\s+image:\s*(.*)$/);
    if (!m) return;
    const ref = (m[1] ?? "").trim().replace(/^["']|["']$/g, "");
    if (!ref) out.push(`${i + 1}: empty image`);
    else if (SELF_BUILT.test(ref)) return;
    else if (!DIGEST.test(ref)) out.push(`${i + 1}: ${ref}`);
  });
  return out;
}

export function dockerfileProblems(text: string): string[] {
  const out: string[] = [];
  const stages = new Set<string>();
  for (const [i, raw] of text.split("\n").entries()) {
    if (!/^\s*FROM\s/i.test(raw)) continue;
    const m = raw.match(/^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?\s*$/i);
    if (!m) {
      out.push(`${i + 1}: unreadable FROM`);
      continue;
    }
    const ref = m[1] ?? "";
    if (!stages.has(ref.toLowerCase()) && !SELF_BUILT.test(ref) && !DIGEST.test(ref))
      out.push(`${i + 1}: ${ref}`);
    if (m[2]) stages.add(m[2].toLowerCase());
  }
  return out;
}

/** Host scripts that `docker run` a public image by name (the restore drills). */
const HOST_SCRIPTS = readdirSync("deploy/casaos")
  .filter((f) => f.endsWith(".sh"))
  .map((f) => `deploy/casaos/${f}`);
const PUBLIC_IMAGE =
  /(?<![\w/.-])((?:library\/)?(?:postgres|redis|nginx|haproxy|caddy|node|alpine|ubuntu|debian|oven\/bun|supabase\/[\w-]+):[\w.-]+)(?!@sha256:|[\w.-])/g;

export function scriptProblems(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((raw, i) => {
    if (/^\s*#/.test(raw)) return;
    for (const m of raw.matchAll(PUBLIC_IMAGE)) out.push(`${i + 1}: ${m[1]}`);
  });
  return out;
}

describe("deploy image pins (WR-NONE 2026-12-17)", () => {
  test("deploy/casaos/*.sh: every public image a drill runs is pinned by digest", () => {
    expect(HOST_SCRIPTS.length).toBeGreaterThan(0);
    const problems = HOST_SCRIPTS.flatMap((f) =>
      scriptProblems(readFileSync(f, "utf8")).map((p) => `${f}:${p}`),
    );
    expect(problems).toEqual([]);
  });
  for (const f of COMPOSE) {
    test(`${f}: every third-party image pinned by digest`, () => {
      expect(composeProblems(readFileSync(f, "utf8"))).toEqual([]);
    });
  }
  for (const f of DOCKERFILES) {
    test(`${f}: every FROM pinned by digest`, () => {
      expect(dockerfileProblems(readFileSync(f, "utf8"))).toEqual([]);
    });
  }

  const D = `@sha256:${"a".repeat(64)}`;
  test("the guard refuses what it must (negative controls)", () => {
    expect(composeProblems("  db:\n    image: postgres:17-alpine\n")).toHaveLength(1);
    expect(composeProblems('    image: "nginx:1.29-alpine"\n')).toHaveLength(1);
    expect(composeProblems("    image: haproxy:3.2-alpine@sha256:abc\n")).toHaveLength(1);
    expect(composeProblems("    image:\n")).toHaveLength(1);
    expect(dockerfileProblems("FROM oven/bun:1.4.5 AS base\n")).toHaveLength(1);
    expect(dockerfileProblems(`FROM oven/bun:1.4.5${D} AS base\nFROM builder\n`)).toHaveLength(1);
    expect(
      scriptProblems('docker run -d --name "$DB" postgres:17-alpine >/dev/null\n'),
    ).toHaveLength(1);
    expect(
      scriptProblems(`docker run postgres:17-alpine${D} x\n# postgres:17 in a comment\n`),
    ).toEqual([]);
  });
  test("the guard accepts pins, stages and self-built images", () => {
    expect(
      composeProblems(`    image: postgres:17-alpine${D}\n    image: wasla/gateway:\${TAG}\n`),
    ).toEqual([]);
    expect(
      dockerfileProblems(
        `FROM oven/bun:1.4.5${D} AS base\nFROM base AS deps\nFROM wasla/upstash-rest-shim:099c1076-base\n`,
      ),
    ).toEqual([]);
  });
});
