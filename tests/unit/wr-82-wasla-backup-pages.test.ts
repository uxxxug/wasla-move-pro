import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

// WR-82: صفحتا `wasla-backup` لمتطلّباتِ Google OAuth Branding. يُثبِّتُ هذا الاختبارُ ما تشترطُه Google
// (رئيسيّةٌ تصفُ التطبيقَ وتربطُ بالسياسةِ نفسِها على النطاقِ نفسِه) وما تَعِدُ به السياسةُ فعلًا.
const home = readFileSync("deploy/casaos/start-media/wasla-backup.html", "utf8");
const privacy = readFileSync("deploy/casaos/start-media/wasla-backup-privacy.html", "utf8");
const nginx = readFileSync("deploy/casaos/miniapp-nginx.conf", "utf8");
const DRIVE_FILE = "https://www.googleapis.com/auth/drive.file";

describe("WR-82 · صفحتا wasla-backup", () => {
  it("الرئيسيّةُ تسمّي التطبيقَ وتصفُه وتربطُ بالسياسةِ على النطاقِ نفسِه", () => {
    expect(home).toContain("<h1>wasla-backup</h1>");
    expect(home).toContain('href="/wasla-backup/privacy"');
    expect(home).toContain(DRIVE_FILE);
  });

  it("السياسةُ تعلنُ نطاقًا واحدًا هو drive.file ولا تذكرُ نطاقًا آخرَ من Google", () => {
    const scopes = new Set(privacy.match(/https:\/\/www\.googleapis\.com\/auth\/[a-z.]+/g) ?? []);
    expect([...scopes]).toEqual([DRIVE_FILE]);
    const homeScopes = new Set(home.match(/https:\/\/www\.googleapis\.com\/auth\/[a-z.]+/g) ?? []);
    expect([...homeScopes]).toEqual([DRIVE_FILE]);
  });

  it("السياسةُ تغطّي الوصولَ والاستخدامَ والحفظَ والمشاركةَ والاستخدامَ المحدودَ والحذفَ والتواصل", () => {
    for (const s of [
      "Google user data accessed",
      "How the data is used",
      "Sharing and Limited Use",
      "Limited Use requirements",
      "https://developers.google.com/terms/api-services-user-data-policy",
      "Storage and protection",
      "Retention and deletion",
      "Revoking access",
      "mailto:privacy@waslareev.dpdns.org",
    ]) {
      expect(privacy).toContain(s);
    }
  });

  it("مددُ الحذفِ المعلنةُ هي عتباتُ --min-age في offsite-backup.sh نفسُها (مراجعةُ #822)", () => {
    const sh = readFileSync("deploy/casaos/offsite-backup.sh", "utf8");
    for (const [dir, days] of [
      ["daily", 15],
      ["weekly", 57],
      ["monthly", 366],
    ] as const) {
      expect(sh).toContain(`rc_q delete "$R/${dir}" --min-age ${days}d`);
      expect(privacy).toContain(
        `<tr><td><code>WASLA-Backups/${dir}/</code></td><td>${days} days</td></tr>`,
      );
      expect(home).toContain(`older than ${days} days`);
    }
    expect(privacy).not.toContain("14 days");
    expect(home).not.toContain("14 days");
    // WR-82: دليلُ التشغيلِ يعلنُ العتباتِ نفسَها (كانَ يقولُ 14 يوماً و8 أسابيع و12 شهراً).
    const doc = readFileSync("deploy/casaos/OFFSITE-BACKUP.md", "utf8");
    for (const [dir, days] of [
      ["daily", 15],
      ["weekly", 57],
      ["monthly", 366],
    ] as const) {
      const row = new RegExp(`\\| \`WASLA-Backups/${dir}/\` \\|[^\\n]*\\| ${days} يوماً \\|`);
      expect(doc).toMatch(row);
    }
    for (const stale of ["| 14 يوماً |", "| 8 أسابيع |", "| 12 شهراً |"]) {
      expect(doc).not.toContain(stale);
    }
  });

  it("الرمزُ يُرسَلُ إلى Google وحدَها، والتنظيفُ يشملُ rclone.conf* (مراجعةُ #822)", () => {
    expect(privacy).toContain("It is sent only to Google's OAuth endpoint, over HTTPS");
    expect(privacy).not.toContain("never sent to any third party");
    expect(privacy).toContain("deleting <code>/etc/wasla/rclone.conf*</code>");
    const setup = readFileSync("deploy/casaos/offsite-setup.sh", "utf8");
    expect(setup).toContain('cp -a "$RCLONE_CONFIG_FILE" "$RCLONE_CONFIG_FILE.bak-');
  });

  it("السياسةُ تعلنُ البيانَ غيرَ المشفّرِ ولا تعدُ بحذفٍ تلقائيٍّ للرمزِ بعدَ السحب (مراجعةُ #822)", () => {
    expect(privacy).toContain("The one unencrypted file.");
    expect(privacy).toContain("the owner's age public key (the recipient)");
    expect(privacy).not.toContain("see only ciphertext");
    expect(privacy).toContain(
      "Revocation does not delete the token file from the server automatically",
    );
    expect(privacy).not.toContain("the token is deleted from the server");
    expect(privacy).not.toContain("ويُحذَفُ الرمزُ من الخادم");
    expect(home).not.toContain("It never uploads unencrypted data.");
    const doc = readFileSync("deploy/casaos/OFFSITE-BACKUP.md", "utf8");
    expect(doc).toContain("| `wasla-<TS>.manifest` | بيانٌ بلا بيانات:");
    expect(doc).toContain(
      "**إلغاءُ الربطِ على الخادم:** بعدَ الإيقاف: `sudo rm /etc/wasla/rclone.conf*",
    );
  });

  it("كلُّ بريدٍ محاطٌ بـemail_off كي لا يحوّلَه Cloudflare إلى «[email protected]» بسكربتٍ يحجبُه CSP", () => {
    for (const page of [home, privacy]) {
      const links = page.match(/<a href="mailto:[^"]+">[^<]+<\/a>/g) ?? [];
      expect(links.length).toBe(2);
      const wrapped =
        page.match(/<!--email_off--><a href="mailto:[^"]+">[^<]+<\/a><!--\/email_off-->/g) ?? [];
      expect(wrapped.length).toBe(links.length);
    }
  });

  it("لا سكربتَ ولا أصلَ خارجيًّا للأنماطِ في الصفحتَين", () => {
    for (const page of [home, privacy]) {
      expect(page).not.toContain("<script");
      expect(page).toContain('<link rel="stylesheet" href="/wasla-backup.css">');
    }
  });

  it("nginx يخدمُ المسارَين بملفّاتٍ ساكنةٍ وCSP مغلقٍ بلا مرآةِ عدّ", () => {
    for (const [path, file] of [
      ["/wasla-backup", "wasla-backup.html"],
      ["/wasla-backup/privacy", "wasla-backup-privacy.html"],
    ] as const) {
      const start = nginx.indexOf(`  location = ${path} {`);
      expect(start).toBeGreaterThan(-1);
      const block = nginx.slice(start, nginx.indexOf("\n  }\n", start));
      expect(block).toContain(`try_files /${file} =404;`);
      expect(block).toContain("default-src 'none'; style-src 'self'");
      expect(block).toContain("frame-ancestors 'none'");
      expect(block).not.toContain("mirror");
    }
    expect(nginx).toContain("location = /wasla-backup.css {");
  });
});
