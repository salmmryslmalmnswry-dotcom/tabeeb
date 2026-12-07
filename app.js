// TABEEB | المرحلة 2: تسجيل الدخول والأدوار وحماية المسارات.
// الحماية الحقيقية في قاعدة البيانات (RLS). هذا الملف يتحكم في العرض فقط.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { renderHome, renderSearch, renderHospital, renderDoctor } from "./public.js";
import { renderHospitalAdmin } from "./hospital.js";
import { renderBook, renderPatient } from "./patient.js";
import { renderReceptionPanel, renderDisplay } from "./reception.js";
import { renderOwnerPanel } from "./owner.js";
import { flushQueue } from "./idb.js";

const app = document.getElementById("app");


const ROLE_LABEL = {
  patient: "مريض",
  super_admin: "مالك المنصة",
  hospital_admin: "مدير مستشفى",
  doctor: "طبيب",
  receptionist: "موظف استقبال",
};
const NEXT = {
  patient: [
    "البحث عن الأطباء والمستشفيات",
    "حجز المواعيد",
    "رمز QR ومتابعة الدور"
  ],
  hospital_admin: [
    "إدارة الأطباء والتخصصات والنوبات",
    "الحجوزات والطوابير",
    "الإعلانات والتقارير"
  ],
  receptionist: [
    "مسح QR وتسجيل الحضور"
  ],
  super_admin: [
    "إدارة المستشفيات والاشتراكات",
    "الإعلانات والتقييمات"
  ]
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
  return "حدث خطأ غير متوقع. حاول مرة أخرى.";
}

let flash = "";
let afterLogin = ""; // وجهة تُفتح بعد تسجيل الدخول (مثل صفحة الحجز)
let recoveryMode = false; // true أثناء معالجة رابط استعادة كلمة المرور القادم من البريد

// ---------- الواجهات ----------
function viewForgot() {
  app.innerHTML = `
  <main class="auth">
    <img class="hero" src="logo.jpg" alt="TABEEB طبيب">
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
    <img class="hero" src="logo.jpg" alt="TABEEB طبيب">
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

function viewAuth(mode) {
  if (mode === "forgot") return viewForgot();
  const reg = mode === "register";
  const msg = flash;
  flash = "";
  app.innerHTML = `
  <main class="auth">
    <img class="hero" src="logo.jpg" alt="TABEEB طبيب">
    <form id="f" class="card" novalidate>
      <h1>${reg ? "إنشاء حساب مريض" : "تسجيل الدخول"}</h1>
      ${reg ? `<label>الاسم الكامل<input name="name" autocomplete="name" required></label>` : ""}
      <label>رقم الهاتف أو البريد الإلكتروني
        <input name="id" dir="ltr" inputmode="email" autocomplete="username" required></label>
      ${reg ? `<label>رقم الهاتف (اختياري عند التسجيل بالبريد)
        <input name="phone" dir="ltr" inputmode="tel" autocomplete="tel"></label>` : ""}
      <label>كلمة المرور
        <input name="pw" type="password" dir="ltr" minlength="8"
               autocomplete="${reg ? "new-password" : "current-password"}" required></label>
      <p id="msg" class="msg" role="alert">${esc(msg)}</p>
      <button class="btn" id="go" type="submit">${reg ? "إنشاء الحساب" : "دخول"}</button>
      ${!reg ? `<a class="switch" href="#/forgot">نسيت كلمة المرور؟</a>` : ""}
      <a class="switch" href="#/${reg ? "login" : "register"}">${reg ? "لدي حساب، تسجيل الدخول" : "مريض جديد؟ أنشئ حساباً"}</a>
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
    if (reg && (v.name || "").trim().length < 2) return setMsg("اكتب اسمك الكامل.");

    btn.disabled = true;
    setMsg("");
    try {
      if (reg) {
        const phone = v.id.includes("@") ? normalizePhone(v.phone) : normalizePhone(v.id);
        const { data, error } = await sb.auth.signUp({
          email,
          password: v.pw,
          options: { data: { full_name: v.name.trim(), phone: phone || null } },
        });
        if (error) throw error;
        if (!data.session) {
          setMsg("تم إنشاء الحساب. إن لم تدخل تلقائياً فسجّل الدخول (وتأكد من تعطيل تأكيد البريد في Supabase).", true);
        }
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password: v.pw });
        if (error) throw error;
      }
    } catch (err) {
      setMsg(arError(err));
    } finally {
      btn.disabled = false;
    }
  });
}

function viewPanel(p) {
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
      <h2>الأقسام القادمة</h2>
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
  });
}

// ---------- الملف الشخصي والتوجيه ----------
async function loadProfile(uid) {
  for (let i = 0; i < 3; i++) {
    const { data } = await sb.from("profiles").select("id, full_name, phone, role, is_active").eq("id", uid).maybeSingle();
    if (data) return data;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}
async function loadStaffMemberships(uid) {
  return await sb
    .from("hospital_staff")
    .select("hospital_id, staff_role")
    .eq("user_id", uid)
    .eq("is_active", true)
    .in("staff_role", ["hospital_admin", "receptionist"]);
}
let routeToken = 0;


async function openPanel(session, hash, stale) {
  const p = await loadProfile(session.user.id);

  if (stale()) return;

  if (!p || !p.is_active) {
    flash = "الحساب غير مفعّل أو غير موجود. تواصل مع الدعم.";
    await sb.auth.signOut();
    return;
  }

  const logout = async () => {
    await sb.auth.signOut();
    location.hash = "#/login";
  };

  // مالك المنصة
  if (p.role === "super_admin") {
    if (hash !== "app/owner") {
      location.hash = "#/app/owner";
      return;
    }
    return renderOwnerPanel({ sb, app, stale, logout }, p);
  }

  // قراءة عضويات الموظفين
  const { data: memberships, error } =
    await loadStaffMemberships(p.id);

  if (stale()) return;

  if (error) {
    app.innerHTML = `
      <main class="wrap">
        <section class="card">
          <h2>تعذر التحقق من صلاحيات الحساب</h2>
          <p>تحقق من الإنترنت ثم أعد المحاولة.</p>
          <button class="btn" onclick="location.reload()">
            إعادة المحاولة
          </button>
        </section>
      </main>`;
    return;
  }

  const staff = memberships || [];
  const parts = hash.split("/");
  const selectedHospitalId = parts[2] || null;

  let membership = null;

  // إذا كان الحساب مرتبطاً بأكثر من منشأة
  if (staff.length > 1) {
    membership = staff.find(
      (s) => s.hospital_id === selectedHospitalId
    );

    // لم يتم اختيار منشأة أو الاختيار غير صالح
    if (!membership) {
      const ids = [...new Set(staff.map((s) => s.hospital_id))];

      const { data: hospitals, error: he } = await sb
        .from("hospitals")
        .select("id, name_ar")
        .in("id", ids);

      if (stale()) return;

      if (he || !hospitals) {
        app.innerHTML = `
          <main class="wrap">
            <section class="card">
              <p>تعذر تحميل قائمة المنشآت.</p>
              <button class="btn" onclick="location.reload()">
                إعادة المحاولة
              </button>
            </section>
          </main>`;
        return;
      }

      app.innerHTML = `
        <header class="top">
          <span class="brand">TABEEB | طبيب</span>
          <button class="ghost" id="out" type="button">خروج</button>
        </header>
        <main class="wrap">
          <section class="card">
            <h2>اختر المنشأة</h2>
            <p>حسابك مرتبط بأكثر من منشأة. اختر المنشأة التي تريد إدارتها.</p>
            <div class="list">
              ${hospitals.map((h) => {
                const m = staff.find((s) => s.hospital_id === h.id);
                const roleName = m?.staff_role === "hospital_admin"
                  ? "مدير المستشفى"
                  : "موظف استقبال";

                return `
                  <button class="card" type="button"
                    data-hospital="${esc(h.id)}"
                    data-role="${esc(m?.staff_role || "")}">
                    <strong>${esc(h.name_ar || "منشأة")}</strong>
                    <small class="mut">${roleName}</small>
                  </button>`;
              }).join("")}
            </div>
          </section>
        </main>`;

      app.querySelector("#out").addEventListener("click", logout);

      app.querySelectorAll("[data-hospital]").forEach((b) => {
        b.addEventListener("click", () => {
          const role = b.dataset.role;
          const id = b.dataset.hospital;
          location.hash = `#/app/${role === "hospital_admin" ? "hospital" : "reception"}/${id}`;
        });
      });

      return;
    }
  } else if (staff.length === 1) {
    membership = staff[0];
  }

  // تحديد الدور الفعلي
  let effectiveRole = "patient";
  let hospitalId = null;

  if (membership) {
    effectiveRole = membership.staff_role;
    hospitalId = membership.hospital_id;
  } else if (p.role === "hospital_admin") {
    // توافق مؤقت مع حسابات المديرين القديمة
    effectiveRole = "hospital_admin";
  }

  const routes = {
    patient: "app/patient",
    hospital_admin: "app/hospital",
    receptionist: "app/reception"
  };

  const mine = routes[effectiveRole] || routes.patient;

  // التحقق من المسار والمنشأة المختارة
  if (effectiveRole === "hospital_admin" || effectiveRole === "receptionist") {
    const expectedHash = hospitalId
      ? `${mine}/${hospitalId}`
      : mine;

    if (hash !== expectedHash) {
      location.hash = "#/" + expectedHash;
      return;
    }
  } else if (hash !== mine) {
    location.hash = "#/" + mine;
    return;
  }

  // فتح لوحة مدير المستشفى
  if (effectiveRole === "hospital_admin") {
    return renderHospitalAdmin(
      { sb, app, stale, logout, hospital_id: hospitalId },
      p
    );
  }

  // فتح لوحة الاستقبال
  if (effectiveRole === "receptionist") {
    return renderReceptionPanel(
      { sb, app, stale, logout, hospital_id: hospitalId },
      p
    );
  }

  // فتح حساب المريض
  return renderPatient(
    { sb, app, stale, logout, normalizePhone },
    p
  );
}

  const p = await loadProfile(session.user.id);

  if (stale()) return;

  if (!p || !p.is_active) {
    flash = "الحساب غير مفعّل أو غير موجود. تواصل مع الدعم.";
    await sb.auth.signOut();
    return;
  }

  const logout = async () => {
    await sb.auth.signOut();
    location.hash = "#/login";
  };

  // مالك المنصة
  if (p.role === "super_admin") {
    if (hash !== "app/owner") {
      location.hash = "#/app/owner";
      return;
    }
    return renderOwnerPanel({ sb, app, stale, logout }, p);
  }

  // قراءة عضويات الموظفين
  const { data: memberships, error } =
    await loadStaffMemberships(p.id);

  if (stale()) return;

  if (error) {
    app.innerHTML = `
      <main class="wrap">
        <section class="card">
          <h2>تعذر التحقق من صلاحيات الحساب</h2>
          <p>تحقق من الإنترنت ثم أعد المحاولة.</p>
          <button class="btn" onclick="location.reload()">
            إعادة المحاولة
          </button>
        </section>
      </main>`;
    return;
  }

  const staff = memberships || [];

  // منع اختيار منشأة عشوائية
  if (staff.length > 1) {
    app.innerHTML = `
      <main class="wrap">
        <section class="card">
          <h2>الحساب مرتبط بأكثر من منشأة</h2>
          <p>يجب اختيار المنشأة قبل فتح اللوحة.</p>
          <button class="btn" id="out" type="button">
            تسجيل الخروج
          </button>
        </section>
      </main>`;

    document.getElementById("out")
      .addEventListener("click", logout);
    return;
  }

  let effectiveRole = "patient";

  if (staff.length === 1) {
    effectiveRole = staff[0].staff_role;
  } else if (p.role === "hospital_admin") {
    // توافق مؤقت مع المديرين القدامى
    effectiveRole = "hospital_admin";
  }

  const routes = {
    patient: "app/patient",
    hospital_admin: "app/hospital",
    receptionist: "app/reception"
  };

  const mine = routes[effectiveRole] || routes.patient;

  if (hash !== mine) {
    location.hash = "#/" + mine;
    return;
  }

  if (effectiveRole === "hospital_admin") {
    return renderHospitalAdmin(
      { sb, app, stale, logout },
      p
    );
  }

  if (effectiveRole === "receptionist") {
    return renderReceptionPanel(
      { sb, app, stale, logout },
      p
    );
  }

  return renderPatient(
    { sb, app, stale, logout, normalizePhone },
    p
  );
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
      flash = "الحساب غير مفعّل أو غير موجود. تواصل مع الدعم.";
      await sb.auth.signOut();
      return;
    }
    return renderBook({ sb, app, stale, profile: p }, arg, hash.split("/")[2]);
  }
  if (seg === "display" && arg) return renderDisplay(ctx, decodeURIComponent(arg));
  if (seg === "hospitals" && arg) return renderHospital(ctx, decodeURIComponent(arg));
  if (seg === "doctors" && arg) return renderDoctor(ctx, arg);
  if (seg === "search") return renderSearch(ctx);
  return renderHome(ctx);
}

window.addEventListener("hashchange", route);
sb.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") {
    recoveryMode = true;
    viewResetPassword();
    return;
  }
  if (event === "SIGNED_IN" || event === "SIGNED_OUT") route();
});
route();

// ===================== المرحلة 10: PWA والعمل دون إنترنت =====================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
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
  d.textContent = text;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 3200);
}

// محاولة مزامنة أي عمليات حضور معلّقة من زيارة سابقة، فور فتح التطبيق (إن كان متصلاً)
if (navigator.onLine) flushQueue(sb).then((n) => n && toastGlobal(`تمت مزامنة ${n} عملية حضور كانت محفوظة محلياً`));
