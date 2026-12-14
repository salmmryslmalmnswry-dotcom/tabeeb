// TABEEB | المرحلة 10: Service Worker — يخزّن ملفات التطبيق (الهيكل) ليعمل عند فتحه دون إنترنت.
// لا يتدخل في طلبات Supabase (بيانات حيّة). المكتبات والخطوط تُخزَّن وقت التشغيل.
// غيّر رقم الإصدار عند تحديث الملفات لإجبار المتصفح على تنزيل النسخة الجديدة.
const CACHE = "tabeeb-shell-v3";
const CDN_CACHE = "tabeeb-cdn-v1";
// مكتبات خارجية ثابتة الإصدار وخطوط: نخزنها ليفتح التطبيق دون إنترنت (supabase-js كان يمنع الفتح دون اتصال)
const CDN_HOSTS = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];
const SHELL = [
  "./", "./index.html", "./config.js", "./app.js", "./public.js", "./patient.js",
  "./hospital.js", "./owner.js", "./reception.js", "./idb.js", "./map.js", "./styles.css",
  "./privacy.html", "./terms.html", "./logo.jpg", "./manifest.json", "./icon-192.png", "./icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => {}) // تجاهل فشل تخزين ملف واحد حتى لا يوقف التثبيت كله
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== CDN_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;               // لا نتدخل في عمليات الكتابة إطلاقاً
  const url = new URL(req.url);
  if (CDN_HOSTS.includes(url.hostname)) {
    // مكتبات وخطوط: من الذاكرة فوراً ثم تحديث في الخلفية
    e.respondWith(
      caches.open(CDN_CACHE).then((c) =>
        c.match(req).then((hit) => {
          const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
          return hit || net;
        })
      )
    );
    return;
  }
  if (url.origin !== self.location.origin) return; // Supabase تمر مباشرة للشبكة (بيانات حيّة وجلسات)

  if (req.mode === "navigate") {
    // فتح الرابط مباشرة (مثل إعادة تحميل الصفحة): جرّب الشبكة أولاً، وإلا اعرض النسخة المخزنة
    e.respondWith(fetch(req).catch(() => caches.match("./index.html")));
    return;
  }

  e.respondWith(
    caches.match(req).then((cached) => {
      const fetchNew = fetch(req)
        .then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => cached);
      return cached || fetchNew; // الملفات المخزنة تظهر فوراً، وتتحدث في الخلفية لزيارة لاحقة
    })
  );
});
