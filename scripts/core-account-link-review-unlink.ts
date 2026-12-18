#!/usr/bin/env bun
/**
 * # فكُّ ربطٍ حاجبٍ بعدَ حكمِ مراجعةٍ في CORE — سكربتُ تشغيلٍ لا مسارُ ويب (WR-87)
 *
 * **الغرض:** حينَ يطلبُ حسابٌ في Move ربطَ معرّفِ تيليجرامٍ مربوطٍ بحسابٍ آخر، يفتحُ CORE حالةَ مراجعةٍ مركزيّة
 * (لا طابورَ في Move). فإن حكمَ مراجِعُ CORE فيها `upheld`، فهذا فعلُ المشغِّلِ **الصريحُ المُسمّى** الذي يفكُّ
 * الربطَ الحاجبَ: لا يحدثُ آليًّا ولا من مسارٍ عامّ (قرارُ المالكِ §4: لا فكَّ آليّ).
 * يتحقّقُ قبلَ الفكّ (`unlinkAfterReview`): الحالةُ لـ`wasla-move` ومحكومٌ فيها `upheld`؛ مرآةُ الحسابِ الطالبِ في
 * `conflict` بالحالةِ نفسِها؛ و**ربطُ الحسابِ المُسمّى النشطُ عندَ CORE هوَ الربطُ الحاجبُ عينُه** (مساواةُ معرّف).
 * ثمّ يفكُّه عندَ CORE بسببِ `review_upheld:<الحالة>` ويُلحِقُ سطرًا (`operator`) في `move_core_account_link_events`.
 * ولا يُعيدُ ربطَ الطالب: صاحبُه يربطُ بفعلِه.
 *
 * **الاستعمال:**
 *   DATABASE_URL=… CORE_API_BASE_URL=… CORE_API_BEARER_TOKEN=… \
 *     bun run scripts/core-account-link-review-unlink.ts --review-case <UUID> --blocking-account <UUID>
 *
 * **ما لا يفعلُه:** لا يطبعُ رمزًا ولا رابطَ قاعدةٍ ولا اسمًا؛ يطبعُ المعرّفاتِ والنتيجةَ فقط.
 */

import { unlinkAfterReview } from "../packages/application/identity/core-account-link.ts";
import { createSql } from "../packages/infrastructure/db/client.ts";
import { createPostgresCoreAccountLinkStore } from "../packages/infrastructure/identity/postgres-core-account-link-store.ts";
import { createCoreAccountLinkClient } from "../packages/infrastructure/wasla/core-account-link-client.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const databaseUrl = process.env.DATABASE_URL;
const coreUrl = process.env.CORE_API_BASE_URL;
const coreToken = process.env.CORE_API_BEARER_TOKEN;
const reviewCaseId = arg("review-case");
const blockingAccountId = arg("blocking-account");

if (!databaseUrl || !coreUrl || !coreToken || !reviewCaseId || !blockingAccountId) {
  console.error(
    "الاستعمال: DATABASE_URL=… CORE_API_BASE_URL=… CORE_API_BEARER_TOKEN=… bun run scripts/core-account-link-review-unlink.ts --review-case UUID --blocking-account UUID",
  );
  process.exit(2);
}
if (!UUID.test(reviewCaseId) || !UUID.test(blockingAccountId)) {
  console.error("المعرّفانِ UUID فقط — لا اسمَ ولا هاتفَ ولا بحثَ بالتشابه.");
  process.exit(2);
}

const sql = createSql({ connectionString: databaseUrl });
try {
  const result = await unlinkAfterReview(
    {
      store: createPostgresCoreAccountLinkStore(sql),
      core: createCoreAccountLinkClient({ baseUrl: coreUrl, bearerToken: coreToken }),
    },
    { reviewCaseId, blockingAccountId },
  );
  if (!result.ok) {
    console.error(`رُفِض: ${result.error} (الحالة ${reviewCaseId})`);
    process.exitCode = 1;
  } else {
    console.log(
      `فُكَّ ربطُ ${result.value.unlinkedAccountId} عندَ CORE بحكمِ الحالة ${reviewCaseId}؛ ` +
        `الحسابُ الطالبُ ${result.value.requestingAccountId} يربطُ بفعلِه.`,
    );
  }
} finally {
  await sql.end();
}
