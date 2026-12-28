// TABEEB | المرحلة 3: الصفحات العامة (تعمل بدون تسجيل دخول).
// القراءة تتم بصلاحية الزائر (anon) وتحكمها سياسات RLS في قاعدة البيانات.
import { showMap, validCoords, openLink, directionsLink } from "./map.js";
import { setTitle } from "./ui.js";
import { SUPPORT_EMAIL, SUPPORT_PHONE } from "./config.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : "");
const hhmm = (t) => String(t || "").slice(0, 5);
const clean = (s) => String(s || "").replace(/[%_\\,()]/g, " ").trim();

const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const SHIFT = { morning: "صباحية", evening: "مسائية", night: "ليلية", custom: "مخصصة" };
const KIND = { announcement: "إعلان", offer: "عرض طبي", new_doctor: "طبيب جديد", new_department: "قسم جديد", news: "خبر", featured: "مميز" };
const FTYPE = { hospital: "مستشفى", clinic: "عيادة", dispensary: "مستوصف" };
const STATUS = {
  on_duty_now: ["مناوب الآن", "ok"],
  available: ["متاح للحجز", "ok"],
  daily_full: ["اكتمل العدد اليومي", "warn"],
  on_leave: ["في إجازة", "off"],
  booking_paused: ["الحجز متوقف مؤقتاً", "off"],
  unavailable: ["غير متاح حالياً", "off"],
};
const STATUS_ORDER = ["on_duty_now", "available", "daily_full", "booking_paused", "on_leave", "unavailable"];

const DOC_SELECT = "id,full_name,photo_url,consultation_fee,specialties(name_ar),hospitals(slug,name_ar)";

// حالة التصفية تبقى بين الصفحات
export const filters = { tab: "doctors", q: "", city: "", spec: "", near: null };

// تخزين مؤقت للمراجع شبه الثابتة (تخصصات، محافظات) طوال الجلسة، لتقليل الاستعلامات المكررة
const refCache = {};
const REF_TTL = 12 * 60 * 60 * 1000; // بيانات مرجعية عامة شبه ثابتة (تخصصات/محافظات): 12 ساعة
const refKey = (k) => "tabeeb:ref:v1:" + k;
function readRef(key, allowExpired) {
  try {
    const o = JSON.parse(localStorage.getItem(refKey(key)) || "null");
    if (!o || !Array.isArray(o.v)) return null;
    if (!allowExpired && Date.now() - Number(o.t || 0) > REF_TTL) return null;
    return o.v;
  } catch { return null; }
}
function writeRef(key, v) {
  try { localStorage.setItem(refKey(key), JSON.stringify({ t: Date.now(), v })); } catch {}
}
const refOpts = (arr, sel) =>
  arr.map((x) => `<option value="${x.id}" ${String(x.id) === String(sel) ? "selected" : ""}>${esc(x.name_ar)}</option>`).join("");
async function cachedRef(sb, key, table, cols) {
  if (refCache[key]) return refCache[key];
  const stored = readRef(key, false);
  if (stored) { refCache[key] = stored; return stored; }
  try {
    const data = await must(sb.from(table).select(cols).eq("is_active", true).order(key === "specs" ? "sort_order" : "name_ar"));
    refCache[key] = data;
    writeRef(key, data);
    return data;
  } catch (e) {
    // انقطاع الشبكة: نستعمل آخر نسخة مخزنة محلياً حتى لو انتهت مدتها
    const stale = readRef(key, true);
    if (stale) { refCache[key] = stale; return stale; }
    throw e;
  }
}

async function must(p) {
  const { data, error } = await p;
  if (error) throw error;
  return data || [];
}

function header(ctx) {
  const links = `
    <a class="navlink" href="#/">الرئيسية</a>
    <a class="navlink" href="#/search">المستشفيات والعيادات</a>
    <a class="navlink" href="#/search">الأطباء</a>
    <button class="navlink" type="button" data-scroll="specs">التخصصات</button>
    <button class="navlink" type="button" data-scroll="about">من نحن</button>`;
  const auth = ctx.session
    ? `<a class="btn sm" href="#/app">حسابي</a>`
    : `<a class="ghost sm" href="#/login">تسجيل الدخول</a><a class="btn sm" href="#/register">إنشاء حساب</a>`;
  return `<header class="top pub">
    <a class="brand" href="#/">طبيب | TABEEB</a>
    <nav class="pnav">${links}</nav>
    <div class="pauth">${auth}</div>
    <details class="mmenu">
      <summary aria-label="القائمة"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></summary>
      <div class="mmenu-body">${links}<div class="mmenu-auth">${auth}</div></div>
    </details>
  </header>`;
}

// روابط «التخصصات / من نحن» تنتقل إلى أقسام الصفحة الرئيسية، وتعمل من أي صفحة
document.addEventListener("click", (e) => {
  // إغلاق القائمة الجانبية بعد أي اختيار داخلها
  if (e.target.closest(".mmenu-body a, .mmenu-body button")) e.target.closest("details")?.removeAttribute("open");
  const b = e.target.closest("[data-scroll]");
  if (!b) return;
  const el = document.getElementById(b.dataset.scroll);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  else location.hash = "#/";
});

const SKELETON = `<div class="skel" aria-busy="true" aria-label="جارٍ التحميل"><i class="h"></i><i></i><i></i><i></i></div>`;

const FOOTER = `<footer class="foot">
  <div class="foot-top">
    <div class="foot-brand">
      <span class="brand">طبيب | TABEEB</span>
      <p>دليلك الطبي في اليمن: المستشفيات والعيادات والأطباء، وحجز المواعيد وتتبّع الدور في مكان واحد.</p>
    </div>
    <nav class="foot-links" aria-label="روابط التذييل">
      <a href="#/">الرئيسية</a>
      <a href="#/search">البحث</a>
      <a href="#/support">الدعم والتواصل</a>
      <a href="privacy.html">سياسة الخصوصية</a>
      <a href="terms.html">شروط الاستخدام</a>
    </nav>
  </div>
  <p class="foot-copy"><bdi dir="ltr">© 2026 TABEEB</bdi></p></footer>`;

function shell(ctx, inner) {
  ctx.app.innerHTML =
    `<button type="button" class="skip" data-skip>تخطي إلى المحتوى</button>` +
    header(ctx) +
    `<main class="wrap" id="main" tabindex="-1">${inner}</main>` +
    FOOTER;
  ctx.app.querySelector("[data-skip]")?.addEventListener("click", () => {
    const m = ctx.app.querySelector("#main");
    if (!m) return;
    m.focus({ preventScroll: true });
    m.scrollIntoView({ block: "start" });
  });
}

function fail(ctx) {
  shell(ctx, `<div class="card empty"><p>تعذر تحميل البيانات. تحقق من الاتصال ثم أعد المحاولة.</p>
    <button class="ghost reload" type="button">إعادة المحاولة</button></div>`);
  ctx.app.querySelector(".reload")?.addEventListener("click", () => location.reload());
}

// صفحة 404 حقيقية: تبقى في الرابط الخاطئ وتقترح مخرجاً واضحاً
export function renderNotFound(ctx) {
  setTitle("الصفحة غير موجودة");
  shell(
    ctx,
    `<div class="card empty">
      <h1>الصفحة غير موجودة</h1>
      <p>الرابط الذي فتحته غير صحيح أو أن الصفحة نُقلت إلى مكان آخر.</p>
      <div class="qacts">
        <a class="btn" href="#/">العودة للرئيسية</a>
        <a class="btn alt" href="#/search">البحث عن طبيب</a>
      </div>
    </div>`
  );
}

function notFound(ctx, what) {
  setTitle("غير موجود");
  shell(ctx, `<div class="card empty"><p>${esc(what)} غير موجود أو غير متاح.</p><a class="switch" href="#/">العودة للرئيسية</a></div>`);
}

const avatar = (url, name, cls = "") => {
  const u = safeUrl(url);
  return u
    ? `<img class="av ${cls}" src="${esc(u)}" alt="" loading="lazy" decoding="async">`
    : `<div class="av ${cls}">${esc(String(name || "؟").trim().charAt(0))}</div>`;
};

const badge = (status) => {
  const [label, cls] = STATUS[status] || STATUS.unavailable;
  return `<span class="badge ${cls}">${label}</span>`;
};

// متوسط التقييم بدقة: خمس نجوم رمادية + طبقة ملوّنة مقصوصة بنسبة المتوسط (تدعم الأنصاف، وRTL)
const starsAvg = (avg) => {
  const v = Math.max(0, Math.min(5, Number(avg) || 0));
  const one = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3.4l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L12 16.92l-5.3 2.79 1.01-5.9L3.42 9.63l5.93-.86z"/></svg>`;
  const row = one.repeat(5);
  return `<span class="stars avg" role="img" aria-label="${v.toFixed(1)} من 5"><span class="stars-bg">${row}</span><span class="stars-fg" style="width:${(v / 5) * 100}%">${row}</span></span>`;
};

const fee = (v) => (v == null ? "" : `<span class="fee">$${Number(v)}</span>`);

// تقييم بالنجوم: أيقونة مرسومة تُقرأ مرة واحدة، لا خمسة رموز متتابعة
const stars = (n) =>
  `<span class="stars" role="img" aria-label="${Number(n)} من 5">${[1, 2, 3, 4, 5]
    .map((i) => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" class="${i <= n ? "on" : ""}"><path d="M12 3.4l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L12 16.92l-5.3 2.79 1.01-5.9L3.42 9.63l5.93-.86z"/></svg>`)
    .join("")}</span>`;

// أيقونات مرسومة بنفس سماكة الخط في بقية الشاشات (لا إيموجي كأيقونة)
const PIN_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>`;

// مشاركة الصفحة من الجوال: قائمة النظام عند توفرها، وإلا نسخ الرابط.
const SHARE_BTN = (label = "مشاركة") =>
  `<button class="ghost share" type="button" data-share aria-label="مشاركة هذه الصفحة">${label}</button>`;

function wireShare(ctx, title) {
  const b = ctx.app.querySelector("[data-share]");
  if (!b) return;
  const reset = () => setTimeout(() => (b.textContent = "مشاركة"), 2200);
  b.addEventListener("click", async () => {
    const url = location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return; // أغلق المستخدم القائمة بنفسه
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      b.textContent = "تم نسخ الرابط";
    } catch {
      b.textContent = "تعذر النسخ";
    }
    reset();
  });
}

function doctorCard(d, status, q) {
  const h = d.hospitals || {};
  const sp = d.specialties || {};
  const qHtml = q && (q.busy || Number(q.waiting) > 0 || status === "on_duty_now")
    ? `<small class="qnow ${q.busy ? "busy" : ""}">${q.busy ? "معه مريض الآن" : "متفرغ الآن"}${Number(q.waiting) > 0 ? ` · منتظرون: ${esc(q.waiting)}` : ""}</small>`
    : "";
  return `<a class="dcard" href="#/doctors/${esc(d.id)}">
    ${avatar(d.photo_url, d.full_name)}
    <div class="grow"><strong>${esc(d.full_name)}</strong>
      <small>${esc(sp.name_ar || "")}${h.name_ar ? " · " + esc(h.name_ar) : ""}</small>
      ${badge(status)}${qHtml}</div></a>`;
}

function hospitalCard(h) {
  const place = [h.cities?.name_ar, h.areas?.name_ar].filter(Boolean).join("، ");
  const km = h._km != null ? `<span class="badge off">${h._km < 1 ? "أقل من 1" : Math.round(h._km)} كم</span>` : "";
  // بطاقة مضغوطة في القوائم: صورة الغلاف تظهر فقط داخل صفحة المنشأة
  return `<a class="dcard" href="#/hospitals/${esc(h.slug)}">
    ${avatar(h.logo_url, h.name_ar, "sq")}
    <div class="grow"><strong>${esc(h.name_ar)}</strong>
      <small>${esc(FTYPE[h.facility_type] || "")}${place ? " · " + esc(place) : ""}</small>
      ${km}${h.is_featured ? ` <span class="badge ok">مميز</span>` : ""}</div></a>`;
}

// المسافة بين نقطتين بالكيلومتر (هافرساين)
function km(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(x));
}

async function statusMap(sb, ids) {
  if (!ids.length) return {};
  const rows = await must(sb.from("doctors_public_status").select("doctor_id,status").in("doctor_id", ids));
  return Object.fromEntries(rows.map((r) => [r.doctor_id, r.status]));
}

// هل الطبيب معه مريض الآن؟ وكم منتظراً؟ (بلا أسماء مرضى؛ إن لم يُشغَّل ملف SQL بعد نرجع null)
async function queueInfo(sb, doctorId) {
  const { data, error } = await sb.rpc("doctor_queue_info", { p_doctor_id: doctorId });
  return error ? null : data;
}

// حالة طابور مجموعة أطباء بطلب واحد (لبطاقات القوائم)
async function queueMap(sb, ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {};
  const { data, error } = await sb.rpc("doctors_queue_info", { p_doctor_ids: uniq });
  if (error) return {};
  return Object.fromEntries((data || []).map((r) => [r.doctor_id, r]));
}

const queueLine = (t) =>
  !t ? "" :
  (t.busy
    ? `الطبيب الآن معه مريض${t.current_ticket != null ? ` (رقم ${esc(t.current_ticket)})` : ""}`
    : "لا يوجد مريض قيد الكشف الآن") +
  (Number(t.waiting) > 0 ? ` · في الانتظار: ${esc(t.waiting)}` : "");

// يجلب عدة حالات في استعلام واحد بدل استعلام لكل حالة (أسرع على الشبكات البطيئة)
async function doctorsByStatuses(sb, statuses, limitEach = 8) {
  const rows = await must(
    sb.from("doctors_public_status").select("doctor_id,status").in("status", statuses).limit(limitEach * statuses.length * 2)
  );
  const byStatus = {};
  statuses.forEach((s) => (byStatus[s] = rows.filter((r) => r.status === s).slice(0, limitEach)));
  const ids = [...new Set(Object.values(byStatus).flat().map((r) => r.doctor_id))];
  if (!ids.length) return Object.fromEntries(statuses.map((s) => [s, []]));
  const docs = await must(sb.from("doctors").select(DOC_SELECT).in("id", ids));
  const docMap = new Map(docs.map((d) => [d.id, d]));
  const out = {};
  statuses.forEach((s) => (out[s] = byStatus[s].map((r) => ({ d: docMap.get(r.doctor_id), status: s })).filter((x) => x.d)));
  return out;
}

const publicAds = (sb, extra) => {
  const now = new Date().toISOString();
  let q = sb
    .from("advertisements")
    .select("id,title,body,image_url,kind,hospitals!inner(name_ar,slug,status)")
    .eq("status", "approved")
    .eq("hospitals.status", "active")
    .lte("starts_at", now)
    .gte("ends_at", now)
    .order("sort_order", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(6);
  if (extra) q = extra(q);
  return must(q);
};

function adCard(a) {
  const img = safeUrl(a.image_url);
  const h = a.hospitals;
  return `<article class="ad">
    ${img ? `<img src="${esc(img)}" alt="" loading="lazy" decoding="async">` : ""}
    <span class="pill">${esc(KIND[a.kind] || "إعلان")}</span>
    <strong>${esc(a.title)}</strong>
    ${a.body ? `<p>${esc(a.body)}</p>` : ""}
    ${h ? `<a class="small" href="#/hospitals/${esc(h.slug)}">${esc(h.name_ar)}</a>` : ""}
  </article>`;
}

const section = (title, html) => (html ? `<h2 class="sec">${title}</h2>${html}` : "");

// =====================================================================
// الرئيسية
// =====================================================================
const SP_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3v5a6 6 0 0 0 12 0V3"/><path d="M12 14v3a4 4 0 0 0 8 0v-2"/><circle cx="20" cy="12" r="2"/></svg>`;
const FEATURES = [
  ["ابحث بسهولة", "اعثر على الطبيب أو المنشأة حسب التخصص والمدينة.",
   `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>`],
  ["احجز موعدك", "اختر اليوم والنوبة والوقت المناسب من المواعيد المتاحة.",
   `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>`],
  ["تابع دورك", "شاهد رقم دورك وعدد المنتظرين قبلك لحظة بلحظة.",
   `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`],
  ["إشعارات فورية", "تصلك تنبيهات الحجز وتحديثات دورك في الطابور.",
   `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 17v-6a6 6 0 1 1 12 0v6l1.5 2h-15z"/><path d="M10 21a2 2 0 0 0 4 0"/></svg>`],
];

export async function renderHome(ctx) {
  const { sb, stale } = ctx;
  setTitle("");
  // الهيكل الثابت (البطل والأقسام التعريفية) يظهر فوراً، والبيانات الحيّة تُملأ بعده،
  // فيرى الزائر محتوى مفيداً بسرعة حتى على 2G بدل انتظار كل استعلامات Supabase.
  shell(
    ctx,
    `<section class="hero-home">
      <div class="hero-home-txt">
        <span class="eyebrow">منصة طبية يمنية</span>
        <h1>رعايتك الصحية تبدأ من هنا</h1>
        <p class="hero-lead">اكتشف الأطباء والمنشآت الطبية، واعثر على الموعد المناسب لك بسهولة.</p>
        <form id="hs" class="search-box">
          <div class="sb-row">
            <input name="q" placeholder="ابحث باسم الطبيب أو المستشفى" autocomplete="off" aria-label="كلمة البحث">
            <select name="spec" aria-label="التخصص"><option value="">كل التخصصات</option></select>
          </div>
          <div class="sb-row">
            <select name="city" aria-label="المحافظة"><option value="">كل المحافظات</option></select>
            <div class="row2">
              <button class="btn" name="tab" value="doctors" type="submit">بحث عن طبيب</button>
              <button class="btn alt" name="tab" value="hospitals" type="submit">بحث عن مستشفى</button>
            </div>
          </div>
        </form>
      </div>
      <div class="hero-art" aria-hidden="true">
        <img class="hero-mark" src="logo-mark.webp" alt="" width="512" height="512" decoding="async">
        <span class="pulse-line"></span>
      </div>
    </section>

    <div id="home-dyn">
      <section class="home-sec"><div class="skel" aria-busy="true" aria-label="جارٍ التحميل"><i class="h"></i><i></i><i></i><i></i></div></section>
    </div>

    <section class="about-band" id="about">
      <h2 class="sec">لماذا طبيب؟</h2>
      <div class="feat-grid">
        ${FEATURES.map(([t, d, ic]) => `<div class="feat"><span class="feat-ic">${ic}</span><strong>${t}</strong><p>${d}</p></div>`).join("")}
      </div>
    </section>`
  );

  const f = ctx.app.querySelector("#hs");
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    filters.q = v.q || "";
    filters.city = v.city || "";
    filters.spec = v.spec || "";
    filters.tab = e.submitter?.value === "hospitals" ? "hospitals" : "doctors";
    location.hash = "#/search";
  });

  try {
    const [specs, cities, hospitals, ads, grouped] = await Promise.all([
      cachedRef(sb, "specs", "specialties", "id,name_ar"),
      cachedRef(sb, "cities", "cities", "id,name_ar"),
      must(
        sb.from("hospitals").select("id,slug,name_ar,facility_type,logo_url,cover_urls,is_featured,cities(name_ar),areas(name_ar)")
          .eq("status", "active").order("is_featured", { ascending: false }).order("created_at", { ascending: false }).limit(8)
      ),
      publicAds(sb),
      doctorsByStatuses(sb, ["on_duty_now", "available"], 8),
    ]);
    const duty = grouped.on_duty_now || [];
    const avail = grouped.available || [];
    const qmap = await queueMap(sb, [...duty, ...avail].map((x) => x.d.id));
    if (stale()) return;

    // نملأ القوائم مع الحفاظ على أي اختيار أدخله المستخدم أثناء التحميل
    const curSpec = f.elements.spec.value;
    const curCity = f.elements.city.value;
    f.elements.spec.innerHTML = `<option value="">كل التخصصات</option>${refOpts(specs, curSpec)}`;
    f.elements.city.innerHTML = `<option value="">كل المحافظات</option>${refOpts(cities, curCity)}`;

    const specCards = specs.map((x) => `<a class="spec" href="#/search" data-spec="${x.id}">${SP_ICON}<span>${esc(x.name_ar)}</span></a>`).join("");
    const list = (arr) => `<div class="list">${arr.join("")}</div>`;
    const dyn = ctx.app.querySelector("#home-dyn");
    if (!dyn) return;
    dyn.innerHTML = `
      <section class="home-sec" id="specs">
        <div class="sec-head"><h2 class="sec">التخصصات الطبية</h2><a class="small" href="#/search">عرض الكل</a></div>
        ${specCards ? `<div class="spec-grid">${specCards}</div>` : `<p class="mut">لا توجد تخصصات منشورة بعد.</p>`}
      </section>
      <section class="home-sec" id="hospitals">
        <div class="sec-head"><h2 class="sec">المستشفيات والعيادات</h2><a class="small" href="#/search">عرض الكل</a></div>
        ${hospitals.length ? list(hospitals.map(hospitalCard)) : `<div class="card empty"><p>لا توجد منشآت منشورة بعد.</p></div>`}
      </section>
      ${duty.length ? `<section class="home-sec"><h2 class="sec">الأطباء المناوبون الآن</h2>${list(duty.map((x) => doctorCard(x.d, x.status, qmap[x.d.id])))}</section>` : ""}
      ${avail.length ? `<section class="home-sec"><h2 class="sec">متاحون للحجز</h2>${list(avail.map((x) => doctorCard(x.d, x.status, qmap[x.d.id])))}</section>` : ""}
      ${ads.length ? `<section class="home-sec"><h2 class="sec">الإعلانات والعروض الطبية</h2><div class="ads">${ads.map(adCard).join("")}</div></section>` : ""}`;
    dyn.querySelectorAll("[data-spec]").forEach((a) =>
      a.addEventListener("click", () => {
        filters.spec = a.dataset.spec;
        filters.q = "";
        filters.tab = "doctors";
      })
    );
  } catch {
    if (stale()) return;
    const dyn = ctx.app.querySelector("#home-dyn");
    if (!dyn) return;
    dyn.innerHTML = `<div class="card empty"><p>تعذر تحميل بيانات الصفحة. تحقق من الاتصال ثم أعد المحاولة.</p>
      <button class="ghost reload" type="button">إعادة المحاولة</button></div>`;
    dyn.querySelector(".reload")?.addEventListener("click", () => location.reload());
  }
}

// =====================================================================
// البحث والتصفية
// =====================================================================
export async function renderSearch(ctx) {
  const { sb, stale } = ctx;
  setTitle("البحث");
  shell(ctx, `<p class="loading">جارٍ التحميل…</p>`);
  try {
    const [specs, cities] = await Promise.all([
      cachedRef(sb, "specs", "specialties", "id,name_ar"),
      cachedRef(sb, "cities", "cities", "id,name_ar"),
    ]);
    if (stale()) return;

    const opts = (arr, sel) =>
      arr.map((x) => `<option value="${x.id}" ${String(x.id) === String(sel) ? "selected" : ""}>${esc(x.name_ar)}</option>`).join("");

    shell(
      ctx,
      `<div class="page-head">
        <h1>ابحث عن طبيب أو منشأة</h1>
        <p class="mut">ابحث بالاسم، أو صفِّ النتائج حسب التخصص والمحافظة.</p>
      </div>
      <div class="tabs seg" role="tablist" aria-label="نوع البحث">
        <button type="button" class="tab" data-tab="doctors" aria-pressed="false">أطباء</button>
        <button type="button" class="tab" data-tab="hospitals" aria-pressed="false">مستشفيات</button>
      </div>
      <form id="sf" class="filters card" novalidate>
        <label class="fld"><span>الاسم</span>
          <input name="q" value="${esc(filters.q)}" placeholder="ابحث باسم الطبيب أو المنشأة" autocomplete="off"></label>
        <label class="fld" data-f="spec"><span>التخصص</span>
          <select name="spec"><option value="">كل التخصصات</option>${opts(specs, filters.spec)}</select></label>
        <label class="fld"><span>المحافظة</span>
          <select name="city"><option value="">كل المحافظات</option>${opts(cities, filters.city)}</select></label>
        <div class="fld-actions">
          <button class="ghost near" id="near" type="button" aria-pressed="false">${PIN_ICON}<span data-lbl>الأقرب إليّ</span></button>
          <button class="linkbtn" id="clr" type="button" hidden>مسح الفلاتر</button>
        </div>
        <p class="msg" id="nearmsg" role="status"></p>
      </form>
      <div id="res"></div>`
    );

    const f = ctx.app.querySelector("#sf");
    const res = ctx.app.querySelector("#res");
    const tabs = ctx.app.querySelectorAll(".tab");
    let seq = 0;

    const sync = () => {
      tabs.forEach((t) => {
        const on = t.dataset.tab === filters.tab;
        t.classList.toggle("on", on);
        t.setAttribute("aria-pressed", String(on));
      });
      f.elements.spec.closest(".fld").hidden = filters.tab !== "doctors";
      const nb = f.querySelector("#near");
      nb.hidden = filters.tab !== "hospitals";
      nb.setAttribute("aria-pressed", String(!!filters.near));
      nb.querySelector("[data-lbl]").textContent = filters.near ? "مرتبة حسب الأقرب (إلغاء)" : "الأقرب إليّ";
      if (filters.tab !== "hospitals") f.querySelector("#nearmsg").textContent = "";
      f.querySelector("#clr").hidden = !(filters.q.trim() || filters.city || (filters.tab === "doctors" && filters.spec) || filters.near);
    };
    const clearAll = () => {
      filters.q = ""; filters.city = ""; filters.spec = ""; filters.near = null;
      f.elements.q.value = ""; f.elements.city.value = ""; f.elements.spec.value = "";
      sync();
      run();
    };
    f.querySelector("#clr").addEventListener("click", clearAll);

    // الموقع يُستخدم داخل المتصفح فقط لحساب المسافة ولا يُرسل لأي خادم
    f.querySelector("#near").addEventListener("click", () => {
      const nm = f.querySelector("#nearmsg");
      if (filters.near) {
        filters.near = null;
        nm.textContent = "";
        sync();
        return run();
      }
      if (!navigator.geolocation) return (nm.textContent = "متصفحك لا يدعم تحديد الموقع.");
      nm.textContent = "جارٍ تحديد موقعك…";
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          filters.near = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          nm.textContent = "";
          sync();
          run();
        },
        () => (nm.textContent = "تعذر تحديد موقعك. فعّل إذن الموقع للمتصفح ثم حاول مرة أخرى."),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
      );
    });

    const load = (off) => (filters.tab === "doctors" ? doctorResults(sb, off) : hospitalResults(sb, off));
    // زر «عرض المزيد»: يجلب الدفعة التالية ويضيفها تحت النتائج الحالية
    const bindMore = (my) => {
      const btn = res.querySelector("#more");
      if (!btn) return;
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        btn.textContent = "جارٍ التحميل…";
        try {
          const p = await load(Number(btn.dataset.next));
          if (my !== seq || stale()) return;
          res.querySelector(".list").insertAdjacentHTML("beforeend", p.html);
          if (p.more) {
            btn.dataset.next = p.next;
            btn.disabled = false;
            btn.textContent = "عرض المزيد";
          } else btn.remove();
        } catch {
          btn.disabled = false;
          btn.textContent = "تعذر التحميل، اضغط للمحاولة";
        }
      });
    };

    const run = async () => {
      const my = ++seq;
      res.innerHTML = `<p class="loading">جارٍ البحث…</p>`;
      try {
        const p = await load(0);
        if (my !== seq || stale()) return;
        res.innerHTML = p.count
          ? `<p class="res-count">النتائج: <b>${esc(p.count)}</b></p>
             <div class="list">${p.html}</div>${p.more ? `<button class="ghost wide" id="more" type="button" data-next="${p.next}">عرض المزيد</button>` : ""}`
          : `<div class="card empty"><p>لا توجد نتائج مطابقة لهذا البحث.</p>
              <button class="ghost" id="clr2" type="button">مسح الفلاتر والبحث من جديد</button></div>`;
        res.querySelector("#clr2")?.addEventListener("click", clearAll);
        bindMore(my);
      } catch {
        if (my === seq && !stale()) res.innerHTML = `<div class="card empty"><p>تعذر تحميل النتائج.</p></div>`;
      }
    };

    const read = () => {
      filters.q = f.elements.q.value;
      filters.city = f.elements.city.value;
      filters.spec = f.elements.spec.value;
    };
    let timer;
    f.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        read();
        sync();
        run();
      }, 300);
    });
    f.addEventListener("submit", (e) => e.preventDefault());
    tabs.forEach((t) =>
      t.addEventListener("click", () => {
        filters.tab = t.dataset.tab;
        sync();
        run();
      })
    );
    sync();
    run();
  } catch {
    if (!stale()) fail(ctx);
  }
}

const PAGE = 20;

// نطلب PAGE+1 صفاً: الصف الزائد يدل على وجود دفعة تالية دون استعلام عدّ منفصل
async function doctorResults(sb, offset = 0) {
  let q = sb
    .from("doctors")
    .select("id,full_name,photo_url,consultation_fee,specialties(name_ar),hospitals!inner(slug,name_ar,city_id,status)")
    .eq("is_active", true)
    .eq("hospitals.status", "active")
    .order("full_name")
    .order("id")
    .range(offset, offset + PAGE);
  if (filters.q.trim()) q = q.ilike("full_name", `%${clean(filters.q)}%`);
  if (filters.city) q = q.eq("hospitals.city_id", Number(filters.city));
  if (filters.spec) q = q.eq("specialty_id", Number(filters.spec));
  const rows = await must(q);
  const more = rows.length > PAGE;
  const docs = rows.slice(0, PAGE);
  if (!docs.length) return { count: 0, html: "", more: false, next: offset };
  const st = await statusMap(sb, docs.map((d) => d.id));
  const qmap = await queueMap(sb, docs.map((d) => d.id));
  // الترتيب حسب الحالة داخل كل دفعة فقط (المتاح أولاً)
  docs.sort(
    (a, b) => STATUS_ORDER.indexOf(st[a.id] || "unavailable") - STATUS_ORDER.indexOf(st[b.id] || "unavailable")
  );
  return { count: docs.length, html: docs.map((d) => doctorCard(d, st[d.id] || "unavailable", qmap[d.id])).join(""), more, next: offset + PAGE };
}

async function hospitalResults(sb, offset = 0) {
  if (filters.near) return nearestHospitals(sb, offset);
  let q = sb
    .from("hospitals")
    .select("id,slug,name_ar,facility_type,logo_url,cover_urls,is_featured,cities(name_ar),areas(name_ar)")
    .eq("status", "active")
    .order("is_featured", { ascending: false })
    .order("name_ar")
    .order("id")
    .range(offset, offset + PAGE);
  if (filters.q.trim()) q = q.ilike("name_ar", `%${clean(filters.q)}%`);
  if (filters.city) q = q.eq("city_id", Number(filters.city));
  const rows = await must(q);
  const more = rows.length > PAGE;
  const hs = rows.slice(0, PAGE);
  return { count: hs.length, html: hs.map(hospitalCard).join(""), more, next: offset + PAGE };
}

// ترتيب حسب الأقرب: نجلب الحقول الخفيفة للمنشآت المطابقة (حد أقصى 500) ونرتب ونقسّم في المتصفح
async function nearestHospitals(sb, offset) {
  let q = sb
    .from("hospitals")
    .select("id,slug,name_ar,facility_type,logo_url,cover_urls,is_featured,lat,lng,cities(name_ar),areas(name_ar)")
    .eq("status", "active")
    .order("id")
    .limit(500);
  if (filters.q.trim()) q = q.ilike("name_ar", `%${clean(filters.q)}%`);
  if (filters.city) q = q.eq("city_id", Number(filters.city));
  const rows = await must(q);
  const here = filters.near;
  for (const h of rows) h._km = validCoords(h.lat, h.lng) ? km(here, { lat: Number(h.lat), lng: Number(h.lng) }) : null;
  // من لا إحداثيات لهم يأتون في النهاية
  rows.sort((a, b) => (a._km ?? Infinity) - (b._km ?? Infinity) || String(a.name_ar).localeCompare(b.name_ar, "ar"));
  const page = rows.slice(offset, offset + PAGE);
  return { count: page.length, html: page.map(hospitalCard).join(""), more: offset + PAGE < rows.length, next: offset + PAGE };
}

// =====================================================================
// صفحة المستشفى
// =====================================================================
export async function renderHospital(ctx, slug) {
  const { sb, stale } = ctx;
  shell(ctx, `<p class="loading">جارٍ التحميل…</p>`);
  try {
    const hs = await must(
      sb.from("hospitals").select("*,cities(name_ar),areas(name_ar)").eq("slug", slug).eq("status", "active").limit(1)
    );
    if (stale()) return;
    const h = hs[0];
    if (!h) return notFound(ctx, "المنشأة");
    setTitle(h.name_ar);

    const [docs, ads, branches, revs, revTexts] = await Promise.all([
      must(
        sb.from("doctors").select("id,full_name,photo_url,consultation_fee,specialties(name_ar)")
          .eq("hospital_id", h.id).eq("is_active", true).order("full_name")
      ),
      publicAds(sb, (q) => q.eq("hospital_id", h.id)),
      must(sb.from("hospital_branches").select("id,name_ar,address,phone,lat,lng").eq("hospital_id", h.id).eq("is_active", true)),
      must(sb.from("reviews").select("rating").eq("hospital_id", h.id).eq("status", "approved").limit(500)),
      must(
        sb.from("reviews").select("rating,comment,created_at").eq("hospital_id", h.id)
          .eq("status", "approved").not("comment", "is", null)
          .order("created_at", { ascending: false }).limit(10)
      ),
    ]);
    const st = await statusMap(sb, docs.map((d) => d.id));
    const qmap = await queueMap(sb, docs.map((d) => d.id));
    if (stale()) return;

    const place = [h.cities?.name_ar, h.areas?.name_ar, h.address].filter(Boolean).join("، ");
    const cover = safeUrl((h.cover_urls || [])[0]);
    const avg = revs.length ? (revs.reduce((s, r) => s + r.rating, 0) / revs.length).toFixed(1) : null;
    const hasMap = validCoords(h.lat, h.lng);
    const hours =
      h.working_hours && typeof h.working_hours === "object"
        ? Object.entries(h.working_hours).filter(([, v]) => typeof v === "string")
        : [];

    const groups = new Map();
    docs.forEach((d) => {
      const k = d.specialties?.name_ar || "أخرى";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(d);
    });
    const deptChips = [...groups.keys()].map((k) => `<span class="pill">${esc(k)}</span>`).join(" ");
    const docHtml = [...groups.entries()]
      .map(
        ([k, arr]) =>
          `<h3 class="sub">${esc(k)}</h3><div class="list">${arr
            .map((d) => doctorCard({ ...d, hospitals: null }, st[d.id] || "unavailable", qmap[d.id]))
            .join("")}</div>`
      )
      .join("");

    shell(
      ctx,
      `<div class="hhero">
        ${cover ? `<img class="hhero-cover" src="${esc(cover)}" alt="" loading="eager" decoding="async" fetchpriority="high">` : `<div class="hhero-cover ph"${h.logo_url ? ` style="--ph-logo:url('${esc(safeUrl(h.logo_url))}')"` : ""} aria-hidden="true"></div>`}
      <section class="card hhead">
        <div class="hrow">${avatar(h.logo_url, h.name_ar, "sq big")}
          <div class="grow">
            <span class="badge off">${esc(FTYPE[h.facility_type] || "منشأة طبية")}</span>
            <h1>${esc(h.name_ar)}</h1>
            ${place ? `<small class="mut">${esc(place)}</small>` : ""}
            ${avg ? `<div class="hmeta">${starsAvg(avg)}<span class="mut">${avg} · ${revs.length} تقييم</span></div>` : ""}
          </div></div>
        ${h.description ? `<p class="lead">${esc(h.description)}</p>` : ""}
        <div class="qacts">
          ${h.phone ? `<a class="btn" href="tel:${esc(h.phone)}">اتصال</a>` : ""}
          ${hasMap ? `<a class="btn alt" href="${directionsLink(h.lat, h.lng)}" target="_blank" rel="noopener">الاتجاهات</a>` : ""}
          ${SHARE_BTN()}</div>
        ${place || h.phone ? `<dl class="facts">
          ${place ? `<div><dt>العنوان</dt><dd>${esc(place)}</dd></div>` : ""}
          ${h.phone ? `<div><dt>الهاتف</dt><dd><a href="tel:${esc(h.phone)}" dir="ltr">${esc(h.phone)}</a></dd></div>` : ""}
        </dl>` : ""}
        <div class="hstats">
          <div><b>${docs.length}</b><span>طبيب</span></div>
          <div><b>${branches.length}</b><span>فرع</span></div>
          ${avg ? `<div><b>${avg}</b><span>تقييم</span></div>` : ""}
        </div>
      </section></div>
      ${hasMap ? `<section class="card mapcard"><h2>الموقع على الخريطة</h2>
        <div class="map" id="hmap" role="img" aria-label="خريطة موقع ${esc(h.name_ar)}"><p class="mut mapmsg">جارٍ تحميل الخريطة…</p></div>
        <div class="acts">
          <a class="ghost sm" href="${openLink(h.lat, h.lng)}" target="_blank" rel="noopener">فتح في خرائط Google</a></div></section>` : ""}
      ${hours.length ? `<section class="card"><h2>ساعات العمل</h2><dl class="facts">${hours.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl></section>` : ""}
      ${deptChips ? section("الأقسام والتخصصات", `<div class="chips">${deptChips}</div>`) : ""}
      ${section("الأطباء", docHtml || `<div class="card empty"><p>لم تُضف قائمة الأطباء بعد.</p></div>`)}
      ${branches.length ? section("الفروع", branches.map((b) => `<div class="card"><strong>${esc(b.name_ar)}</strong><p class="info mut">${esc(b.address || "")} ${b.phone ? `· <a href="tel:${esc(b.phone)}" dir="ltr">${esc(b.phone)}</a>` : ""}${validCoords(b.lat, b.lng) ? ` · <a href="${openLink(b.lat, b.lng)}" target="_blank" rel="noopener">الموقع</a>` : ""}</p></div>`).join("")) : ""}
      ${revTexts.length ? section("آراء المراجعين", revTexts.map((r) => `<div class="card"><div class="revhead">${stars(r.rating)}<small class="mut">${esc(new Date(r.created_at).toLocaleDateString("ar"))}</small></div><p>${esc(r.comment)}</p></div>`).join("")) : ""}
      ${ads.length ? section("الإعلانات والأخبار", `<div class="ads">${ads.map(adCard).join("")}</div>`) : ""}`
    );

    wireShare(ctx, h.name_ar);

    // الخريطة تُحمَّل حين تقترب من الشاشة فقط (توفيراً للإنترنت)
    const mapEl = ctx.app.querySelector("#hmap");
    if (mapEl) {
      const points = [{ lat: h.lat, lng: h.lng, title: h.name_ar, main: true }].concat(
        branches.filter((b) => validCoords(b.lat, b.lng)).map((b) => ({ lat: b.lat, lng: b.lng, title: b.name_ar, main: false }))
      );
      const start = () =>
        showMap(mapEl, points).then(() => mapEl.querySelector(".mapmsg")?.remove()).catch(() => {
          mapEl.innerHTML = `<p class="mut mapmsg">تعذر تحميل الخريطة، استخدم الأزرار أدناه.</p>`;
        });
      if ("IntersectionObserver" in window) {
        const io = new IntersectionObserver((es) => {
          if (es.some((e) => e.isIntersecting)) {
            io.disconnect();
            start();
          }
        }, { rootMargin: "200px" });
        io.observe(mapEl);
      } else start();
    }
  } catch {
    if (!stale()) fail(ctx);
  }
}

// =====================================================================
// صفحة الطبيب
// =====================================================================
export async function renderDoctor(ctx, id) {
  const { sb, stale } = ctx;
  shell(ctx, `<p class="loading">جارٍ التحميل…</p>`);
  try {
    const ds = await must(
      sb.from("doctors")
        .select("id,full_name,photo_url,qualifications,years_experience,bio,consultation_fee,consultation_minutes,specialties(name_ar),hospitals!inner(slug,name_ar,phone,address,status)")
        .eq("id", id).eq("is_active", true).eq("hospitals.status", "active").limit(1)
    );
    if (stale()) return;
    const d = ds[0];
    if (!d) return notFound(ctx, "الطبيب");
    setTitle(d.full_name);

    const [sched, st, revs, qinfo] = await Promise.all([
      must(sb.from("doctor_schedules").select("weekday,shift_type,start_time,end_time").eq("doctor_id", d.id).eq("is_active", true).order("weekday").order("start_time")),
      statusMap(sb, [d.id]),
      must(sb.from("reviews").select("rating,comment,created_at").eq("doctor_id", d.id).eq("status", "approved").order("created_at", { ascending: false }).limit(10)),
      queueInfo(sb, d.id),
    ]);
    if (stale()) return;

    const h = d.hospitals;
    const avg = revs.length ? (revs.reduce((s, r) => s + r.rating, 0) / revs.length).toFixed(1) : null;
    const tile = (v, l) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`;
    const tiles =
      (d.years_experience != null ? tile(Number(d.years_experience), "سنوات الخبرة") : "") +
      (d.consultation_minutes ? tile(Number(d.consultation_minutes), "دقيقة للكشف") : "");

    shell(
      ctx,
      `<section class="card dhead doc-hero">
        <div class="doc-top">${avatar(d.photo_url, d.full_name, "big")}
          <div class="grow">
            <span class="badge off">${esc(d.specialties?.name_ar || "طبيب")}</span>
            <h1>${esc(d.full_name)}</h1>
            ${avg ? `<div class="hmeta">${stars(Math.round(Number(avg)))}<span class="mut">${avg} · ${revs.length} تقييم</span></div>` : ""}
            <div class="doc-status">${badge(st[d.id] || "unavailable")}
              ${qinfo ? `<span class="livenow" id="dqueue">${queueLine(qinfo)}</span>` : ""}</div>
          </div>
        </div>
        <p class="hlink">يعمل في <a href="#/hospitals/${esc(h.slug)}">${esc(h.name_ar)}</a>${h.address ? ` · <span class="mut">${esc(h.address)}</span>` : ""}</p>
        ${tiles ? `<div class="tiles">${tiles}</div>` : ""}
        ${d.qualifications ? `<dl class="facts"><div><dt>المؤهلات</dt><dd>${esc(d.qualifications)}</dd></div></dl>` : ""}
        ${d.bio ? `<p class="lead">${esc(d.bio)}</p>` : ""}
        <div class="qacts">${SHARE_BTN()}</div>
      </section>
      <section class="card"><h2>مواعيد الدوام</h2>
        ${sched.length ? `<dl class="facts">${sched.map((s) => `<div><dt>${DAYS[s.weekday]}</dt><dd>${SHIFT[s.shift_type] || ""} <bdi dir="ltr">${hhmm(s.start_time)} - ${hhmm(s.end_time)}</bdi></dd></div>`).join("")}</dl>` : `<p class="info mut">لم تُحدد مواعيد الدوام بعد.</p>`}
      </section>
      ${revs.length ? section("التقييمات", revs.map((r) => `<div class="card"><div class="revhead">${stars(r.rating)}<small class="mut">${esc(new Date(r.created_at).toLocaleDateString("ar"))}</small></div>${r.comment ? `<p>${esc(r.comment)}</p>` : ""}</div>`).join("")) : ""}
      <div class="cta-gap"></div>
      <div class="cta" role="region" aria-label="الحجز">
        <a class="btn" href="#/book/${esc(d.id)}">احجز موعدًا</a></div>`
    );
    wireShare(ctx, d.full_name);
    // تحديث مؤشر «الطبيب معه مريض الآن» تلقائياً ما دامت الصفحة مفتوحة
    const qEl = ctx.app.querySelector("#dqueue");
    if (qEl) {
      const qt = setInterval(async () => {
        if (!qEl.isConnected) return clearInterval(qt);
        if (document.hidden) return; // لا نسحب بيانات في الخلفية والتبويب مخفي
        const t = await queueInfo(sb, d.id);
        if (t && qEl.isConnected) qEl.innerHTML = queueLine(t);
      }, 15000);
    }
  } catch {
    if (!stale()) fail(ctx);
  }
}

// =====================================================================
// صفحة الدعم والتواصل (تعمل للزائر والمستخدم)
// =====================================================================
const MAIL_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>`;
const PHONE_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 4h3l1.5 4-2 1.5a12 12 0 0 0 6.5 6.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16 16 0 0 1 3.5 6.2 2 2 0 0 1 5.5 4Z"/></svg>`;
const CHAT_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5h16v11H9l-5 3.5v-14.5Z"/><path d="M8.5 10h7M8.5 13h4.5"/></svg>`;

export function renderSupport(ctx) {
  setTitle("الدعم والتواصل");
  const digits = String(SUPPORT_PHONE || "").replace(/\D/g, "");
  const tel = digits ? "+" + digits : "";
  const pretty = digits.length === 12
    ? `+${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`
    : String(SUPPORT_PHONE || "");
  shell(ctx, `
    <section class="card suphead">
      <h1>الدعم والتواصل</h1>
      <p class="lead">نسعد بمساعدتك في أي استفسار عن الحجوزات أو الحساب أو المنشآت. تواصل معنا عبر الوسيلة الأنسب لك.</p>
    </section>
    <section class="card">
      <h2>البريد الإلكتروني</h2>
      <a class="suprow" href="mailto:${esc(SUPPORT_EMAIL)}?subject=${esc(encodeURIComponent("استفسار من تطبيق TABEEB"))}">
        <span class="supic" aria-hidden="true">${MAIL_ICON}</span>
        <span class="grow"><strong dir="ltr">${esc(SUPPORT_EMAIL)}</strong><small>للاستفسارات والاقتراحات وطلبات حذف الحساب</small></span>
        <span class="supgo">إرسال</span>
      </a>
    </section>
    <section class="card">
      <h2>الهاتف والواتساب</h2>
      <a class="suprow" href="tel:${esc(tel)}">
        <span class="supic" aria-hidden="true">${PHONE_ICON}</span>
        <span class="grow"><strong dir="ltr">${esc(pretty)}</strong><small>اتصال هاتفي مباشر</small></span>
        <span class="supgo">اتصال</span>
      </a>
      <a class="suprow" href="https://wa.me/${esc(digits)}" target="_blank" rel="noopener">
        <span class="supic wa" aria-hidden="true">${CHAT_ICON}</span>
        <span class="grow"><strong>واتساب</strong><small>إرسال رسالة سريعة</small></span>
        <span class="supgo">محادثة</span>
      </a>
    </section>
    <p class="mut support-note">للاطلاع على كيفية تعاملنا مع بياناتك: <a href="privacy.html">سياسة الخصوصية</a>.</p>
  `);
}
