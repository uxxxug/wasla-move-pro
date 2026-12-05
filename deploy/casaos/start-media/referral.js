/**
 * الغرض: سكربتُ الإحالةِ لصفحةِ الهبوطِ (`/start?ref=CODE&target=driver|customer`).
 *   يقرأُ الكودَ والهدفَ منَ الرابطِ، يبلّغُ البوابةَ بالزيارةِ التحليليّةِ، ثم
 *   يعيدُ كتابةَ أزرارِ «أنا راكب» و«أنا كابتن» إلى روابطَ عميقةٍ تحملُ الكودَ
 *   (`?start=ref_CODE`) — الكودُ يسافرُ معَ الضغطةِ إلى البوتِ فلا يضيعُ بينَ
 *   الدومينِ والبوتِ والميني‌آبِ. لا كوكيزَ ولا تخزينَ محليّاً: الرابطُ نفسُهُ
 *   هو الحاملُ، والإسنادُ كلُّهُ في الخادمِ.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: deploy/casaos/start-media
 * يُتوقع أن يستخدمه لاحقاً: start.html (وسمُ السكربتِ في آخرِ الجسمِ)
 *
 * يعملُ بلا هذا السكربتِ كذلك: الصفحةُ الأصليّةُ بلا إحالةٍ هي الحالةُ الافتراضيّةُ،
 * والسكربتُ لا يفعلُ شيئاً حينَ لا يكونُ في الرابطِ كودٌ صالحٌ.
 */
(function () {
  "use strict";

  // `WR-47`: نفسُ الأصلِ — `app.*` يوجّهُ `/v1/` إلى البوّابةِ، فلا CORS (الأصلُ الآخرُ كانَ يُسقِطُ تسجيلَ الزيارة).
  var API_BASE = "";
  var RIDER_BOT = "ODD_R_BOT";
  var DRIVER_BOT = "ODD_D_BOT";
  var CODE_RE = /^[A-Z][A-Z0-9]{4,9}$/;

  var params;
  try {
    params = new URLSearchParams(window.location.search);
  } catch (error) {
    return;
  }
  var code = (params.get("ref") || "").trim().toUpperCase();
  if (!CODE_RE.test(code)) return; // لا كودَ صالحاً: الصفحةُ كما هي.

  var targetParam = (params.get("target") || "").trim().toLowerCase();
  var target = targetParam === "driver" || targetParam === "customer" ? targetParam : null;

  /** بصمةُ الزائرِ: هاشُّ SHA-256 لإشاراتِ المتصفّحِ (لا عنوانَ IP يعرفهُ المتصفّحُ). */
  function visitorHash() {
    try {
      var signals = [
        window.navigator.userAgent,
        window.navigator.language,
        window.screen.width + "x" + window.screen.height,
        Intl.DateTimeFormat().resolvedOptions().timeZone || "",
        new Date().toISOString().slice(0, 10), // بصمةٌ يوميّةٌ لا دائمة.
      ].join("|");
      var data = new TextEncoder().encode(signals);
      return window.crypto.subtle
        .digest("SHA-256", data)
        .then(function (digest) {
          var bytes = new Uint8Array(digest);
          var binary = "";
          for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          return window.btoa(binary);
        })
        .catch(function () {
          return null;
        });
    } catch (error) {
      return Promise.resolve(null);
    }
  }

  /** زيارةٌ تحليليّةٌ — نجاحُها وفشلُها لا يغيّرانِ الصفحةَ ولا يوقفانِها. */
  function recordVisit() {
    visitorHash()
      .then(function (hash) {
        return window.fetch(API_BASE + "/v1/referral/visit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: code, target: target, visitorHash: hash }),
          keepalive: true,
        });
      })
      .catch(function () {
        /* تحليلاتٌ فقط: فشلُ الشبكةِ يُبتلَعُ بصمتٍ. */
      });
  }

  function deepLink(username) {
    return "https://t.me/" + username + "?start=ref_" + code;
  }

  function apply() {
    var rider = document.querySelector("a.btn-rider[href]");
    var driver = document.querySelector("a.btn-driver[href]");
    var captain = document.querySelector("section.captain a[href]");

    if (rider) rider.setAttribute("href", deepLink(RIDER_BOT));
    if (driver) driver.setAttribute("href", deepLink(DRIVER_BOT));
    if (captain) captain.setAttribute("href", deepLink(DRIVER_BOT));

    // الهدفُ منَ الحملةِ: نقدّمُ زرَّهُ أولاً ونلوّنُهُ بحدٍّ ناعمٍ — إبرازٌ لا حجبٌ:
    // الزرُّ الآخرُ يبقى فعّالاً وكودُهُ معه.
    if (target === "driver" && driver && rider) {
      driver.classList.add("ref-focus");
      if (driver.parentNode) driver.parentNode.insertBefore(driver, rider);
    } else if (target === "customer" && rider && driver) {
      rider.classList.add("ref-focus");
      if (rider.parentNode) rider.parentNode.insertBefore(rider, driver);
    }

    var hint = document.querySelector("nav.cta .hint");
    if (hint) {
      hint.setAttribute(
        "data-ref",
        code + (target === null ? "" : ":" + target),
      );
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      apply();
      recordVisit();
    });
  } else {
    apply();
    recordVisit();
  }
})();
