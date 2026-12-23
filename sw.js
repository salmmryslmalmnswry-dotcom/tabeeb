// TABEEB | المرحلة 10: Service Worker — يخزّن ملفات التطبيق (الهيكل) ليعمل عند فتحه دون إنترنت.
// لا يتدخل في طلبات Supabase (بيانات حيّة). المكتبات والخطوط تُخزَّن وقت التشغيل.
// غيّر رقم الإصدار عند تحديث الملفات لإجبار المتصفح على تنزيل النسخة الجديدة.
const CACHE = "tabeeb-shell-v70";
const CDN_CACHE = "tabeeb-cdn-v1";
// مكتبات خارجية ثابتة الإصدار وخطوط: نخزنها ليفتح التطبيق دون إنترنت (supabase-js كان يمنع الفتح دون اتصال)
const CDN_HOSTS = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];
const SHELL = [
  "./", "./index.html", "./config.js", "./app.js", "./boot-check.js", "./public.js", "./patient.js",
  "./hospital.js", "./owner.js", "./reception.js", "./idb.js", "./notify.js", "./map.js", "./push.js", "./ui.js", "./styles.css", "./theme.css",
  "./privacy.html", "./terms.html", "./robots.txt", "./logo.webp", "./logo.jpg", "./logo-mark.png", "./manifest.json", "./icon-192.png", "./icon-512.png",
];

self.addEventListener("install", (e) => {
  // لا نفعّل النسخة الجديدة تلقائياً: ننتظر طلب الصفحة بعد اكتمال نسخ كل الملفات،
  // حتى لا تختلط ملفات الإصدار القديم بالجديد. (فشل نسخ أي ملف يوقف التثبيت ويُبقي القديم يعمل)
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      // تحقق فعلي بعد النسخ: لا نُثبّت إصداراً بكاش ناقص حتى لو فشل ملف بصمت
      .then(async () => { if (!(await shellCacheComplete())) throw new Error("SHELL_CACHE_INCOMPLETE"); })
      // فشل ملف واحد (انقطاع أو 404): نحذف الكاش الجزئي ونفشل التثبيت، فتبقى النسخة القديمة سليمة
      .catch(async (err) => { await caches.delete(CACHE); throw err; })
  );
});

// اسم الإصدار من رقم الكاش (tabeeb-shell-vNN)
const SHELL_PREFIX = "tabeeb-shell-";
const shellVersion = (k) => Number((k.match(/-v(\d+)$/) || [])[1] || 0);

// هل اكتمل نسخ كل ملفات الهيكل في كاش هذا الإصدار؟
// يمنع استخدام إصدار لم يكتمل (مثلاً إن أُغلق المتصفح أثناء التثبيت قبل catch).
async function shellCacheComplete() {
  const cache = await caches.open(CACHE);
  const keys = await cache.keys();
  const have = new Set(keys.map((r) => new URL(r.url).pathname));
  const base = new URL(self.registration.scope);
  return SHELL.every((path) => have.has(new URL(path, base).pathname));
}

// الصفحة تطلب التفعيل عندما يعرض لها المستخدم «تحديث جديد متاح»
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      // لا نفعّل إصداراً بكاش ناقص: نحذفه ونفشل التفعيل فتبقى النسخة القديمة تعمل
      if (!(await shellCacheComplete())) {
        await caches.delete(CACHE);
        throw new Error("SHELL_CACHE_INCOMPLETE");
      }
      const keys = await caches.keys();
      // نحتفظ بالإصدار الحالي + إصدارين سابقين (لتبويب قديم مفتوح عبر تحديثين) + كاش CDN.
      // لا يمكن معرفة متى يُغلق التبويب القديم، فالاحتفاظ محدود ومقصود: أبعد من ذلك قد يختلط.
      const keepPrev = keys
        .filter((k) => k.startsWith(SHELL_PREFIX) && k !== CACHE)
        .sort((a, b) => shellVersion(b) - shellVersion(a))
        .slice(0, 2);
      await Promise.all(
        keys.map((k) => (k === CACHE || k === CDN_CACHE || keepPrev.includes(k) ? null : caches.delete(k)))
      );
      // لا clients.claim(): التبويبات المفتوحة تبقى على إصدارها القديم حتى تحدّث نفسها
    })()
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
    e.respondWith(fetch(req).catch(() => caches.open(CACHE).then((c) => c.match("./index.html"))));
    return;
  }

  e.respondWith(
    // نبحث في كاش هذا الإصدار فقط: لا نخدم ملفات إصدار آخر لتبويب يعمل بنسخة قديمة
    caches.open(CACHE).then((cache) =>
      cache.match(req).then((cached) => {
        const fetchNew = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || fetchNew; // الملفات المخزنة تظهر فوراً، وتتحدث في الخلفية لزيارة لاحقة
      })
    )
  );
});

// إشعارات خارج الموقع: تصل من Edge Function باسم send-push حتى والتطبيق مغلق
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(
    self.registration.showNotification(d.title || "TABEEB | طبيب", {
      body: d.body || "",
      icon: "./icon-192.png",
      badge: "./icon-192.png",
      dir: "rtl",
      lang: "ar",
      data: { url: d.url || "./" },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.registration.scope) && "focus" in c) return c.focus();
      }
      return self.clients.openWindow(target);
    })
  );
});
