// TABEEB | المرحلة 2: تسجيل الدخول والأدوار وحماية المسارات.
// الحماية الحقيقية في قاعدة البيانات (RLS). هذا الملف يتحكم في العرض فقط.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { renderHome, renderSearch, renderHospital, renderDoctor, renderSupport, renderNotFound } from "./public.js";
import { flushQueue, cacheClear, queueClear } from "./idb.js";
import { setTitle } from "./ui.js";
import { enablePush } from "./push.js";

// لوحات الأدوار تُحمَّل عند الحاجة فقط، فيصل زائر الدليل العام أسرع (أقل كود يُحمَّل عند أول فتح)
const lazy = (file, name) => (...args) => import(file).then((m) => m[name](...args));
const renderHospitalAdmin = lazy("./hospital.js", "renderHospitalAdmin");
const renderBook = lazy("./patient.js", "renderBook");
const renderPatient = lazy("./patient.js", "renderPatient");
const renderReceptionPanel = lazy("./reception.js", "renderReceptionPanel");
const renderDisplay = lazy("./reception.js", "renderDisplay");
const renderOwnerPanel = lazy("./owner.js", "renderOwnerPanel");

const app = document.getElementById("app");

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
if (!SUPABASE_URL.startsWith("https://") || SUPABASE_URL.includes("PUT_YOUR")) {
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
    <img class="hero" src="logo.webp" alt="TABEEB طبيب">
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
    <div><span class="brand">TABEEB | طبيب</span>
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
    await sb.auth.signOut();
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
async function loadProfile(uid) {
  for (let i = 0; i < 3; i++) {
    const { data, error } = await sb.from("profiles").select("id, full_name, phone, role, is_active").eq("id", uid).maybeSingle();
    if (error) { console.error("profile load error:", error); profileErr = ` (رمز: ${error.status || error.code || "?"} - ${String(error.message || "").slice(0, 80)})`; }
    if (data) return data;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

let routeToken = 0;

async function openPanel(session, hash, stale) {
  const p = await loadProfile(session.user.id);
  if (stale()) return;
  if (!p || !p.is_active) {
    flash = "الحساب غير مفعّل أو غير موجود. تواصل مع الدعم." + profileErr;
    await sb.auth.signOut();
    return;
  }
  const mine = "app/" + ROLE_ROUTE[p.role];
  if (hash !== mine) {
    location.hash = "#/" + mine; // يعيد استدعاء route بعد hashchange
    return;
  }
  if (p.role === "hospital_admin") {
    const logout = async () => {
      await sb.auth.signOut();
      location.hash = "#/login";
    };
    return renderHospitalAdmin({ sb, app, stale, logout }, p);
  }
  if (p.role === "super_admin") {
    const logout = async () => {
      await sb.auth.signOut();
      location.hash = "#/login";
    };
    return renderOwnerPanel({ sb, app, stale, logout }, p);
  }
  if (p.role === "receptionist") {
    const logout = async () => {
      await sb.auth.signOut();
      location.hash = "#/login";
    };
    return renderReceptionPanel({ sb, app, stale, logout }, p);
  }
  if (p.role === "patient") {
    const logout = async () => {
      await sb.auth.signOut();
      location.hash = "#/login";
    };
    return renderPatient({ sb, app, stale, logout, normalizePhone }, p);
  }
  viewPanel(p);
}

async function route() {
  const t = ++routeToken;
  const stale = () => t !== routeToken;
  const hash = location.hash.replace(/^#\/?/, "");
  const {
    data: { session },
  } = await sb.auth.getSession();
  if (stale()) return;

  if (recoveryMode) return; // رابط استعادة قيد المعالجة؛ لا نشغّل التوجيه العادي حتى يُنهي المستخدم تعيين كلمته

  const [seg, arg] = hash.split("/");
  const ctx = { sb, app, session, stale };

  if (seg === "login" || seg === "register" || seg === "forgot" || seg === "app") {
    if (!session || seg === "forgot") {
      if (seg === "app") {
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
      afterLogin = hash;
      location.hash = "#/login";
      return;
    }
    const p = await loadProfile(session.user.id);
    if (stale()) return;
    if (!p || !p.is_active) {
      flash = "الحساب غير مفعّل أو غير موجود. تواصل مع الدعم." + profileErr;
      await sb.auth.signOut();
      return;
    }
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
if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    let asked = false;
    let reloaded = false;
    const reload = () => { if (!reloaded) { reloaded = true; location.reload(); } };

    const showBar = (reg, title) => {
      if (document.getElementById("swupd")) return;
      const d = document.createElement("div");
      d.id = "swupd";
      d.className = "update-bar";
      d.innerHTML = `<span></span><button class="btn sm" type="button">إعادة التحميل</button>`;
      d.querySelector("span").textContent = title;
      const close = () => {
        d.remove();
        document.body.classList.remove("swupd-open");
        document.body.style.removeProperty("--swupd-h");
      };
      d.querySelector("button").addEventListener("click", () => {
        if (!confirm("قد تفقد ما لم تحفظه. إعادة التحميل الآن؟")) return;
        const w = reg?.waiting;
        if (!w) return reload();
        asked = true;
        // بلا clients.claim لا تصل controllerchange لهذا التبويب: ننتظر تفعيل النسخة ثم نعيد التحميل
        w.addEventListener("statechange", () => { if (w.state === "activated") reload(); });
        w.postMessage({ type: "SKIP_WAITING" });
        close();
        setTimeout(reload, 4000); // احتياط إن لم تُطلق حالة التفعيل
      });
      document.body.classList.add("swupd-open");
      document.body.appendChild(d);
      // نقيس الارتفاع الفعلي (سطر أو سطران حسب عرض الشاشة) لضبط موضع toast بدقة
      document.body.style.setProperty("--swupd-h", d.offsetHeight + "px");
    };

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // احتياط فقط: بعد إزالة claim نادراً ما يحدث، ولا نعيد تحميل إلا التبويب الذي أكّد
      if (asked) reload();
    });

    try {
      const reg = await navigator.serviceWorker.register("./sw.js");
      if (reg.waiting) showBar(reg, "تحديث جديد متاح");
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw?.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) showBar(reg, "تحديث جديد متاح");
        });
      });
    } catch {}
  });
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
