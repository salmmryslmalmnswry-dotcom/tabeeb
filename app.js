// TABEEB | المرحلة 2: تسجيل الدخول والأدوار وحماية المسارات.
// الحماية الحقيقية في قاعدة البيانات (RLS). هذا الملف يتحكم في العرض فقط.
// مكتبة Supabase مستضافة محلياً (ملف واحد بدل سلسلة طلبات CDN) وتعمل دون إنترنت بعد أول زيارة
const { createClient } = window.supabase || {};
if (typeof createClient !== "function") throw new Error("تعذر تحميل مكتبة Supabase المحلية (vendor/supabase-2.120.0.min.js)");
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { renderHome, renderSearch, renderHospital, renderDoctor, renderSupport, renderNotFound } from "./public.js";
import { flushQueue, cacheClear, queueClear, cacheGet, cacheSet } from "./idb.js";
import { setTitle } from "./ui.js";
import { enablePush } from "./push.js";

// إصدار التطبيق يُحمل في عنوان الصفحة نفسها (?__v=82) ليكون مرجعاً حيّاً يقرأه الـ SW من عنوان العميل.
// يضبط هنا أيضاً لأول زيارة غير محكومة بالـ SW (أو صفحة من الشبكة) قبل تسجيل العامل.
const APP_VERSION = 82;
const VERSION_PARAM = "__v";
try {
  const u = new URL(location.href);
  if (u.searchParams.get(VERSION_PARAM) !== String(APP_VERSION)) {
    u.searchParams.set(VERSION_PARAM, String(APP_VERSION));
    history.replaceState(history.state, "", u.href);
  }
} catch {}

// لوحات الأدوار تُحمَّل عند الحاجة فقط. لا تخزين وقت التشغيل هنا:
// كل الوحدات ضمن كاش إصدارها الذي يُبنى كاملاً وقت تثبيت الـ SW.
const lazy = (file, name) => async (...args) => {
  let m;
  try {
    m = await import(file);
  } catch (e) {
    console.error("module load failed:", file, e);
    viewModuleProblem();
    return;
  }
  if (typeof m[name] !== "function") {
    console.error("module export missing:", file, name);
    viewModuleProblem();
    return;
  }
  return m[name](...args);
};
const renderHospitalAdmin = lazy("./hospital.js", "renderHospitalAdmin");
const renderBook = lazy("./patient.js", "renderBook");
const renderPatient = lazy("./patient.js", "renderPatient");
const renderReceptionPanel = lazy("./reception.js", "renderReceptionPanel");
const renderDisplay = lazy("./reception.js", "renderDisplay");
const renderOwnerPanel = lazy("./owner.js", "renderOwnerPanel");

const app = document.getElementById("app");

// شاشة الإقلاع الثابتة في index.html: تُخفى عند أول محتوى حقيقي يُرسم (وليس أثناء loading/skeleton)
const bootSplash = document.getElementById("boot-splash");
if (bootSplash) {
  const hideSplash = () => {
    if (app.querySelector(".loading")) return;
    splashObs.disconnect();
    // لا نكشف التطبيق قبل جاهزية ملفات التنسيق (كي لا يظهر بلا تنسيق لحظة على الشبكات البطيئة)
    Promise.resolve(window.__tabeebCssReady).then(() => {
      bootSplash.classList.add("boot-hide");
      setTimeout(() => bootSplash.remove(), 250);
    });
  };
  const splashObs = new MutationObserver(hideSplash);
  splashObs.observe(app, { childList: true, subtree: true });
  hideSplash();
}

const ROLE_ROUTE = {
  patient: "patient",
  super_admin: "owner",
  hospital_admin: "hospital",
  doctor: "doctor",
  receptionist: "reception",
};
const ROLE_LABEL = {
  patient: "مريض",
  super_admin: "مالك المنصة",
  hospital_admin: "مدير مستشفى",
  doctor: "طبيب",
  receptionist: "موظف استقبال",
};
const NEXT = {
  doctor: ["جدول الدوام وقائمة الانتظار — قيد التجهيز، وسيظهر هنا فور تفعيله"],
};

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- التحقق من الإعدادات ----------
if ((!SUPABASE_URL.startsWith("https://") && !SUPABASE_URL.startsWith("http://127.0.0.1:8831")) || SUPABASE_URL.includes("PUT_YOUR")) {
  app.innerHTML = `<div class="setup card"><h1>إعداد ناقص</h1>
    <p>افتح الملف <b dir="ltr">config.js</b> وضع رابط مشروع Supabase في <b dir="ltr">SUPABASE_URL</b>.</p></div>`;
  throw new Error("SUPABASE_URL not configured");
}
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// ---------- أدوات ----------
function normalizePhone(raw) {
  let d = String(raw || "")
    .replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c))
    .replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 9 && d.startsWith("7")) d = "967" + d; // أرقام اليمن
  else if (d.length === 10 && d.startsWith("07")) d = "967" + d.slice(1);
  return d;
}
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

// الدخول بالهاتف: نحوّل الرقم إلى بريد داخلي ثابت (لا يُرسل إليه شيء)
function identifierToEmail(id) {
  const v = id.trim();
  if (v.includes("@")) return isEmail(v) ? v.toLowerCase() : null;
  const d = normalizePhone(v);
  return d.length >= 10 && d.length <= 15 ? `${d}@phone.tabeeb.app` : null;
}

function arError(err) {
  const m = String(err?.message || err || "").toLowerCase();
  if (m.includes("invalid login")) return "بيانات الدخول غير صحيحة.";
  if (m.includes("already registered") || m.includes("already been registered")) return "هذا الحساب مسجل مسبقاً، سجّل الدخول.";
  if (m.includes("password")) return "كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل.";
  if (m.includes("rate limit") || m.includes("too many")) return "محاولات كثيرة، انتظر قليلاً ثم أعد المحاولة.";
  if (m.includes("email not confirmed")) return "الحساب يحتاج تأكيداً. راجع إعدادات تأكيد البريد في Supabase.";
  if (m.includes("failed to fetch") || m.includes("network")) return "تعذر الاتصال. تحقق من الإنترنت.";
  const code = err?.status || err?.code || "";
  console.error("auth error:", err);
  return "حدث خطأ غير متوقع. حاول مرة أخرى." + (code ? ` (رمز: ${code}${err?.message ? " - " + String(err.message).slice(0, 80) : ""})` : "");
}

let flash = "";
let afterLogin = ""; // وجهة تُفتح بعد تسجيل الدخول (مثل صفحة الحجز)
let recoveryMode = false; // true أثناء معالجة رابط استعادة كلمة المرور القادم من البريد

const AUTH_BRAND = `
  <aside class="auth-hero">
    <img class="hero" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="TABEEB طبيب" width="1" height="1">
    <h2>صحتك أولاً… وكل شيء في مكان واحد</h2>
    <p>احجز مواعيدك، تابع دورك، واعثر على المستشفيات والعيادات والأطباء بسهولة.</p>
    <ul class="auth-feats" aria-hidden="true"><li>حجز مواعيد سريع</li><li>متابعة الدور</li><li>دليل المنشآت والأطباء</li></ul>
  </aside>`;

// ---------- الواجهات ----------
function viewForgot() {
  app.innerHTML = `
  <main class="auth">
    ${AUTH_BRAND}
    <form id="ff" class="card" novalidate>
      <h1>استعادة كلمة المرور</h1>
      <p class="mut">تعمل الاستعادة حالياً للحسابات المسجّلة ببريد إلكتروني فقط. حسابات الهاتف لا تملك بريداً حقيقياً يصلها رابط، فتواصل مع الدعم لإعادة تعيينها يدوياً.</p>
      <label>البريد الإلكتروني المسجّل
        <input name="id" type="email" dir="ltr" autocomplete="username" required></label>
      <p id="fmsg" class="msg" role="alert"></p>
      <button class="btn" id="fgo" type="submit">إرسال رابط الاستعادة</button>
      <a class="switch" href="#/login">رجوع لتسجيل الدخول</a>
    </form>
  </main>`;

  const f = document.getElementById("ff");
  const msgEl = document.getElementById("fmsg");
  const btn = document.getElementById("fgo");
  const setMsg = (t, ok = false) => {
    msgEl.textContent = t;
    msgEl.className = "msg" + (ok ? " ok" : "");
  };

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = String(new FormData(f).get("id") || "").trim();
    const email = identifierToEmail(raw);
    if (!email) return setMsg("أدخل بريداً إلكترونياً صحيحاً.");
    if (email.endsWith("@phone.tabeeb.app")) {
      return setMsg("استعادة كلمة المرور لحسابات الهاتف غير متاحة تلقائياً حالياً (لا يوجد رقم حقيقي يصله رابط). تواصل مع الدعم لإعادة تعيينها يدوياً.");
    }
    btn.disabled = true;
    setMsg("");
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: location.origin + location.pathname,
    });
    btn.disabled = false;
    if (error) return setMsg(arError(error));
    // لا نكشف هل هذا البريد مسجّل لدينا أم لا (حماية للخصوصية): نعرض نفس الرسالة دائماً
    setMsg("إذا كان هذا البريد مسجلاً لدينا، فستصلك رسالة بها رابط استعادة خلال دقائق. تحقق من مجلد الرسائل غير المرغوبة أيضاً.", true);
  });
}

function viewResetPassword() {
  app.innerHTML = `
  <main class="auth">
    ${AUTH_BRAND}
    <form id="rf" class="card" novalidate>
      <h1>تعيين كلمة مرور جديدة</h1>
      <label>كلمة المرور الجديدة
        <input name="pw" type="password" dir="ltr" minlength="8" autocomplete="new-password" required></label>
      <label>تأكيد كلمة المرور
        <input name="pw2" type="password" dir="ltr" minlength="8" autocomplete="new-password" required></label>
      <p id="rmsg" class="msg" role="alert"></p>
      <button class="btn" id="rgo" type="submit">حفظ والمتابعة</button>
    </form>
  </main>`;

  const f = document.getElementById("rf");
  const msgEl = document.getElementById("rmsg");
  const btn = document.getElementById("rgo");
  const setMsg = (t) => (msgEl.textContent = t);

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    if ((v.pw || "").length < 8) return setMsg("كلمة المرور 8 أحرف على الأقل.");
    if (v.pw !== v.pw2) return setMsg("كلمتا المرور غير متطابقتين.");
    btn.disabled = true;
    setMsg("");
    const { error } = await sb.auth.updateUser({ password: v.pw });
    btn.disabled = false;
    if (error) return setMsg(arError(error));
    recoveryMode = false;
    history.replaceState(null, "", location.pathname + location.search);
    location.hash = "#/app";
  });
}

const FTYPE_LABEL = { hospital: "مستشفى", clinic: "عيادة", dispensary: "مستوصف" };
let regKind = "patient"; // patient | facility — يبقى محفوظاً أثناء التبديل بين التبويبين فقط

function viewAuth(mode) {
  if (mode === "forgot") return viewForgot();
  if (mode === "register") return viewRegister();
  const msg = flash;
  flash = "";
  app.innerHTML = `
  <main class="auth">
    ${AUTH_BRAND}
    <form id="f" class="card" novalidate>
      <h1>تسجيل الدخول</h1>
      <p class="auth-sub">أهلاً بعودتك 👋 سجّل دخولك لمتابعة مواعيدك.</p>
      <label>رقم الهاتف أو البريد الإلكتروني
        <input name="id" dir="ltr" inputmode="email" autocomplete="username" required></label>
      <label>كلمة المرور
        <input name="pw" type="password" dir="ltr" minlength="8" autocomplete="current-password" required></label>
      <p id="msg" class="msg" role="alert">${esc(msg)}</p>
      <button class="btn" id="go" type="submit">دخول</button>
      <a class="switch" href="#/forgot">نسيت كلمة المرور؟</a>
      <a class="switch" href="#/register">حساب جديد؟ أنشئه الآن</a>
      <a class="switch" href="#/">تصفح الدليل دون حساب</a>
    </form>
  </main>`;

  const f = document.getElementById("f");
  const msgEl = document.getElementById("msg");
  const btn = document.getElementById("go");
  const setMsg = (t, ok = false) => {
    msgEl.textContent = t;
    msgEl.className = "msg" + (ok ? " ok" : "");
  };

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const email = identifierToEmail(v.id || "");
    if (!email) return setMsg("أدخل رقم هاتف صحيحاً أو بريداً إلكترونياً صحيحاً.");
    if ((v.pw || "").length < 8) return setMsg("كلمة المرور 8 أحرف على الأقل.");
    btn.disabled = true;
    btn.classList.add("loading");
    btn.setAttribute("aria-busy", "true");
    setMsg("");
    const { error } = await sb.auth.signInWithPassword({ email, password: v.pw });
    btn.disabled = false;
    btn.classList.remove("loading");
    btn.removeAttribute("aria-busy");
    if (error) setMsg(arError(error));
  });
}

function viewRegister() {
  const msg = flash;
  flash = "";
  const facility = regKind === "facility";
  app.innerHTML = `
  <main class="auth">
    ${AUTH_BRAND}
    <div class="tabs" id="rk">
      <button type="button" class="tab ${!facility ? "on" : ""}" data-k="patient">مريض</button>
      <button type="button" class="tab ${facility ? "on" : ""}" data-k="facility">منشأة طبية</button>
    </div>
    <form id="f" class="card" novalidate>
      <h1>${facility ? "طلب تسجيل منشأة" : "إنشاء حساب مريض"}</h1>
      ${facility ? `
        <label>اسم المنشأة<input name="fname" required></label>
        <label>نوع المنشأة<select name="ftype">
          <option value="hospital">مستشفى</option><option value="clinic">عيادة</option><option value="dispensary">مستوصف</option>
        </select></label>
        <label>اسمك الكامل (المسؤول عن الطلب)<input name="name" autocomplete="name" required></label>
        <label>البريد الإلكتروني (إلزامي للمنشآت)
          <input name="id" type="email" dir="ltr" autocomplete="username" required></label>
        <label>رقم تواصل المنشأة (اختياري)<input name="phone" dir="ltr" inputmode="tel"></label>`
        : `
        <label>الاسم الكامل<input name="name" autocomplete="name" required></label>
        <label>رقم الهاتف أو البريد الإلكتروني
          <input name="id" dir="ltr" inputmode="email" autocomplete="username" required></label>
        <label>رقم الهاتف (اختياري عند التسجيل بالبريد)
          <input name="phone" dir="ltr" inputmode="tel" autocomplete="tel"></label>`}
      <label>كلمة المرور
        <input name="pw" type="password" dir="ltr" minlength="8" autocomplete="new-password" required></label>
      <p id="msg" class="msg" role="alert">${esc(msg)}</p>
      <button class="btn" id="go" type="submit">${facility ? "إرسال طلب التسجيل" : "إنشاء الحساب"}</button>
      <a class="switch" href="#/login">لدي حساب، تسجيل الدخول</a>
      <a class="switch" href="#/">تصفح الدليل دون حساب</a>
    </form>
  </main>`;

  app.querySelectorAll("#rk .tab").forEach((b) =>
    b.addEventListener("click", () => {
      regKind = b.dataset.k;
      viewRegister();
    })
  );

  const f = document.getElementById("f");
  const msgEl = document.getElementById("msg");
  const btn = document.getElementById("go");
  const setMsg = (t, ok = false) => {
    msgEl.textContent = t;
    msgEl.className = "msg" + (ok ? " ok" : "");
  };

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const name = (v.name || "").trim();
    if (name.length < 2) return setMsg("اكتب اسمك الكامل.");
    if ((v.pw || "").length < 8) return setMsg("كلمة المرور 8 أحرف على الأقل.");

    let email, phone;
    if (facility) {
      const raw = (v.id || "").trim();
      if (!isEmail(raw)) return setMsg("أدخل بريداً إلكترونياً صحيحاً (إلزامي لتسجيل منشأة طبية).");
      if (raw.toLowerCase().endsWith("@phone.tabeeb.app")) return setMsg("هذا النطاق محجوز للنظام، استخدم بريدك الإلكتروني الحقيقي.");
      if ((v.fname || "").trim().length < 2) return setMsg("اكتب اسم المنشأة.");
      email = raw.toLowerCase();
      phone = v.phone ? normalizePhone(v.phone) : null;
    } else {
      email = identifierToEmail(v.id || "");
      if (!email) return setMsg("أدخل رقم هاتف صحيحاً أو بريداً إلكترونياً صحيحاً.");
      if (v.id.includes("@") && email.endsWith("@phone.tabeeb.app")) return setMsg("هذا النطاق محجوز للنظام، استخدم بريدك الإلكتروني الحقيقي.");
      phone = v.id.includes("@") ? (v.phone ? normalizePhone(v.phone) : null) : normalizePhone(v.id);
    }

    btn.disabled = true;
    setMsg("");
    try {
      const { data, error } = await sb.auth.signUp({
        email,
        password: v.pw,
        options: { data: { full_name: name, phone: phone || null } },
      });
      if (error) throw error;

      if (facility) {
        if (!data.session) {
          setMsg("تم إنشاء الحساب. سجّل الدخول به ثم أعد إرسال طلب تسجيل المنشأة من هنا.", true);
          return;
        }
        const { error: rerr } = await sb.rpc("request_hospital_registration", {
          p_name: v.fname.trim(),
          p_facility_type: v.ftype,
          p_phone: phone || null,
        });
        if (rerr) throw rerr;
        pendingScreen = true;
        viewFacilityPending(v.fname.trim(), FTYPE_LABEL[v.ftype] || "");
        return;
      }
      if (!data.session) {
        setMsg("تم إنشاء الحساب. إن لم تدخل تلقائياً فسجّل الدخول (وتأكد من تعطيل تأكيد البريد في Supabase).", true);
      }
    } catch (err) {
      setMsg(err?.message?.includes("ALREADY_PENDING")
        ? "لديك طلب تسجيل منشأة قيد المراجعة مسبقاً."
        : arError(err));
    } finally {
      btn.disabled = false;
    }
  });
}

// شاشة تأكيد ثابتة بعد إرسال طلب المنشأة، لا يزيحها التوجيه التلقائي لحساب "مريض" المؤقت
function viewFacilityPending(name, typeLabel) {
  app.innerHTML = `
  <main class="auth">
    ${AUTH_BRAND}
    <div class="card">
      <h1 class="ih"><svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.7 2.7L16.4 9"/></svg>تم استلام طلبك</h1>
      <p>طلب تسجيل ${esc(typeLabel)} <b>${esc(name)}</b> قيد المراجعة الآن من إدارة المنصة.</p>
      <p class="mut">سيصلك إشعار فور اعتماده، وتتحول لوحتك تلقائياً إلى لوحة إدارة المنشأة.</p>
      <button class="btn" id="cont" type="button">متابعة إلى حسابي</button>
    </div>
  </main>`;
  app.querySelector("#cont").addEventListener("click", () => {
    pendingScreen = false;
    location.hash = "#/app";
  });
}

function viewPanel(p) {
  setTitle("حسابي");
  const next = (NEXT[p.role] || []).map((t) => `<li>${esc(t)}</li>`).join("");
  app.innerHTML = `
  <header class="top">
    <div><span class="brand">طبيب | TABEEB</span>
      <small>${esc(p.full_name || "مستخدم")} · ${esc(ROLE_LABEL[p.role])}</small></div>
    <nav><a class="navlink" href="#/">الدليل</a> <button class="ghost" id="out" type="button">خروج</button></nav>
  </header>
  <main class="wrap">
    <section class="card">
      <h2>حسابي <span class="pill">${esc(ROLE_LABEL[p.role])}</span></h2>
      <form id="pf" novalidate>
        <label>الاسم<input name="name" value="${esc(p.full_name)}" autocomplete="name" required></label>
        <label>الهاتف<input name="phone" value="${esc(p.phone)}" dir="ltr" inputmode="tel" autocomplete="tel"></label>
        <p id="pmsg" class="msg" role="alert"></p>
        <button class="btn" id="save" type="submit">حفظ</button>
      </form>
    </section>
    <section class="card">
      <h2>قريباً</h2>
      <ul class="next">${next}</ul>
    </section>
  </main>`;

  document.getElementById("out").addEventListener("click", async () => {
    await signOutLocal();
    location.hash = "#/login";
  });

  const pf = document.getElementById("pf");
  const pmsg = document.getElementById("pmsg");
  const save = document.getElementById("save");
  pf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(pf));
    const name = (v.name || "").trim();
    if (name.length < 2) {
      pmsg.className = "msg";
      return (pmsg.textContent = "اكتب اسماً صحيحاً.");
    }
    save.disabled = true;
    const phone = v.phone ? normalizePhone(v.phone) : null;
    const { error } = await sb.from("profiles").update({ full_name: name, phone }).eq("id", p.id);
    save.disabled = false;
    pmsg.className = error ? "msg" : "msg ok";
    pmsg.textContent = error ? "تعذر الحفظ. حاول مرة أخرى." : "تم الحفظ.";
    if (!error) {
      // إن أضاف المستخدم رقم جواله، نربط أي حجوزات سابقة مسجلة بالاسم والجوال
      sb.rpc("claim_guest_appointments").catch(() => {});
    }
  });
}

// ---------- الملف الشخصي والتوجيه ----------
let profileErr = "";

// خروج محلي مضمون: يزيل الجلسة من هذا الجهاز ويُطلق SIGNED_OUT (فتُنظّف البيانات المحلية) ثم يحاول إبلاغ الخادم.
// ضروري لزر الخروج أثناء انقطاع الإنترنت (الخروج العام في المكتبة لا يزيل الجلسة إن فشل طلبه الشبكي).
async function signOutLocal() {
  try {
    await sb.auth.signOut({ scope: "local" });
  } catch {
    try { await sb.auth.signOut(); } catch {}
  }
}

// تمييز فشل الشبكة عن رد الخادم: فشل الشبكة لا يُطرد المستخدم ولا يُعتد به دليلاً على صلاحية الحساب.
function isNetworkFailure(e) {
  if (!e) return false;
  try { if (navigator.onLine === false) return true; } catch {}
  const m = `${e.name || ""} ${e.message || e || ""}`.toLowerCase();
  return /failed to fetch|fetcherror|fetch failed|networkerror|network error|load failed|err_internet_disconnected|err_network|authretryablefetch|timed out|timeout|econnrefused|enotfound/.test(m);
}

// نسخة الملف الشخصي المحلية: للعرض فقط، مقيدة بالحقول الضرورية، ولا تُستخدم لأي قرار صلاحية (RLS والخادم هما المرجع).
function cleanProfile(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" ? raw.id : "";
  const role = typeof raw.role === "string" ? raw.role : "";
  if (!id || !ROLE_LABEL[role]) return null;
  return {
    id,
    full_name: typeof raw.full_name === "string" ? raw.full_name.slice(0, 200) : "",
    phone: typeof raw.phone === "string" ? raw.phone.slice(0, 60) : null,
    role,
    is_active: raw.is_active === true,
  };
}

async function loadProfile(uid) {
  profileErr = "";
  let lastErr = null;
  let offlineNow = false;
  try { offlineNow = navigator.onLine === false; } catch {}
  // عند العلم بانقطاع الاتصال لا ننتظر محاولات الشبكة (قد تستغرق ثواني)؛ ننتقل مباشرة للنسخة المحلية للعرض.
  for (let i = 0; !offlineNow && i < 3; i++) {
    let data = null, error = null;
    try {
      // نعطّل إعادة المحاولات الداخلية لمكتبة Supabase (1+2+4 ثوانٍ) ونتحكم بمهلة قصيرة هنا
      let q = sb
        .from("profiles")
        .select("id, full_name, phone, role, is_active")
        .eq("id", uid)
        .maybeSingle();
      if (typeof q.retry === "function") q = q.retry(false);
      const r = await q;
      data = r?.data ?? null;
      error = r?.error ?? null;
    } catch (e) {
      error = e;
    }
    if (!error) {
      // رد خادم صريح: لا يوجد صف أو حساب معطّل → مسار الخروج الحالي (وليس استخدام النسخة المحلية)
      if (data == null) return { status: "missing" };
      const p = cleanProfile(data);
      if (!p || p.id !== uid) return { status: "error", error: new Error("BAD_PROFILE") };
      if (!p.is_active) return { status: "inactive", profile: p };
      // لا نحفظ إلا بعد نجاح الشبكة ومعرفة أن الحساب نشط لحظتها؛ المفتاح مربوط بـ uid
      try { await cacheSet("profile:" + uid, p); } catch {}
      return { status: "ok", profile: p };
    }
    lastErr = error;
    profileErr = ` (رمز: ${error.status || error.code || "?"} - ${String(error.message || "").slice(0, 80)})`;
    console.error("profile load error:", error);
    if (!isNetworkFailure(error)) return { status: "error", error };
    let online = true;
    try { online = navigator.onLine !== false; } catch {}
    if (!online) break;
    if (i < 2) await new Promise((r) => setTimeout(r, 400));
  }
  // فشل شبكة فقط (أو الجهاز غير متصل): نستخدم نسخة محلية لنفس uid (إن وُجدت) للعرض دون أي قرار صلاحية
  let cached = null;
  try {
    const row = await cacheGet("profile:" + uid); // يعيد الصف المحفوظ { key, value, savedAt } (نفس عقد cacheGet في idb.js)
    cached = cleanProfile(row?.value);
  } catch {}
  if (cached && cached.id === uid && cached.is_active) return { status: "cached", profile: cached, error: lastErr };
  return { status: "offline", error: lastErr };
}

async function readSession() {
  try {
    const r = await sb.auth.getSession();
    return { session: r?.data?.session || null, error: r?.error || null };
  } catch (e) {
    return { session: null, error: e };
  }
}

function viewModuleProblem() {
  setTitle("تعذر فتح اللوحة");
  app.innerHTML = `<main class="wrap"><div class="card empty">
    <h2>تعذر فتح اللوحة</h2>
    <p>لم يكتمل تحميل ملفات اللوحة. تحقق من الاتصال ثم أعد المحاولة.</p>
    <button class="btn" id="mretry" type="button">إعادة المحاولة</button></div></main>`;
  app.querySelector("#mretry")?.addEventListener("click", () => location.reload());
}

// حالة عدم اتصال/خطأ في تحميل الحساب: لا نطرد المستخدم ولا نعرض لوحة بلا ملف صالح.
function viewProfileProblem(kind) {
  setTitle("تعذر الاتصال");
  const offline = kind === "offline";
  const sessionIssue = kind === "session";
  const title = offline ? "لا يوجد اتصال بالإنترنت" : sessionIssue ? "تعذر التحقق من الجلسة" : "تعذر تحميل الحساب";
  const text = offline
    ? "لم نتمكن من جلب بيانات حسابك، ولا توجد نسخة محفوظة على هذا الجهاز. تحقق من الاتصال ثم أعد المحاولة. لم يتم تسجيل خروجك."
    : sessionIssue
      ? "تعذر التحقق من جلستك دون إنترنت. لم يتم تسجيل خروجك؛ أعد المحاولة عند عودة الاتصال."
      : "حدث خطأ مؤقت أثناء تحميل بيانات حسابك. لم يتم تسجيل خروجك. حاول مرة أخرى.";
  app.innerHTML = `<main class="wrap"><div class="card empty">
    <h2>${esc(title)}</h2><p>${esc(text)}</p>
    <div class="acts"><button class="btn" id="pretry" type="button">إعادة المحاولة</button>
    <button class="ghost" id="plogout" type="button">تسجيل الخروج</button></div></div></main>`;
  app.querySelector("#pretry")?.addEventListener("click", () => { route(); });
  app.querySelector("#plogout")?.addEventListener("click", async () => {
    await signOutLocal();
    if (location.hash !== "#/login") location.hash = "#/login";
    else route();
  });
}

let routeToken = 0;

async function openPanel(session, hash, stale) {
  const r = await loadProfile(session.user.id);
  if (stale()) return;
  if (r.status === "missing" || r.status === "inactive") {
    flash = "الحساب غير مفعّل أو غير موجود. تواصل مع الدعم." + profileErr;
    await signOutLocal();
    return;
  }
  if (r.status === "offline" || r.status === "error") {
    viewProfileProblem(r.status === "offline" ? "offline" : "error");
    return;
  }
  const p = r.profile;
  const mine = "app/" + ROLE_ROUTE[p.role];
  if (hash !== mine) {
    location.hash = "#/" + mine; // يعيد استدعاء route بعد hashchange
    return;
  }
  const logout = async () => {
    await signOutLocal();
    location.hash = "#/login";
  };
  if (p.role === "hospital_admin") return renderHospitalAdmin({ sb, app, stale, logout }, p);
  if (p.role === "super_admin") return renderOwnerPanel({ sb, app, stale, logout }, p);
  if (p.role === "receptionist") return renderReceptionPanel({ sb, app, stale, logout }, p);
  if (p.role === "patient") return renderPatient({ sb, app, stale, logout, normalizePhone }, p);
  viewPanel(p);
}

async function profileOrProblem(session, stale) {
  const r = await loadProfile(session.user.id);
  if (stale()) return null;
  if (r.status === "missing" || r.status === "inactive") {
    flash = "الحساب غير مفعّل أو غير موجود. تواصل مع الدعم." + profileErr;
    await signOutLocal();
    return null;
  }
  if (r.status === "offline" || r.status === "error") {
    viewProfileProblem(r.status === "offline" ? "offline" : "error");
    return null;
  }
  return r.profile;
}

async function route() {
  const t = ++routeToken;
  const stale = () => t !== routeToken;
  const hash = location.hash.replace(/^#\/?/, "");
  const { session, error: sessionErr } = await readSession();
  if (stale()) return;

  if (recoveryMode) return; // رابط استعادة قيد المعالجة؛ لا نشغّل التوجيه العادي حتى يُنهي المستخدم تعيين كلمته

  const [seg, arg] = hash.split("/");
  const ctx = { sb, app, session, stale };
  // فشل شبكي أثناء التحقق من الجلسة (مثلاً توكن منتهٍ بلا إنترنت): لا نعتبره خروجاً ولا نعيد لشاشة الدخول
  const sessionNetworkIssue = !session && sessionErr && isNetworkFailure(sessionErr);

  if (seg === "login" || seg === "register" || seg === "forgot" || seg === "app") {
    if (!session || seg === "forgot") {
      if (seg === "app") {
        if (sessionNetworkIssue) return viewProfileProblem("session");
        location.hash = "#/login";
        return;
      }
      return viewAuth(seg);
    }
    if (afterLogin && seg !== "app") {
      const target = afterLogin;
      afterLogin = "";
      location.hash = "#/" + target;
      return;
    }
    return openPanel(session, hash, stale);
  }
  if (seg === "book" && arg) {
    if (!session) {
      if (sessionNetworkIssue) return viewProfileProblem("session");
      afterLogin = hash;
      location.hash = "#/login";
      return;
    }
    const p = await profileOrProblem(session, stale);
    if (!p) return;
    return renderBook({ sb, app, stale, profile: p }, arg, hash.split("/")[2]);
  }
  if (seg === "display" && arg) return renderDisplay(ctx, decodeURIComponent(arg));
  if (seg === "hospitals" && arg) return renderHospital(ctx, decodeURIComponent(arg));
  if (seg === "doctors" && arg) return renderDoctor(ctx, arg);
  if (seg === "search") return renderSearch(ctx);
  if (seg === "support") return renderSupport(ctx);
  if (!hash) return renderHome(ctx);
  return renderNotFound(ctx);
}

// عند أي خروج من الحساب (زر خروج، انتهاء الجلسة، تعطيل الحساب): نمسح البيانات المحلية
// ونلغي اشتراك إشعارات هذا المتصفح حتى لا يستلم مستخدم آخر على نفس الجهاز إشعارات الحساب السابق.
async function cleanupLocalState() {
  try { await cacheClear(); } catch {}
  try { await queueClear(); } catch {}
  try {
    if ("serviceWorker" in navigator && "PushManager" in window && Notification.permission === "granted") {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    }
  } catch {}
}

window.addEventListener("hashchange", route);
sb.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") {
    recoveryMode = true;
    viewResetPassword();
    return;
  }
  if (event === "SIGNED_OUT") cleanupLocalState();
  if (event === "SIGNED_IN") {
    // ربط حجوزات «الزائر» التي سجّلها الاستقبال بالاسم والجوال بحساب المريض عند أول دخول
    sb.rpc("claim_guest_appointments")
      .then(({ data }) => data && toastGlobal(`تم ربط ${data} حجز بحسابك`))
      .catch(() => {});
  }
  if (event === "SIGNED_IN" || event === "SIGNED_OUT") route();
});
route();

// ===================== المرحلة 10: PWA والعمل دون إنترنت =====================
const swInitialController = "serviceWorker" in navigator ? navigator.serviceWorker.controller : null;
if ("serviceWorker" in navigator) {
  // التسجيل لا يجب أن ينتظر حدث load: التطبيق يُحمَّل كوحدة ديناميكية وقد يكون load اكتمل قبل تنفيذه،
  // خصوصاً على الشبكات البطيئة — وهذا ما كان يمنع تفعيل الـ SW في أول زيارة.
  const UPDATE_TIMEOUT_MS = 8000;
  const initSW = async () => {
    let reg = null;
    let pendingWorker = null; // العامل الذي وافق المستخدم على تفعيله في هذا التبويب
    let pendingTimer = null;
    let reloading = false;
    const watched = new WeakSet();

    const clearPending = () => {
      pendingWorker = null;
      if (pendingTimer) { clearTimeout(pendingTimer); pendingTimer = null; }
    };
    const failUpdate = (msg) => {
      clearPending();
      const bar = document.getElementById("swupd");
      if (!bar) return;
      const span = bar.querySelector("span");
      const btn = bar.querySelector("button");
      if (span) span.textContent = msg || "تعذر إكمال التحديث. حاول مرة أخرى.";
      if (btn) { btn.disabled = false; btn.textContent = "إعادة المحاولة"; }
    };
    // إعادة التحميل تحدث فقط بعد تحقق فعلي: العامل المتوقع مفعّل (activated) وهو المتحكم الحالي للصفحة.
    // لا مهلة تعيد التحميل تلقائياً؛ انتهاء المهلة يعرض خطأ مع إعادة المحاولة فقط.
    const reloadIfTransferred = (w) => {
      if (reloading || !w) return;
      if (w.state !== "activated") return;
      if (reg?.active !== w) return;
      // تغيّر المتحكم فعلاً عن المتحكم الذي بدأت به الصفحة (وليس مجرد انتهاء حالة العامل)
      const ctrl = navigator.serviceWorker.controller;
      if (!ctrl || ctrl === swInitialController) return;
      reloading = true;
      clearPending();
      location.reload();
    };
    const armTimeout = (w) => {
      if (pendingTimer) clearTimeout(pendingTimer);
      pendingTimer = setTimeout(() => {
        if (pendingWorker === w) failUpdate("تعذر إكمال التحديث خلال الوقت المتوقع. حاول مرة أخرى.");
      }, UPDATE_TIMEOUT_MS);
    };
    const watchWorker = (w) => {
      if (!w || watched.has(w)) return;
      watched.add(w);
      w.addEventListener("statechange", () => {
        if (pendingWorker !== w) return;
        if (w.state === "redundant") return failUpdate("تعذر إكمال التحديث. حاول مرة أخرى.");
        reloadIfTransferred(w);
      });
    };

    const showBar = (title) => {
      if (document.getElementById("swupd")) return;
      const d = document.createElement("div");
      d.id = "swupd";
      d.className = "update-bar";
      d.innerHTML = `<span></span><button class="btn sm" type="button">إعادة التحميل</button>`;
      const span = d.querySelector("span");
      const btn = d.querySelector("button");
      span.textContent = title;
      btn.addEventListener("click", () => {
        if (pendingWorker) return;
        if (!confirm("قد تفقد ما لم تحفظه. إعادة التحميل الآن؟")) return;
        const w = reg?.waiting;
        if (w) {
          pendingWorker = w;
          btn.disabled = true;
          span.textContent = "جارٍ تجهيز التحديث…";
          watchWorker(w);
          armTimeout(w);
          try {
            w.postMessage({ type: "SKIP_WAITING" });
          } catch {
            failUpdate("تعذر إكمال التحديث. حاول مرة أخرى.");
            return;
          }
          reloadIfTransferred(w);
          return;
        }
        const ctrl = navigator.serviceWorker.controller;
        if (ctrl && ctrl !== swInitialController && ctrl.state === "activated") {
          // تبويب آخر أكمل التفعيل والتحكم بهذه الصفحة بالفعل؛ الضغط هنا تأكيد صريح لإعادة التحميل
          reloading = true;
          clearPending();
          location.reload();
          return;
        }
        failUpdate("لا يوجد تحديث جاهز للتفعيل الآن. حاول مرة أخرى.");
      });
      document.body.classList.add("swupd-open");
      document.body.appendChild(d);
      // نقيس الارتفاع الفعلي (سطر أو سطران حسب عرض الشاشة) لضبط موضع toast بدقة
      document.body.style.setProperty("--swupd-h", d.offsetHeight + "px");
    };

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // لا نعيد التحميل إلا للتبويب الذي أكّد التحديث وبعد أن صار العامل المتوقع هو المتحكم فعلاً
      if (pendingWorker) reloadIfTransferred(pendingWorker);
    });

    try {
      reg = await navigator.serviceWorker.register("./sw.js");
      // بعد اكتمال التنقل الحالي إلى إصدار الصفحة هذا، نسمح للعامل النشط بتنظيف كاشات الإصدارات التي لم يعد لها عملاء.
      if (navigator.serviceWorker.controller) {
        try { navigator.serviceWorker.controller.postMessage({ type: "CLEANUP" }); } catch {}
      }
      if (reg.waiting) {
        // أول تثبيت حقيقي (لا يوجد عامل نشط سابق): نفعّله ليعمل التطبيق دون إنترنت دون انتظار إعادة تحميل المستخدم.
        // إن وُجد عامل نشط سابق (حتى لو كانت هذه الصفحة غير محكومة بعد) فهذا تحديث ينتظر موافقة المستخدم.
        if (!reg.active) reg.waiting.postMessage({ type: "SKIP_WAITING" });
        else showBar("تحديث جديد متاح");
      }
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          // أول تثبيت (لا يوجد عامل نشط سابق): تفعيل تلقائي بلا شريط؛ التحديثات اللاحقة تنتظر موافقة المستخدم
          if (nw.state === "installed") {
            if (!reg.active) {
              try { nw.postMessage({ type: "SKIP_WAITING" }); } catch {}
            } else {
              showBar("تحديث جديد متاح");
            }
          }
        });
      });
    } catch {}
  };
  if (document.readyState === "complete") initSW();
  else window.addEventListener("load", initSW, { once: true });
}

// شريط ثابت يُعلم المستخدم أن البيانات قد تكون قديمة أثناء انقطاع الإنترنت
const offlineBar = document.createElement("div");
offlineBar.className = "offlinebar";
offlineBar.textContent = "أنت غير متصل بالإنترنت. البيانات المعروضة قد تكون قديمة.";
document.body.appendChild(offlineBar);
function syncOnlineState() {
  offlineBar.style.display = navigator.onLine ? "none" : "block";
}
window.addEventListener("online", () => {
  syncOnlineState();
  flushQueue(sb).then((n) => n && toastGlobal(`تمت مزامنة ${n} عملية حضور كانت محفوظة محلياً`));
});
window.addEventListener("offline", syncOnlineState);
syncOnlineState();

function toastGlobal(text) {
  const d = document.createElement("div");
  d.className = "toast";
  d.setAttribute("role", "status");
  d.setAttribute("aria-live", "polite");
  d.textContent = text;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 3200);
}

// محاولة مزامنة أي عمليات حضور معلّقة من زيارة سابقة، فور فتح التطبيق (إن كان متصلاً)
if (navigator.onLine) flushQueue(sb).then((n) => n && toastGlobal(`تمت مزامنة ${n} عملية حضور كانت محفوظة محلياً`));

// ===================== تنبيهات أول زيارة: الإشعارات وتثبيت التطبيق =====================
// تظهر مرة واحدة لكل خيار، ويمكن إغلاقها بـ«لاحقاً» فتبقى مخفية.
const promptHidden = (k) => {
  try { return localStorage.getItem("tabeeb:prompt:" + k) === "1"; } catch { return true; }
};
const hidePrompt = (k) => {
  try { localStorage.setItem("tabeeb:prompt:" + k, "1"); } catch {}
  document.querySelector(`.prompt-card[data-kind="${k}"]`)?.remove();
  // إذا أُغلق التثبيت، نعطي فرصةً لتنبيه الإشعارات (واحد في كل مرة)
  if (k === "install") setTimeout(() => showNotifyPrompt(), 250);
};
const promptHost = () => {
  let h = document.getElementById("prompts");
  if (!h) { h = document.createElement("div"); h.id = "prompts"; document.body.appendChild(h); }
  return h;
};
let installEvt = null;

function showPrompt(kind, title, text, actionLabel, onAction) {
  if (promptHidden(kind) || document.querySelector(`.prompt-card[data-kind="${kind}"]`)) return;
  if (promptHost().querySelector(".prompt-card")) return; // واحد في كل مرة
  const el = document.createElement("div");
  el.className = "prompt-card";
  el.dataset.kind = kind;
  el.innerHTML = `<div class="grow"><strong></strong><p></p></div>
    <div class="prompt-acts"><button class="btn sm" type="button" data-go></button>
    <button class="ghost sm" type="button" data-later>لاحقاً</button></div>`;
  el.querySelector("strong").textContent = title;
  el.querySelector("p").textContent = text;
  el.querySelector("[data-go]").textContent = actionLabel;
  el.querySelector("[data-later]").addEventListener("click", () => hidePrompt(kind));
  el.querySelector("[data-go]").addEventListener("click", async () => {
    const btn = el.querySelector("[data-go]");
    btn.disabled = true;
    try { await onAction(); hidePrompt(kind); } catch { btn.disabled = false; }
    showInstallPrompt(); // بعد الإشعارات، ربما التثبيت
  });
  promptHost().appendChild(el);
}

function showInstallPrompt() {
  if (!installEvt) return;
  try { if (matchMedia("(display-mode: standalone)").matches) return; } catch {}
  showPrompt(
    "install",
    "ثبّت طبيب على جهازك",
    "افتحه بضغطة واحدة من الشاشة الرئيسية، ويبقى أسرع حتى مع اتصال ضعيف.",
    "تثبيت التطبيق",
    async () => {
      installEvt.prompt();
      const { outcome } = await installEvt.userChoice;
      installEvt = null;
      if (outcome !== "accepted") throw new Error("dismissed");
    }
  );
}

async function showNotifyPrompt() {
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if (Notification.permission !== "default" || promptHidden("notif")) return;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return;
  showPrompt(
    "notif",
    "لا تفوّتك مواعيدك",
    "فعّل الإشعارات لتصلك تنبيهات حجزك ودورك في الطابور حتى والتطبيق مغلق.",
    "تفعيل الإشعارات",
    () => enablePush(sb, session.user.id)
  );
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvt = e;
  showInstallPrompt();
});
setTimeout(showNotifyPrompt, 2500);

window.__TABEEB_TEST_VER = 82;
