// TABEEB | المرحلة 4: لوحة مدير المستشفى (الأطباء، النوبات، الإعدادات، الاشتراك).
// الصلاحيات الفعلية تُفرض في قاعدة البيانات (RLS + الدوال)؛ هذا الملف للعرض والتحكم فقط.
import { mountReception } from "./reception.js";
import { pickLocation, parseCoords } from "./map.js";
import { setTitle } from "./ui.js";
import { watchNotifications } from "./notify.js";
let stopNotesWatch = null;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isNetworkError = (e) => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const m = `${e?.name || ""} ${e?.message || e || ""}`;
  return /Failed to fetch|FetchError|NetworkError|network error|Load failed|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|timed out|timeout/i.test(m);
};
const hhmm = (t) => String(t || "").slice(0, 5);
const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const addDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const SHIFT = { morning: "صباحية", evening: "مسائية", night: "ليلية", custom: "مخصصة" };
const LIVE = { on_duty: "مناوب الآن", off_duty: "خارج الدوام", unavailable: "غير متاح" };
const HSTATUS = { pending: "قيد المراجعة", active: "نشطة", suspended: "موقوفة", rejected: "مرفوضة", archived: "مؤرشفة" };
const SUBSTATUS = { trial: "تجريبي", active: "نشط", expired: "منتهي", suspended: "معلّق", cancelled: "ملغى" };
const TABS = [
  ["home", "الرئيسية"],
  ["doctors", "الأطباء"],
  ["shifts", "النوبات"],
  ["appts", "الحجوزات"],
  ["ads", "الإعلانات"],
  ["reception", "الاستقبال"],
  ["staff", "الموظفون"],
  ["notes", "الإشعارات"],
  ["settings", "الإعدادات"],
  ["sub", "الاشتراك"],
];

function errMsg(e) {
  const m = String(e?.message || e || "");
  if (m.includes("PLAN_LIMIT_REACHED")) return "وصلت للحد الأقصى المسموح في باقتك. رقّ الباقة للإضافة.";
  if (m.includes("NO_ACTIVE_SUBSCRIPTION")) return "لا يوجد اشتراك ساري لمنشأتك.";
  if (m.includes("FORBIDDEN")) return "ليست لديك صلاحية لهذا الإجراء.";
  if (m.includes("INVALID_SUBSTITUTE")) return "الطبيب البديل غير صالح.";
  if (m.includes("INVALID_RANGE")) return "المدة غير صحيحة (الحد الأقصى 92 يوماً).";
  if (m.includes("ACCOUNT_NOT_FOUND")) return "لم يُعثر على حساب بهذا الرقم أو البريد. اطلب منه إنشاء حساب في التطبيق أولاً.";
  if (m.includes("ACCOUNT_ROLE_CONFLICT")) return "هذا الحساب له دور آخر ولا يمكن ربطه.";
  if (m.includes("INVALID_IMAGE_TYPE")) return "الصورة يجب أن تكون JPG أو PNG أو WebP.";
  if (m.includes("IMAGE_TOO_LARGE")) return "حجم الصورة كبير جداً، اختر صورة أصغر.";
  if (m.includes("RECEIPT_TYPE")) return "السند يجب أن يكون صورة JPG أو PNG أو WebP أو ملف PDF.";
  if (m.includes("RECEIPT_TOO_LARGE")) return "حجم السند يتجاوز 5 ميجابايت. اختر ملفاً أصغر.";
  if (m.includes("RECEIPT_REQUIRED")) return "ارفع صورة سند الدفع أولاً.";
  if (m.includes("REQUEST_PENDING")) return "لديك طلب اشتراك بانتظار مراجعة مالك المنصة. انتظر ردّه أو اسحب الطلب أولاً.";
  if (m.includes("REQUEST_NOT_PENDING")) return "هذا الطلب لم يعد بانتظار المراجعة.";
  if (m.includes("REQUEST_NOT_FOUND")) return "لم يُعثر على الطلب.";
  if (m.includes("PLAN_NOT_FOUND")) return "الباقة غير متاحة حالياً، اختر باقة أخرى.";
  if (m.includes("BANK_ACCOUNT_REQUIRED")) return "اختر الحساب البنكي الذي حوّلت إليه.";
  if (m.includes("BANK_ACCOUNT_NOT_FOUND")) return "الحساب البنكي المختار غير متاح. اختر حساباً آخر.";
  if (m.includes("ALREADY_LINKED")) return "هذا الحساب مرتبط بطبيب آخر في منشأتك.";
  if (m.includes("INVALID_STATUS")) return "لا يمكن تنفيذ هذا الإجراء على حالة الحجز الحالية.";
  if (m.includes("NO_ACTIVE_SUBSCRIPTION")) return "لا يوجد اشتراك ساري لمنشأتك.";
  if (m.includes("duplicate")) return "هذا السجل موجود مسبقاً.";
  if (m.includes("check constraint")) return "قيمة غير صالحة. راجع الحقول.";
  return "تعذر تنفيذ العملية. حاول مرة أخرى.";
}

const MAX_IMG_MB = 3;

// ---------- الحسابات البنكية: عرض موحّد للمستشفى ----------
const curLabel = (c) => c === "YER" ? "ريال يمني" : c === "SAR" ? "ريال سعودي" : c === "USD" ? "دولار أمريكي" : (c || "");
const bankCardHtml = (b) => `<div class="bankcard" style="margin-bottom:8px; padding:10px; background:#fff; border:1px solid var(--line); border-radius:8px;">
  <div style="font-weight:bold; color:var(--blue);">${esc(b.bank_name)} <span class="badge ok">${esc(curLabel(b.currency))}</span></div>
  <div style="font-size:13px; color:var(--mut);">صاحب الحساب: ${esc(b.account_name)}</div>
  <div style="font-size:13px; color:var(--mut);">رقم الحساب: <span dir="ltr" style="font-family:monospace;">${esc(b.account_number)}</span></div>
  ${b.iban ? `<div style="font-size:13px; color:var(--mut);">الآيبان: <span dir="ltr" style="font-family:monospace;">${esc(b.iban)}</span></div>` : ""}
  ${b.swift ? `<div style="font-size:13px; color:var(--mut);">سويفت: <span dir="ltr" style="font-family:monospace;">${esc(b.swift)}</span></div>` : ""}
  ${b.note ? `<div style="font-size:12px; color:#666;">${esc(b.note)}</div>` : ""}
  <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">
    <button class="ghost sm" type="button" data-copy="${esc(b.account_number)}" title="نسخ رقم الحساب">نسخ رقم الحساب</button>
    ${b.iban ? `<button class="ghost sm" type="button" data-copy="${esc(b.iban)}" title="نسخ الآيبان">نسخ الآيبان</button>` : ""}
  </div>
</div>`;
const bankSnapshotHtml = (r) => {
  if (!r) return "";
  const bits = [];
  if (r.payment_bank_name) bits.push(`البنك: ${esc(r.payment_bank_name)}`);
  if (r.payment_account_name) bits.push(`صاحب الحساب: ${esc(r.payment_account_name)}`);
  if (r.payment_account_number) bits.push(`رقم الحساب: <span dir="ltr">${esc(r.payment_account_number)}</span>`);
  if (r.payment_iban) bits.push(`الآيبان: <span dir="ltr">${esc(r.payment_iban)}</span>`);
  if (r.payment_currency) bits.push(`العملة: ${esc(curLabel(r.payment_currency))}`);
  return bits.join(" · ");
};
function wireBankCopy(box) {
  box.querySelectorAll("[data-copy]").forEach((b) =>
    b.addEventListener("click", async () => {
      const text = b.dataset.copy;
      const old = b.textContent;
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = "تم النسخ ✅";
        setTimeout(() => { b.textContent = old; }, 1200);
      } catch {
        toast("تعذر النسخ، انسخ الرقم يدوياً", false);
      }
    })
  );
}

async function compressImage(file, maxDim = 800, quality = 0.82) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b || file), "image/jpeg", quality));
  } catch {
    return file;
  }
}

async function uploadMedia(sb, path, file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("INVALID_IMAGE_TYPE");
  if (file.size > MAX_IMG_MB * 1024 * 1024 * 3) throw new Error("IMAGE_TOO_LARGE");
  const blob = await compressImage(file);
  const { error } = await sb.storage.from("hospital-media").upload(path, blob, {
    upsert: true, contentType: "image/jpeg", cacheControl: "3600",
  });
  if (error) throw error;
  const { data } = sb.storage.from("hospital-media").getPublicUrl(path);
  return data.publicUrl + "?v=" + Date.now();
}

function toast(text, ok = true) {
  const d = document.createElement("div");
  d.className = "toast" + (ok ? "" : " bad");
  d.setAttribute("role", "status");
  d.setAttribute("aria-live", "polite");
  d.textContent = text;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2800);
}

const readTab = (key, def, valid) => {
  try {
    const t = new URLSearchParams(location.search).get("tab") || sessionStorage.getItem(key);
    return valid.includes(t) ? t : def;
  } catch { return def; }
};
const saveTab = (key, t) => {
  try { sessionStorage.setItem(key, t); } catch {}
  try {
    const u = new URL(location.href);
    u.searchParams.set("tab", t);
    history.replaceState(null, "", u);
  } catch {}
};

export async function renderHospitalAdmin(ctx, profile) {
  const { sb, app, stale, logout } = ctx;
  app.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;

  // حالة تعذر مؤقت (شبكة/خادم): لا تُعرض كـ«غير مرتبط بمنشأة» ولا يُطرد المستخدم؛ إعادة محاولة + خروج
  const issue = (message) => {
    app.innerHTML = `<header class="top ptop"><div class="who"><span class="brand">طبيب | TABEEB</span></div>
      <nav><button class="ghost out-btn" id="out" type="button">خروج</button></nav></header>
      <main class="wrap"><div class="card empty"><p>${esc(message)}</p>
      <button class="btn" id="hretry" type="button">إعادة المحاولة</button></div></main>`;
    app.querySelector("#out")?.addEventListener("click", logout);
    app.querySelector("#hretry")?.addEventListener("click", () => { renderHospitalAdmin(ctx, profile); });
  };

  // دون إنترنت: حالة عدم الاتصال فوراً (بدل انتظار إعادة محاولات الشبكة) مع إعادة المحاولة والخروج
  if (navigator.onLine === false) {
    issue("لا يوجد اتصال بالإنترنت. تعذر تحميل بيانات المنشأة.");
    return;
  }

  const { data: st, error: stErr } = await sb
    .from("hospital_staff").select("hospital_id")
    .eq("user_id", profile.id).eq("staff_role", "hospital_admin").eq("is_active", true).limit(1);
  if (stale()) return;

  if (stErr) {
    issue(isNetworkError(stErr) ? "لا يوجد اتصال بالإنترنت. تعذر تحميل بيانات المنشأة." : "تعذر تحميل بيانات المنشأة. حاول مرة أخرى.");
    return;
  }

  if (!st || !st.length) {
    app.innerHTML = `<header class="top ptop"><div class="who"><span class="brand">طبيب | TABEEB</span></div>
      <nav><button class="ghost out-btn" id="out" type="button"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg> خروج</button></nav></header>
      <main class="wrap"><div class="card empty"><p>حسابك غير مرتبط بمنشأة بعد. تواصل مع مالك المنصة.</p></div></main>`;
    app.querySelector("#out").addEventListener("click", logout);
    return;
  }

  const { data: h0, error: he } = await sb.from("hospitals").select("id,slug,name_ar,description,address,phone,logo_url,cover_urls,lat,lng,working_hours,cancel_policy_hours,status").eq("id", st[0].hospital_id).single();
  if (stale()) return;
  if (he || !h0) {
    issue(isNetworkError(he) ? "لا يوجد اتصال بالإنترنت. تعذر تحميل بيانات المنشأة." : "تعذر تحميل بيانات المنشأة. حاول مرة أخرى.");
    return;
  }
  if (h0) setTitle(h0.name_ar);

  let h = h0;
  const TAB_KEY = "tabeeb:tab:hospital";
  let tab = readTab(TAB_KEY, "home", TABS.map(([k]) => k));
  let doctorId = null;
  let seq = 0;
  let notesUnread = 0;

  try {
    const { count: nu } = await sb.from("notifications").select("id", { count: "exact", head: true }).eq("is_read", false);
    notesUnread = nu || 0;
  } catch {}

  stopNotesWatch?.();
  stopNotesWatch = watchNotifications(sb, {
    isActive: () => !stale(),
    onNew: (rows) => {
      notesUnread += rows.length;
      const label = TABS.find(([k]) => k === "notes")?.[1] || "الإشعارات";
      const tb = app.querySelector('.tb[data-tab="notes"]');
      if (tb) tb.textContent = `${label}${notesUnread ? ` (${notesUnread})` : ""}`;
      if (tab === "notes") show();
    },
  });

  const count = async (q) => {
    const r = await q;
    if (r.error) throw r.error;
    return r.count || 0;
  };

  function draw() {
    const banner =
      h.status !== "active"
        ? `<div class="banner">حالة المنشأة: ${esc(HSTATUS[h.status] || h.status)}. لن تظهر للمرضى إلا بعد اعتمادها من مالك المنصة.</div>`
        : "";
    app.innerHTML = `
    <header class="top ptop">
      <div class="who"><span class="brand">${esc(h.name_ar)}</span><small class="who-name">مدير المنشأة · ${esc(profile.full_name)}</small></div>
      <nav><button class="ghost out-btn" id="out" type="button"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg> خروج</button></nav>
    </header>
    <div class="tabbar">${TABS.map(([k, l]) => `<button type="button" class="tb ${k === tab ? "on" : ""}" data-tab="${k}" aria-pressed="${k === tab}">${l}${k === "notes" && notesUnread ? ` (${notesUnread})` : ""}</button>`).join("")}</div>
    ${banner}
    <main class="wrap" id="tabc"></main>`;
    app.querySelector("#out").addEventListener("click", logout);
    app.querySelectorAll(".tb").forEach((b) =>
      b.addEventListener("click", () => {
        tab = b.dataset.tab;
        saveTab(TAB_KEY, tab);
        draw();
      })
    );
    show();
  }

  async function show() {
    const my = ++seq;
    const ok = () => my === seq && !stale();
    const box = app.querySelector("#tabc");
    box.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;
    try {
      await { home, doctors, shifts, appts, ads, reception, staff, notes, settings, sub }[tab](box, ok);
    } catch (e) {
      if (ok()) box.innerHTML = `<div class="card empty"><p>تعذر تحميل البيانات.</p></div>`;
    }
  }

  async function home(box, ok) {
    const today = iso(new Date());
    const c = (t, f) => count(f(sb.from(t).select("id", { count: "exact", head: true }).eq("hospital_id", h.id)));
    const [nDocs, nDuty, nShifts, nAppts] = await Promise.all([
      c("doctors", (q) => q.eq("is_active", true)),
      c("doctors", (q) => q.eq("is_active", true).eq("live_status", "on_duty")),
      c("doctor_shifts", (q) => q.eq("shift_date", today)),
      c("appointments", (q) => q.eq("appointment_date", today)),
    ]);
    if (!ok()) return;
    const stat = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
    box.innerHTML = `
      <div class="stats">${stat(nDocs, "الأطباء")}${stat(nDuty, "المناوبون الآن")}${stat(nShifts, "نوبات اليوم")}${stat(nAppts, "حجوزات اليوم")}</div>
      ${h.status === "active" ? `<p><a class="switch" href="#/hospitals/${esc(h.slug)}">معاينة صفحة المنشأة للمرضى</a></p>` : ""}
      <div class="card note"><p>الإعلانات والتقارير قيد التطوير وتُضاف في المراحل القادمة.</p></div>`;
  }

  async function doctors(box, ok) {
    const { data: docs, error } = await sb
      .from("doctors").select("*,specialties(name_ar)").eq("hospital_id", h.id).order("full_name");
    if (error) throw error;
    if (!ok()) return;

    box.innerHTML = `
      <button class="btn" id="add" type="button">+ إضافة طبيب</button>
      <div class="list" style="margin-top:12px">${
        docs.length
          ? docs.map((d) => `
        <div class="card">
          <strong>${esc(d.full_name)}</strong>
          <small class="mut">${esc(d.specialties?.name_ar || "")}</small>
          <div>${d.is_active ? "" : `<span class="badge off">موقوف</span> `}${d.booking_paused ? `<span class="badge warn">الحجز متوقف</span>` : ""}</div>
          <label>الحالة الفعلية الآن
            <select data-live="${esc(d.id)}">${Object.entries(LIVE).map(([k, l]) => `<option value="${k}" ${k === d.live_status ? "selected" : ""}>${l}</option>`).join("")}</select>
          </label>
          <button class="ghost sm" data-edit="${esc(d.id)}" type="button">تعديل</button>
        </div>`).join("")
          : `<div class="card empty"><p>لم تضف أطباء بعد.</p></div>`
      }</div>`;

    box.querySelector("#add").addEventListener("click", () => doctorForm(box, null));
    box.querySelectorAll("[data-edit]").forEach((b) =>
      b.addEventListener("click", () => doctorForm(box, docs.find((d) => d.id === b.dataset.edit)))
    );
    box.querySelectorAll("[data-live]").forEach((s) =>
      s.addEventListener("change", async () => {
        const { error: e } = await sb.rpc("set_doctor_live_status", { p_doctor_id: s.dataset.live, p_status: s.value });
        e ? toast(errMsg(e), false) : toast("تم تحديث الحالة");
      })
    );
  }

  async function doctorForm(box, d) {
    const { data: specs } = await sb.from("specialties").select("id,name_ar").eq("is_active", true).order("sort_order");
    const v = d || { consultation_minutes: 15, max_daily_patients: 30, is_active: true, booking_paused: false };
    box.innerHTML = `
    <form id="df" class="card" novalidate>
      <h2>${d ? "تعديل طبيب" : "إضافة طبيب"}</h2>
      ${d ? `<label>صورة الطبيب
        <div class="photorow">${d.photo_url ? `<img class="av" src="${esc(d.photo_url)}">` : `<div class="av">${esc((d.full_name || "؟").charAt(0))}</div>`}
        <input type="file" id="dphoto" class="filein" accept="image/jpeg,image/png,image/webp"><label for="dphoto" class="btn alt sm filebtn">اختر صورة…</label>
        ${d.photo_url ? `<button type="button" class="ghost sm danger-btn" id="dphoto-del">حذف الصورة</button>` : ""}</div>
        <span class="mut small-note">صورة واضحة للطبيب، بحجم أقل من 3 ميجابايت</span></label>`
        : `<p class="mut">يمكنك إضافة صورة الطبيب بعد حفظه، بالضغط على "تعديل".</p>`}
      <label>الاسم<input name="full_name" value="${esc(v.full_name)}" required></label>
      <label>التخصص<select name="specialty_id" required><option value="">اختر…</option>${(specs || []).map((s) => `<option value="${s.id}" ${s.id === v.specialty_id ? "selected" : ""}>${esc(s.name_ar)}</option>`).join("")}</select></label>
      <label>المؤهلات<input name="qualifications" value="${esc(v.qualifications)}"></label>
      <label>سنوات الخبرة<input name="years_experience" type="number" min="0" inputmode="numeric" value="${esc(v.years_experience)}"></label>
      <label>نبذة تعريفية<input name="bio" value="${esc(v.bio)}"></label>
      <label>مدة الكشف بالدقائق (5 إلى 240)<input name="consultation_minutes" type="number" min="5" max="240" inputmode="numeric" value="${esc(v.consultation_minutes)}" required></label>
      <label>الحد الأقصى للمرضى يومياً<input name="max_daily_patients" type="number" min="1" inputmode="numeric" value="${esc(v.max_daily_patients)}" required></label>
      <label class="chk"><input type="checkbox" name="is_active" ${v.is_active ? "checked" : ""}> الطبيب فعّال</label>
      <label class="chk"><input type="checkbox" name="booking_paused" ${v.booking_paused ? "checked" : ""}> إيقاف الحجز مؤقتاً</label>
      <p class="msg" id="dmsg" role="alert"></p>
      <button class="btn" id="dsave" type="submit">حفظ</button>
      <button class="ghost wide" id="dcancel" type="button">رجوع</button>
    </form>`;
    const f = box.querySelector("#df");
    const msg = box.querySelector("#dmsg");
    box.querySelector("#dcancel").addEventListener("click", show);
    box.querySelector("#dphoto")?.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.disabled = true;
      try {
        const url = await uploadMedia(sb, `${h.id}/doctors/${d.id}.jpg`, file);
        const { error: ue } = await sb.from("doctors").update({ photo_url: url }).eq("id", d.id);
        if (ue) throw ue;
        toast("تم تحديث الصورة");
        d.photo_url = url;
        doctorForm(box, d);
      } catch (er) {
        toast(errMsg(er), false);
        e.target.disabled = false;
      }
    });
    box.querySelector("#dphoto-del")?.addEventListener("click", async (e) => {
      if (!confirm("حذف صورة الطبيب؟")) return;
      e.currentTarget.disabled = true;
      try {
        const { error: ue } = await sb.from("doctors").update({ photo_url: null }).eq("id", d.id);
        if (ue) throw ue;
        try { await sb.storage.from("hospital-media").remove([`${h.id}/doctors/${d.id}.jpg`]); } catch {}
        d.photo_url = null;
        toast("تم حذف الصورة");
        doctorForm(box, d);
      } catch (er) {
        toast(errMsg(er), false);
        e.currentTarget.disabled = false;
      }
    });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(f));
      const name = (x.full_name || "").trim();
      const mins = Number(x.consultation_minutes);
      const maxd = Number(x.max_daily_patients);
      if (name.length < 2) return (msg.textContent = "اكتب اسم الطبيب.");
      if (!x.specialty_id) return (msg.textContent = "اختر التخصص.");
      if (!(mins >= 5 && mins <= 240)) return (msg.textContent = "مدة الكشف بين 5 و240 دقيقة.");
      if (!(maxd >= 1)) return (msg.textContent = "الحد اليومي يجب أن يكون 1 أو أكثر.");
      const row = {
        full_name: name,
        specialty_id: Number(x.specialty_id),
        qualifications: x.qualifications?.trim() || null,
        years_experience: x.years_experience === "" ? null : Number(x.years_experience),
        bio: x.bio?.trim() || null,
        consultation_minutes: mins,
        max_daily_patients: maxd,
        is_active: !!x.is_active,
        booking_paused: !!x.booking_paused,
      };
      const btn = box.querySelector("#dsave");
      btn.disabled = true;
      msg.textContent = "";
      const { error } = d
        ? await sb.from("doctors").update(row).eq("id", d.id)
        : await sb.from("doctors").insert({ ...row, hospital_id: h.id });
      btn.disabled = false;
      if (error) return (msg.textContent = errMsg(error));
      toast("تم الحفظ");
      show();
    });
  }

  async function shifts(box, ok) {
    const { data: docs, error } = await sb
      .from("doctors").select("id,full_name").eq("hospital_id", h.id).eq("is_active", true).order("full_name");
    if (error) throw error;
    if (!ok()) return;
    if (!docs.length) {
      box.innerHTML = `<div class="card empty"><p>أضف طبيباً أولاً من تبويب الأطباء.</p></div>`;
      return;
    }
    if (!docs.find((d) => d.id === doctorId)) doctorId = docs[0].id;

    box.innerHTML = `
      <label>الطبيب<select id="dsel">${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === doctorId ? "selected" : ""}>${esc(d.full_name)}</option>`).join("")}</select></label>
      <div id="sbody"></div>`;
    box.querySelector("#dsel").addEventListener("change", (e) => {
      doctorId = e.target.value;
      loadShiftParts(box.querySelector("#sbody"), docs, ok);
    });
    loadShiftParts(box.querySelector("#sbody"), docs, ok);
  }

  async function loadShiftParts(body, docs, ok) {
    body.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;
    const id = doctorId;
    const from = iso(new Date());
    const [a, b, c] = await Promise.all([
      sb.from("doctor_schedules").select("id,weekday,shift_type,start_time,end_time,max_patients").eq("doctor_id", id).order("weekday").order("start_time"),
      sb.from("doctor_shifts").select("id,shift_date,shift_type,start_time,end_time,booked_count,max_patients,is_absent,is_closed,substitute_doctor_id").eq("doctor_id", id).gte("shift_date", from).order("shift_date").order("start_time").limit(60),
      sb.from("doctor_leaves").select("id,start_date,end_date,reason").eq("doctor_id", id).gte("end_date", from).order("start_date"),
    ]);
    if (!ok() || id !== doctorId) return;
    if (a.error || b.error || c.error) {
      body.innerHTML = `<div class="card empty"><p>تعذر تحميل البيانات.</p></div>`;
      return;
    }
    const sched = a.data, sh = b.data, leaves = c.data;
    const others = docs.filter((d) => d.id !== id);
    const nameOf = (x) => docs.find((d) => d.id === x)?.full_name || "";
    const dayName = (ds) => DAYS[new Date(ds + "T00:00:00").getDay()];
    const tom = iso(addDays(1));
    const dateTag = (ds) => ds === from ? "اليوم" : ds === tom ? "غداً" : dayName(ds);

    // ترتيب الأيام للعرض من السبت إلى الجمعة (مع إبقاء القيمة 0=الأحد..6=السبت كما في قاعدة البيانات)
    const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5];
    const todayDow = new Date(from + "T00:00:00").getDay();
    const initDays = new Set([todayDow]);
    const nextDateForDow = (dow) => {
      const d = new Date(from + "T00:00:00");
      const diff = (dow - d.getDay() + 7) % 7;
      d.setDate(d.getDate() + diff);
      return iso(d);
    };
    const findDef = (type, fallback) => {
      const x = sched.find((s) => s.shift_type === type);
      return x ? { start: hhmm(x.start_time), end: hhmm(x.end_time), max: x.max_patients } : fallback;
    };
    const mDef = findDef("morning", { start: "09:00", end: "13:00", max: 20 });
    const eDef = findDef("evening", { start: "17:00", end: "21:00", max: 20 });
    const mOn = sched.length ? sched.some((s) => s.shift_type === "morning") : true;
    const eOn = sched.length ? sched.some((s) => s.shift_type === "evening") : false;

    // تجميع النوبات القادمة حسب اليوم ليكون العرض نظيفاً بلا تكرار للتاريخ
    const byDay = new Map();
    for (const s of sh) {
      if (!byDay.has(s.shift_date)) byDay.set(s.shift_date, []);
      byDay.get(s.shift_date).push(s);
    }

    const shiftsHtml = byDay.size
      ? [...byDay.entries()].map(([dt, arr]) => `
        <div class="sh-day">
          <div class="sh-day-h"><b>${dateTag(dt)}</b><span dir="ltr">${esc(dt)}</span></div>
          ${arr.map((s) => {
            const state = s.is_absent
              ? `<span class="badge warn">غائب${s.substitute_doctor_id ? " · " + esc(nameOf(s.substitute_doctor_id)) : ""}</span>`
              : s.is_closed ? `<span class="badge off">مغلقة</span>` : `<span class="badge ok">مفتوحة</span>`;
            return `<div class="sh-row">
              <div class="sh-main">
                <b>${esc(SHIFT[s.shift_type] || "")}</b>
                <span class="mut" dir="ltr">${hhmm(s.start_time)}–${hhmm(s.end_time)}</span>
                <span class="mut" dir="ltr">${s.booked_count}/${s.max_patients}</span>
                ${state}
              </div>
              <div class="sh-acts">
                <button class="ghost sm" data-close="${esc(s.id)}" data-val="${!s.is_closed}" type="button">${s.is_closed ? "فتح" : "إغلاق"}</button>
                ${s.is_absent ? "" : `<details class="sh-abs"><summary class="ghost sm">غياب</summary>
                  <div class="sh-abs-box">
                    <select data-sub="${esc(s.id)}"><option value="">بدون طبيب بديل</option>${others.map((o) => `<option value="${esc(o.id)}">${esc(o.full_name)}</option>`).join("")}</select>
                    <button class="btn sm" data-absent="${esc(s.id)}" type="button">تأكيد الغياب</button>
                  </div></details>`}
                ${s.booked_count === 0 ? `<button class="ghost sm danger-btn" data-delshift="${esc(s.id)}" data-lbl="${esc(`${SHIFT[s.shift_type] || ""} ${s.shift_date} ${hhmm(s.start_time)}–${hhmm(s.end_time)}`)}" type="button">حذف</button>` : ""}
              </div>
            </div>`;
          }).join("")}
        </div>`).join("")
      : `<p class="mut">لا توجد نوبات قادمة بعد. اختر التواريخ والأيام والفترة فوق واضغط «إضافة النوبات».</p>`;

    body.innerHTML = `
    <section class="card">
      <h2>إضافة نوبات</h2>
      <form id="qsf" class="qsf" novalidate>
        <div class="qsf-sec">
          <div class="qsf-h">
            <span>1. اختر اليوم</span>
            <span class="qsf-quick">
              <button class="link-btn" type="button" data-preset="work">الأحد–الخميس</button>
              <button class="link-btn" type="button" data-preset="all">كل الأيام</button>
            </span>
          </div>
          <div class="chips" id="qdays">
            ${DAY_ORDER.map((i) => `<button type="button" class="chip ${initDays.has(i) ? "on" : ""}" data-dow="${i}" aria-pressed="${initDays.has(i)}">${DAYS[i]}</button>`).join("")}
          </div>
          <div class="qsf-picked" id="qpicked" aria-live="polite"></div>
          <details class="qsf-range" id="qrange">
            <summary>تكرار لفترة أخرى (اختياري)</summary>
            <div class="qsf-dates">
              <label>من تاريخ<input type="date" name="from" id="qfrom" value="${from}"><small class="mut" id="qfrom-day"></small></label>
              <label>إلى تاريخ<input type="date" name="to" id="qto" value="${iso(addDays(13))}"><small class="mut" id="qto-day"></small></label>
            </div>
          </details>
        </div>

        <div class="qsf-sec">
          <div class="qsf-h"><span>2. اختر الفترة</span></div>
          <div class="qsf-period" data-period="morning">
            <label class="qsf-chk"><input type="checkbox" name="m_on" ${mOn ? "checked" : ""}><b>صباحية</b></label>
            <div class="qsf-fields">
              <label>من<input type="time" name="m_start" value="${esc(mDef.start)}"></label>
              <label>إلى<input type="time" name="m_end" value="${esc(mDef.end)}"></label>
              <label>العدد<input type="number" name="m_max" min="1" value="${esc(mDef.max)}" inputmode="numeric"></label>
            </div>
          </div>
          <div class="qsf-period" data-period="evening">
            <label class="qsf-chk"><input type="checkbox" name="e_on" ${eOn ? "checked" : ""}><b>مسائية</b></label>
            <div class="qsf-fields">
              <label>من<input type="time" name="e_start" value="${esc(eDef.start)}"></label>
              <label>إلى<input type="time" name="e_end" value="${esc(eDef.end)}"></label>
              <label>العدد<input type="number" name="e_max" min="1" value="${esc(eDef.max)}" inputmode="numeric"></label>
            </div>
          </div>
        </div>

        <p class="msg" id="qmsg" role="alert"></p>
        <button class="btn wide" type="submit" id="qsave">إضافة النوبات</button>
      </form>
    </section>

    <section class="card">
      <div class="sh-head">
        <h2>النوبات القادمة</h2>
        <span class="mut">${sh.length} نوبة</span>
      </div>
      ${shiftsHtml}
    </section>

    <details class="card fold"${leaves.length ? " open" : ""}>
      <summary>الإجازات (${leaves.length})</summary>
      <div class="fold-body">
        ${leaves.length ? leaves.map((l) => `<div class="rowx"><span>${esc(l.start_date)} إلى ${esc(l.end_date)} ${l.reason ? "· " + esc(l.reason) : ""}</span>
          <button class="ghost sm" data-delleave="${esc(l.id)}" type="button">حذف</button></div>`).join("") : `<p class="mut">لا توجد إجازات قادمة.</p>`}
        <form id="lf" class="sub-form g2" novalidate>
          <label>من<input type="date" name="start" required></label>
          <label>إلى<input type="date" name="end" required></label>
          <label>السبب (اختياري)<input name="reason"></label>
          <button class="btn" type="submit">حفظ الإجازة</button>
        </form>
      </div>
    </details>

    ${sched.length ? `<details class="card fold">
      <summary>أوقات الدوام المحفوظة (${sched.length})</summary>
      <div class="fold-body">
        <p class="mut">تُحفظ هنا تلقائياً عند إضافة النوبات حتى لا تضطر لإعادة كتابتها كل مرة.</p>
        ${sched.map((s) => `<div class="rowx"><span><b>${DAYS[s.weekday]}</b> · ${SHIFT[s.shift_type]} · <span dir="ltr">${hhmm(s.start_time)}–${hhmm(s.end_time)}</span> · حد ${s.max_patients}</span>
          <button class="ghost sm" data-delsch="${esc(s.id)}" type="button">حذف</button></div>`).join("")}
      </div>
    </details>` : ""}`;

    const reload = () => loadShiftParts(body, docs, ok);
    const run = async (p, okMsg) => {
      const { data, error } = await p;
      if (error) return toast(errMsg(error), false), false;
      toast(typeof okMsg === "function" ? okMsg(data) : okMsg);
      reload();
      return true;
    };

    const qsf = body.querySelector("#qsf");
    const qrange = body.querySelector("#qrange");
    const qfrom = body.querySelector("#qfrom");
    const qto = body.querySelector("#qto");
    const qfromDay = body.querySelector("#qfrom-day");
    const qtoDay = body.querySelector("#qto-day");
    const qpicked = body.querySelector("#qpicked");
    const qmsg = body.querySelector("#qmsg");
    const qsave = body.querySelector("#qsave");
    const dayBtns = [...body.querySelectorAll("[data-dow]")];

    const selectedDows = () => dayBtns.filter((b) => b.classList.contains("on")).map((b) => Number(b.dataset.dow));
    const renderPickedDates = () => {
      const dows = selectedDows();
      if (!dows.length) {
        qpicked.innerHTML = `<span class="mut">اضغط على يوم واحد أو أكثر ليظهر تاريخه هنا.</span>`;
        return;
      }
      const list = dows.map((dow) => ({ dow, dt: nextDateForDow(dow) })).sort((a, b) => a.dt.localeCompare(b.dt));
      qpicked.innerHTML = list.map(({ dow, dt }) =>
        `<span class="qsf-date-pill"><b>${dt === from ? "اليوم" : dt === tom ? "غداً" : DAYS[dow]}</b> <span dir="ltr">${esc(dt)}</span></span>`
      ).join("");
    };

    const setDays = (list) => {
      const set = new Set(list);
      dayBtns.forEach((b) => {
        const on = set.has(Number(b.dataset.dow));
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      });
      renderPickedDates();
    };

    dayBtns.forEach((b) => b.addEventListener("click", () => {
      const on = b.classList.toggle("on");
      b.setAttribute("aria-pressed", String(on));
      renderPickedDates();
    }));
    body.querySelector('[data-preset="work"]').addEventListener("click", () => setDays([0, 1, 2, 3, 4]));
    body.querySelector('[data-preset="all"]').addEventListener("click", () => setDays([0, 1, 2, 3, 4, 5, 6]));

    // إظهار اسم اليوم مباشرةً تحت كل تاريخ داخل خيار التكرار
    const syncDateLabels = () => {
      if (qfrom.value && qto.value && qfrom.value > qto.value) qto.value = qfrom.value;
      if (qfromDay) qfromDay.textContent = qfrom.value ? `اليوم: ${dayName(qfrom.value)}` : "";
      if (qtoDay) qtoDay.textContent = qto.value ? `اليوم: ${dayName(qto.value)}` : "";
    };
    qfrom.addEventListener("change", syncDateLabels);
    qfrom.addEventListener("input", syncDateLabels);
    qto.addEventListener("change", syncDateLabels);
    qto.addEventListener("input", syncDateLabels);
    syncDateLabels();
    renderPickedDates();

    const syncPeriods = () => {
      qsf.querySelectorAll(".qsf-period").forEach((el) => {
        const chk = el.querySelector('input[type="checkbox"]');
        el.classList.toggle("off", !chk.checked);
        el.querySelectorAll(".qsf-fields input").forEach((inp) => { inp.disabled = !chk.checked; });
      });
    };
    qsf.querySelectorAll('.qsf-period input[type="checkbox"]').forEach((c) => c.addEventListener("change", syncPeriods));
    syncPeriods();

    // حساب أيام الأسبوع الموجودة فعلاً بين تاريخين (عند استخدام التكرار لفترة مخصصة)
    const datesInRangeForDows = (aDate, bDate, dows) => {
      const set = new Set(dows);
      const out = [];
      let cur = new Date(aDate + "T00:00:00");
      const end = new Date(bDate + "T00:00:00");
      let guard = 0;
      while (cur <= end && guard < 370) {
        if (set.has(cur.getDay())) out.push(iso(cur));
        cur.setDate(cur.getDate() + 1);
        guard++;
      }
      return out;
    };

    qsf.addEventListener("submit", async (e) => {
      e.preventDefault();
      qmsg.textContent = "";
      const chosenDays = selectedDows();
      if (!chosenDays.length) return (qmsg.textContent = "اختر يوماً واحداً على الأقل.");

      const useRange = !!qrange?.open;
      let targetDates;
      if (useRange) {
        const fDate = qfrom.value;
        const tDate = qto.value;
        if (!fDate || !tDate || tDate < fDate) return (qmsg.textContent = "تحقق من تاريخ البداية والنهاية.");
        targetDates = datesInRangeForDows(fDate, tDate, chosenDays);
        if (!targetDates.length) return (qmsg.textContent = "الأيام المختارة غير موجودة ضمن نطاق التواريخ المحدد.");
      } else {
        targetDates = chosenDays.map((dow) => nextDateForDow(dow)).sort();
      }
      const validDays = [...new Set(targetDates.map((dt) => new Date(dt + "T00:00:00").getDay()))];

      const periods = [];
      if (qsf.elements.m_on.checked) {
        periods.push({ type: "morning", start: qsf.elements.m_start.value, end: qsf.elements.m_end.value, max: Number(qsf.elements.m_max.value) });
      }
      if (qsf.elements.e_on.checked) {
        periods.push({ type: "evening", start: qsf.elements.e_start.value, end: qsf.elements.e_end.value, max: Number(qsf.elements.e_max.value) });
      }
      if (!periods.length) return (qmsg.textContent = "فعّل فترة صباحية أو مسائية واحدة على الأقل.");
      for (const p of periods) {
        if (!p.start || !p.end || p.start === p.end) return (qmsg.textContent = `حدد وقت بداية ونهاية صحيحين للفترة ال${SHIFT[p.type]}.`);
        if (!(p.max >= 1)) return (qmsg.textContent = `الحد الأقصى للفترة ال${SHIFT[p.type]} يجب أن يكون 1 أو أكثر.`);
      }

      qsave.disabled = true;
      qsave.textContent = "جارٍ إضافة النوبات…";
      try {
        // نحفظ/نحدّث قواعد الأيام والفترات المختارة ثم نولّد التواريخ المحددة فقط عبر generate_shifts
        const toInsert = [];
        const toUpdate = [];
        for (const dow of validDays) {
          for (const p of periods) {
            const existing = sched.find((s) => Number(s.weekday) === dow && s.shift_type === p.type);
            if (existing) {
              if (hhmm(existing.start_time) !== p.start || hhmm(existing.end_time) !== p.end || Number(existing.max_patients) !== p.max) {
                toUpdate.push(sb.from("doctor_schedules").update({
                  start_time: p.start, end_time: p.end, max_patients: p.max,
                }).eq("id", existing.id));
              }
            } else {
              toInsert.push({
                hospital_id: h.id, doctor_id: id, weekday: dow, shift_type: p.type,
                start_time: p.start, end_time: p.end, max_patients: p.max,
              });
            }
          }
        }
        if (toUpdate.length) {
          const rs = await Promise.all(toUpdate);
          const bad = rs.find((r) => r.error);
          if (bad) throw bad.error;
        }
        if (toInsert.length) {
          const { error: insErr } = await sb.from("doctor_schedules").insert(toInsert);
          if (insErr) throw insErr;
        }
        // نولّد كل تاريخ مختار بدقة حتى لا تتولّد أيام غير مختارة من قواعد قديمة
        const genResults = await Promise.all(
          targetDates.map((dt) => sb.rpc("generate_shifts", { p_doctor_id: id, p_from: dt, p_to: dt }))
        );
        const badGen = genResults.find((r) => r.error);
        if (badGen) throw badGen.error;
        const n = genResults.reduce((acc, r) => acc + (Number(r.data) || 0), 0);
        toast(n > 0 ? `تمت إضافة ${n} نوبة جديدة` : "النوبات موجودة مسبقاً في هذه التواريخ (أو داخل إجازة).");
        reload();
      } catch (err) {
        qmsg.textContent = errMsg(err);
        qsave.disabled = false;
        qsave.textContent = "إضافة النوبات";
      }
    });

    body.querySelector("#lf").addEventListener("submit", (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      if (!x.start || !x.end || x.end < x.start) return toast("التواريخ غير صحيحة", false);
      run(sb.from("doctor_leaves").insert({
        hospital_id: h.id, doctor_id: id, start_date: x.start, end_date: x.end, reason: x.reason?.trim() || null,
      }), "تمت إضافة الإجازة");
    });
    body.querySelectorAll("[data-delsch]").forEach((b) => b.addEventListener("click", () => {
      if (confirm("حذف هذا الدوام؟ النوبات المولّدة منه تبقى.")) run(sb.from("doctor_schedules").delete().eq("id", b.dataset.delsch), "تم الحذف");
    }));
    body.querySelectorAll("[data-delleave]").forEach((b) => b.addEventListener("click", () => {
      if (confirm("حذف هذه الإجازة؟")) run(sb.from("doctor_leaves").delete().eq("id", b.dataset.delleave), "تم الحذف");
    }));
    body.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () =>
      run(sb.from("doctor_shifts").update({ is_closed: b.dataset.val === "true" }).eq("id", b.dataset.close), "تم التحديث")
    ));
    body.querySelectorAll("[data-delshift]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm(`حذف النوبة نهائياً؟\n${b.dataset.lbl}`)) return;
      b.disabled = true;
      const { data, error } = await sb.from("doctor_shifts").delete().eq("id", b.dataset.delshift).eq("booked_count", 0).select("id");
      if (error) {
        b.disabled = false;
        const msg = String(error.message || "");
        if (/foreign key|23503|violates/i.test(msg)) {
          return toast("لا يمكن حذف نوبة مرتبطة بسجل حجوزات، يمكنك إغلاقها بدلاً من ذلك.", false);
        }
        return toast(errMsg(error), false);
      }
      if (!data || !data.length) {
        b.disabled = false;
        return toast("لم تُحذف النوبة — قد تحتوي حجوزات أو تحتاج تفعيل صلاحية الحذف في قاعدة البيانات.", false);
      }
      toast("تم حذف النوبة");
      reload();
    }));
    body.querySelectorAll("[data-absent]").forEach((b) => b.addEventListener("click", () => {
      const sel = body.querySelector(`[data-sub="${b.dataset.absent}"]`);
      if (confirm("تأكيد تسجيل الغياب؟ سيُرسل إشعار للمرضى المحجوزين.")) {
        run(sb.rpc("mark_doctor_absent", { p_shift_id: b.dataset.absent, p_substitute_id: sel.value || null }), "تم تسجيل الغياب");
      }
    }));
  }

  async function appts(box, ok) {
    const [dr, nr] = await Promise.all([
      sb.from("doctors").select("id,full_name").eq("hospital_id", h.id).order("full_name"),
      sb.rpc("app_now"),
    ]);
    if (!ok()) return;
    const docs = dr.data || [];
    const s = nr.data ? String(nr.data) : "";
    const day0 = s.length >= 10 ? s.slice(0, 10) : iso(new Date());
    const AS = {
      confirmed: ["مؤكد", "ok"], checked_in: ["وصل", "ok"], in_consultation: ["قيد الكشف", "ok"],
      completed: ["انتهى الكشف", "off"], cancelled: ["ملغى", "off"], no_show: ["لم يحضر", "warn"], rescheduled: ["أُعيدت جدولته", "off"],
    };
    box.innerHTML = `
      <form id="af" class="filters" novalidate>
        <input type="date" name="d" value="${day0}">
        <select name="doc"><option value="">كل الأطباء</option>${docs.map((d) => `<option value="${esc(d.id)}">${esc(d.full_name)}</option>`).join("")}</select>
        <select name="st"><option value="">كل الحالات</option>${Object.entries(AS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join("")}</select>
      </form>
      <div id="alist"></div>`;
    const f = box.querySelector("#af");
    const list = box.querySelector("#alist");
    let n = 0;
    const run = async () => {
      const my = ++n;
      const x = Object.fromEntries(new FormData(f));
      if (!x.d) {
        list.innerHTML = `<p class="mut">اختر تاريخاً.</p>`;
        return;
      }
      list.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;
      let q = sb.from("appointments")
        .select("id,booking_number,appointment_time,status,guest_name,doctors(full_name),profiles!appointments_patient_id_fkey(full_name)")
        .eq("hospital_id", h.id).eq("appointment_date", x.d).order("appointment_time").limit(300);
      if (x.doc) q = q.eq("doctor_id", x.doc);
      if (x.st) q = q.eq("status", x.st);
      let sq = sb.from("doctor_shifts")
        .select("doctor_id,shift_type,start_time,end_time,booked_count,max_patients,doctors!doctor_shifts_doctor_id_fkey(full_name)")
        .eq("hospital_id", h.id).eq("shift_date", x.d).order("start_time");
      if (x.doc) sq = sq.eq("doctor_id", x.doc);
      const [{ data, error }, { data: shifts }] = await Promise.all([q, sq]);
      if (my !== n || !ok()) return;
      if (error) {
        list.innerHTML = `<div class="card empty"><p>تعذر تحميل الحجوزات.</p></div>`;
        return;
      }
      const c = (st) => data.filter((a) => a.status === st).length;
      const capHtml = shifts && shifts.length
        ? `<div class="shift-caps">${shifts.map((sh) => {
            const left = Math.max(0, (sh.max_patients || 0) - (sh.booked_count || 0));
            return `<span class="shift-cap">${esc(sh.doctors?.full_name || "")} · ${esc(SHIFT[sh.shift_type] || "")} ${hhmm(sh.start_time)}-${hhmm(sh.end_time)} · <b>${sh.booked_count}/${sh.max_patients}</b> · متبقي ${left}</span>`;
          }).join("")}</div>`
        : "";
      list.innerHTML = data.length
        ? capHtml + `<p class="mut">الإجمالي ${data.length} · مؤكد ${c("confirmed")} · حضر ${c("checked_in") + c("in_consultation") + c("completed")} · ملغى ${c("cancelled")} · لم يحضر ${c("no_show")}</p>` +
          data.map((a) => {
            const [l, cls] = AS[a.status] || [a.status, "off"];
            return `<div class="card"><strong>${esc(a.profiles?.full_name || a.guest_name || "مريض")}</strong>
              <small class="mut">${esc(a.doctors?.full_name || "")} · ${hhmm(a.appointment_time)} · <span dir="ltr">${esc(a.booking_number)}</span></small>
              <div><span class="badge ${cls}">${l}</span></div>
              ${a.status === "confirmed" ? `<div class="acts"><button class="ghost sm" data-cx="${esc(a.id)}" type="button">إلغاء الحجز</button></div>` : ""}</div>`;
          }).join("")
        : `<div class="card empty"><p>لا توجد حجوزات مطابقة.</p></div>`;
    };
    f.addEventListener("change", run);
    list.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-cx]");
      if (!b || !confirm("إلغاء هذا الحجز؟ سيُرسل إشعار للمريض.")) return;
      b.disabled = true;
      const { error } = await sb.rpc("cancel_appointment", { p_appointment_id: b.dataset.cx, p_reason: "إلغاء من المنشأة" });
      if (error) {
        b.disabled = false;
        return toast(errMsg(error), false);
      }
      toast("تم إلغاء الحجز");
      run();
    });
    run();
  }

  async function ads(box, ok) {
    const KIND = { announcement: "إعلان", offer: "عرض طبي", new_doctor: "طبيب جديد", new_department: "قسم جديد", news: "خبر" };
    const AST = { pending: ["قيد المراجعة", "warn"], approved: ["معتمد", "ok"], rejected: ["مرفوض", "off"] };
    const { data, error } = await sb.from("advertisements").select("id,title,kind,status,body,review_note,ends_at,created_at").eq("hospital_id", h.id).order("created_at", { ascending: false });
    if (error) throw error;
    if (!ok()) return;
    box.innerHTML = `
      <form id="adf" class="card" novalidate><h2>إعلان جديد</h2>
        <label>النوع<select name="kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
        <label>العنوان<input name="title" required></label>
        <label>النص<textarea name="body" rows="3"></textarea></label>
        <p class="msg" id="admsg" role="alert"></p>
        <button class="btn" type="submit">إرسال للمراجعة</button></form>
      <div style="margin-top:12px">${data.length ? data.map((a) => {
        const [l, cls] = AST[a.status] || [a.status, "off"];
        return `<div class="card"><strong>${esc(a.title)}</strong> <span class="badge ${cls}">${l}</span>
          <small class="mut">${esc(KIND[a.kind] || a.kind)}</small>
          ${a.body ? `<p class="info">${esc(a.body)}</p>` : ""}
          ${a.status === "rejected" && a.review_note ? `<p class="info">سبب الرفض: ${esc(a.review_note)}</p>` : ""}
          ${a.status === "approved" ? `<p class="mut">ينتهي: ${esc(new Date(a.ends_at).toLocaleDateString("ar"))}</p>` : ""}
          ${a.status === "pending" ? `<button class="ghost sm" data-del="${esc(a.id)}" type="button">سحب الطلب</button>` : ""}</div>`;
      }).join("") : `<div class="card empty"><p>لا توجد إعلانات بعد.</p></div>`}</div>`;
    box.querySelector("#adf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      const msg = box.querySelector("#admsg");
      if ((x.title || "").trim().length < 2) return (msg.textContent = "اكتب عنوان الإعلان.");
      msg.textContent = "";
      const { error: er } = await sb.from("advertisements").insert({
        hospital_id: h.id, kind: x.kind, title: x.title.trim(), body: x.body?.trim() || null,
      });
      if (er) return (msg.textContent = errMsg(er));
      toast("أُرسل الإعلان للمراجعة");
      show();
    });
    box.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("سحب طلب هذا الإعلان؟")) return;
      const { error: er } = await sb.from("advertisements").delete().eq("id", b.dataset.del);
      er ? toast(errMsg(er), false) : (toast("تم السحب"), show());
    }));
  }

  async function reception(box) {
    box.innerHTML = "";
    mountReception({ sb, profile }, box, h);
  }

  async function notes(box, ok) {
    const { data, error } = await sb
      .from("notifications").select("id,title,body,is_read,created_at")
      .order("created_at", { ascending: false }).limit(40);
    if (error) throw error;
    if (!ok()) return;
    const unread = data.filter((n) => !n.is_read).length;
    box.innerHTML = `
      ${unread ? `<button class="ghost wide" id="readall" type="button">تعليم الكل كمقروء (${unread})</button>` : ""}
      ${data.length
        ? data.map((n) => `<div class="card ${n.is_read ? "" : "unread"}">
            <strong>${esc(n.title)}</strong>
            ${n.body ? `<p class="info">${esc(n.body)}</p>` : ""}
            <small class="mut">${esc(new Date(n.created_at).toLocaleString("ar"))}</small></div>`).join("")
        : `<div class="card empty"><p>لا توجد إشعارات بعد.</p>
            <small class="mut">تصلك هنا تنبيهات اعتماد الإعلانات وحالة الاشتراك وتحديثات المنشأة.</small></div>`}`;
    box.querySelector("#readall")?.addEventListener("click", async () => {
      const { error: er } = await sb.from("notifications").update({ is_read: true }).eq("is_read", false);
      if (er) return toast("تعذر التحديث", false);
      notesUnread = 0;
      draw();
    });
  }

  async function staff(box, ok) {
    const { data, error } = await sb
      .from("hospital_staff").select("id,staff_role,profiles(full_name,phone)")
      .eq("hospital_id", h.id).eq("is_active", true).order("created_at");
    if (error) throw error;
    if (!ok()) return;
    const ROLE = { hospital_admin: "مدير", receptionist: "موظف استقبال" };
    box.innerHTML = `
      <section class="card"><h2>الموظفون</h2>
        ${data.map((s) => `<div class="rowx"><span><strong>${esc(s.profiles?.full_name || "—")}</strong>
          <small class="mut"> ${ROLE[s.staff_role] || ""} ${esc(s.profiles?.phone || "")}</small></span>
          ${s.staff_role === "receptionist" ? `<button class="ghost sm" data-rm="${esc(s.id)}" type="button">إزالة</button>` : ""}</div>`).join("")}
      </section>
      <form id="stf" class="card" novalidate>
        <h2>إضافة موظف استقبال</h2>
        <p class="mut">يجب أن يكون الموظف قد أنشأ حساباً في TABEEB. اكتب رقم هاتفه أو بريده.</p>
        <label>الهاتف أو البريد<input name="id" dir="ltr" autocomplete="off" required></label>
        <p class="msg" id="stmsg" role="alert"></p>
        <button class="btn" type="submit">إضافة</button>
      </form>`;
    box.querySelector("#stf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = String(new FormData(e.target).get("id") || "").trim();
      const msg = box.querySelector("#stmsg");
      if (!id) return (msg.textContent = "اكتب الهاتف أو البريد.");
      msg.textContent = "";
      const { error: er } = await sb.rpc("add_staff", { p_hospital_id: h.id, p_identifier: id });
      if (er) return (msg.textContent = errMsg(er));
      toast("تمت إضافة الموظف");
      show();
    });
    box.querySelectorAll("[data-rm]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm("إزالة هذا الموظف؟")) return;
        const { error: er } = await sb.rpc("remove_staff", { p_staff_id: b.dataset.rm });
        if (er) return toast(errMsg(er), false);
        toast("تمت الإزالة");
        show();
      })
    );
  }

  async function settings(box) {
    const hoursText = Object.entries(h.working_hours || {})
      .filter(([, v]) => typeof v === "string").map(([k, v]) => `${k}: ${v}`).join("\n");
    box.innerHTML = `
    <section class="card"><h2>غلاف المنشأة</h2>
      <div class="photorow">${h.cover_urls?.[0] ? `<img class="cover-thumb" src="${esc(h.cover_urls[0])}" alt="">` : `<div class="cover-thumb ph">لا يوجد غلاف</div>`}
      <input type="file" id="hcover" class="filein" accept="image/jpeg,image/png,image/webp"><label for="hcover" class="btn alt sm filebtn">اختر صورة…</label>
      ${h.cover_urls?.[0] ? `<button type="button" class="ghost sm danger-btn" id="hcover-del">حذف الصورة</button>` : ""}</div>
      <span class="mut small-note">صورة أفقية واضحة (الأفضل 16:9)، بحجم أقل من 3 ميجابايت. تظهر أعلى صفحة المنشأة.</span></section>
    <section class="card"><h2>شعار المنشأة</h2>
      <div class="photorow">${h.logo_url ? `<img class="av sq" src="${esc(h.logo_url)}">` : `<div class="av sq">${esc((h.name_ar || "؟").charAt(0))}</div>`}
      <input type="file" id="hlogo" class="filein" accept="image/jpeg,image/png,image/webp"><label for="hlogo" class="btn alt sm filebtn">اختر صورة…</label>
      ${h.logo_url ? `<button type="button" class="ghost sm danger-btn" id="hlogo-del">حذف الصورة</button>` : ""}</div>
      <span class="mut small-note">صورة مربعة واضحة، بحجم أقل من 3 ميجابايت</span></section>
    <form id="hf" class="card" novalidate>
      <h2>بيانات المنشأة</h2>
      <label>الاسم<input name="name_ar" value="${esc(h.name_ar)}" required></label>
      <label>وصف<input name="description" value="${esc(h.description)}"></label>
      <label>رقم التواصل<input name="phone" dir="ltr" inputmode="tel" value="${esc(h.phone)}"></label>
      <label>العنوان<input name="address" value="${esc(h.address)}"></label>
      <div class="mapbox">
        <strong>موقع المنشأة على الخريطة</strong>
        <div class="map" id="pickmap"><p class="mut mapmsg">جارٍ تحميل الخريطة…</p></div>
        <small class="mut">اضغط على الخريطة أو اسحب العلامة لتحديد الموقع بدقة.</small>
        <div class="acts"><button type="button" class="ghost sm" id="useloc"><svg class="ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>استخدم موقعي الحالي</button></div>
        <label>أو الصق رابط الموقع من خرائط Google
          <input id="gmlink" dir="ltr" inputmode="url" placeholder="https://www.google.com/maps/…"></label>
        <p class="msg" id="mapmsg" role="alert"></p>
      </div>
      <label>خط العرض (Latitude)<input name="lat" dir="ltr" inputmode="decimal" value="${esc(h.lat)}"></label>
      <label>خط الطول (Longitude)<input name="lng" dir="ltr" inputmode="decimal" value="${esc(h.lng)}"></label>
      <label>ساعات العمل (سطر لكل يوم، بصيغة: اليوم: الوقت)
        <textarea name="hours" rows="4">${esc(hoursText)}</textarea></label>
      <label>الإلغاء مسموح قبل الموعد بـ (ساعات)<input name="cancel" type="number" min="0" inputmode="numeric" value="${esc(h.cancel_policy_hours)}"></label>
      <p class="msg" id="hmsg" role="alert"></p>
      <button class="btn" id="hsave" type="submit">حفظ</button>
    </form>`;
    box.querySelector("#hlogo").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.disabled = true;
      try {
        const url = await uploadMedia(sb, `${h.id}/logo.jpg`, file);
        const { error: ue } = await sb.from("hospitals").update({ logo_url: url }).eq("id", h.id);
        if (ue) throw ue;
        h.logo_url = url;
        toast("تم تحديث الشعار");
        settings(box);
      } catch (er) {
        toast(errMsg(er), false);
        e.target.disabled = false;
      }
    });
    box.querySelector("#hlogo-del")?.addEventListener("click", async (e) => {
      if (!confirm("حذف شعار المنشأة؟")) return;
      e.currentTarget.disabled = true;
      try {
        const { error: ue } = await sb.from("hospitals").update({ logo_url: null }).eq("id", h.id);
        if (ue) throw ue;
        try { await sb.storage.from("hospital-media").remove([`${h.id}/logo.jpg`]); } catch {}
        h.logo_url = null;
        toast("تم حذف الشعار");
        settings(box);
      } catch (er) {
        toast(errMsg(er), false);
        e.currentTarget.disabled = false;
      }
    });
    box.querySelector("#hcover").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.disabled = true;
      try {
        const url = await uploadMedia(sb, `${h.id}/cover.jpg`, file);
        const { error: ue } = await sb.from("hospitals").update({ cover_urls: [url] }).eq("id", h.id);
        if (ue) throw ue;
        h.cover_urls = [url];
        toast("تم تحديث الغلاف");
        settings(box);
      } catch (er) {
        toast(errMsg(er), false);
        e.target.disabled = false;
      }
    });
    box.querySelector("#hcover-del")?.addEventListener("click", async (e) => {
      if (!confirm("حذف صورة الغلاف؟")) return;
      e.currentTarget.disabled = true;
      try {
        const { error: ue } = await sb.from("hospitals").update({ cover_urls: [] }).eq("id", h.id);
        if (ue) throw ue;
        try { await sb.storage.from("hospital-media").remove([`${h.id}/cover.jpg`]); } catch {}
        h.cover_urls = [];
        toast("تم حذف الغلاف");
        settings(box);
      } catch (er) {
        toast(errMsg(er), false);
        e.currentTarget.disabled = false;
      }
    });

    const f = box.querySelector("#hf");
    const msg = box.querySelector("#hmsg");

    const mapMsg = box.querySelector("#mapmsg");
    const fill = (lat, lng) => {
      f.elements.lat.value = Number(lat).toFixed(6);
      f.elements.lng.value = Number(lng).toFixed(6);
      mapMsg.textContent = "";
    };
    let picker = null;
    pickLocation(box.querySelector("#pickmap"), { lat: Number(h.lat), lng: Number(h.lng) }, fill)
      .then((p) => {
        picker = p;
        box.querySelector("#pickmap .mapmsg")?.remove();
      })
      .catch(() => {
        const m = box.querySelector("#pickmap");
        if (m) m.innerHTML = `<p class="mut mapmsg">تعذر تحميل الخريطة. يمكنك كتابة الإحداثيات يدوياً أدناه.</p>`;
      });
    const moveTo = (lat, lng) => {
      fill(lat, lng);
      picker?.setPoint(lat, lng);
    };
    box.querySelector("#useloc").addEventListener("click", () => {
      if (!navigator.geolocation) return (mapMsg.textContent = "المتصفح لا يدعم تحديد الموقع.");
      mapMsg.textContent = "";
      navigator.geolocation.getCurrentPosition(
        (pos) => moveTo(pos.coords.latitude, pos.coords.longitude),
        () => (mapMsg.textContent = "تعذر تحديد موقعك. اسمح للموقع بالوصول إلى الموقع الجغرافي، أو استخدم الخريطة."),
        { enableHighAccuracy: true, timeout: 15000 }
      );
    });
    box.querySelector("#gmlink").addEventListener("input", (e) => {
      const v = e.target.value.trim();
      if (!v) return (mapMsg.textContent = "");
      const c = parseCoords(v);
      if (c) moveTo(c.lat, c.lng);
      else mapMsg.textContent = "لم أجد إحداثيات في هذا الرابط. الروابط المختصرة (maps.app.goo.gl) لا تُقرأ؛ افتحها ثم انسخ الرابط الكامل من شريط العنوان، أو اختر الموقع من الخريطة.";
    });
    ["lat", "lng"].forEach((k) =>
      f.elements[k].addEventListener("change", () => {
        const lat = Number(f.elements.lat.value), lng = Number(f.elements.lng.value);
        if (f.elements.lat.value !== "" && f.elements.lng.value !== "") picker?.setPoint(lat, lng);
      })
    );

    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(f));
      const name = (x.name_ar || "").trim();
      const lat = x.lat === "" ? null : Number(x.lat);
      const lng = x.lng === "" ? null : Number(x.lng);
      if (name.length < 2) return (msg.textContent = "اكتب اسم المنشأة.");
      if ((lat !== null && !(lat >= -90 && lat <= 90)) || (lng !== null && !(lng >= -180 && lng <= 180)))
        return (msg.textContent = "إحداثيات الموقع غير صحيحة.");
      const hours = {};
      (x.hours || "").split("\n").forEach((l) => {
        const i = l.indexOf(":");
        if (i > 0) {
          const k = l.slice(0, i).trim(), v = l.slice(i + 1).trim();
          if (k && v) hours[k] = v;
        }
      });
      const row = {
        name_ar: name, description: x.description?.trim() || null, phone: x.phone?.trim() || null,
        address: x.address?.trim() || null, lat, lng, working_hours: hours,
        cancel_policy_hours: Math.max(0, Number(x.cancel) || 0),
      };
      const btn = box.querySelector("#hsave");
      btn.disabled = true;
      const { data, error } = await sb.from("hospitals").update(row).eq("id", h.id).select().single();
      btn.disabled = false;
      if (error) return (msg.textContent = errMsg(error));
      h = data;
      msg.textContent = "";
      toast("تم الحفظ");
    });
  }

  const REQSTATUS = { pending: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض", cancelled: "ملغى" };
  const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
  const RECEIPT_MAX_MB = 5;

  async function uploadReceipt(file) {
    if (!RECEIPT_TYPES.includes(file.type)) throw new Error("RECEIPT_TYPE");
    if (file.size > RECEIPT_MAX_MB * 1024 * 1024) throw new Error("RECEIPT_TOO_LARGE");
    let blob = file;
    let type = file.type;
    let ext = (file.name.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
    if (type !== "application/pdf") {
      blob = await compressImage(file, 1600, 0.9);
      type = "image/jpeg";
      ext = "jpg";
    }
    const rand = Math.random().toString(36).slice(2, 8);
    const path = `${h.id}/requests/${Date.now()}-${rand}.${ext}`;
    const { error } = await sb.storage.from("payment-receipts").upload(path, blob, {
      upsert: false, contentType: type, cacheControl: "3600",
    });
    if (error) throw error;
    return path;
  }

  async function viewReceipt(path) {
    const { data, error } = await sb.storage.from("payment-receipts").createSignedUrl(path, 600);
    if (error || !data?.signedUrl) return toast("تعذر فتح السند", false);
    const a = document.createElement("a");
    a.href = data.signedUrl; a.target = "_blank"; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
  }

  async function requestForm(box, plan, onBack) {
    try { sessionStorage.setItem("tabeeb:reqform", String(plan.id)); } catch {}
    const RECEIPT_KEY = "tabeeb:receipt:" + plan.id;
    const clearSaved = () => {
      try { sessionStorage.removeItem("tabeeb:reqform"); sessionStorage.removeItem(RECEIPT_KEY); } catch {}
    };
    let savedReceipt = (() => { try { return sessionStorage.getItem(RECEIPT_KEY) || ""; } catch { return ""; } })();
    const yearly = Number(plan.price_yearly || 0);
    const monthly = Number(plan.price_monthly || 0);
    setTitle(`طلب باقة ${plan.name_ar}`);

    let banks = [];
    try {
      const br = await sb.from("payment_settings")
        .select("*")
        .eq("is_active", true)
        .order("sort_order");
      banks = br.data || [];
    } catch {}

    box.innerHTML = `<form class="card reqform" id="rf" novalidate>
      <h2>طلب باقة: ${esc(plan.name_ar)}</h2>
      <p class="mut smallnote">اختر الدورة، اختر الحساب البنكي، حول المبلغ، وارفق صورة سند التحويل. يُفعّل الاشتراك بعد اعتماد مالك المنصة.</p>
      <label>الدورة
        <select name="period">
          <option value="monthly">شهري — ${monthly.toLocaleString()} دولار</option>
          ${yearly > 0 ? `<option value="yearly">سنوي — ${yearly.toLocaleString()} دولار</option>` : ""}
        </select></label>
      ${banks.length ? `
      <label>اختر الحساب الذي حولت إليه
        <select name="bank_id" required>
          <option value="">— اختر حساباً —</option>
          ${banks.map((b) => `<option value="${b.id}">${esc(b.bank_name)} · ${curLabel(b.currency)} · ${esc(b.account_number)}</option>`).join("")}
        </select></label>
      ` : `<p class="mut smallnote">لا توجد حسابات بنكية فعالة حالياً. تواصل مع مالك المنصة.</p>`}
      <label>سند الدفع
        <input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required>
        <small class="mut">صورة أو PDF، بحد أقصى ${RECEIPT_MAX_MB} ميجابايت.</small>
        <span class="receipt-row">
          <small class="receipt-state" id="rstate">${savedReceipt ? "تم رفع السند مسبقاً ✅" : ""}</small>
          <button type="button" class="ghost sm danger-btn" id="rdel" ${savedReceipt ? "" : "hidden"}>حذف السند</button>
        </span></label>
      <label>ملاحظة للمالك (اختياري)
        <textarea name="note" rows="2" maxlength="400" placeholder="مثال: حُوّل المبلغ من حساب المنشأة يوم الأحد."></textarea></label>

      <section class="bank-list" style="margin:12px 0; padding:12px; background:#F5F8FB; border:1px solid var(--line); border-radius:12px;">
        <h4 style="font-size:16px; color:var(--navy); margin-bottom:8px;">🏦 بيانات التحويل البنكي</h4>
        <p class="mut smallnote" style="margin-bottom:8px;">اختر الحساب أعلاه وقم بتحويل المبلغ إليه، ثم ارفع سند التحويل. يُفعّل الاشتراك بعد اعتماد مالك المنصة.</p>
        ${banks.length ? banks.map(bankCardHtml).join("") : `<p class="mut smallnote">لا توجد حسابات بنكية فعالة حالياً. تواصل مع مالك المنصة.</p>`}
      </section>

      <p class="msg" id="rmsg" role="alert"></p>
      <button class="btn" type="submit" id="rsend">إرسال الطلب</button>
      <button class="ghost wide" id="rback" type="button">رجوع</button>
    </form>`;
    const rf = box.querySelector("#rf");
    const stateEl = box.querySelector("#rstate");
    const rdelBtn = box.querySelector("#rdel");
    rdelBtn.addEventListener("click", async () => {
      if (!confirm("حذف صورة السند المرفوع؟")) return;
      rdelBtn.disabled = true;
      const oldPath = savedReceipt;
      savedReceipt = "";
      try { sessionStorage.removeItem(RECEIPT_KEY); } catch {}
      rf.receipt.value = "";
      stateEl.textContent = "";
      rdelBtn.hidden = true;
      rdelBtn.disabled = false;
      if (oldPath) {
        try { await sb.storage.from("payment-receipts").remove([oldPath]); } catch {}
      }
      toast("تم حذف السند");
    });
    rf.receipt.addEventListener("change", async () => {
      const file = rf.receipt.files[0];
      if (!file) return;
      if (!RECEIPT_TYPES.includes(file.type)) { stateEl.textContent = "النوع غير مدعوم (JPG/PNG/WebP/PDF)."; return; }
      if (file.size > RECEIPT_MAX_MB * 1024 * 1024) { stateEl.textContent = `الحجم يتجاوز ${RECEIPT_MAX_MB} ميجابايت.`; return; }
      stateEl.textContent = "جارٍ رفع السند…";
      try {
        savedReceipt = await uploadReceipt(file);
        try { sessionStorage.setItem(RECEIPT_KEY, savedReceipt); } catch {}
        stateEl.textContent = "تم رفع السند ✅";
        rdelBtn.hidden = false;
      } catch (e) {
        savedReceipt = "";
        rdelBtn.hidden = true;
        stateEl.textContent = "تعذر رفع السند: " + errMsg(e);
      }
    });
    box.querySelector("#rback").addEventListener("click", () => { clearSaved(); onBack(); });
    rf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = box.querySelector("#rmsg");
      const btn = box.querySelector("#rsend");
      const file = rf.receipt.files[0];
      if (file && !RECEIPT_TYPES.includes(file.type)) return (msg.textContent = "السند يجب أن يكون صورة JPG أو PNG أو WebP أو ملف PDF.");
      if (file && file.size > RECEIPT_MAX_MB * 1024 * 1024) return (msg.textContent = `حجم السند يتجاوز ${RECEIPT_MAX_MB} ميجابايت. اختر ملفاً أصغر.`);
      if (!file && !savedReceipt) return (msg.textContent = "ارفع صورة سند الدفع أولاً.");
      if (banks.length && !rf.bank_id.value) return (msg.textContent = "اختر الحساب البنكي الذي حولت إليه.");
      msg.textContent = "";
      btn.disabled = true;
      btn.textContent = file ? "جارٍ رفع السند…" : "جارٍ إرسال الطلب…";
      try {
        const path = file ? await uploadReceipt(file) : savedReceipt;
        const { error } = await sb.rpc("request_subscription", {
          p_hospital_id: h.id,
          p_plan_id: plan.id,
          p_period: rf.period.value,
          p_receipt_path: path,
          p_note: rf.note.value.trim() || null,
          p_payment_setting_id: banks.length ? Number(rf.bank_id.value) || null : null,
        });
        if (error) {
          btn.disabled = false;
          btn.textContent = "إرسال الطلب";
          return (msg.textContent = errMsg(error));
        }
        clearSaved();
        toast("أُرسل الطلب، بانتظار اعتماد مالك المنصة");
        show();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "إرسال الطلب";
        msg.textContent = errMsg(err);
      }
    });

    wireBankCopy(box);
  }

  async function sub(box, ok) {
    const [cur, plans, nDocs, nStaff, bankRes] = await Promise.all([
      sb.from("subscriptions")
        .select("status,billing_period,starts_at,ends_at,subscription_plans(id,name_ar,max_doctors,max_branches,max_staff,price_monthly,price_yearly,features,trial_days)")
        .eq("hospital_id", h.id).order("ends_at", { ascending: false }).limit(1),
      sb.from("subscription_plans")
        .select("id,name_ar,price_monthly,price_yearly,max_doctors,max_branches,max_staff,features,trial_days,is_active")
        .eq("is_active", true).order("price_monthly"),
      count(sb.from("doctors").select("id", { count: "exact", head: true }).eq("hospital_id", h.id).eq("is_active", true)),
      count(sb.from("hospital_staff").select("id", { count: "exact", head: true }).eq("hospital_id", h.id).eq("is_active", true)),
      sb.from("payment_settings").select("*").eq("is_active", true).order("sort_order"),
    ]);
    if (cur.error) throw cur.error;
    if (plans.error) throw plans.error;
    const banks = bankRes?.error ? [] : (bankRes?.data || []);

    let reqData = [];
    let reqDown = false;
    try {
      const rq = await sb.from("subscription_requests")
        .select("*")
        .eq("hospital_id", h.id).order("created_at", { ascending: false }).limit(8);
      if (rq.error) reqDown = true;
      else reqData = rq.data || [];
    } catch {
      reqDown = true;
    }
    if (!ok()) return;

    const s0 = cur.data[0];
    const current = s0?.subscription_plans || null;
    const pending = reqData.find((r) => r.status === "pending") || null;
    const history = reqData.filter((r) => r.status !== "pending");
    const lim = (v) => (v == null ? "غير محدود" : v);
    const use = (n, max) => `${n} من ${lim(max)}`;
    const money = (v) => `<bdi dir="ltr">$${Number(v || 0).toLocaleString()}</bdi>`;
    const date = (d) => esc(new Date(d).toLocaleDateString("ar"));
    const days = s0 ? Math.ceil((new Date(s0.ends_at) - new Date()) / 86400000) : null;
    const FEATURES = [
      ["qr_checkin", "تسجيل الحضور برمز QR"],
      ["queue", "إدارة الطابور وشاشة الانتظار"],
    ];

    const statusCard = s0
      ? `<section class="card subcur">
          <div class="subhead">
            <div><h2>${esc(current?.name_ar || "باقتك")}</h2>
              <span class="badge ${days > 0 ? "ok" : "warn"}">${esc(SUBSTATUS[s0.status] || s0.status)}</span></div>
            <div class="subleft"><small>${days > 0 ? "تنتهي بعد" : "انتهت قبل"}</small>
              <b>${Math.abs(days)} ${days > 0 ? "يوماً" : ""}</b>
              <small>${date(s0.ends_at)}</small></div>
          </div>
          <dl class="facts">
            <div><dt>الأطباء</dt><dd>${use(nDocs, current?.max_doctors)}</dd></div>
            <div><dt>الموظفون</dt><dd>${use(nStaff, current?.max_staff)}</dd></div>
            <div><dt>الدفع</dt><dd>${s0.billing_period === "yearly" ? "سنوي" : "شهري"}</dd></div>
          </dl>
          ${s0.starts_at ? `<p class="mut smallnote">بدأ الاشتراك في ${date(s0.starts_at)}</p>` : ""}
        </section>`
      : `<section class="card empty"><p>لا يوجد اشتراك مسجّل لمنشأتك.</p>
          <small class="mut">اختر إحدى الباقات أدناه وأرسل سند الدفع، وسيعتمده مالك المنصة.</small></section>`;

    const pendingCard = pending
      ? `<section class="card reqpending">
          <div class="subhead">
            <div><h2>طلب بانتظار الاعتماد</h2>
              <span class="badge warn">${esc(REQSTATUS.pending)}</span></div>
            <div class="subleft"><small>أُرسل في</small><b class="reqdate">${date(pending.created_at)}</b></div>
          </div>
          <dl class="facts">
            <div><dt>الباقة</dt><dd>${esc(pending.plan_name || "—")}</dd></div>
            <div><dt>الدورة</dt><dd>${pending.billing_period === "yearly" ? "سنوية" : "شهرية"}</dd></div>
            <div><dt>المبلغ</dt><dd>${money(pending.amount)}</dd></div>
          </dl>
          ${bankSnapshotHtml(pending) ? `<p class="mut smallnote">الحساب البنكي المختار: ${bankSnapshotHtml(pending)}</p>` : ""}
          ${pending.note ? `<p class="mut smallnote">ملاحظتك: ${esc(pending.note)}</p>` : ""}
          <div class="reqacts">
            ${pending.receipt_path ? `<button class="ghost sm" data-receipt="${esc(pending.receipt_path)}" type="button">عرض السند</button>` : ""}
            <button class="ghost sm danger" data-cancel="${pending.id}" type="button">سحب الطلب</button>
          </div>
          <p class="mut smallnote">لن يبدأ الاشتراك حتى يعتمد المالك السند. يمكنك سحب الطلب وإرسال غيره إذا كان السند غير واضح.</p>
        </section>`
      : "";

    const planCard = (p) => {
      const isCurrent = current && Number(p.id) === Number(current.id);
      const feats = FEATURES.filter(([k]) => p.features?.[k]).map(([, l]) => l);
      const label = reqDown ? "الطلبات غير مفعّلة" : pending ? "طلب قيد المراجعة" : isCurrent ? "تجديد هذه الباقة" : "اختيار هذه الباقة";
      return `<article class="card plan${isCurrent ? " current" : ""}">
        <div class="plan-h">
          <h3>${esc(p.name_ar)}</h3>
          ${isCurrent ? `<span class="badge ok">باقتك الحالية</span>` : ""}
        </div>
        <p class="plan-price">${money(p.price_monthly)} <small>شهرياً</small>
          ${Number(p.price_yearly || 0) > 0 ? `<span class="sep">·</span> ${money(p.price_yearly)} <small>سنوياً</small>` : ""}</p>
        <ul class="plan-specs">
          <li>الأطباء: ${lim(p.max_doctors)}</li>
          <li>الموظفون: ${lim(p.max_staff)}</li>
          ${p.trial_days ? `<li>تجربة مجانية ${p.trial_days} يوماً</li>` : ""}
        </ul>
        ${feats.length ? `<ul class="plan-feats">${feats.map((f) => `<li>${f}</li>`).join("")}</ul>` : ""}
        <button class="btn plan-pick" data-plan="${p.id}" type="button" ${pending || reqDown ? "disabled" : ""}>${label}</button>
      </article>`;
    };

    const historyCard = history.length
      ? `<section class="card reqhist">
          <h2>طلباتك السابقة</h2>
          <ul class="reqlist">${history.map((r) => `
            <li>
              <div><b>${esc(r.plan_name || "—")}</b>
                <small class="mut">${r.billing_period === "yearly" ? "سنوي" : "شهري"} · ${money(r.amount)} · ${date(r.created_at)}</small>
                ${bankSnapshotHtml(r) ? `<small class="mut">الحساب البنكي: ${bankSnapshotHtml(r)}</small>` : ""}
                ${r.review_note ? `<small class="mut">رد المالك: ${esc(r.review_note)}</small>` : ""}</div>
              <span class="badge ${r.status === "approved" ? "ok" : "off"}">${esc(REQSTATUS[r.status] || r.status)}</span>
            </li>`).join("")}</ul>
        </section>`
      : "";

    const setupNote = reqDown
      ? `<div class="card note"><p>طلبات الاشتراك غير مفعّلة على الخادم بعد. راجع مالك المنصة لتفعيلها.</p></div>`
      : "";

    const bankSection = banks.length
      ? `<section class="card sub-banks">
          <h2>الحسابات البنكية للتحويل</h2>
          <p class="mut smallnote">حوّل مبلغ الباقة إلى أحد الحسابات التالية، ثم اختر الباقة وارفع سند التحويل. يُفعّل الاشتراك بعد اعتماد مالك المنصة.</p>
          <div class="bank-list">${banks.map(bankCardHtml).join("")}</div>
        </section>`
      : "";

    box.innerHTML = `${statusCard}${pendingCard}${setupNote}${bankSection}
      <h2 class="sec">الباقات المتاحة</h2>
      ${plans.data.length ? `<div class="plans">${plans.data.map(planCard).join("")}</div>`
        : `<div class="card empty"><p>لا توجد باقات معروضة حالياً. تواصل مع مالك المنصة.</p></div>`}
      ${historyCard}`;
    setTitle("الاشتراك");
    wireBankCopy(box);

    box.querySelectorAll("[data-plan]").forEach((b) =>
      b.addEventListener("click", () => {
        const plan = plans.data.find((p) => Number(p.id) === Number(b.dataset.plan));
        if (plan) requestForm(box, plan, show);
      })
    );
    try {
      const pid = sessionStorage.getItem("tabeeb:reqform");
      const plan = pid && plans.data.find((p) => String(p.id) === pid);
      if (plan) return requestForm(box, plan, show);
    } catch {}

    box.querySelectorAll("[data-receipt]").forEach((b) =>
      b.addEventListener("click", () => viewReceipt(b.dataset.receipt))
    );
    const cancelBtn = box.querySelector("[data-cancel]");
    if (cancelBtn) cancelBtn.addEventListener("click", async () => {
      cancelBtn.disabled = true;
      const { error } = await sb.rpc("cancel_subscription_request", { p_id: Number(cancelBtn.dataset.cancel) });
      if (error) {
        cancelBtn.disabled = false;
        return toast(errMsg(error), false);
      }
      toast("تم سحب الطلب");
      show();
    });
  }

  draw();
}
