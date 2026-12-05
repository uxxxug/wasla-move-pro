# start-media

يُنسَخ هذا المجلّد إلى `/opt/wasla/start-media` على الخادم ويُركَّب في حاوية `miniapp`
على `/usr/share/nginx/start-media` (للقراءة فقط).

- `start.html`: صفحة الهبوط `/start`. نُقلت من نصّ داخل `miniapp-nginx.conf` إلى ملف، لأن nginx يحدّ طول المعامل بـ4 كيلوبايت، والصفحة كانت قد بلغت هذا الحدّ.
- `howto.css`: تنسيق قسم «شاهد كيف تبدأ».
- `rider.mp4` و`driver.mp4` و`rider.jpg` و`driver.jpg`: الفيديوهان التعليميان وصورتاهما. لا تُحفظ في المستودع لأنها ملفات ثنائية كبيرة، وتُرفع إلى الخادم مباشرة.
- يحمّل تيليجرام الفيديو بنفسه من `https://app.waslareev.dpdns.org/start/media/<rider|driver>.mp4`. الحد الأقصى لإرسال الفيديو برابط هو 20 ميغابايت.
  يفعّله `TUTORIAL_VIDEO_RIDER_URL` و`TUTORIAL_VIDEO_DRIVER_URL` في بيئة البوابة. إذا غابت هذه المتغيّرات يبقى ردّ `/start` كما كان.
- `partner.html` و`partner.js` و`partner.css`: لوحةُ الشركاء `/partner` (WR-45). منذُ WR-46 تُفتحُ من بوتِ الشركاء @OVVVOG_BOT. وفي متصفّحٍ بلا تيليجرام تعرضُ دليلًا وزرَّ «افتح بوابة الشركاء في Telegram» إلى `https://t.me/OVVVOG_BOT?start=partner`، بلا أخطاءٍ تقنيّةٍ وبلا تجاوزٍ للمصادقة. والإصدارُ في الروابطِ `?v=2` يُسقِطُ النسخةَ المخبوءة.
- منذُ WR-47: `partner.js` و`referral.js` يناديانِ البوّابةَ من نفسِ الأصلِ (`API_BASE = ""`)، و`/partner?utm_source=<منصّة>&utm_campaign=<حملة>` يمرّرُ المصدرَ إلى `start=partner-<src>-<cmp>` ثمّ إلى اللوحةِ (`?src=`). والإصدارُ `?v=3`.
