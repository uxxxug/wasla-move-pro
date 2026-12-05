> **المصدر:** `Wasla-Trust-1A-1B-Handoff-v2.3.zip → Specs/03-API-QR-Security.md` — عقود المسارات الثلاثة وQR والأمان.
> **الموقع في المراجع:** انظر [`README.md`](README.md) لترتيب القراءة وسلّم السلطة.

# عقود API وQR والأمن — PR2

> هذه مواصفات مستهدفة للتنفيذ والتحقق. لا تعتبر أي endpoint منفذًا حتى يثبت وجوده في الكود والاختبارات.

## 1. `GET /v1/me/wasla-card`

- المصادقة: جلسة صالحة.
- حد المعدل: 60/دقيقة لكل مستخدم.
- قراءة واحدة بالمفتاح الأساسي `user_id` من `wasla_identities`.
- الاستجابة المسموحة:
```json
{
  "wasla_code": "WSL-7K4M-9P2X-J",
  "qr_token": "WQ1.WSL-7K4M-9P2X-J.1.<base64url-hmac-sig>",
  "qr_token_version": 1,
  "qr_rotated_at": null
}
```
- لا تعرض `users.id` أو `telegram_id` أو رقم الهاتف أو أي معرّف داخلي.
- عند غياب/بطلان السر: `503` مع `{ "code": "WASLA_QR_UNAVAILABLE" }` دون تفاصيل داخلية أو QR غير موقّع.
- لا تضف حد IP 120/minute لهذا المسار. إذا فرضت أداة الحوكمة حدًا إضافيًا، توقف واطلب قرارًا.

## 2. `POST /v1/me/wasla-card/rotate`

- المصادقة: جلسة صالحة.
- الحد: 5/ساعة لكل مستخدم.
- افحص `readWaslaQrSigningSecret()` أولًا.
- عند فشل السر: أعد 503 دون استدعاء DB أو تدوير.
- استدعِ دالة ذرية واحدة:
```sql
UPDATE wasla_identities
SET qr_token_version = qr_token_version + 1,
    qr_rotated_at = now()
WHERE user_id = p_user_id
RETURNING wasla_code, qr_token_version, qr_rotated_at;
```
- وقّع الإصدار الجديد بعد التحديث وأعد بنية البطاقة.
- اختبار التزامن يثبت عدم فقد أي زيادة، وأن الرموز القديمة ترفض فورًا.

## 3. `POST /v1/network/resolve`

- المصادقة: جلسة صالحة.
- الجسم يقبل واحدًا فقط:
```json
{ "wasla_code": "WSL-XXXX-XXXX-C" }
```
أو:
```json
{ "qr_token": "WQ1...." }
```
- تحقق XOR صارم؛ لا الاثنين ولا جسم فارغ.
- الحد: 20/دقيقة و200/يوم لكل مستخدم، و60/دقيقة لكل IP.
- عند غياب السر:
  - `{ wasla_code }` يستمر طبيعيًا.
  - `{ qr_token }` يعيد 503 `WASLA_QR_UNAVAILABLE`.
- عند العثور:
```json
{
  "found": true,
  "contact": {
    "first_name": "أحمد",
    "role_badge": "driver",
    "verification": "verified",
    "city": "جدة"
  }
}
```
الحقول الوحيدة:
- `first_name`: الكلمة الأولى المنظفة من الاسم، ومعالجة الاسم الفارغ بأمان.
- `role_badge`: `rider` أو `driver` فقط.
- `verification`: حالة توثيق السائق، و`null` للراكب.
- `city`: اسم المدينة.

### 3.1 No Block Oracle

لكل حالة غير قابلة للعرض، أعد `200 OK` و`{ "found": false }` متطابقًا بايتًا ببايت في status/body/headers وبعدد استعلامات قاعدة بيانات ثابت:
1. رمز غير موجود.
2. رمز ممحو موجود في `wasla_code_tombstones`.
3. حساب محظور على مستوى المنصة.
4. حساب ممحو/مجهّل.
5. QR بتوقيع خاطئ أو تالف.
6. QR بإصدار أقدم.
7. حساب بدور خارج `rider` و`driver` مثل `admin` أو `support`.

لا تكتب علاقة أو سجلًا جانبيًا. لا تكشف وجود الحظر أو الحسابات المحذوفة أو حسابات الطاقم.

## 4. WASLA_QR_SIGNING_SECRET

- `render.yaml`: `sync: false` فقط.
- لا قيمة افتراضية ولا تعديل أسرار الإنتاج.
- لا fallback إلى QR غير موقع.
- توثيق الإضافة بملحق ADR 0322 حسب توجيه التنفيذ.

## 5. QR encoder

الموضع: `packages/shared/qr/`.
الملفات المتوقعة:
- `encoder.ts`
- `reed-solomon.ts`
- `svg.ts`
- `vectors.json`

المتطلبات:
- Pure TypeScript بلا مكتبة QR خارجية.
- Byte mode `0100`.
- Error correction Level M.
- Versions 1–10.
- تقييم الأقنعة الثمانية بمعايير N1–N4 واختيار حتمي.
- quiet zone أربع وحدات.
- SVG حتمي متكافئ الأبعاد، بلا أسرار وبلا اعتماد خارجي.
- اختبارات معيارية لـISO/IEC 18004، Reed–Solomon، Format Info BCH، Version Info BCH للإصدارات 7–10، الحتمية، حدود السعة والرفض فوق Version 10.
- اختبار كاميرا فعلي خطوة يدوية موثقة، ولا يُدّعى أنه CI.

## 6. مسح QR من الواجهة

- استخدم `scanQrOnce` الموجود أصلًا في `tg/index.ts`.
- يظهر في واجهتي شبكة الراكب والسائق بجوار إدخال النص.
- إذا لا يدعم Telegram client المسح، أخفِ/عطّل الزر بأمان.
- لا تجعل المسح شرطًا للبحث النصي.
- لا تُظهر نتيجة قبل تأكيد الخادم.
