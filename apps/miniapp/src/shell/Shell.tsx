/**
 * الغرض: هيكلُ التطبيق (القسم 9.4 حزمة `shell`) — يقيم الجلسةَ عندَ الإقلاعِ ثم
 *   يسلّم الشاشةَ إلى الموجّه، ويعرض شاشةَ الحالةِ المناسبةَ عندَ تعذّرِ ذلك.
 * الحالة: منفّذ فعلياً — البنود `F1-01` · `F1-05` · `F1-06` · `F1-07`.
 * ينتمي إلى: apps/miniapp/src/shell
 * يُتوقع أن يستخدمه لاحقاً: `App.tsx` وحدَه.
 * ملاحظات مستقبلية: `F1-08` جعل القياسَ **يُمرَّر** إلى الهيكلِ لا يُنشَأ فيه؛
 *   ومَن يُنشئه هو `App.tsx`. ودفعُ الأحداثِ إلى منصةِ قياسٍ ما زال غيرَ مقرَّرٍ.
 *
 * `F1-09` — **الهويةُ تُحقَن ولا تُستورَد**: القسم 9.4 يجعل `identity` حزمةً
 * منفصلةً، وكان هذا الملفُّ يستوردها فتُنتِج دائرةً بين الحزمتَين في البناء.
 * فصار يستقبل `IdentityPort` من `App.tsx` — وهي فوقَ الحزمتَين — ويمرّر منه
 * `fetchViewer` إلى الموجّه. ولا تغييرَ في السلوك: الدوالُّ هي نفسُها.
 *
 * `F1-05`: الدورُ يُقرأ من الخادمِ في الموجّهِ لا من حاملِ الجلسةِ ولا من تيليجرام.
 *
 * `F1-06`: الإقلاعُ يضبط الاتجاهَ ثم يربط السمةَ **قبلَ** إعلامِ تيليجرامَ
 * بالجهوزية، فلا تُعرَض الشاشةُ بلونٍ ثم تُصحَّح. والربطُ يُفَكُّ عندَ التفكيك.
 *
 * `F1-07` — **وصلُ مسارِ الإقلاعِ كاملاً**: كان الهيكلُ يقف عندَ «بانتظارِ
 * التحقّقِ من الهوية» ولا ينادي شيئاً، فكانت الجلسةُ لا تُقام أبداً في الإنتاجِ
 * مهما صحَّ ما تحتَها. صار الآن ينادي `establishSession` (تجديدٌ من التخزينِ
 * الآمنِ، وإلّا مبادلةُ `initData`)، ويعرض عندَ الفشلِ شاشةَ حالةٍ مصنَّفةً لا
 * جملةً واحدةً لكلِّ الأسباب.
 *
 * و`SS-05` — «إعادةُ مصادقةٍ **بلا فقدانِ مسارِ العمل**» (9.7): إعادةُ المصادقةِ
 * ههنا تعيد إقامةَ الجلسةِ وحدَها ثم تُعيد تركيبَ الموجّهِ بمفتاحٍ جديدٍ. ولا
 * يُعاد تحميلُ الصفحةِ ولا يُطلَب من المستخدمِ أن يعيد فتحَ التطبيقِ من البوت:
 * وذاك هو عدمُ فقدانِ المسارِ بحدودِ ما في التطبيقِ اليومَ من مسارٍ — **وحدٌّ
 * معلَنٌ**: لا يوجد اليومَ مسارٌ متعدّدُ الخطواتِ ولا استمارةٌ نصفُ مملوءةٍ
 * يُختبَر بها حفظُ الموضعِ فعلاً؛ فما هو مُثبَتٌ أنّ الجلسةَ تُستأنَف بلا إعادةِ
 * تحميلٍ، لا أنّ حالةَ شاشةٍ عميقةٍ نجت.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { registerSessionRecovery } from "../api/client.ts";
import type { BootFailureReason } from "../identity/boot.ts";
import { RoleRouter } from "../routing/RoleRouter.tsx";
import { applyDocumentDirection } from "../styles/direction.ts";
import { botLink } from "../system/bot-link.ts";
import { classifyFailure, failureFromThrown } from "../system/failure.ts";
import { deviceOnline, probeReachability } from "../system/health.ts";
import { Skeleton } from "../system/Skeleton.tsx";
import { SystemScreen } from "../system/SystemScreen.tsx";
import type { ScreenState } from "../system/state-text.ts";
import { QuietGuide } from "../system/ui/QuietGuide.tsx";
import type { Telemetry } from "../telemetry/telemetry.ts";
import {
  bindTelegramTheme,
  closeApp,
  expandApp,
  notifyReady,
  setVerticalSwipes,
} from "../tg/index.ts";
import type { IdentityPort } from "./identity-port.ts";
import { Layout } from "./Layout.tsx";

type BootState =
  | { readonly kind: "booting" }
  | { readonly kind: "ready" }
  | { readonly kind: "screen"; readonly screen: ScreenState };

/** ترجمةُ سببِ فشلِ الإقلاعِ إلى شاشة — والتعطيلُ وحدَه يحتاج تشخيصاً. */
async function screenForBootFailure(
  reason: BootFailureReason,
  thrown: unknown,
): Promise<ScreenState> {
  if (reason === "OUTSIDE_TELEGRAM") return { kind: "outside_telegram" };
  if (reason === "MISSING_INIT_DATA") return { kind: "missing_init_data" };
  // `UI-SESS-01`: الإقلاعُ لا يصلُ إلى المبادلةِ إلّا وقد فشلَ التجديدُ، فرفضُها رفضٌ
  // لبيانِ الفتحِ نفسِه، وإعادةُ المصادقةِ بالبيانِ ذاتِه تُرفَضُ ثانيةً بلا نهايةٍ.
  if (reason === "REJECTED") return { kind: "launch_stale" };

  const online = deviceOnline();
  // فشلٌ بلا استثناءٍ محمولٍ (تعطُّلٌ في التجديدِ) يُعامَل فشلَ نقلٍ: أضعفُ ما
  // يمكن ادّعاؤه، والفحصُ الواحدُ هو الذي يرفعه إلى تشخيصٍ إن أجاب.
  const failure = failureFromThrown(thrown) ?? ({ transport: "failed" } as const);
  const probe = failure.transport === "failed" && online ? await probeReachability() : "not_probed";
  return classifyFailure(failure, probe, online) ?? { kind: "unknown_error" };
}

/**
 * وِجهةُ زرِّ العودةِ خاصّيّةً **حاضرةً أو غائبةً**، لا حاضرةً بقيمةِ `undefined`:
 * الضبطُ `exactOptionalPropertyTypes` يفرّقُ بينَهما، **والفرقُ مقصودٌ ههنا** —
 * غيابُ الخاصّيّةِ هو ما يجعلُ `SystemScreen` تُمسِكُ عن عرضِ زرٍّ بلا وِجهةٍ.
 */
function botLinkProp(): { readonly actionHref?: string } {
  const href = botLink();
  return href === null ? {} : { actionHref: href };
}

export interface ShellProps {
  /** بابُ الهويةِ — **إلزاميٌّ**: إطارٌ بلا هويةٍ يعرض هيكلَ تحميلٍ إلى الأبد. */
  readonly identity: IdentityPort;
  readonly telemetry?: Telemetry;
}

export function Shell({ identity, telemetry }: ShellProps) {
  const [boot, setBoot] = useState<BootState>({ kind: "booting" });
  /**
   * مفتاحُ الجلسة: يتغيّر عندَ كلِّ إعادةِ مصادقةٍ ناجحةٍ فيُعاد تركيبُ الموجّهِ
   * ويُعاد قراءةُ الدور. وهو أصدقُ من إعادةِ تحميلِ الصفحة: تلك تفقد كلَّ شيء.
   */
  const [sessionEpoch, setSessionEpoch] = useState(0);

  useEffect(() => {
    applyDocumentDirection();
    const detachTheme = bindTelegramTheme();
    notifyReady();
    expandApp();
    // `WR-55`: لا خروجَ بسحبةٍ عابرة — الخروجُ رجوعٌ مرّتانِ أو «العودة إلى تيليجرام».
    setVerticalSwipes(false);
    return detachTheme;
  }, []);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * `discard` = اطرح ما في الذاكرةِ أوّلاً. لازمٌ لإعادةِ المصادقة: الخادمُ قد
   * يرفض رمزاً لم تنتهِ مدّتُه بعدُ في ساعةِ الجهازِ، فلو لم يُطرَح لعادت
   * `establishSession` بـ«جلسةٌ قائمة» ولدارَ المستخدمُ على الشاشةِ نفسِها.
   */
  const runBoot = useCallback(
    async (discard = false) => {
      if (discard) identity.clearSession();
      setBoot({ kind: "booting" });
      // `F1-08`: القياسُ يُمرَّر ولا يُنشَأ ههنا — والهيكلُ لا يعرف مَصرِفاً.
      const result = await identity.establishSession(telemetry === undefined ? {} : { telemetry });
      if (!mounted.current) return;
      if (result.established) {
        setBoot({ kind: "ready" });
        setSessionEpoch((value) => value + 1);
        return;
      }
      const screen = await screenForBootFailure(result.reason, result.thrown);
      if (mounted.current) setBoot({ kind: "screen", screen });
    },
    [identity, telemetry],
  );

  useEffect(() => {
    void runBoot();
  }, [runBoot]);

  /**
   * `WR-29` (ADR 0303) — استردادٌ تلقائيٌّ كاملٌ عندَ انتهاءِ الجلسةِ أثناءَ
   * الاستخدامِ (قرارُ المالكِ بعدَ التجربةِ الميدانيّةِ): إقامةٌ صامتةٌ للجلسةِ
   * (تجديدٌ من التخزينِ الآمنِ وإلّا مبادلةُ `initData`) ثمّ تركيبُ الموجّهِ
   * بمفتاحٍ جديدٍ كما في إعادةِ المصادقةِ (`SS-05`) — فيهبطُ الراكبُ على رحلتِهِ
   * الجاريةِ (`RiderRoot`) والسائقُ على مهمّتِه (`WR-20`) لا على شاشةِ خطأٍ.
   * وإن تعذَّرَ الاستردادُ رُدَّ الخطأُ الأصليُّ كما هو: فالاستردادُ يُخفى،
   * والرفضُ لا.
   */
  useEffect(() => {
    registerSessionRecovery(async () => {
      const result = await identity.establishSession(telemetry === undefined ? {} : { telemetry });
      if (!result.established) return false;
      setBoot({ kind: "ready" });
      setSessionEpoch((value) => value + 1);
      return true;
    });
    return () => registerSessionRecovery(null);
  }, [identity, telemetry]);

  if (boot.kind === "booting") {
    return (
      <Layout busy>
        <Skeleton />
      </Layout>
    );
  }

  if (boot.kind === "screen") {
    return (
      <Layout>
        {boot.screen.kind === "outside_telegram" ? (
          // **لا إعادةَ محاولةٍ ههنا**: الإقلاعُ خارجَ تيليجرامَ يفشلُ حتماً، وزرٌّ
          // يُعيدُ المحاولةَ يَعِدُ بما لا يقعُ. والوِجهةُ وحدَها، وقد تكونُ `null`
          // فلا يُعرَضُ زرٌّ — والشاشةُ تبقى سليمةً بنصِّها.
          <SystemScreen state={boot.screen} {...botLinkProp()} />
        ) : boot.screen.kind === "launch_stale" ? (
          <SystemScreen
            state={boot.screen}
            onAction={() => {
              // إغلاقٌ يُعيدُ المستخدمَ إلى البوتِ فيفتحُ بفتحٍ جديدٍ؛ وخارجَ المضيفِ لا إغلاقَ فالرابطُ.
              const closed = closeApp();
              if (!closed.ok) {
                const href = botLink();
                if (href !== null) window.location.href = href;
              }
            }}
          />
        ) : (
          <SystemScreen state={boot.screen} onAction={() => void runBoot(true)} />
        )}
      </Layout>
    );
  }

  return (
    <Layout>
      <RoleRouter
        key={sessionEpoch}
        fetchViewer={identity.fetchViewer}
        onReauth={() => void runBoot(true)}
      />
      {/* `WR-54` (ADR 0316) — السهمُ الذكيُّ الهادئ: طبقةٌ واحدةٌ تقرأُ `data-nudge` من أيِّ سطح. */}
      <QuietGuide />
    </Layout>
  );
}
