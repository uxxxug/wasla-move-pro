/**
 * الغرض: `WR-52` (ADR 0314) — فحصُ الفيديو في المحادثةِ على مقاطعَ حقيقيّةٍ (ffmpeg): النوعُ
 *   من البايتات، والمدّةُ من الحاوية، وتعطيلُ الوصف (الموقعُ والعنوان) بالطولِ نفسِه فيبقى
 *   الملفُّ صالحاً للتشغيل.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_MEDIA_LIMITS, inspectChatMedia } from "../../packages/domain/messaging/chat-media.ts";

const ROOT = new URL("../../", import.meta.url);
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`tests/fixtures/chat-media/${name}`, ROOT)));
const has = (bytes: Uint8Array, needle: string) =>
  Buffer.from(bytes).includes(Buffer.from(needle, "latin1"));

/** إن توفّرَ ffprobe: الملفُّ الناتجُ يُقرأُ مدّةً ولا موقعَ فيه. */
function probe(bytes: Uint8Array, ext: string): { duration: number; tags: string } | null {
  const which = spawnSync("ffprobe", ["-version"]);
  if (which.status !== 0) return null;
  const dir = mkdtempSync(join(tmpdir(), "wr52-"));
  try {
    const file = join(dir, `out.${ext}`);
    writeFileSync(file, bytes);
    const out = spawnSync("ffprobe", ["-v", "error", "-show_format", "-of", "json", file], {
      encoding: "utf8",
    });
    if (out.status !== 0) throw new Error(out.stderr);
    const parsed = JSON.parse(out.stdout) as { format: { duration: string; tags?: unknown } };
    return {
      duration: Number(parsed.format.duration),
      tags: JSON.stringify(parsed.format.tags ?? {}),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("WR-52 — الفيديو: النوعُ والمدّةُ والوصف", () => {
  it("MP4 بموقعٍ وعنوان ⇒ يُقبَلُ بمدّتِه، ويُعطَّلُ الوصفُ بالطولِ نفسِه", () => {
    const input = fixture("clip-gps.mp4");
    expect(has(input, "+21.5433")).toBe(true);
    expect(has(input, "SECRET-TITLE")).toBe(true);
    const verdict = inspectChatMedia({ kind: "video", bytes: input });
    expect(verdict.ok).toBe(true);
    if (!verdict.ok || verdict.kind !== "video") return;
    expect(verdict.mime).toBe("video/mp4");
    expect(verdict.durationSource).toBe("container");
    expect(verdict.durationMs).toBeGreaterThanOrEqual(1400);
    expect(verdict.durationMs).toBeLessThanOrEqual(1600);
    expect(verdict.bytes.length).toBe(input.length);
    expect(verdict.strippedBytes).toBeGreaterThan(0);
    expect(has(verdict.bytes, "+21.5433")).toBe(false);
    expect(has(verdict.bytes, "SECRET-TITLE")).toBe(false);
    // الأصلُ لم يُمَسّ.
    expect(has(input, "+21.5433")).toBe(true);
    const probed = probe(verdict.bytes, "mp4");
    if (probed !== null) {
      expect(probed.duration).toBeGreaterThan(1.3);
      expect(probed.tags).not.toContain("21.5433");
      expect(probed.tags).not.toContain("SECRET");
    }
  });

  it("MOV (iPhone) بموقع ⇒ video/quicktime والموقعُ معطَّل", () => {
    const input = fixture("clip-gps.mov");
    expect(has(input, "+21.5433")).toBe(true);
    const verdict = inspectChatMedia({ kind: "video", bytes: input });
    expect(verdict.ok).toBe(true);
    if (!verdict.ok || verdict.kind !== "video") return;
    expect(verdict.mime).toBe("video/quicktime");
    expect(has(verdict.bytes, "+21.5433")).toBe(false);
    const probed = probe(verdict.bytes, "mov");
    if (probed !== null) expect(probed.tags).not.toContain("21.5433");
  });

  it("WebM بعنوان ⇒ يُقبَلُ والوسومُ تصيرُ Void", () => {
    const input = fixture("clip.webm");
    expect(has(input, "SECRET-TITLE")).toBe(true);
    const verdict = inspectChatMedia({ kind: "video", bytes: input });
    expect(verdict.ok).toBe(true);
    if (!verdict.ok || verdict.kind !== "video") return;
    expect(verdict.mime).toBe("video/webm");
    expect(verdict.bytes.length).toBe(input.length);
    expect(has(verdict.bytes, "SECRET-TITLE")).toBe(false);
    const probed = probe(verdict.bytes, "webm");
    if (probed !== null) {
      expect(probed.duration).toBeGreaterThan(0.8);
      expect(probed.tags).not.toContain("SECRET");
    }
  });

  it("أطولُ من دقيقتَين ⇒ duration", () => {
    expect(inspectChatMedia({ kind: "video", bytes: fixture("clip-long.mp4") })).toEqual({
      ok: false,
      reason: "duration",
    });
  });

  it("صوتٌ بلا مسارِ صورة ⇒ not_video؛ صورة ⇒ kind_mismatch؛ عشوائيّ ⇒ unknown_type", () => {
    expect(inspectChatMedia({ kind: "video", bytes: fixture("voice.m4a") })).toEqual({
      ok: false,
      reason: "not_video",
    });
    expect(inspectChatMedia({ kind: "video", bytes: fixture("photo-gps.jpg") })).toEqual({
      ok: false,
      reason: "kind_mismatch",
    });
    expect(
      inspectChatMedia({
        kind: "video",
        bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      }),
    ).toEqual({ ok: false, reason: "unknown_type" });
  });

  it("فوقَ 50 MiB ⇒ too_large قبلَ أيِّ قراءة؛ والصوتُ لا يقبلُ الفيديو", () => {
    const big = new Uint8Array(CHAT_MEDIA_LIMITS.videoMaxBytes + 1);
    expect(inspectChatMedia({ kind: "video", bytes: big })).toEqual({
      ok: false,
      reason: "too_large",
    });
    const asVoice = inspectChatMedia({ kind: "voice", bytes: fixture("clip-gps.mp4") });
    expect(asVoice.ok).toBe(false);
  });
});
