/**
 * الغرض: منطقُ لوحةِ الشريكِ (`/partner`) — صفحةُ تيليجرامِ ويبِ آبٍ مستقلّةٌ
 *   للمسوّقِ المستقلِّ: مبادلةُ `initData` الموقَّعِ بجلسةٍ، ثمّ إمّا لوحةٌ
 *   (الرمزُ والروابطُ والأرقامُ وقائمةُ الإحالاتِ) وإمّا استمارةُ تسجيلٍ
 *   (الاسمُ والمدينةُ والبريدُ والجوالُ والموافقةُ على الشروطِ). السائقُ الشريكُ
 *   يرى لوحتَهُ في الميني‌آبِ، وإن فتحَ هذهِ الصفحةَ رأى ملخّصَهُ كذلك.
 * الحالة: منفّذ فعلياً.
 * ينتمي إلى: deploy/casaos/start-media
 * يُتوقع أن يستخدمه لاحقاً: partner.html
 *
 * لا رموزَ في المتصفّحِ بعدَ الإقفالِ: الجلسةُ في الذاكرةِ حصراً، والهويّةُ من
 * توقيعِ تيليجرامَ لا من إدخالٍ حرٍّ.
 */
(function () {
  "use strict";

  // `WR-47`: نفسُ الأصلِ — `app.*` يوجّهُ `/v1/` إلى البوّابةِ (HAProxy)، فلا CORS ولا ما قبلَ طيرانٍ.
  // الأصلُ الآخرُ (`api.*`) كانَ يُسقِطُ المبادلةَ في متصفّحِ تيليجرامَ برسالةِ «تعذّر الوصول».
  var API_BASE = "";
  var view = document.getElementById("view");
  if (view === null) return;

  var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  if (tg !== null) {
    try { tg.ready(); tg.expand(); } catch (error) { /* أفضلُ جهدٍ */ }
  }

  var token = null; // رمزُ الجلسةِ في الذاكرةِ حصراً — لا تخزينَ محليّاً.

  // ---------------------------------------------------------------------------
  // `WR-47`: مصدرُ الحملةِ — مرآةُ `packages/application/referral/partner-campaign.ts`.
  // يُقرأُ من `?utm_source=` (صفحةُ الهبوطِ في المتصفّحِ) أو `?src=` (اللوحةُ داخلَ تيليجرامَ
  // بعدَ أن مرّرَه البوتُ)، ويُعبَرُ بهِ إلى تيليجرامَ في `start=partner-<src>-<cmp>`.
  // لا علاقةَ له بكودِ المسوّقِ (الإحالةُ في `/start` لا هنا).
  // ---------------------------------------------------------------------------
  var SOURCE_CODES = {
    instagram: "ig", ig: "ig", facebook: "fb", fb: "fb", meta: "fb",
    tiktok: "tt", tt: "tt", telegram: "tg", tg: "tg", whatsapp: "wa", wa: "wa", xx: "xx",
  };
  var campaign = (function () {
    var params;
    try { params = new URLSearchParams(window.location.search); } catch (error) { return null; }
    var raw = String(params.get("src") || params.get("utm_source") || "").trim().toLowerCase();
    if (raw === "") return null;
    var code = SOURCE_CODES[raw] || "xx";
    var cmp = String(params.get("cmp") || params.get("utm_campaign") || "").trim().toLowerCase();
    return { src: code, cmp: /^[a-z0-9_]{1,24}$/.test(cmp) ? cmp : null };
  })();

  // `WR-48`: كودُ صاحبِ الدعوةِ `?inv=CODE` — يمرّرُه البوتُ بعدَ `/start partner_CODE`. كودٌ
  // عامٌّ لا هويّة، ويُرسَلُ معَ التسجيلِ مساراً احتياطيّاً؛ القرارُ كلُّه في الخادم (First-Touch).
  var invite = (function () {
    var params;
    try { params = new URLSearchParams(window.location.search); } catch (error) { return null; }
    var raw = String(params.get("inv") || "").trim().toUpperCase();
    return /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5,10}$/.test(raw) ? raw : null;
  })();

  function track(stage) {
    if (campaign === null) return;
    try {
      window.fetch(API_BASE + "/v1/partner/campaign-event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: stage, src: campaign.src, cmp: campaign.cmp }),
        keepalive: true,
      }).catch(function () { /* التتبّعُ لا يُسقِطُ الصفحة */ });
    } catch (error) { /* أفضلُ جهدٍ */ }
  }

  // ---------------------------------------------------------------------------
  // أدواتٌ صغيرةٌ
  // ---------------------------------------------------------------------------
  function esc(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function el(html) {
    var t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  function card(inner, extraClass) {
    return el('<section class="card ' + (extraClass || "") + '">' + inner + "</section>");
  }

  function api(path, options) {
    var init = options || {};
    init.headers = { "Content-Type": "application/json" };
    if (token !== null) init.headers.Authorization = "Bearer " + token;
    return window.fetch(API_BASE + path, init).then(function (res) {
      return res.json().then(function (body) {
        return { status: res.status, ok: res.ok, body: body };
      }).catch(function () {
        return { status: res.status, ok: res.ok, body: { ok: false, error: "NETWORK" } };
      });
    });
  }

  function copyButton(value) {
    var b = el('<button class="copy" type="button">نسخ</button>');
    b.addEventListener("click", function () {
      var done = function () {
        b.textContent = "تمّ";
        window.setTimeout(function () { b.textContent = "نسخ"; }, 1500);
      };
      if (tg !== null && tg.HapticFeedback) {
        try { tg.HapticFeedback.impactOccurred("light"); } catch (error) { /* أفضلُ جهدٍ */ }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(done, function () { done(); });
      } else {
        var ta = document.createElement("textarea");
        ta.value = value;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); } catch (error) { /* أفضلُ جهدٍ */ }
        document.body.removeChild(ta);
        done();
      }
    });
    return b;
  }

  function showError(text) {
    view.replaceChildren(card("<p>" + esc(text) + "</p>", "error-card"));
  }

  /**
   * `WR-46` — الدخولُ من المتصفّحِ أو بلا جلسةِ تيليجرامَ صالحةٍ: صفحةُ إرشادٍ أنيقةٌ بزرٍّ واحدٍ
   * يفتحُ بوتَ الشركاءِ، بلا نصٍّ تقنيٍّ (السببُ يُسجَّلُ في الخادمِ عند رفضِ المبادلةِ). ولا
   * تجاوزَ للمصادقةِ: لا لوحةَ ولا نداءَ لها بلا جلسةٍ موقَّعةٍ.
   */
  var PARTNERS_BOT_LINK =
    "https://t.me/OVVVOG_BOT?start=" +
    (invite !== null
      ? "partner_" + invite
      : campaign === null ? "partner" : "partner-" + campaign.src + (campaign.cmp ? "-" + campaign.cmp : ""));
  function showTelegramGuide() {
    var guide = card(
      '<div class="guide-icon" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24" width="34" height="34"><path fill="currentColor" d="M21.9 4.3 18.7 19.4c-.2 1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13 1.4 11.5c-1-.3-1-1 .2-1.5L20.5 2.8c.9-.3 1.6.2 1.4 1.5Z"/></svg>' +
        "</div>" +
        "<h2>بوابة شركاء وصلة</h2>" +
        '<p class="guide-lead">خلّ علاقاتك تكسبك مع وصلة — لا يلزم أن تكون سائقاً أو عميلاً.</p>' +
        '<div class="guide-reward"><strong>10 ريال</strong><span>عن كل مستخدم مؤهَّل يدخل عبر رابطك</span></div>' +
        '<ul class="guide-rules">' +
        "<li>السائق يتأهّل بعد التسجيل واستيفاء المتطلبات وإكمال 5 طلبات حقيقية ناجحة.</li>" +
        "<li>العميل يتأهّل بعد التسجيل وإكمال 3 طلبات حقيقية ناجحة.</li>" +
        "<li>زيارة الرابط أو التسجيل وحده لا يُحتسب، والصرف بعد المراجعة ووفق جدول الصرف المعتمد.</li>" +
        "</ul>" +
        '<p class="guide-lead">لوحة الشركاء تُفتح من داخل تيليجرام لحماية حسابك والتحقق من هويتك.</p>' +
        '<ol class="guide-steps">' +
        "<li>اضغط الزر أدناه لفتح بوت «شركاء وصلة».</li>" +
        "<li>اضغط «ابدأ» ثم «فتح لوحة الشركاء».</li>" +
        "<li>تابع روابطك وإنجازاتك ومكافآتك من لوحة واحدة.</li>" +
        "</ol>" +
        '<a class="primary guide-cta" href="' + PARTNERS_BOT_LINK + '" rel="noopener">افتح بوابة الشركاء في Telegram</a>',
      "guide-card",
    );
    var cta = guide.querySelector(".guide-cta");
    if (cta !== null) cta.addEventListener("click", function () { track("telegram_click"); });
    if (cta !== null && tg !== null && typeof tg.openTelegramLink === "function" && tg.initData) {
      // داخلَ تيليجرامَ: الرابطُ يُفتحُ في التطبيقِ نفسِه لا في متصفّحٍ خارجيٍّ.
      cta.addEventListener("click", function (event) {
        event.preventDefault();
        try { tg.openTelegramLink(PARTNERS_BOT_LINK); } catch (error) { window.location.href = PARTNERS_BOT_LINK; }
      });
    }
    view.replaceChildren(guide);
  }

  // ---------------------------------------------------------------------------
  // الجلسةُ: مبادلةُ initData الموقَّعِ
  // ---------------------------------------------------------------------------
  function exchangeSession() {
    var initData = tg !== null ? tg.initData || "" : "";
    if (initData === "") {
      showTelegramGuide();
      return Promise.resolve(false);
    }
    return window
      .fetch(API_BASE + "/v1/session/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initData: initData }),
      })
      .then(function (res) {
        return res.json().then(function (body) {
          return { status: res.status, body: body };
        });
      })
      .then(function (r) {
        if (r.status === 201 && r.body && typeof r.body.accessToken === "string") {
          if (token === null) track("panel_open");
          token = r.body.accessToken;
          return true;
        }
        if (r.body && r.body.error === "INIT_DATA_EXPIRED") {
          showError("انتهت صلاحية الجلسة — أغلق اللوحة وافتحها من جديد.");
        } else if (r.status >= 500) {
          showError("تعذّر الوصول إلى الخدمة الآن — أعد المحاولة بعد قليل.");
        } else {
          // توقيعٌ لا يعودُ إلى بوتاتِ وصلة أو بياناتٌ غيرُ صالحةٍ: الإرشادُ إلى البوتِ لا رسالةٌ تقنيّة.
          showTelegramGuide();
        }
        return false;
      })
      .catch(function () {
        showError("تعذّر الوصول إلى الخدمة الآن — تحقّق من الاتصال ثم أعد المحاولة.");
        return false;
      });
  }

  // ---------------------------------------------------------------------------
  // لوحةُ المسوّقِ
  // ---------------------------------------------------------------------------
  /** مبالغُ الدفترِ بالريالِ لا بالهللاتِ (كتابةُ القيدِّ بالوحداتِ الكبرى). */
  function fmtSar(amount) {
    var v = Number(amount) || 0;
    // أرقامٌ لاتينيّةٌ كبقيّةِ الخلايا — «٠» الهنديّةُ تبدو نقطةً بخطِّ Tajawal (WR-47).
    return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }

  function statCell(value, label) {
    return '<div class="stat"><b>' + esc(value) + "</b><span>" + esc(label) + "</span></div>";
  }

  function linkItem(label, url) {
    var row = el(
      '<div class="link-item"><div class="meta"><small>' + esc(label) +
      '</small><span>' + esc(url) + "</span></div></div>",
    );
    row.appendChild(copyButton(url));
    return row;
  }

  function renderPanel(summary, links) {
    var l = summary.ledger || {};
    var isDriver = summary.marketerKind === "driver";
    var holdNote = isDriver
      ? "أرباحك تُصرف نقداً بعد 6 أشهر من استحقاقها، ويمكنك استبدالها باشتراكاتك الشهرية من لوحة الإدارة."
      : "أرباحك تُصرف نقداً بعد 4 أشهر من استحقاقها.";
    var main = card(
      "<h2>رمزُ الإحالةِ الخاصُّ بكِ</h2>" +
        '<div class="code-row"><bdi dir="ltr">' + esc(summary.code) + "</bdi></div>" +
        '<div class="link-row"></div>' +
        '<p class="ledger-note">كلُّ مستخدمٍ مسجَّلٍ عبرَ روابطِكَ يُحتسبُ بعدَ إتمامِهِ العملياتِ المطلوبةَ: ' +
        "5 مشاويرَ للسائقِ و3 للعميل — بمكافأةِ 10 ريالاتٍ للمستخدمِ المؤهَّلِ. " +
        esc(holdNote) +
        "</p>",
    );
    main.querySelector(".code-row").appendChild(copyButton(summary.code));
    var rows = main.querySelector(".link-row");
    rows.appendChild(linkItem("الرابطُ الموحَّدُ (اختيارُ كابتن/راكب)", links.unified));
    rows.appendChild(linkItem("الرابطُ المباشرُ للعملاءِ", links.customerDirect));
    rows.appendChild(linkItem("الرابطُ المباشرُ للسائقين", links.driverDirect));
    // لا يُعرضُ `links.miniappCustomer`: يفتحُ بوتَ العميلِ نفسَه كالرابطِ المباشرِ للعملاءِ
    // فكانَ تكراراً في اللوحة (أمرُ المالكِ 2026-11-10). الحقلُ باقٍ في الـAPI لشاشةِ السائق.
    view.replaceChildren(main);

    var d = summary.drivers || {};
    var c = summary.customers || {};
    var stats = card(
      "<h2>أرقامُكِ</h2><div class=\"stats\">" +
        statCell((summary.visits && summary.visits.uniqueVisitors) || 0, "زائرٌ فريدٌ") +
        statCell(summary.registrations || 0, "تسجيلٌ عبرَكَ") +
        statCell(d.qualified || 0, "سائقٌ مؤهَّلٌ") +
        statCell(c.qualified || 0, "عميلٌ مؤهَّلٌ") +
        statCell(fmtSar(l.pending || 0), "ريالٌ قيدَ الانتظارِ") +
        statCell(fmtSar((l.approved || 0) + (l.paid || 0)), "ريالٌ معتمدٌ ومصروفٌ") +
        "</div>",
    );
    view.appendChild(stats);

    renderRecruits();
    renderReferrals();
  }

  // ---------------------------------------------------------------------------
  // `WR-48` — «استقطب مسوّقين واربح»: رابطٌ ثالثٌ منفصلٌ لدعوةِ مسوّقين، وعدّاداتٌ يحسبُها
  // الخادمُ وحدَه (لا قيمةَ تُحسبُ هنا ولا تُرسَلُ منه). القائمةُ اسمٌ أوّلٌ ورمزُ شريكٍ فقط.
  // ---------------------------------------------------------------------------
  // QR-BEGIN — مُرمِّزُ رمزِ QR صغيرٌ مضمَّنٌ (وضعُ البايتِ · تصحيحُ M · الإصداراتُ 1–10)،
  // على خوارزميّةِ ISO/IEC 18004 كما في تنفيذِ Nayuki المرجعيِّ. لا مكتبةَ خارجيّةَ ولا خدمةَ
  // صورٍ (سياسةُ CSP تمنعُها، ورابطُ الدعوةِ لا يغادرُ الصفحة).
  var QR_ECC_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  var QR_BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  function qrMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  }
  function qrDivisor(degree) {
    var result = [];
    for (var i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    var root = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < result.length; j++) {
        result[j] = qrMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = qrMul(root, 0x02);
    }
    return result;
  }
  function qrRemainder(data, divisor) {
    var result = divisor.map(function () { return 0; });
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ result.shift();
      result.push(0);
      for (var j = 0; j < divisor.length; j++) result[j] ^= qrMul(divisor[j], factor);
    }
    return result;
  }
  function qrRawModules(ver) {
    var result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var n = Math.floor(ver / 7) + 2;
      result -= (25 * n - 10) * n - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }
  function qrDataCodewords(ver) {
    return Math.floor(qrRawModules(ver) / 8) - QR_ECC_M[ver] * QR_BLOCKS_M[ver];
  }
  function qrAlignPositions(ver) {
    if (ver === 1) return [];
    var n = Math.floor(ver / 7) + 2;
    var step = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
    var result = [6];
    for (var pos = ver * 4 + 17 - 7; result.length < n; pos -= step) result.splice(1, 0, pos);
    return result;
  }
  function qrUtf8(text) {
    var out = [];
    var enc = unescape(encodeURIComponent(text));
    for (var i = 0; i < enc.length; i++) out.push(enc.charCodeAt(i));
    return out;
  }
  /** يُعيدُ مصفوفةَ وحداتٍ (true = داكن) — أو `null` إن تجاوزَ النصُّ سعةَ الإصدارِ 10. */
  function qrEncode(text) {
    var bytes = qrUtf8(text);
    var ver = 0;
    for (var v = 1; v <= 10; v++) {
      if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= qrDataCodewords(v) * 8) { ver = v; break; }
    }
    if (ver === 0) return null;
    var bits = [];
    function put(value, len) { for (var i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1); }
    put(4, 4);
    put(bytes.length, ver < 10 ? 8 : 16);
    for (var b = 0; b < bytes.length; b++) put(bytes[b], 8);
    var capacity = qrDataCodewords(ver) * 8;
    put(0, Math.min(4, capacity - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (var pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
    var data = [];
    for (var d = 0; d < bits.length; d += 8) {
      var byte = 0;
      for (var e = 0; e < 8; e++) byte = (byte << 1) | bits[d + e];
      data.push(byte);
    }
    // تقسيمُ الكتلِ وتصحيحُ الأخطاءِ والتشبيك.
    var numBlocks = QR_BLOCKS_M[ver];
    var eccLen = QR_ECC_M[ver];
    var raw = Math.floor(qrRawModules(ver) / 8);
    var numShort = numBlocks - (raw % numBlocks);
    var shortLen = Math.floor(raw / numBlocks);
    var divisor = qrDivisor(eccLen);
    var blocks = [];
    for (var bi = 0, k = 0; bi < numBlocks; bi++) {
      var len = shortLen - eccLen + (bi < numShort ? 0 : 1);
      var dat = data.slice(k, k + len);
      k += len;
      var ecc = qrRemainder(dat, divisor);
      if (bi < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var codewords = [];
    for (var ci = 0; ci < blocks[0].length; ci++) {
      for (var bj = 0; bj < blocks.length; bj++) {
        if (ci !== shortLen - eccLen || bj >= numShort) codewords.push(blocks[bj][ci]);
      }
    }
    var size = ver * 4 + 17;
    var mods = [];
    var fn = [];
    for (var y0 = 0; y0 < size; y0++) {
      mods.push(new Array(size).fill(false));
      fn.push(new Array(size).fill(false));
    }
    function setF(x, y, dark) { mods[y][x] = dark; fn[y][x] = true; }
    for (var t = 0; t < size; t++) { setF(6, t, t % 2 === 0); setF(t, 6, t % 2 === 0); }
    var finders = [[3, 3], [size - 4, 3], [3, size - 4]];
    for (var f = 0; f < 3; f++) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var dist = Math.max(Math.abs(dx), Math.abs(dy));
          var xx = finders[f][0] + dx;
          var yy = finders[f][1] + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, dist !== 2 && dist !== 4);
        }
      }
    }
    var al = qrAlignPositions(ver);
    for (var ai = 0; ai < al.length; ai++) {
      for (var aj = 0; aj < al.length; aj++) {
        if ((ai === 0 && aj === 0) || (ai === 0 && aj === al.length - 1) || (ai === al.length - 1 && aj === 0)) continue;
        for (var ay = -2; ay <= 2; ay++) {
          for (var ax = -2; ax <= 2; ax++) setF(al[ai] + ax, al[aj] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
        }
      }
    }
    function drawFormat(mask) {
      var dataBits = (0 << 3) | mask; // تصحيحُ M = 00
      var rem = dataBits;
      for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var fb = ((dataBits << 10) | rem) ^ 0x5412;
      var bit = function (i) { return ((fb >>> i) & 1) !== 0; };
      for (var a = 0; a <= 5; a++) setF(8, a, bit(a));
      setF(8, 7, bit(6));
      setF(8, 8, bit(7));
      setF(7, 8, bit(8));
      for (var c = 9; c < 15; c++) setF(14 - c, 8, bit(c));
      for (var g = 0; g < 8; g++) setF(size - 1 - g, 8, bit(g));
      for (var h = 8; h < 15; h++) setF(8, size - 15 + h, bit(h));
      setF(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var vr = ver;
      for (var vi = 0; vi < 12; vi++) vr = (vr << 1) ^ ((vr >>> 11) * 0x1f25);
      var vb = (ver << 12) | vr;
      for (var vk = 0; vk < 18; vk++) {
        var vbit = ((vb >>> vk) & 1) !== 0;
        var va = size - 11 + (vk % 3);
        var vbb = Math.floor(vk / 3);
        setF(va, vbb, vbit);
        setF(vbb, va, vbit);
      }
    }
    var idx = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j2 = 0; j2 < 2; j2++) {
          var x = right - j2;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!fn[y][x] && idx < codewords.length * 8) {
            mods[y][x] = ((codewords[idx >>> 3] >>> (7 - (idx & 7))) & 1) !== 0;
            idx++;
          }
        }
      }
    }
    function maskHit(m, x, y) {
      switch (m) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      }
    }
    function applyMask(m) {
      for (var my = 0; my < size; my++) {
        for (var mx = 0; mx < size; mx++) if (!fn[my][mx] && maskHit(m, mx, my)) mods[my][mx] = !mods[my][mx];
      }
    }
    // عقوبةٌ مبسَّطةٌ (المتتالياتُ · المربّعاتُ · التوازنُ) لاختيارِ أنسبِ قناعٍ — كلُّ قناعٍ صالحٌ للقراءةِ.
    function penalty() {
      var p = 0;
      var dark = 0;
      for (var py = 0; py < size; py++) {
        var runR = 1;
        var runC = 1;
        for (var px = 0; px < size; px++) {
          if (mods[py][px]) dark++;
          if (px > 0) {
            if (mods[py][px] === mods[py][px - 1]) { runR++; if (runR === 5) p += 3; else if (runR > 5) p++; } else runR = 1;
            if (mods[px][py] === mods[px - 1][py]) { runC++; if (runC === 5) p += 3; else if (runC > 5) p++; } else runC = 1;
          }
          if (px > 0 && py > 0) {
            var c0 = mods[py][px];
            if (c0 === mods[py][px - 1] && c0 === mods[py - 1][px] && c0 === mods[py - 1][px - 1]) p += 3;
          }
        }
      }
      // شبهُ نمطِ المُحدِّدِ (1:1:3:1:1 بجوارِ أربعِ وحداتٍ فاتحةٍ) — يُربِكُ القارئَ فيُعاقَب.
      var A = [true, false, true, true, true, false, true, false, false, false, false];
      var B = A.slice().reverse();
      for (var ly = 0; ly < size; ly++) {
        for (var lx = 0; lx + 11 <= size; lx++) {
          var hA = true, hB = true, vA = true, vB = true;
          for (var q = 0; q < 11; q++) {
            if (mods[ly][lx + q] !== A[q]) hA = false;
            if (mods[ly][lx + q] !== B[q]) hB = false;
            if (mods[lx + q][ly] !== A[q]) vA = false;
            if (mods[lx + q][ly] !== B[q]) vB = false;
          }
          p += (hA ? 40 : 0) + (hB ? 40 : 0) + (vA ? 40 : 0) + (vB ? 40 : 0);
        }
      }
      var total = size * size;
      p += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
      return p;
    }
    var best = 0;
    var bestScore = Infinity;
    for (var m = 0; m < 8; m++) {
      applyMask(m);
      drawFormat(m);
      var score = penalty();
      if (score < bestScore) { best = m; bestScore = score; }
      applyMask(m);
    }
    applyMask(best);
    drawFormat(best);
    return mods;
  }
  // QR-END

  var SVG_NS = "http://www.w3.org/2000/svg";
  function qrSvg(text) {
    var mods = qrEncode(text);
    if (mods === null) return null;
    var n = mods.length;
    var quiet = 4;
    var dim = n + quiet * 2;
    var d = "";
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) if (mods[y][x]) d += "M" + (x + quiet) + " " + (y + quiet) + "h1v1h-1z";
    }
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + dim + " " + dim);
    svg.setAttribute("class", "qr");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "رمز QR لرابط دعوة المسوقين");
    svg.setAttribute("shape-rendering", "crispEdges");
    var bg = document.createElementNS(SVG_NS, "rect");
    bg.setAttribute("width", String(dim));
    bg.setAttribute("height", String(dim));
    bg.setAttribute("fill", "#ffffff");
    var path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "#050b1c");
    svg.appendChild(bg);
    svg.appendChild(path);
    return svg;
  }

  var REWARD_STATUS = {
    pending: ["قيد الانتظار", "progress"],
    under_review: ["قيد المراجعة", "progress"],
    approved: ["معتمدة", "qualified"],
    payable: ["قابلة للصرف", "qualified"],
    paid: ["مدفوعة", "qualified"],
    reversed: ["معكوسة", "zero"],
    rejected: ["مرفوضة", "zero"],
  };

  function recruitBadge(item) {
    if (item.rewardStatus && REWARD_STATUS[item.rewardStatus]) {
      var st = REWARD_STATUS[item.rewardStatus];
      return '<span class="badge ' + st[1] + '">' + esc(st[0]) + "</span>";
    }
    if (!item.recruitActive) return '<span class="badge zero">موقوف</span>';
    if (item.progress === "completed") return '<span class="badge qualified">أكمل العشرة</span>';
    if (item.progress === "in_progress") return '<span class="badge progress">قيد العشرة</span>';
    return '<span class="badge zero">بلا مؤهَّلين</span>';
  }

  function inviteText(link, reward, required) {
    return "انضم إلى شركاء وصلة وابدأ التسويق بعمولة: سجّل مجاناً من بوت الشركاء واحصل على رمز " +
      "شريك وروابطك الخاصة لاستقطاب السائقين والعملاء، وتربح 10 ريالات عن كل مستخدم مؤهَّل. " +
      "سجّل من رابطي: " + link;
  }

  function openShare(url) {
    if (tg !== null && typeof tg.openTelegramLink === "function") {
      try { tg.openTelegramLink(url); return; } catch (error) { /* يُكمَلُ بالنافذة */ }
    }
    window.open(url, "_blank", "noopener");
  }

  function renderRecruits() {
    var wrap = card(
      '<h2>استقطب مسوّقين واربح</h2><div class="recruit-body"><div class="loading"><p>جارٍ التحميل…</p></div></div>',
      "recruit-card",
    );
    view.appendChild(wrap);
    var body = wrap.querySelector(".recruit-body");
    api("/v1/referral/panel/recruits?limit=50").then(function (r) {
      if (!r.ok || !r.body || !r.body.ok) {
        body.replaceChildren(el('<div class="empty"><p>تعذّر تحميلُ قسمِ الاستقطابِ الآن.</p></div>'));
        return;
      }
      var p = r.body;
      var required = p.required || 10;
      var reward = p.reward || 100;
      var frag = document.createDocumentFragment();
      frag.appendChild(el(
        '<p class="ledger-note recruit-lead">ادعُ مسوّقين جدداً برابطك الخاص. تحصل على <b>' +
          esc(fmtSar(reward)) + " ريال مرة واحدة</b> عن كل مسوّق تدعوه عندما يصل إلى <b>" +
          esc(required) + " مستخدمين مؤهَّلين</b> مختلفين (سائقين أو عملاء بأي خليط). " +
          "ويحتفظ المسوّق الجديد بمكافأته المباشرة 10 ريالات عن كل مؤهَّل، ولا تُخصم من مكافأتك.</p>",
      ));
      if (p.link) {
        var links = el('<div class="link-row"></div>');
        links.appendChild(linkItem("رابطُ دعوةِ المسوّقين", p.link));
        frag.appendChild(links);
        var text = inviteText(p.link, reward, required);
        var actions = el(
          '<div class="recruit-actions">' +
            '<button type="button" class="share">مشاركة في تيليجرام</button>' +
            '<button type="button" class="copy-text">نسخ نص الدعوة</button>' +
            '<button type="button" class="show-qr" aria-expanded="false">رمز QR</button>' +
          "</div>",
        );
        actions.querySelector(".share").addEventListener("click", function () {
          openShare("https://t.me/share/url?url=" + encodeURIComponent(p.link) +
            "&text=" + encodeURIComponent(text.replace(" " + p.link, "")));
        });
        var copyText = actions.querySelector(".copy-text");
        var copier = copyButton(text);
        copyText.addEventListener("click", function () {
          copier.click();
          copyText.textContent = "تمّ نسخ النص";
          window.setTimeout(function () { copyText.textContent = "نسخ نص الدعوة"; }, 1500);
        });
        frag.appendChild(actions);
        var qrBox = el('<div class="qr-box" hidden></div>');
        var showQr = actions.querySelector(".show-qr");
        showQr.addEventListener("click", function () {
          if (qrBox.childNodes.length === 0) {
            var svg = qrSvg(p.link);
            if (svg === null) { showQr.disabled = true; return; }
            qrBox.appendChild(svg);
          }
          var open = qrBox.hasAttribute("hidden");
          if (open) qrBox.removeAttribute("hidden"); else qrBox.setAttribute("hidden", "");
          showQr.setAttribute("aria-expanded", open ? "true" : "false");
        });
        frag.appendChild(qrBox);
        frag.appendChild(el(
          '<details class="invite-text"><summary>نصُّ الدعوةِ الجاهز</summary><p>' + esc(text) + "</p></details>",
        ));
      } else {
        frag.appendChild(el('<div class="empty"><p>رابطُ الدعوةِ غيرُ متاحٍ الآن.</p></div>'));
      }
      var s = p.stats || {};
      var w = p.rewards || {};
      frag.appendChild(el(
        '<div class="stats recruit-stats">' +
          statCell(p.opened || 0, "فتحوا الرابط") +
          statCell(s.registered || 0, "سجّلوا") +
          statCell(s.approved || 0, "معتمدون") +
          statCell(s.started || 0, "بدأوا التسويق") +
          statCell(s.zeroQualified || 0, "بلا مؤهَّلين") +
          statCell(s.inProgress || 0, "قيد العشرة") +
          statCell(s.completed || 0, "أكملوا العشرة") +
          statCell(fmtSar(w.dueAmount || 0), "ريالٌ مستحقٌّ (" + (w.dueCount || 0) + ")") +
          statCell(fmtSar(w.paidAmount || 0), "ريالٌ مدفوعٌ (" + (w.paidCount || 0) + ")") +
        "</div>",
      ));
      var items = Array.isArray(p.items) ? p.items : [];
      if (items.length === 0) {
        frag.appendChild(el('<div class="empty"><p>لم يسجّل أحدٌ عبر رابط دعوتك بعد.</p></div>'));
      } else {
        var ul = el('<ul class="referrals recruits"></ul>');
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var total = it.qualifiedTotal || 0;
          var req = it.required || required;
          var pct = Math.max(0, Math.min(100, Math.round((total / req) * 100)));
          ul.appendChild(el(
            '<li><div class="who"><span>' + esc(it.displayName || "شريك") +
              ' <bdi dir="ltr" class="pcode">' + esc(it.partnerCode || "") + "</bdi></span>" +
              "<small>سائقون مؤهَّلون " + esc(it.qualifiedDrivers || 0) +
              " · عملاء مؤهَّلون " + esc(it.qualifiedCustomers || 0) +
              ' · <bdi dir="ltr">' + esc(Math.min(total, req)) + "/" + esc(req) + "</bdi></small>" +
              '<progress max="100" value="' + pct + '">' + pct + "%</progress></div>" +
              recruitBadge(it) + "</li>",
          ));
        }
        frag.appendChild(ul);
      }
      body.replaceChildren(frag);
    });
  }

  function referralBadge(item) {
    if (item.qualified) return '<span class="badge qualified">مؤهَّلٌ</span>';
    if ((item.completedOrders || 0) > 0) {
      return '<span class="badge progress">' +
        esc(item.completedOrders) + " / " + esc(item.requiredOrders) + "</span>";
    }
    return '<span class="badge zero">لم يبدأ</span>';
  }

  function renderReferrals() {
    var wrap = card('<h2>إحالاتُكِ <small>الأحدثُ أولاً</small></h2><div class="tabs">' +
      '<button type="button" data-kind="driver" aria-pressed="true">السائقون</button>' +
      '<button type="button" data-kind="customer" aria-pressed="false">العملاء</button>' +
      '</div><div class="list"></div>');
    var list = wrap.querySelector(".list");
    var tabs = wrap.querySelectorAll(".tabs button");

    function load(kind) {
      list.replaceChildren(el('<div class="empty"><p>جارٍ التحميل…</p></div>'));
      api("/v1/referral/panel/referrals?kind=" + kind + "&limit=50").then(function (r) {
        if (!r.ok) {
          list.replaceChildren(el('<div class="empty"><p>تعذّر تحميلُ القائمةِ الآن.</p></div>'));
          return;
        }
        var items = (r.body && r.body.items) || [];
        if (items.length === 0) {
          list.replaceChildren(el('<div class="empty"><p>لا إحالاتٍ في هذهِ القائمةِ بعدُ.</p></div>'));
          return;
        }
        var ul = el('<ul class="referrals"></ul>');
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          ul.appendChild(el(
            "<li><div class=\"who\"><span>" + esc(item.displayName || "مستخدم") +
            "</span><small>" + esc(item.attributedAt ? String(item.attributedAt).slice(0, 10) : "") +
            "</small></div>" + referralBadge(item) + "</li>",
          ));
        }
        list.replaceChildren(ul);
      });
    }

    for (var i = 0; i < tabs.length; i++) {
      (function (button) {
        button.addEventListener("click", function () {
          for (var j = 0; j < tabs.length; j++) {
            tabs[j].setAttribute("aria-pressed", tabs[j] === button ? "true" : "false");
          }
          load(button.getAttribute("data-kind"));
        });
      })(tabs[i]);
    }
    view.appendChild(wrap);
    load("driver");
  }

  // ---------------------------------------------------------------------------
  // استمارةُ تسجيلِ المسوّقِ المستقلِّ
  // ---------------------------------------------------------------------------
  var TERMS_TEXT =
    "أوافقُ على شروطِ برنامجِ التسويقِ بالعمولةِ في وَصْلَة: تُحتسبُ المكافأةُ للمستخدمِ الحقيقيِّ " +
    "الذي سجّلَ عبرَ روابطي وأكملَ العملياتِ المطلوبةَ، ولا تُحتسبُ العملياتُ الملغاةُ أو المكرَّرةُ. " +
    "وتُصرفُ الأرباحُ بعدَ أربعةِ أشهرٍ من استحقاقِها.";

  function renderRegister() {
    var form = card(
      "<h2>سجّل كمسوّقٍ مستقلٍّ</h2>" +
        "<form novalidate>" +
        '<label for="f-name">الاسمُ الكاملُ</label>' +
        '<input id="f-name" name="fullName" type="text" autocomplete="name" required maxlength="80">' +
        '<label for="f-city">المدينةُ</label>' +
        '<select id="f-city" name="cityId" required><option value="">جارٍ تحميلُ المدنِ…</option></select>' +
        '<label for="f-email">البريدُ الإلكترونيُّ (اختياريٌّ)</label>' +
        '<input id="f-email" name="email" type="email" autocomplete="email" maxlength="120">' +
        '<label for="f-phone">الجوالُ (اختياريٌّ)</label>' +
        '<input id="f-phone" name="phone" type="tel" autocomplete="tel" maxlength="20" dir="ltr">' +
        '<div class="terms"><input id="f-terms" type="checkbox" required>' +
        "<label for=\"f-terms\">" + esc(TERMS_TEXT) + "</label></div>" +
        '<button class="primary" type="submit">أنشئ حسابَ المسوّقِ</button>' +
        '<p class="form-msg" role="status"></p>' +
        "</form>",
    );
    view.replaceChildren(form);
    track("register_start");

    var select = form.querySelector("#f-city");
    var msg = form.querySelector(".form-msg");
    var submit = form.querySelector("button.primary");

    api("/v1/partner/cities").then(function (r) {
      var cities = r.ok && r.body && Array.isArray(r.body.cities) ? r.body.cities : [];
      if (cities.length === 0) {
        select.replaceChildren(el('<option value="">لا مدنَ متاحةً الآن</option>'));
        return;
      }
      var options = '<option value="">اخترْ مدينتك</option>';
      for (var i = 0; i < cities.length; i++) {
        options += '<option value="' + esc(cities[i].id) + '">' + esc(cities[i].name) + "</option>";
      }
      select.innerHTML = options;
    });

    var ERROR_TEXT = {
      TERMS_NOT_ACCEPTED: "وافق على الشروطِ أولاً.",
      NAME_INVALID: "اكتبِ الاسمَ الكاملَ (٣ أحرفٍ على الأقلِّ).",
      CITY_NOT_AVAILABLE: "اخترْ مدينةً منَ القائمةِ.",
      EMAIL_INVALID: "صيغةُ البريدِ غيرُ صحيحةٍ.",
      PHONE_INVALID: "صيغةُ الجوالِ غيرُ صحيحةٍ.",
      ALREADY_REGISTERED: "هذهِ الهويّةُ مسجَّلةٌ مسوّقاً بالفعل.",
    };

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      msg.className = "form-msg";
      msg.textContent = "";
      var cityId = select.value;
      if (String(form.querySelector("#f-name").value || "").trim().length < 3) {
        msg.className = "form-msg bad";
        msg.textContent = ERROR_TEXT.NAME_INVALID;
        return;
      }
      if (cityId === "") {
        msg.className = "form-msg bad";
        msg.textContent = ERROR_TEXT.CITY_NOT_AVAILABLE;
        return;
      }
      if (!form.querySelector("#f-terms").checked) {
        msg.className = "form-msg bad";
        msg.textContent = ERROR_TEXT.TERMS_NOT_ACCEPTED;
        return;
      }
      submit.disabled = true;
      api("/v1/partner/register", {
        method: "POST",
        body: JSON.stringify({
          fullName: String(form.querySelector("#f-name").value || "").trim(),
          cityId: cityId,
          email: String(form.querySelector("#f-email").value || "").trim() || null,
          phone: String(form.querySelector("#f-phone").value || "").trim() || null,
          termsAccepted: true,
          inviteCode: invite,
          src: campaign === null ? null : campaign.src,
          cmp: campaign === null ? null : campaign.cmp,
        }),
      }).then(function (r) {
        submit.disabled = false;
        if (r.status === 201 && r.body && r.body.ok) {
          msg.className = "form-msg good";
          msg.textContent = "تمّ التسجيلُ — رمزُكَ " + (r.body.code || "") + ". جارٍ فتحُ اللوحةِ…";
          loadPanel();
          return;
        }
        var error = r.body && r.body.error ? r.body.error : "FAILED";
        if (error === "SESSION_REQUIRED" || error === "SESSION_REJECTED") {
          loadPanel(); // مبادلةٌ جديدةٌ ثمّ إعادةُ المحاولةِ منَ اللوحةِ.
          return;
        }
        msg.className = "form-msg bad";
        msg.textContent = ERROR_TEXT[error] || "تعذّرَ التسجيلُ الآن — أعدِ المحاولةَ بعدَ قليلٍ.";
      });
    });
  }

  // ---------------------------------------------------------------------------
  // البدايةُ
  // ---------------------------------------------------------------------------
  function loadPanel() {
    view.replaceChildren(card('<div class="loading"><p>جارٍ فتحُ لوحتِك…</p></div>'));
    api("/v1/referral/panel").then(function (r) {
      if (r.ok && r.body && r.body.ok) {
        renderPanel(r.body.summary, r.body.links);
        return;
      }
      var error = r.body && r.body.error ? r.body.error : "";
      if (error === "NOT_A_MARKETER") {
        renderRegister();
        return;
      }
      if (r.status === 401) {
        exchangeSession().then(function (fresh) {
          if (fresh) loadPanel();
        });
        return;
      }
      showError("تعذّرَ تحميلُ اللوحةِ الآن — أغلقها وافتحها من جديدٍ.");
    });
  }

  // زيارةُ الهبوطِ: خارجَ تيليجرامَ وحدَه (داخلَه الحدثُ `panel_open`).
  if (tg === null || !tg.initData) track("landing_visit");

  exchangeSession().then(function (authenticated) {
    if (authenticated) loadPanel();
  });
})();
