# TABEEB | طبيب

منصة عربية (RTL) لدليل المستشفيات والعيادات والأطباء، وحجز المواعيد الطبية، ومتابعة الدور لحظة بلحظة.

الموقع يعمل كتطبيق ويب مستقل (PWA): يُضاف إلى الشاشة الرئيسية، ويفتح دون إنترنت لعرض آخر بيانات محفوظة.

---

## التشغيل محلياً

الملفات ثابتة (HTML/CSS/JS) ولا تحتاج بناءً. يكفي أي خادم ملفات:

```sh
python3 -m http.server 8080
# ثم افتح http://localhost:8080
```

لا تفتح `index.html` بالنقر المزدوج: وحدات JS لا تعمل عبر `file://`.

---

## البنية

| الملف | الدور |
|---|---|
| `index.html` | نقطة الدخول، سياسة الأمان CSP، وسوم المشاركة |
| `app.js` | المصادقة، التوجيه، الأدوار، شريط انقطاع الاتصال |
| `public.js` | الدليل العام: الرئيسية، البحث، صفحة المنشأة، صفحة الطبيب، صفحة الدعم والتواصل |
| `patient.js` | لوحة المريض ومعالج الحجز |
| `hospital.js` | لوحة إدارة المنشأة: الأطباء، النوبات، الحجوزات، الملف |
| `reception.js` | الاستقبال: مسح QR، تسجيل الحضور، الطابور، شاشة الانتظار |
| `owner.js` | لوحة مالك المنصة: المنشآت، الباقات، الإيرادات، الدعم |
| `ui.js` | أدوات واجهة مشتركة (عنوان الصفحة) |
| `map.js` | الخريطة وروابط الاتجاهات |
| `push.js` | إشعارات المتصفح |
| `idb.js` | تخزين محلي (IndexedDB) وطابور حضور دون إنترنت |
| `sw.js` | Service Worker: العمل دون إنترنت وتحديث الملفات |
| `styles.css` ثم `theme.css` | الأنماط، ثم طبقة الهوية البصرية فوقها |
| `config.js` | رابط Supabase والمفتاح العام ومفتاح VAPID وبيانات التواصل مع الدعم |
| `security-fixes.sql` | إصلاحات صرامة الصلاحيات (RLS) المطبقة |
| `policies-backup.sql` | نسخة السياسات قبل الإصلاح، للرجوع |
| `subscription-requests.sql` | طلبات الاشتراك وسندات الدفع: الجدول والدوال ومجلد التخزين |
| `yemen-districts.sql` | مديريات اليمن الـ335 موزّعة على المحافظات الـ22، آمن للتشغيل أكثر من مرة |
| `queue-notifications.sql` | إشعارات الدور للمريض (حضور/أنت التالي/حان دورك/انتهى) ومؤشر «الطبيب معه مريض الآن» |
| `_dev/preview.html` | معاينة بصرية للمكونات (ليست جزءاً من الموقع) |

قاعدة البيانات على Supabase، والحماية الكاملة في سياسات RLS وليس في الواجهة.

بعد إنشاء المشروع، شغّل `yemen-districts.sql` مرة واحدة لتعبئة المديريات (المحافظات موجودة مسبقاً).

---

## قاعدة البيانات

الجداول المستخدمة:

`profiles`, `hospitals`, `hospital_branches`, `hospital_staff`, `doctors`, `specialties`,
`cities`, `areas`, `doctor_schedules`, `doctor_shifts`, `doctor_leaves`, `appointments`,
`queue_entries`, `checkins`, `reviews`, `advertisements`, `notifications`, `payments`,
`subscriptions`, `subscription_plans`, `subscription_requests`, `support_tickets`, `push_subscriptions`,
`platform_settings`, `audit_logs`.

والدوال (RPC) التي تستدعيها الواجهة:

```
book_appointment, reschedule_appointment, cancel_appointment, shift_free_slots,
check_in, display_queue, my_queue_status, app_now, set_queue_status, doctor_queue_info, doctors_queue_info,
doctor_availability, doctors_public_status, set_doctor_live_status, mark_doctor_absent,
mark_no_show, generate_shifts, regenerate_qr_token, add_staff, remove_staff,
request_hospital_registration, owner_create_hospital, owner_set_hospital_status,
owner_set_subscription, owner_dashboard_stats, owner_review_ad, owner_retract_ad,
owner_review_review, owner_broadcast_notification,
request_subscription, cancel_subscription_request, owner_review_subscription_request
```

### قواعد أمنية يجب الحفاظ عليها

- `profiles.role` و`is_active` لا يغيّرهما المستخدم نفسه. يمنعه trigger `profiles_guard`.
- `hospitals.status` و`is_featured` و`requested_by` للمشرف العام فقط. يمنعه trigger `hospitals_guard`.
- الإعلان يبقى `pending` حتى يعتمده المشرف؛ `ads_update` تمنع تعديل السعر أو التواريخ أو الحالة.

**ملاحظة:** سندات الدفع تُحفظ في Bucket خاص اسمه `payment-receipts`، والوصول إليه عبر روابط موقّعة قصيرة الأجل فقط.

### مسار الاشتراك

1. مدير المنشأة يفتح «الاشتراك»، يختار الباقة والدورة، ويرفع سند الدفع (صورة أو PDF حتى 5 ميجابايت).
2. الطلب يُسجَّل بحالة `pending` عبر `request_subscription`، ويُشعر مالك المنصة.
3. مالك المنصة يعتمده من «طلبات الاشتراك» في لوحته، فيُفعّل الاشتراك عبر `owner_set_subscription` نفسها المستخدمة يدوياً.
4. يمكن للمنشأة سحب الطلب قبل المراجعة، ويرى الطرفان حالة الطلب وملاحظات المراجعة.

المبلغ يُحسب داخل قاعدة البيانات من أسعار الباقة وقت الطلب، لا من المتصفح.

**مهم:** بعد تفعيل الـ triggers، اعتماد المنشآت أو تغيير حالتها يتم من حساب `super_admin` داخل الموقع، لا من محرر SQL (المحرر بلا جلسة مستخدم، فيُرفض التغيير).

---

## النشر

1. ارفع الملفات إلى أي استضافة ثابتة (GitHub Pages، Netlify، Cloudflare Pages…).
2. يجب أن يكون الموقع على **HTTPS**؛ بدونه لا تعمل الإشعارات وService Worker.
3. بعد أي تعديل على ملفات الموقع، **ارفع رقم الإصدار** في `sw.js`:

```js
const CACHE = "tabeeb-shell-v7"; // اجعله v8 ثم v9 ...
```

بدون ذلك تبقى النسخة القديمة مخزنة على أجهزة المستخدمين.

4. عند تغيير مشروع Supabase، حدّث `SUPABASE_URL` و`SUPABASE_KEY` في `config.js`، وسياسة `connect-src` في `index.html`.

---

## ملاحظات

- الخط: IBM Plex Sans Arabic من Google Fonts، والباقي يعمل محلياً.
- المكتبة الخارجية الوحيدة: `@supabase/supabase-js` من CDN بإصدار مثبّت.
- سياسة CSP في `index.html` تحدّ المصادر المسموحة؛ أي مصدر جديد يجب إضافته هناك.
- المفتاح في `config.js` عام بطبيعته؛ المفتاح الخاص لإشعارات Push يبقى داخل Edge Function فقط.
