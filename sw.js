// TABEEB v85 — Service Worker: إصدار واحد لكل كاش، وكتابة فقط وقت التثبيت.
// - كل ملفات التطبيق (HTML/CSS/JS/الوحدات الكسولة/الخطوط/الأيقونات) تُنسخ في كاش الإصدار وقت install ثم لا تُكتب أبداً وقت التشغيل.
// - هوية إصدار الصفحة في عنوانها (?__v=85)؛ والـ SW يقرأ عنوان العميل الحيّ عبر clients.get عند كل طلب.
// - عميل بإصدار مختلف يُخدم من كاش إصداره فقط (إن وُجد)؛ والعميل مجهول الإصدار لا يستلم أي وحدة تشغيلية، بل وحدة تحديث آمنة فقط.
// - لا يتدخل في طلبات Supabase الحيّة (rest/auth/realtime/sign) — فقط الصور العامة من storage.
const VERSION = 85;
const VERSION_PARAM = "__v";
const CACHE = `tabeeb-shell-v${VERSION}`;
const SHELL_PREFIX = "tabeeb-shell-";
const CDN_CACHE = "tabeeb-cdn-v1";
const MEDIA_CACHE = "tabeeb-media-v1";
const MEDIA_MAX = 80;
const CDN_HOSTS = ["cdn.jsdelivr.net"];
const MEDIA_HOST = "lznnjybcvxresqeayfwp.supabase.co";
const BASE = new URL("./", self.registration.scope);

// قائمة كاملة لكل ملفات التطبيق (بما فيها لوحات الأدوار الكسولة والخطوط): كاش الإصدار مكتمل أو لا يُفعّل.
const SHELL = [
  "./", "./index.html", "./config.js", "./app.js", "./boot-check.js", "./public.js", "./ui.js", "./idb.js", "./push.js", "./map.js",
  "./hospital.js", "./reception.js", "./patient.js", "./owner.js", "./notify.js",
  "./vendor/supabase-2.120.0.min.js",
  "./styles.css", "./theme.css", "./privacy.html", "./terms.html", "./robots.txt", "./manifest.json",
  "./logo-mark.webp", "./icon-192.png", "./icon-512.png",
  "./fonts/ibm-plex-sans-arabic-400.woff2", "./fonts/ibm-plex-sans-arabic-600.woff2", "./fonts/ibm-plex-sans-arabic-700.woff2",
  "./fonts/ibm-plex-sans-latin-400.woff2", "./fonts/ibm-plex-sans-latin-600.woff2", "./fonts/ibm-plex-sans-latin-700.woff2",
];
const SHELL_URLS = SHELL.map((p) => new URL(p, BASE).href);

// وحدة آمنة تُقدَّم فقط لعميل مجهول الإصدار أو لطلب وحدة من إصدار غير متاح:
// لا تُخلط مع أي إصدار، وتعرض رسالة تحديث مع زر إعادة تحميل (التحميل يعيد الصفحة من كاش الإصدار النشط).
const UPDATE_STUB = `/* TABEEB v85 safe update notice for a stale/unknown client */
function __tabeebShowUpdateNotice() {
  try {
    if (window.__tabeebUpdateNoticeShown) return;
    window.__tabeebUpdateNoticeShown = true;
    const root = document.getElementById("app") || document.body;
    if (!root) return;
    root.innerHTML = '<main class="wrap"><section class="card empty"><h2>تم تحديث التطبيق</h2><p>هذه الصفحة تعمل بنسخة أقدم من التطبيق. أعد تحميل الصفحة لفتح هذه اللوحة بأمان.</p><button class="btn" type="button" id="tabeeb-update-reload">إعادة التحميل</button></section></main>';
    const b = document.getElementById("tabeeb-update-reload");
    if (b) b.addEventListener("click", function () { location.reload(); });
  } catch (e) {}
}
export function renderHospitalAdmin(){ __tabeebShowUpdateNotice(); }
export function renderBook(){ __tabeebShowUpdateNotice(); }
export function renderPatient(){ __tabeebShowUpdateNotice(); }
export function renderReceptionPanel(){ __tabeebShowUpdateNotice(); }
export function renderDisplay(){ __tabeebShowUpdateNotice(); }
export function renderOwnerPanel(){ __tabeebShowUpdateNotice(); }
export function mountReception(){ __tabeebShowUpdateNotice(); }
export function renderHome(){ __tabeebShowUpdateNotice(); }
export function renderSearch(){ __tabeebShowUpdateNotice(); }
export function renderHospital(){ __tabeebShowUpdateNotice(); }
export function renderDoctor(){ __tabeebShowUpdateNotice(); }
export function renderSupport(){ __tabeebShowUpdateNotice(); }
export function renderNotFound(){ __tabeebShowUpdateNotice(); }
export function watchNotifications(){ return function () {}; }
export function beep(){}
export function notifyToast(){}
export function loadLeaflet(){ return Promise.reject(new Error("UPDATE_REQUIRED")); }
export function validCoords(){ return false; }
export function parseCoords(){ return null; }
export function showMap(){ return Promise.reject(new Error("UPDATE_REQUIRED")); }
export function pickLocation(){ return Promise.reject(new Error("UPDATE_REQUIRED")); }
export function openLink(){ return ""; }
export function directionsLink(){ return ""; }
export const filters = {};
export function setTitle(){}
export function pushSupported(){ return false; }
export function pushState(){ return "unsupported"; }
export function enablePush(){ return Promise.resolve(); }
export function disablePush(){ return Promise.resolve(); }
export function cacheSet(){ return Promise.resolve(); }
export function cacheGet(){ return Promise.resolve(undefined); }
export function cacheClear(){ return Promise.resolve(); }
export function queueCheckin(){ return Promise.resolve(); }
export function listQueue(){ return Promise.resolve([]); }
export function removeFromQueue(){ return Promise.resolve(); }
export function markQueueFailed(){ return Promise.resolve(); }
export function flushQueue(){ return Promise.resolve(0); }
export function queueClear(){ return Promise.resolve(); }
export default __tabeebShowUpdateNotice;
`;

function versionFromUrl(raw) {
  try {
    const v = new URL(raw).searchParams.get(VERSION_PARAM);
    if (!v || !/^\d+$/.test(v)) return null;
    const n = Number(v);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

// هل اكتمل نسخ كل ملفات القائمة في كاش هذا الإصدار؟
async function shellCacheComplete(name) {
  try {
    const cache = await caches.open(name);
    const keys = await cache.keys();
    const have = new Set(keys.map((r) => r.url));
    return SHELL_URLS.every((u) => have.has(u));
  } catch {
    return false;
  }
}

// إصدار العميل الحيّ من عنوانه: لا نعتمد على خرائط مخزّنة قابلة للفقد أو التهجير.
async function clientVersion(e) {
  const id = e.clientId;
  if (!id) return null;
  try {
    const client = await self.clients.get(id);
    return client ? versionFromUrl(client.url) : null;
  } catch {
    return null;
  }
}

self.addEventListener("install", (e) => {
  // لا تفعيل تلقائي: ننتظر طلب الصفحة بعد اكتمال الكاش (فشل أي ملف يلغي التثبيت ويُبقي القديم يعمل).
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        let i = 0;
        const worker = async () => {
          while (i < SHELL_URLS.length) {
            const url = SHELL_URLS[i++];
            const res = await fetch(url, { cache: "reload" });
            if (!res || !res.ok) throw new Error("SHELL_FETCH_FAILED " + url);
            await cache.put(url, res);
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        if (!(await shellCacheComplete(CACHE))) throw new Error("SHELL_CACHE_INCOMPLETE");
      } catch (err) {
        await caches.delete(CACHE);
        throw err;
      }
    })()
  );
});

self.addEventListener("message", (e) => {
  const d = e.data || {};
  // لا نستقبل CACHE_URLS/CACHE_EXTRA: لا كتابة وقت التشغيل في كاش الإصدار (رسائل قديمة من عملاء سابقين تُتجاهل).
  if (d.type === "SKIP_WAITING") self.skipWaiting();
  // طلب تنظيف اختياري بعد اكتمال تنقل صفحة محكومة (لا يخدم أي عميل ولا يكتب في الكاشات)
  if (d.type === "CLEANUP") e.waitUntil(cleanupShellCaches());
});

// حذف آمن: نُبقي كاش الإصدار النشط + كاشات الإصدارات التي ما زال لها عملاء أحياء يحملون رقم إصدارها.
// العملاء مجهولو الإصدار (ما قبل v82) لا يخدمهم هذا الإصدار من أي كاش shell، فلا يُحتاج كاشهم القديم.
// لا نحذف كاش إصدار أحدث من الإصدار النشط: قد يكون عاملاً جديداً مثبتاً ينتظر موافقة المستخدم على التحديث.
function cacheVersion(name) {
  if (!name.startsWith(SHELL_PREFIX)) return null;
  const m = /^v(\d+)$/.exec(name.slice(SHELL_PREFIX.length));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function cleanupShellCaches() {
  try {
    const keys = await caches.keys();
    const live = new Set([CACHE]);
    try {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of list) {
        const v = versionFromUrl(c.url);
        if (v) live.add(SHELL_PREFIX + "v" + v);
      }
    } catch {}
    const dels = keys.filter((k) => {
      if (!k.startsWith(SHELL_PREFIX) || k === CACHE || live.has(k)) return false;
      const v = cacheVersion(k);
      return v !== null && v < VERSION;
    });
    await Promise.all(dels.map((k) => caches.delete(k)));
    return dels;
  } catch {
    return [];
  }
}

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      if (!(await shellCacheComplete(CACHE))) {
        await caches.delete(CACHE);
        throw new Error("SHELL_CACHE_INCOMPLETE");
      }
      // نتحكم بالعملاء الموجودين فقط عند الترقية من إصدار قديم محكوم (لينتقلوا إلى هذا الإصدار بعد تأكيد المستخدم).
      // أول تثبيت بلا عملاء محكومين لا يستحوذ على الصفحة الأولى: فسياقها غير محدد الإصدار في المتصفح حتى أول تنقل
      // لاحق (تُطبَّع تنقلاته إلى ?__v=85)، فلا نخدم وحدة تشغيلية لعميل مجهول الإصدار ولا نعيد تحميله قسرياً.
      const controlled = await self.clients.matchAll({ type: "window" });
      if (controlled.length) await self.clients.claim();
      await cleanupShellCaches();
    })()
  );
});

function isJsRequest(req, url) {
  const p = url.pathname.toLowerCase();
  return (
    p.endsWith(".js") || p.endsWith(".mjs") ||
    req.destination === "script" || req.destination === "worker" || req.destination === "sharedworker"
  );
}
function isCssRequest(req, url) {
  return url.pathname.toLowerCase().endsWith(".css") || req.destination === "style";
}
function isHtmlRequest(req, url) {
  const p = url.pathname.toLowerCase();
  return p.endsWith(".html") || p.endsWith(".htm") || p.endsWith("/") || req.destination === "document";
}
function isCodeRequest(req, url) {
  return isJsRequest(req, url) || isCssRequest(req, url) || isHtmlRequest(req, url);
}

function updateStubResponse() {
  return new Response(UPDATE_STUB, {
    status: 200,
    headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function blockedResponse(req, url) {
  const type = isJsRequest(req, url)
    ? "text/javascript; charset=utf-8"
    : isCssRequest(req, url)
      ? "text/css; charset=utf-8"
      : "text/plain; charset=utf-8";
  return new Response("", {
    status: 504,
    statusText: "Offline",
    headers: { "Content-Type": type, "Cache-Control": "no-store" },
  });
}

// التنقل: دائماً من كاش الإصدار النشط، وبعنوان يحمل رقم الإصدار (?__v=85) قبل تحميل أي سكربت.
async function handleNavigate(req, url) {
  if (url.searchParams.get(VERSION_PARAM) !== String(VERSION)) {
    const target = new URL(url.href);
    target.searchParams.set(VERSION_PARAM, String(VERSION));
    return Response.redirect(target.href, 302);
  }
  const cache = await caches.open(CACHE);
  const hit =
    (await cache.match(req, { ignoreSearch: true })) ||
    (await cache.match(new URL("./index.html", BASE).href));
  if (hit) return hit;
  // لا رجوع للشبكة هنا: صفحة من الشبكة قد تحمل إصداراً أحدث/أقدم من كاش هذا الإصدار.
  return new Response("", {
    status: 504,
    statusText: "Offline",
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// ملفات التطبيق: لكل عميل إصداره فقط. لا نكتب في أي كاش هنا ولا نجلب كوداً بديلاً من الشبكة.
async function handleAppRequest(e, req, url) {
  const v = await clientVersion(e);
  const code = isCodeRequest(req, url);
  const js = isJsRequest(req, url);

  if (v === VERSION) {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (code) return js ? updateStubResponse() : blockedResponse(req, url);
    // أصل غير برمجي غير مذكور في SHELL: من الشبكة بلا تخزين (لا يمس كاش الإصدار)
    try {
      return await fetch(req);
    } catch {
      return blockedResponse(req, url);
    }
  }

  if (v !== null) {
    // عميل معروف بإصدار آخر: كاش إصداره فقط، وإن غاب الملف لا نستخدم إصداراً مختلفاً أبداً
    const cacheName = SHELL_PREFIX + "v" + v;
    if (await caches.has(cacheName)) {
      const cache = await caches.open(cacheName);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
    }
    return blockedResponse(req, url);
  }

  // إصدار العميل غير معروف (تبويب ما قبل v82 أو تعذر تحديد العميل):
  // أي JavaScript تشغيلي ممنوع تماماً؛ نعرض وحدة التحديث الآمنة. CSS/HTML لا تُخلط أيضاً.
  if (js) return updateStubResponse();
  if (code) return blockedResponse(req, url);
  // أصول غير برمجية (أيقونات/خطوط/صور/manifest): من كاش الإصدار النشط فقط إن وُجدت
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  return hit || blockedResponse(req, url);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return; // لا نتدخل في عمليات الكتابة إطلاقاً
  const url = new URL(req.url);
  if (CDN_HOSTS.includes(url.hostname)) {
    // مكتبات خارجية مثبّتة الإصدار في الروابط: من الذاكرة فوراً بلا إعادة طلب في الخلفية
    e.respondWith(
      (async () => {
        const c = await caches.open(CDN_CACHE);
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        // بعض مكتبات CDN تُطلب no-cors فتكون الاستجابة opaque (status=0)؛ تُخزَّن أيضاً لتعمل دون إنترنت
        if (res.ok || res.type === "opaque") c.put(req, res.clone());
        return res;
      })()
    );
    return;
  }
  // صور المنشآت والأطباء العامة فقط: تخزين محدود بلا إنترنت
  if (url.hostname === MEDIA_HOST && url.pathname.startsWith("/storage/v1/object/public/")) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(MEDIA_CACHE);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        // صور <img> من نطاق Supabase تُطلب no-cors فتصل opaque (status=0)؛ نقبلها ونخزنها مع حد أقصى للعدد
        if (res.ok || res.type === "opaque") {
          try {
            await cache.put(req, res.clone());
            const keys = await cache.keys();
            if (keys.length > MEDIA_MAX) {
              await Promise.all(keys.slice(0, keys.length - MEDIA_MAX).map((k) => cache.delete(k)));
            }
          } catch { /* تجاهل فشل التخزين (مثلاً مساحة ممتلئة) */ }
        }
        return res;
      })()
    );
    return;
  }
  if (url.origin !== self.location.origin) return; // بقية طلبات Supabase تمر مباشرة للشبكة (بيانات حيّة وجلسات)

  // تحديث عامل الخدمة نفسه لا يمر عبر معالج fetch
  if (url.pathname === new URL("./sw.js", BASE).pathname) return;

  if (req.mode === "navigate") {
    e.respondWith(handleNavigate(req, url));
    // تنظيف فرصي للكاشات غير المستخدمة عند التنقلات (بعد claim في التفعيل)
    e.waitUntil(cleanupShellCaches());
    return;
  }

  e.respondWith(handleAppRequest(e, req, url));
});

// إشعارات خارج الموقع: تصل من Edge Function باسم send-push حتى والتطبيق مغلق
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(
    self.registration.showNotification(d.title || "طبيب | TABEEB", {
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
