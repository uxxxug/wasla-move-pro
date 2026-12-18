// WR-NONE (2026-12-16) — صورُ التشغيلِ لا تعملُ بصلاحيّةِ الجذر.
// FACT: صورةُ `oven/bun` الأساسيّةُ تُنشئُ المستخدمَ `bun` (uid 1000) لكنّها لا تنتقلُ إليه،
// فمستخدمُها الافتراضيُّ root (https://github.com/oven-sh/bun/blob/main/dockerhub/debian/Dockerfile).
// وملفّاتُ الصورِ الثلاثةُ على main@814c45f بلا `USER`، فالبوّابةُ والعاملُ ولوحةُ الإدارةِ
// تعملُ root داخلَ الحاوية. هذا الحاجزُ يفشلُ هناك وينجحُ بعدَ `USER bun`.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const RUNTIME_DOCKERFILES = [
  "docker/Dockerfile.gateway",
  "docker/Dockerfile.worker",
  "docker/Dockerfile.admin",
] as const;

/** المستخدمُ النافذُ عندَ `CMD`: آخرُ `USER` بعدَ آخرِ `FROM`، أو root إن غاب. */
const effectiveRuntimeUser = (dockerfile: string): string => {
  const lines = dockerfile
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  const lastFrom = lines.findLastIndex((l) => /^FROM\s/i.test(l));
  const finalStage = lines.slice(lastFrom + 1);
  const user = finalStage.findLast((l) => /^USER\s/i.test(l));
  return user ? user.replace(/^USER\s+/i, "").trim() : "root";
};

const isRoot = (user: string): boolean => /^(root|0)(:.*)?$/.test(user);

describe("مستخدمُ التشغيلِ في صورِ الحاويات", () => {
  test("المحلِّلُ: بلا USER ⇒ root، وUSER في مرحلةٍ سابقةٍ لا يُحتسَب", () => {
    expect(effectiveRuntimeUser("FROM a\nCMD x")).toBe("root");
    expect(effectiveRuntimeUser("FROM a\nUSER bun\nFROM b\nCMD x")).toBe("root");
    expect(effectiveRuntimeUser("FROM a\nUSER bun\nCMD x")).toBe("bun");
    expect(isRoot("0:0")).toBe(true);
    expect(isRoot("bun")).toBe(false);
  });

  for (const path of RUNTIME_DOCKERFILES) {
    test(`${path} يعملُ بمستخدمٍ غيرِ الجذر`, () => {
      const user = effectiveRuntimeUser(readFileSync(path, "utf8"));
      expect(isRoot(user)).toBe(false);
    });

    test(`${path}: USER يأتي بعدَ آخرِ RUN (التثبيتُ والحارسُ بالجذر، التشغيلُ بلا جذر)`, () => {
      const lines = readFileSync(path, "utf8").split("\n");
      const lastRun = lines.findLastIndex((l) => /^RUN\s/.test(l.trim()));
      const userAt = lines.findLastIndex((l) => /^USER\s/.test(l.trim()));
      const cmdAt = lines.findLastIndex((l) => /^CMD\s/.test(l.trim()));
      expect(userAt).toBeGreaterThan(lastRun);
      expect(userAt).toBeLessThan(cmdAt);
    });
  }
});
