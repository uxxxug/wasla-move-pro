/**
 * الغرض: `WR-74` (ADR 0336) — اختباراتٌ عدائيّةٌ على مدّةِ الصوتِ والفيديو في **محادثةِ الطلب**
 *   (`inspectChatMedia`): المدّةُ تُقاسُ من محتوى الملفّ على الخادم، وتصريحُ العميلِ لا يُثبِتُ شيئًا،
 *   وما لا يُقاسُ يُرفَض. الحدودُ كما هي: الصوتُ والفيديو 0.3–120 ث وهامشُ الحاويةِ 2 ث.
 *   ١. الثغرةُ نفسُها: حاويةٌ لا تعلنُ مدّةً + تصريحٌ مقبول ⇒ كانت تُقبَلُ بالتصريح، والآنَ مرفوضة.
 *   ٢. MP4 مجزّأ / رأسٌ يكذب / WebM بلا `Duration` / آخرُ إطارٍ بلا نهاية / Ogg بـ`granule` مزوَّر.
 *   ٣. الحدودُ لم تتغيّر (120 ث مقبولة، و122 ث بالهامشِ تُقصُّ إلى 120، وما فوقَها مرفوض).
 *   ٤. التسجيلاتُ الحقيقيّةُ في المستودعِ تبقى مقبولةً بلا أيِّ تصريح.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: tests/unit
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHAT_MEDIA_LIMITS, inspectChatMedia } from "../../packages/domain/messaging/chat-media.ts";
import { measureMediaDurationMs } from "../../packages/domain/messaging/media-timing.ts";
import { mp4, oggOpus, webm } from "../helpers/synthetic-media.ts";

const DURATION = { ok: false, reason: "duration" } as const;
const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(import.meta.dir, "../fixtures/chat-media", name)));
const seconds = (n: number) => Array.from({ length: n }, () => ({ samples: 1, duration: 1000 }));

describe("WR-74 — الثغرة: تصريحُ العميلِ لا يُثبِتُ مدّة", () => {
  it("فيديو MP4 مجزّأ لا تُكتَبُ مدّةُ عيّناتِه في أيِّ موضع + تصريحٌ بـ5 ث ⇒ مرفوض (كانَ يُقبَلُ declared)", () => {
    const bytes = mp4({ fragments: [{ samples: 5, duration: 1000 }], durationIn: "none" });
    expect(measureMediaDurationMs(bytes)).toBeNull();
    for (const declared of [5_000, 300, 120_000, null]) {
      expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: declared })).toEqual(
        DURATION,
      );
    }
  });

  it("فيديو مجزّأ 130 ث بلا مدّةٍ في الرأس والعميلُ يصرّحُ بـ60 ث ⇒ مرفوض", () => {
    const bytes = mp4({ fragments: seconds(130) });
    expect(measureMediaDurationMs(bytes)).toBe(130_000);
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("مقطعٌ مجزّأ 60 ث يُقبَلُ بمدّتِه المُقاسة، والتصريحُ المخالفُ (2 ث) يُتجاهَل", () => {
    const bytes = mp4({ fragments: seconds(60) });
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 2_000 })).toMatchObject({
      ok: true,
      kind: "video",
      durationMs: 60_000,
      durationSource: "container",
    });
  });

  it("المدّةُ الافتراضيّةُ في `tfhd`/`trex` وبلا `tfdt` تُحتسَبُ كذلك", () => {
    for (const options of [
      { durationIn: "tfhd" as const },
      { durationIn: "trex" as const },
      { tfdt: false },
    ]) {
      const bytes = mp4({ fragments: seconds(130), ...options });
      expect(measureMediaDurationMs(bytes)).toBe(130_000);
      expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 10_000 })).toEqual(
        DURATION,
      );
    }
  });

  it("`mvhd` يعلنُ 20 ث وجدولُ `stts` يحملُ 130 ث ⇒ مرفوض: الأكبرُ يحكم", () => {
    const bytes = mp4({ headerDuration: 20_000, stts: [[130, 1000]] });
    expect(measureMediaDurationMs(bytes)).toBe(130_000);
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 20_000 })).toEqual(
      DURATION,
    );
  });

  it("صندوقٌ مبتورٌ داخلَ `moov` ⇒ غيرُ قابلٍ للقياس", () => {
    const bytes = mp4({ fragments: seconds(10) }).slice(0, 120);
    expect(measureMediaDurationMs(bytes)).toBeNull();
    const verdict = inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 10_000 });
    expect(verdict.ok).toBe(false);
  });
});

describe("WR-74 — WebM: المدّةُ من الكتلِ ونهاياتِها المُثبَتة", () => {
  const clusters = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ at: i * 5000, blocks: [0, 2500] }));

  it("فيديو بلا `Duration` يمتدُّ إلى 132.54 ث والعميلُ يصرّحُ بـ60 ث ⇒ مرفوض", () => {
    const bytes = webm({ clusters: clusters(27), defaultDurationMs: 40 });
    expect(measureMediaDurationMs(bytes)).toBe(132_540);
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("`Duration` يعلنُ 10 ث والكتلُ تمتدُّ إلى 132.5 ث ⇒ مرفوض (كانَ يُقبَلُ بالرأس)", () => {
    const bytes = webm({
      clusters: clusters(27),
      defaultDurationMs: 40,
      declaredDurationMs: 10_000,
    });
    expect(inspectChatMedia({ kind: "video", bytes })).toEqual(DURATION);
  });

  it("آخرُ إطارٍ بلا نهايةٍ مُثبَتة (لا `BlockDuration` ولا `DefaultDuration`) ⇒ مرفوض ولو صُرِّحَ بمدّةٍ مقبولة", () => {
    const bytes = webm({ clusters: [{ at: 0, blocks: [0, 1000, 2000] }] });
    expect(measureMediaDurationMs(bytes)).toBeNull();
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 3_000 })).toEqual(DURATION);
  });

  it("بلا أيِّ كتلة ⇒ غيرُ قابلٍ للقياس ⇒ مرفوض", () => {
    const bytes = webm({ clusters: [] });
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 5_000 })).toEqual(DURATION);
  });

  it("مقطعٌ قصيرٌ بنهايةٍ مُثبَتةٍ يُقبَلُ بمدّتِه المُقاسة", () => {
    const bytes = webm({
      clusters: [
        { at: 0, blocks: [0, 1000] },
        { at: 2000, blocks: [0, 3000] },
      ],
      defaultDurationMs: 40,
    });
    expect(inspectChatMedia({ kind: "video", bytes, declaredDurationMs: 100_000 })).toMatchObject({
      ok: true,
      durationMs: 5_040,
    });
  });
});

describe("WR-74 — الصوت: المدّةُ من المحتوى", () => {
  it("Ogg/Opus: 130 ث من الحِزَم و`granule` الأخيرُ مزوَّرٌ صغيرًا ⇒ مرفوض", () => {
    const bytes = oggOpus({ packets: 6500, granule: 48_000 });
    expect(measureMediaDurationMs(bytes)).toBe(130_000);
    expect(inspectChatMedia({ kind: "voice", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("Ogg/Opus: 10 ث يُقبَلُ بمدّتِه المُقاسةِ لا المصرَّح بها", () => {
    const bytes = oggOpus({ packets: 500 });
    expect(inspectChatMedia({ kind: "voice", bytes, declaredDurationMs: 1_000 })).toMatchObject({
      ok: true,
      kind: "voice",
      durationMs: 10_000,
      durationSource: "container",
    });
  });

  it("WebM صوتيٌّ بلا `Duration` فوقَ 122 ث والعميلُ يصرّحُ بـ60 ث ⇒ مرفوض (كانَ يُقبَلُ declared)", () => {
    const bytes = webm({
      trackType: 2,
      clusters: Array.from({ length: 27 }, (_, i) => ({ at: i * 5000, blocks: [0] })),
    });
    expect(measureMediaDurationMs(bytes)).toBe(130_020);
    expect(inspectChatMedia({ kind: "voice", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("MP4 صوتيٌّ مجزّأ 125 ث بلا مدّةٍ في الرأس ⇒ مرفوض", () => {
    const bytes = mp4({ handler: "soun", fragments: [{ samples: 125, duration: 1000 }] });
    expect(inspectChatMedia({ kind: "voice", bytes, declaredDurationMs: 60_000 })).toEqual(
      DURATION,
    );
  });

  it("صوتٌ غيرُ قابلٍ للقياس ⇒ مرفوض مع تصريحٍ مقبول", () => {
    const bytes = mp4({
      handler: "soun",
      fragments: [{ samples: 5, duration: 1000 }],
      durationIn: "none",
    });
    expect(inspectChatMedia({ kind: "voice", bytes, declaredDurationMs: 5_000 })).toEqual(DURATION);
  });
});

describe("WR-74 — حدودُ محادثةِ الطلبِ لم تتغيّر", () => {
  it("الحدودُ في مصدرِها كما هي", () => {
    expect(CHAT_MEDIA_LIMITS.voiceMaxMs).toBe(120_000);
    expect(CHAT_MEDIA_LIMITS.videoMaxMs).toBe(120_000);
    expect(CHAT_MEDIA_LIMITS.voiceMinMs).toBe(300);
    expect(CHAT_MEDIA_LIMITS.videoMinMs).toBe(300);
    expect(CHAT_MEDIA_LIMITS.voiceContainerSlackMs).toBe(2_000);
  });

  for (const kind of ["video", "voice"] as const) {
    const handler = kind === "video" ? ("vide" as const) : ("soun" as const);
    it(`${kind}: 120 ث مقبولة؛ 122 ث (بالهامش) تُقصُّ إلى 120؛ 122.001 ث مرفوضة`, () => {
      const exact = mp4({
        handler,
        timescale: 1000,
        fragments: [{ samples: 120, duration: 1000 }],
      });
      expect(inspectChatMedia({ kind, bytes: exact })).toMatchObject({
        ok: true,
        durationMs: 120_000,
      });
      const slack = mp4({
        handler,
        timescale: 1000,
        fragments: [{ samples: 122, duration: 1000 }],
      });
      expect(inspectChatMedia({ kind, bytes: slack })).toMatchObject({
        ok: true,
        durationMs: 120_000,
      });
      const over = mp4({
        handler,
        timescale: 1000,
        fragments: [{ samples: 122_001, duration: 1 }],
      });
      expect(inspectChatMedia({ kind, bytes: over })).toEqual(DURATION);
    });
  }

  it("التسجيلاتُ الحقيقيّةُ في المستودعِ مقبولةٌ بلا أيِّ تصريح (ومنها MediaRecorder في Chromium)", () => {
    for (const name of [
      "voice.webm",
      "voice-live.webm",
      "voice.m4a",
      "voice-fragmented.m4a",
      "voice.ogg",
      "chromium-recorded.m4a",
      "chromium-recorded.webm",
    ]) {
      const verdict = inspectChatMedia({ kind: "voice", bytes: fixture(name) });
      expect({ name, ok: verdict.ok }).toEqual({ name, ok: true });
    }
    for (const name of ["clip-gps.mp4", "clip-gps.mov", "clip.webm", "video.mp4", "video.webm"]) {
      const verdict = inspectChatMedia({ kind: "video", bytes: fixture(name) });
      expect({ name, ok: verdict.ok }).toEqual({ name, ok: true });
    }
  });

  it("الصورةُ لا تمرُّ بالقياس", () => {
    expect(inspectChatMedia({ kind: "image", bytes: fixture("photo-gps.jpg") }).ok).toBe(true);
  });
});
