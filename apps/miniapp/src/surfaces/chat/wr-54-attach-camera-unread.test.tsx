/**
 * `WR-54` (ADR 0316) — ورقةُ المرفقاتِ لا تُقَصّ، والكاميرا داخلَ التطبيق، ومؤشّرُ «رسالةٌ جديدة».
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import ar from "../../../../../packages/shared/i18n/miniapp/ar.json";
import en from "../../../../../packages/shared/i18n/miniapp/en.json";
import ur from "../../../../../packages/shared/i18n/miniapp/ur.json";
import {
  cameraConstraints,
  cameraSupported,
  classifyCameraError,
  pickVideoMime,
  videoRecordingSupported,
} from "./chat-camera.ts";
import { unreadFromWire } from "./chat-unread-peek.ts";
import { CHAT_ACTION_KEYS } from "./OrderChat.tsx";

const HERE = new URL(".", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, HERE), "utf8");
const chat = read("./OrderChat.tsx");
const css = read("../../styles/global.css");

function ruleOf(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  expect(at).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("}", at));
}

describe("WR-54 — ورقةُ المرفقاتِ تظهرُ كاملة", () => {
  it("القائمةُ القديمةُ داخلَ الحوضِ (`ocht__menu`) أُزيلت — كانَ `overflow` الحوضِ يقصُّها", () => {
    expect(chat).not.toContain('className="ocht__menu"');
    expect(css).not.toContain("\n.ocht__menu {");
    // سببُ القصِّ ما زالَ قائماً في الحوض، فالورقةُ يجبُ ألّا تكونَ داخلَه.
    expect(ruleOf(".ocht__dock")).toContain("overflow");
  });

  it("الورقةُ طبقةٌ تملأُ الغرفةَ وتلتصقُ بأسفلِها، بهامشِ الحافّةِ الآمنة", () => {
    const layer = ruleOf(".ocht__attach-layer");
    expect(layer).toContain("position: absolute");
    expect(layer).toContain("inset: 0");
    const sheet = ruleOf(".ocht__attach-sheet");
    expect(sheet).toContain("--safe-bottom");
    expect(sheet).toContain("overflow-y: auto");
    // الطبقةُ ترسمُ بعدَ الحوضِ لا داخلَه.
    const dockAt = chat.indexOf('className="ocht__dock"');
    const layerAt = chat.indexOf('className="ocht__attach-layer"');
    expect(layerAt).toBeGreaterThan(-1);
    expect(chat.slice(dockAt, layerAt)).toContain("</div>");
  });

  it("ستّةُ خياراتٍ: التقاطُ صورة · تصويرُ فيديو · صورةٌ وفيديو من المعرض · ملف · موقع", () => {
    for (const key of [
      "cameraPhoto",
      "cameraVideo",
      "galleryImage",
      "galleryVideo",
      "deviceFile",
    ]) {
      expect(chat).toContain(`acts?.${key}`);
    }
    expect(chat).toContain("labels.shareLocation");
    expect(chat).toContain('capture="environment"');
    // أنواعٌ صريحةٌ يقبلُها الخادم — ولا `/*` يقرؤه حاجزُ الأصنافِ بدايةَ تعليق.
    expect(chat.match(/capture="environment"/g)?.length).toBe(2);
    expect(chat).not.toMatch(/accept="(image|video)\/\*"/);
    expect(chat).toContain("DEVICE_FILE_TYPES");
  });

  it("الكاميرا داخلَ التطبيقِ فوقَ الغرفة (z-index أعلى من الورقة)", () => {
    const cam = ruleOf(".ocam");
    expect(cam).toContain("position: fixed");
    expect(Number(/z-index:\s*(\d+)/.exec(cam)?.[1])).toBeGreaterThan(60);
  });

  it("كلُّ نصٍّ جديدٍ موجودٌ للراكبِ والسائقِ باللغاتِ الثلاث", () => {
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      for (const key of CHAT_ACTION_KEYS) {
        expect(dict[`rider.active.chat.actions.${key}`]).toBeTruthy();
        expect(dict[`driver.job.chat.actions.${key}`]).toBeTruthy();
      }
      expect(dict["rider.active.chat.nudge"]).toBeTruthy();
      expect(dict["driver.job.chat.nudge"]).toBeTruthy();
    }
  });
});

describe("WR-54 — قدراتُ الكاميرا", () => {
  const withMedia = {
    navigator: { mediaDevices: { getUserMedia: async () => ({}) as MediaStream } },
  };

  it("بلا `getUserMedia` لا كاميرا داخليّة (والبديلُ كاميرا النظام)", () => {
    expect(cameraSupported({})).toBe(false);
    expect(cameraSupported(withMedia)).toBe(true);
  });

  it("الفيديو يحتاجُ `MediaRecorder` — ويُفضَّلُ MP4 ثمّ WebM", () => {
    expect(videoRecordingSupported(withMedia)).toBe(false);
    expect(pickVideoMime({ MediaRecorder: { isTypeSupported: (t) => t === "video/webm" } })).toBe(
      "video/webm",
    );
    expect(pickVideoMime({ MediaRecorder: { isTypeSupported: () => true } })).toBe("video/mp4");
    expect(videoRecordingSupported({ ...withMedia, MediaRecorder: {} })).toBe(true);
  });

  it("أخطاءُ الإذنِ والجهازِ تُصنَّفُ لتُقالَ بلغةِ المستخدم", () => {
    expect(classifyCameraError({ name: "NotAllowedError" })).toBe("denied");
    expect(classifyCameraError({ name: "NotFoundError" })).toBe("no_device");
    expect(classifyCameraError({ name: "NotSupportedError" })).toBe("unsupported");
    expect(classifyCameraError(new Error("x"))).toBe("failed");
  });

  it("الكاميرا الخلفيّةُ افتراضاً والصوتُ للفيديو وحدَه", () => {
    const photo = cameraConstraints("environment", false);
    expect(photo.audio).toBe(false);
    expect(JSON.stringify(photo.video)).toContain("environment");
    expect(cameraConstraints("user", true).audio).toBe(true);
  });
});

describe("WR-54 — «رسالةٌ جديدة» تُرى بلا إشعار", () => {
  it("الزرُّ يحملُ سطرَ العددِ ونقطةً ووسمَ الدليلِ الهادئ متى وُجِدَ غيرُ مقروء", () => {
    expect(chat).toContain("ocht--unread");
    expect(chat).toContain("ocht__launcher-dot");
    expect(chat).toContain("acts.newMessagesCount");
    expect(chat).toContain('"data-nudge-kind": "attention"');
  });

  it("المحادثةُ في رأسِ رحلةِ الراكبِ ملتصقةً بأعلى الشاشة، وكذا مهمّةُ السائق", () => {
    expect(ruleOf(".ar__chat-dock")).toContain("position: sticky");
    expect(ruleOf(".djb__chat-dock")).toContain("position: sticky");
  });

  it("سؤالُ الرئيسةِ خفيف: عددٌ أو صفر، ولا يُخطئُ في شكلٍ غريب", () => {
    expect(unreadFromWire({ ok: true, unread: 3 })).toBe(3);
    expect(unreadFromWire({ ok: true, unread: 0 })).toBe(0);
    expect(unreadFromWire({ ok: false, unread: 5 })).toBe(0);
    expect(unreadFromWire({ ok: true, unread: "2" })).toBe(0);
    expect(unreadFromWire({ ok: true, unread: -1 })).toBe(0);
    const peek = read("./chat-unread-peek.ts");
    expect(peek).toContain("Number.MAX_SAFE_INTEGER");
    expect(peek).not.toContain(["local", "Storage"].join(""));
  });

  it("بطاقةُ «رحلتُك قائمة» في الرئيسةِ تعرضُ العدد", () => {
    const home = read("../rider/home/HomeScreen.tsx");
    expect(home).toContain("useChatUnread");
    expect(home).toContain("rider.home.activeRide.unread");
    for (const dict of [ar, en, ur] as Record<string, string>[]) {
      expect(dict["rider.home.activeRide.unread"]).toContain("{count}");
    }
  });
});
