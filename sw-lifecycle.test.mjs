import vm from "node:vm";
import fs from "node:fs";
const code = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const SCOPE = "https://app.example/tabeeb/";
const results = [];
const ok = (name, cond, extra = "") => results.push(`${cond ? "PASS" : "FAIL"} · ${name}${extra ? " · " + extra : ""}`);

function boot({ existing = [], failAddAll = false, partialAddAll = false } = {}) {
  const handlers = {};
  const store = new Map();
  const cachesStore = new Map(existing.map((n) => [n, true]));
  const log = { match: [], deleted: [], skipped: false, claimed: false };
  const makeCache = (name) => ({
    addAll: async (files) => {
      if (failAddAll) throw new Error("404 one file");
      const list = partialAddAll ? files.slice(0, 3) : files;
      for (const f of list) store.set(new URL(f, SCOPE).href, { url: new URL(f, SCOPE).href, body: name });
    },
    keys: async () => [...store.entries()].filter(([, v]) => v && v.body === name).map(([u]) => ({ url: u })),
    match: async (req) => {
      const u = typeof req === "string" ? new URL(req, SCOPE).href : req.url;
      log.match.push([name, u]);
      const hit = store.get(u);
      return hit && hit.body === name ? hit : undefined;
    },
    put: async (req, res) => store.set(req.url, { url: req.url, body: name }),
  });
  const self = {
    addEventListener: (t, f) => (handlers[t] = f),
    skipWaiting: async () => (log.skipped = true),
    clients: { claim: async () => (log.claimed = true) },
    location: { origin: "https://app.example" },
    registration: { scope: SCOPE },
  };
  const caches = {
    open: async (n) => { if (!cachesStore.has(n)) cachesStore.set(n, true); return makeCache(n); },
    keys: async () => [...cachesStore.keys()],
    delete: async (k) => { log.deleted.push(k); return cachesStore.delete(k); },
  };
  const ctx = { self, caches, fetch: async () => ({ ok: true, clone() { return this; } }), URL, console, Error, Promise };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const ev = () => ({ waitUntil: (p) => (this_p = p), respondWith: (p) => (this_r = p) });
  let this_p, this_r;
  return {
    handlers, cachesStore, store, log, ctx,
    waitUntilOf: (fn) => { let p; const e = { waitUntil: (x) => (p = x) }; fn(e); return p; },
    respondWithOf: (fn, request) => { let p; const e = { request, respondWith: (x) => (p = x) }; try { fn(e); } catch (err) { console.log("HANDLER ERROR:", err); } return p; },
  };
}

// 1) تثبيت ناجح
{
  const b = boot({ existing: ["tabeeb-shell-v45"] });
  await b.waitUntilOf(b.handlers.install);
  ok("1. تثبيت ناجح: الهيكل مخزّن بلا skipWaiting", b.log.skipped === false && b.cachesStore.has("tabeeb-shell-v46"));
}
// 2) فشل ملف واحد
{
  const b = boot({ existing: ["tabeeb-shell-v45"], failAddAll: true });
  let rejected = false;
  await b.waitUntilOf(b.handlers.install).catch(() => (rejected = true));
  ok("2. فشل ملف: رفض + حذف الجزئي + بقاء القديم", rejected && !b.cachesStore.has("tabeeb-shell-v46") && b.cachesStore.has("tabeeb-shell-v45"));
}
// 3) تفعيل مكتمل: يبقي السابق ويحذف الأقدم ولا claim
{
  const b = boot({ existing: ["tabeeb-shell-v46", "tabeeb-shell-v45", "tabeeb-shell-v44", "tabeeb-shell-v43", "tabeeb-cdn-v1"] });
  await b.waitUntilOf(b.handlers.install);
  await b.waitUntilOf(b.handlers.activate);
  const left = [...b.cachesStore.keys()].sort().join(",");
  ok("3. تفعيل: يبقى الحالي+إصداران سابقان+CDN ويُحذف الأقدم بلا claim",
     left === "tabeeb-cdn-v1,tabeeb-shell-v44,tabeeb-shell-v45,tabeeb-shell-v46" && b.log.claimed === false, left);
}
// 4) تفعيل بكاش ناقص
{
  const b = boot({ existing: ["tabeeb-shell-v46", "tabeeb-shell-v45"] });
  const u = new URL("./app.js", SCOPE).href;
  b.store.set(u, { url: u, body: "tabeeb-shell-v46" }); // ملف واحد فقط
  let rejected = false;
  await b.waitUntilOf(b.handlers.activate).catch(() => (rejected = true));
  ok("4. كاش ناقص: رفض التفعيل وحذفه وبقاء القديم",
     rejected && !b.cachesStore.has("tabeeb-shell-v46") && b.cachesStore.has("tabeeb-shell-v45"));
}
// 5) إعادة المحاولة بعد النقص
{
  const b = boot({ existing: ["tabeeb-shell-v46", "tabeeb-shell-v45"] });
  await b.waitUntilOf(b.handlers.install);
  await b.waitUntilOf(b.handlers.activate);
  ok("5. المحاولة التالية تكمل وتُفعّل", b.cachesStore.has("tabeeb-shell-v46") && b.log.claimed === false);
}
// 6) البحث في كاش الإصدار فقط
{
  const b = boot({ existing: ["tabeeb-shell-v46", "tabeeb-shell-v45"] });
  await b.waitUntilOf(b.handlers.install);
  const u = new URL("./app.js", SCOPE).href;
  b.store.set(u, { url: u, body: "tabeeb-shell-v46" });
  const res = await b.respondWithOf(b.handlers.fetch, { method: "GET", url: u, mode: "same-origin" });
  ok("6. الطلب يُخدم من كاش الإصدار الحالي فقط",
     res?.body === "tabeeb-shell-v46" && b.log.match.every(([c]) => c === "tabeeb-shell-v46"),
     `res=${JSON.stringify(res)} match=${JSON.stringify(b.log.match)}`);
}
// 7) تنقل دون إنترنت
{
  const b = boot({ existing: ["tabeeb-shell-v46"] });
  await b.waitUntilOf(b.handlers.install);
  const u = new URL("./index.html", SCOPE).href;
  b.store.set(u, { url: u, body: "tabeeb-shell-v46" });
  b.ctx.fetch = async () => { throw new Error("offline"); };
  const res = await b.respondWithOf(b.handlers.fetch, { method: "GET", url: SCOPE, mode: "navigate" });
  ok("7. تنقل دون إنترنت: index.html المخزن", res?.body === "tabeeb-shell-v46", `res=${JSON.stringify(res)} match=${JSON.stringify(b.log.match)}`);
}
// 8) رسالة SKIP_WAITING
{
  const b = boot({ existing: ["tabeeb-shell-v46"] });
  b.handlers.message({ data: { type: "SKIP_WAITING" } });
  ok("8. SKIP_WAITING يفعّل الانتظار", b.log.skipped === true);
}
// 9) كاش CDN
{
  const b = boot({ existing: ["tabeeb-shell-v46", "tabeeb-cdn-v1"] });
  await b.respondWithOf(b.handlers.fetch, { method: "GET", url: "https://cdn.jsdelivr.net/npm/x.js", mode: "cors" });
  ok("9. طلبات CDN من كاش CDN", b.log.match.every(([c]) => c === "tabeeb-cdn-v1") && b.log.match.length > 0, JSON.stringify(b.log.match));
}
// 10) Supabase لا يتدخل
{
  const b = boot({ existing: ["tabeeb-shell-v46"] });
  let responded = false;
  b.handlers.fetch({ request: { method: "GET", url: "https://lznnjybcvxresqeayfwp.supabase.co/rest/v1/x", mode: "cors" }, respondWith: () => (responded = true) });
  ok("10. Supabase تمر للشبكة", responded === false);
}

// 11) تثبيت "ناجح" لكن الكاش ناقص -> مرفوض ومحذوف
{
  const b = boot({ existing: ["tabeeb-shell-v45"], partialAddAll: true });
  let rejected = false;
  await b.waitUntilOf(b.handlers.install).catch(() => (rejected = true));
  ok("11. كاش ناقص بعد addAll: رفض التثبيت وحذفه", rejected && !b.cachesStore.has("tabeeb-shell-v46"));
}
// 12) تفعيل بلا أي كاش سابق (أول تفعيل)
{
  const b = boot({ existing: ["tabeeb-shell-v46"] });
  await b.waitUntilOf(b.handlers.install);
  await b.waitUntilOf(b.handlers.activate);
  ok("12. تفعيل بلا كاش سابق: يبقى الحالي فقط", [...b.cachesStore.keys()].join(",") === "tabeeb-shell-v46");
}
// 13) طلب غير GET لا يتدخل فيه SW
{
  const b = boot({ existing: ["tabeeb-shell-v46"] });
  let responded = false;
  b.handlers.fetch({ request: { method: "POST", url: SCOPE + "x", mode: "same-origin" }, respondWith: () => (responded = true) });
  ok("13. طلبات غير GET لا تتدخل", responded === false);
}
// 14) تنقل دون إنترنت وبلا index.html في الكاش -> لا نتيجة (خطأ شبكة)
{
  const b = boot({ existing: ["tabeeb-shell-v46"] });
  await b.waitUntilOf(b.handlers.install);
  b.store.delete(new URL("./index.html", SCOPE).href); // لا نسخة مخزنة
  b.ctx.fetch = async () => { throw new Error("offline"); };
  const res = await b.respondWithOf(b.handlers.fetch, { method: "GET", url: SCOPE, mode: "navigate" });
  ok("14. تنقل دون إنترنت وبلا index: لا يُبتلع الخطأ", res === undefined);
}
// 15) فحص ثابت لمنطق شريط التحديث في app.js
{
  const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const block = app.slice(app.indexOf('if ("serviceWorker" in navigator)'), app.indexOf("// شريط ثابت يُعلم المستخدم"));
  const oneReloadDef = (block.match(/location\.reload/g) || []).length === 1;
  const confirmFirst = block.indexOf("confirm(") !== -1 &&
                       block.indexOf("confirm(") < block.indexOf("postMessage");
  const timeoutAfterAsked = block.indexOf("asked = true") !== -1 &&
                            block.indexOf("asked = true") < block.indexOf("setTimeout(reload");
  ok("15. إعادة التحميل محصورة في مساعد واحد بعد تأكيد وasked",
     oneReloadDef && confirmFirst && timeoutAfterAsked,
     `oneReloadDef=${oneReloadDef} confirmFirst=${confirmFirst} timeoutAfterAsked=${timeoutAfterAsked}`);
}
console.log(results.join("\n"));
console.log(`\n${results.filter(r => r.startsWith("PASS")).length}/${results.length} نجحت`);
