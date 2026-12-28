// TABEEB | المرحلة 8: لوحة المالك (المستشفيات، الاشتراكات، المدفوعات، المراجع، الدعم).
import { setTitle } from "./ui.js";
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const HSTATUS = { pending: "قيد المراجعة", active: "نشطة", suspended: "موقوفة", rejected: "مرفوضة", archived: "مؤرشفة" };
const FTYPE = { hospital: "مستشفى", clinic: "عيادة", dispensary: "مستوصف" };
const SUBSTATUS = { trial: "تجريبي", active: "نشط", expired: "منتهي", suspended: "معلّق", cancelled: "ملغى" };
const TABS = [
  ["home", "الرئيسية"], ["hospitals", "المستشفيات"], ["subreqs", "طلبات الاشتراك"],
  ["payments", "الحسابات البنكية"], ["plans", "الباقات"], ["geo", "المحافظات"], ["specs", "التخصصات"], ["ads", "الإعلانات"],
  ["reviews", "التقييمات"], ["notify", "الإشعارات"], ["tickets", "الدعم"],
];

function errMsg(e) {
  const m = String(e?.message || e || "");
  const map = [
    ["SLUG_TAKEN", "هذا المعرّف (slug) مستخدم مسبقاً، اختر غيره."],
    ["INVALID_SLUG", "المعرّف يجب أن يكون أحرفاً إنجليزية صغيرة وأرقاماً وشرطات فقط."],
    ["ACCOUNT_NOT_FOUND", "لم يُعثر على حساب بهذا الرقم أو البريد. يجب أن ينشئ حساباً في التطبيق أولاً."],
    ["ACCOUNT_ROLE_CONFLICT", "هذا الحساب له دور آخر ولا يمكن استخدامه مديراً."],
    ["PLAN_NOT_FOUND", "الباقة غير موجودة."],
    ["AD_NOT_FOUND", "الإعلان غير موجود أو رُوجع مسبقاً."],
    ["NOTE_REQUIRED", "اكتب السبب."],
    ["INVALID_RANGE", "المدة غير صحيحة."],
    ["REVIEW_NOT_FOUND", "التقييم غير موجود أو رُوجع مسبقاً."],
    ["TITLE_REQUIRED", "اكتب عنوان الإشعار."],
    ["HOSPITAL_NOT_FOUND", "المنشأة غير موجودة."],
    ["REQUEST_NOT_FOUND", "طلب الاشتراك غير موجود."],
    ["REQUEST_NOT_PENDING", "هذا الطلب روجع مسبقاً."],
    ["REQUEST_PENDING", "توجد مراجعة معلّقة أخرى لنفس المنشأة."],
    ["BANK_ACCOUNT_REQUIRED", "اختر الحساب البنكي الذي حوّلت إليه."],
    ["BANK_ACCOUNT_NOT_FOUND", "الحساب البنكي المختار غير متاح. اختر حساباً آخر."],
    ["INVALID_RANGE", "المدة غير صحيحة."],
    ["INVALID_AMOUNT", "المبلغ غير صحيح."],
    ["FORBIDDEN", "ليست لديك صلاحية لهذا الإجراء."],
    ["duplicate", "هذا السجل موجود مسبقاً."],
  ];
  for (const [k, v] of map) if (m.includes(k)) return v;
  if (m.includes("Failed to fetch")) return "تعذر الاتصال. تحقق من الإنترنت.";
  if (/schema cache|column .*swift/i.test(m)) return "قاعدة البيانات تحتاج تحديثاً: شغّل payment-settings.sql المحدّث في Supabase ثم أعد المحاولة.";
  if (/payment_bank_name|payment_account_|payment_iban|payment_currency|payment_note/i.test(m)) return "قاعدة البيانات تحتاج تحديثاً: شغّل payment-settings.sql المحدّث في Supabase.";
  return "تعذر تنفيذ العملية. حاول مرة أخرى.";
}

const CUR_LABEL = { YER: "ريال يمني", SAR: "ريال سعودي", USD: "دولار أمريكي" };
const curLabel = (c) => CUR_LABEL[c] || c || "";
const bankSnap = (r) => {
  if (!r) return "";
  const bits = [];
  if (r.payment_bank_name) bits.push(`البنك: ${esc(r.payment_bank_name)}`);
  if (r.payment_account_name) bits.push(`صاحب الحساب: ${esc(r.payment_account_name)}`);
  if (r.payment_account_number) bits.push(`رقم الحساب: <span dir="ltr">${esc(r.payment_account_number)}</span>`);
  if (r.payment_iban) bits.push(`الآيبان: <span dir="ltr">${esc(r.payment_iban)}</span>`);
  if (r.payment_currency) bits.push(`العملة: ${esc(curLabel(r.payment_currency))}`);
  return bits.join(" · ");
};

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

export async function renderOwnerPanel(ctx, profile) {
  const { sb, app, stale, logout } = ctx;
  const TAB_KEY = "tabeeb:tab:owner";
  let tab = readTab(TAB_KEY, "home", TABS.map(([k]) => k));
  let seq = 0;

  function draw() {
    setTitle("لوحة المالك");
    app.innerHTML = `
    <header class="top ptop"><div class="who"><span class="brand">طبيب | TABEEB</span><small class="who-name">مالك المنصة · ${esc(profile.full_name)}</small></div>
      <nav><button class="ghost out-btn" id="out" type="button"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg> خروج</button></nav></header>
    <div class="tabbar">${TABS.map(([k, l]) => `<button type="button" class="tb ${k === tab ? "on" : ""}" data-tab="${k}" aria-pressed="${k === tab}">${l}</button>`).join("")}</div>
    <main class="wrap" id="tabc"></main>`;
    app.querySelector("#out").addEventListener("click", logout);
    app.querySelectorAll(".tb").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; saveTab(TAB_KEY, tab); draw(); }));
    show();
  }

  async function show() {
    const my = ++seq;
    const ok = () => my === seq && !stale();
    const box = app.querySelector("#tabc");
    if (!box) return;
    const fail = (offline) => {
      if (!ok()) return;
      box.innerHTML = `<div class="card empty"><p>${offline ? "لا يوجد اتصال بالإنترنت. تعذر تحميل البيانات." : "تعذر تحميل البيانات."}</p>
        <button class="btn" type="button" id="oretry">إعادة المحاولة</button></div>`;
      box.querySelector("#oretry")?.addEventListener("click", () => { if (ok()) show(); });
    };
    // دون إنترنت: حالة عدم الاتصال فوراً (بدل انتظار إعادة محاولات الشبكة) مع إعادة المحاولة
    if (typeof navigator !== "undefined" && navigator.onLine === false) return fail(true);
    box.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;
    try {
      await { home, hospitals, subreqs, payments, plans, geo, specs, ads, reviews, notify, tickets }[tab](box, ok);
    } catch (e) {
      if (ok()) {
        const offline = typeof navigator !== "undefined" && navigator.onLine === false || /Failed to fetch|FetchError|NetworkError|network error|Load failed|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|timed out|timeout/i.test(`${e?.name || ""} ${e?.message || e || ""}`);
        fail(offline);
      }
    }
  }

  // ================================================================ الرئيسية
  async function home(box, ok) {
    const [stats, reqs] = await Promise.all([
      sb.rpc("owner_dashboard_stats"),
      sb.from("subscription_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    ]);
    if (stats.error) throw stats.error;
    if (!ok()) return;
    const s = stats.data;
    const pendingReqs = reqs.error ? 0 : reqs.count || 0;
    const stat = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
    box.innerHTML = `
      <div class="stats">
        ${stat(s.hospitals_total + s.clinics_total, "المنشآت")}${stat(s.active_hospitals, "نشطة")}
        ${stat(s.pending_hospitals, "بانتظار المراجعة")}${stat(s.doctors_total, "الأطباء")}
        ${stat(s.patients_total, "المرضى")}${stat(s.appointments_today, "حجوزات اليوم")}
        ${stat(s.subs_active, "اشتراكات سارية")}${stat(s.subs_expired, "اشتراكات منتهية")}
      </div>
      <section class="card"><h2>الإيرادات</h2>
        <p class="info">الإجمالي: ${Number(s.revenue_total).toLocaleString()} $</p>
        <p class="info">آخر 30 يوماً: ${Number(s.revenue_30d).toLocaleString()} $</p></section>
      ${s.pending_hospitals ? `<div class="banner">يوجد ${s.pending_hospitals} طلب تسجيل بانتظار المراجعة. <a href="#" id="go1">عرضها</a></div>` : ""}
      ${pendingReqs ? `<div class="banner">يوجد ${pendingReqs} طلب اشتراك بانتظار اعتمادك. <a href="#" id="go2">عرضها</a></div>` : ""}
      ${s.open_tickets ? `<div class="card note"><p>تذاكر دعم مفتوحة: ${s.open_tickets}</p></div>` : ""}`;
    box.querySelector("#go1")?.addEventListener("click", (e) => { e.preventDefault(); tab = "hospitals"; draw(); });
    box.querySelector("#go2")?.addEventListener("click", (e) => { e.preventDefault(); tab = "subreqs"; draw(); });
  }

  // ================================================================ المستشفيات
  async function hospitals(box, ok) {
    const { data, error } = await sb
      .from("hospitals")
      .select("id,slug,name_ar,facility_type,status,phone,cities(name_ar),subscriptions(status,ends_at,subscription_plans(name_ar))")
      .order("created_at", { ascending: false });
    if (error) throw error;
    if (!ok()) return;

    const row = (h) => {
      const sub = (h.subscriptions || []).sort((a, b) => new Date(b.ends_at) - new Date(a.ends_at))[0];
      return `<div class="card">
        <strong>${esc(h.name_ar)}</strong> <span class="badge ${h.status === "active" ? "ok" : h.status === "pending" ? "warn" : "off"}">${HSTATUS[h.status]}</span>
        <small class="mut">${esc(FTYPE[h.facility_type])} · ${esc(h.cities?.name_ar || "")} · <span dir="ltr">${esc(h.phone || "")}</span></small>
        ${sub ? `<p class="info">الاشتراك: ${esc(sub.subscription_plans?.name_ar || "")} · ${SUBSTATUS[sub.status] || sub.status} · ينتهي ${esc(new Date(sub.ends_at).toLocaleDateString("ar"))}</p>` : `<p class="info mut">لا يوجد اشتراك</p>`}
        <div class="acts">
          ${h.status === "pending" ? `<button class="btn sm" data-st="${esc(h.id)}" data-v="active" type="button">اعتماد</button><button class="ghost sm" data-st="${esc(h.id)}" data-v="rejected" type="button">رفض</button>` : ""}
          ${h.status === "active" ? `<button class="ghost sm" data-st="${esc(h.id)}" data-v="suspended" type="button">إيقاف</button>` : ""}
          ${h.status === "suspended" ? `<button class="btn sm" data-st="${esc(h.id)}" data-v="active" type="button">إعادة تفعيل</button>` : ""}
          <a class="ghost sm" href="#/hospitals/${esc(h.slug)}" target="_blank">معاينة</a>
          <button class="ghost sm" data-sub="${esc(h.id)}" type="button">الاشتراك</button>
        </div></div>`;
    };

    box.innerHTML = `<button class="btn" id="addh" type="button">+ تسجيل منشأة جديدة</button>
      <div style="margin-top:12px">${data.length ? data.map(row).join("") : `<div class="card empty"><p>لا توجد منشآت.</p></div>`}</div>`;

    box.querySelector("#addh").addEventListener("click", () => hospitalForm(box));
    box.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", async () => {
      const label = { active: "اعتماد/تفعيل", rejected: "رفض", suspended: "إيقاف" }[b.dataset.v];
      if (!confirm(`تأكيد: ${label} هذه المنشأة؟`)) return;
      b.disabled = true;
      const { error: er } = await sb.rpc("owner_set_hospital_status", { p_hospital_id: b.dataset.st, p_status: b.dataset.v });
      if (er) { b.disabled = false; return toast(errMsg(er), false); }
      toast("تم التحديث");
      show();
    }));
    box.querySelectorAll("[data-sub]").forEach((b) => b.addEventListener("click", () => subForm(box, b.dataset.sub, data.find((h) => h.id === b.dataset.sub))));
  }

  async function hospitalForm(box) {
    const [{ data: cities }, { data: areas }, { data: pls }] = await Promise.all([
      sb.from("cities").select("id,name_ar").eq("is_active", true).order("name_ar"),
      sb.from("areas").select("id,city_id,name_ar").eq("is_active", true).order("name_ar"),
      sb.from("subscription_plans").select("code,name_ar").eq("is_active", true),
    ]);
    const areaOpts = (cid) => (areas || []).filter((a) => String(a.city_id) === String(cid))
      .map((a) => `<option value="${a.id}">${esc(a.name_ar)}</option>`).join("");
    box.innerHTML = `<form id="hf" class="card" novalidate>
      <h2>تسجيل منشأة جديدة</h2>
      <label>الاسم<input name="name" required></label>
      <label>المعرّف (slug، أحرف إنجليزية صغيرة وأرقام وشرطات)<input name="slug" dir="ltr" pattern="[a-z0-9-]+" autocapitalize="off" autocorrect="off" spellcheck="false" required></label>
      <label>النوع<select name="type"><option value="hospital">مستشفى</option><option value="clinic">عيادة</option><option value="dispensary">مستوصف</option></select></label>
      <label>المحافظة<select name="city"><option value="">—</option>${(cities || []).map((c) => `<option value="${c.id}">${esc(c.name_ar)}</option>`).join("")}</select></label>
      <label>المديرية<select name="area"><option value="">اختر المحافظة أولاً</option></select></label>
      <label>رقم التواصل<input name="phone" dir="ltr" inputmode="tel"></label>
      <label>العنوان<input name="address"></label>
      <label>الباقة<select name="plan">${(pls || []).map((p) => `<option value="${p.code}">${esc(p.name_ar)}</option>`).join("")}</select></label>
      <label>حساب مدير المنشأة (هاتف أو بريد لحساب موجود في التطبيق)<input name="admin" dir="ltr" required></label>
      <p class="msg" id="hmsg" role="alert"></p>
      <button class="btn" type="submit">تسجيل</button>
      <button class="ghost wide" id="hcancel" type="button">رجوع</button></form>`;
    box.querySelector("#hcancel").addEventListener("click", show);
    const hf = box.querySelector("#hf");
    hf.city.addEventListener("change", () => {
      hf.area.innerHTML = hf.city.value
        ? `<option value="">— بدون مديرية محددة —</option>${areaOpts(hf.city.value)}`
        : `<option value="">اختر المحافظة أولاً</option>`;
    });
    hf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      const msg = box.querySelector("#hmsg");
      if ((x.name || "").trim().length < 2) return (msg.textContent = "اكتب اسم المنشأة.");
      x.slug = (x.slug || "").trim().toLowerCase();
      if (!/^[a-z0-9-]+$/.test(x.slug)) return (msg.textContent = "المعرّف يُقبل بأحرف إنجليزية صغيرة وأرقام وشرطات فقط، بلا مسافات.");
      if (!(x.admin || "").trim()) return (msg.textContent = "اكتب حساب مدير المنشأة.");
      msg.textContent = "";
      const { error } = await sb.rpc("owner_create_hospital", {
        p_slug: x.slug.trim(), p_name: x.name.trim(), p_facility_type: x.type,
        p_city_id: x.city ? Number(x.city) : null, p_area_id: x.area ? Number(x.area) : null,
        p_phone: x.phone?.trim() || null, p_address: x.address?.trim() || null,
        p_admin_identifier: x.admin.trim(), p_plan_code: x.plan,
      });
      if (error) return (msg.textContent = errMsg(error));
      toast("تم تسجيل المنشأة، بانتظار اعتمادها");
      show();
    });
  }

  async function subForm(box, hid, h) {
    const { data: pls } = await sb.from("subscription_plans").select("id,code,name_ar,price_monthly,price_yearly").eq("is_active", true);
    box.innerHTML = `<form id="sf" class="card" novalidate>
      <h2>اشتراك: ${esc(h?.name_ar || "")}</h2>
      <label>الباقة<select name="plan">${(pls || []).map((p) => `<option value="${p.id}" data-m="${p.price_monthly}" data-y="${p.price_yearly}">${esc(p.name_ar)}</option>`).join("")}</select></label>
      <label>الدورة<select name="period"><option value="monthly">شهري</option><option value="yearly">سنوي</option></select></label>
      <label>عدد الأيام<input name="days" type="number" min="1" value="30" inputmode="numeric" required></label>
      <label>المبلغ المدفوع ($)<input name="price" type="number" min="0" step="0.01" value="0" inputmode="decimal"></label>
      <label>طريقة الدفع<select name="method"><option value="">بدون دفعة الآن</option><option value="cash">نقداً</option><option value="bank_transfer">تحويل بنكي</option><option value="other">أخرى</option></select></label>
      <label>مرجع الدفع (اختياري)<input name="ref"></label>
      <p class="msg" id="smsg" role="alert"></p>
      <button class="btn" type="submit">تفعيل/تجديد الاشتراك</button>
      <button class="ghost wide" id="scancel" type="button">رجوع</button></form>`;
    box.querySelector("#scancel").addEventListener("click", show);
    const pf = box.querySelector("#sf");
    pf.plan.addEventListener("change", () => {
      const o = pf.plan.selectedOptions[0];
      pf.price.value = pf.period.value === "yearly" ? o.dataset.y : o.dataset.m;
    });
    pf.period.addEventListener("change", () => pf.plan.dispatchEvent(new Event("change")));
    pf.plan.dispatchEvent(new Event("change"));
    pf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(pf));
      const msg = box.querySelector("#smsg");
      if (!(Number(x.days) > 0)) return (msg.textContent = "عدد الأيام غير صحيح.");
      msg.textContent = "";
      const { error } = await sb.rpc("owner_set_subscription", {
        p_hospital_id: hid, p_plan_id: Number(x.plan), p_period: x.period, p_days: Number(x.days),
        p_price: Number(x.price) || 0, p_method: x.method || null, p_reference: x.ref?.trim() || null, p_discount_note: null,
      });
      if (error) return (msg.textContent = errMsg(error));
      toast("تم تحديث الاشتراك");
      show();
    });
  }

  // ================================================================ الباقات
  async function plans(box, ok) {
    const { data, error } = await sb.from("subscription_plans").select("id,code,name_ar,price_monthly,price_yearly,max_doctors,max_branches,max_staff,trial_days,is_active,features").order("price_monthly");
    if (error) throw error;
    if (!ok()) return;
    box.innerHTML = `<button class="btn" id="addp" type="button">+ باقة جديدة</button>
      <div style="margin-top:12px">${data.map((p) => `
      <div class="card">
        <strong>${esc(p.name_ar)}</strong> ${p.is_active ? "" : `<span class="badge off">موقوفة</span>`}
        <small class="mut">شهري ${p.price_monthly}$ · سنوي ${p.price_yearly}$ · أطباء ${p.max_doctors ?? "غير محدود"} · موظفون ${p.max_staff ?? "غير محدود"}</small>
        <div class="acts"><button class="ghost sm" data-edit="${p.id}" type="button">تعديل</button></div>
      </div>`).join("")}</div>`;
    box.querySelector("#addp").addEventListener("click", () => planForm(box, null));
    box.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => planForm(box, data.find((p) => p.id === Number(b.dataset.edit)))));
  }

  function planForm(box, p) {
    const v = p || { price_monthly: 0, price_yearly: 0, trial_days: 14, is_active: true };
    box.innerHTML = `<form id="pf" class="card" novalidate>
      <h2>${p ? "تعديل باقة" : "باقة جديدة"}</h2>
      <label>الرمز (code، إنجليزي)<input name="code" dir="ltr" value="${esc(v.code)}" ${p ? "readonly" : ""} autocapitalize="off" autocorrect="off" spellcheck="false" required></label>
      <label>الاسم<input name="name" value="${esc(v.name_ar)}" required></label>
      <label>السعر الشهري ($)<input name="pm" type="number" min="0" step="0.01" value="${esc(v.price_monthly)}" inputmode="decimal" required></label>
      <label>السعر السنوي ($)<input name="py" type="number" min="0" step="0.01" value="${esc(v.price_yearly)}" inputmode="decimal" required></label>
      <label>الحد الأقصى للأطباء (فارغ = غير محدود)<input name="md" type="number" min="1" value="${esc(v.max_doctors)}" inputmode="numeric"></label>
      <label>الحد الأقصى للموظفين<input name="ms" type="number" min="1" value="${esc(v.max_staff)}" inputmode="numeric"></label>
      <label>أيام التجربة المجانية<input name="trial" type="number" min="0" value="${esc(v.trial_days)}" inputmode="numeric" required></label>
      <label class="chk"><input type="checkbox" name="qr" ${v.features?.qr_checkin ? "checked" : ""}> تشمل QR والحضور</label>
      <label class="chk"><input type="checkbox" name="queue" ${v.features?.queue ? "checked" : ""}> تشمل الطوابير</label>
      <label class="chk"><input type="checkbox" name="active" ${v.is_active ? "checked" : ""}> الباقة فعّالة</label>
      <p class="msg" id="pmsg" role="alert"></p>
      <button class="btn" type="submit">حفظ</button>
      <button class="ghost wide" id="pcancel" type="button">رجوع</button></form>`;
    box.querySelector("#pcancel").addEventListener("click", show);
    box.querySelector("#pf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      const msg = box.querySelector("#pmsg");
      x.code = (x.code || "").trim().toLowerCase();
      if (!/^[a-z0-9_-]+$/.test(x.code)) return (msg.textContent = "الرمز يُقبل بأحرف إنجليزية وأرقام وشرطات فقط، بلا مسافات.");
      if ((x.name || "").trim().length < 2) return (msg.textContent = "اكتب اسم الباقة.");
      msg.textContent = "";
      const row = {
        code: x.code.trim(), name_ar: x.name.trim(),
        price_monthly: Number(x.pm) || 0, price_yearly: Number(x.py) || 0,
        max_doctors: x.md === "" ? null : Number(x.md), max_branches: v.max_branches ?? null,
        max_staff: x.ms === "" ? null : Number(x.ms), trial_days: Number(x.trial) || 0,
        features: { qr_checkin: !!x.qr, queue: !!x.queue, booking: true, schedules: true },
        is_active: !!x.active,
      };
      const { error } = p ? await sb.from("subscription_plans").update(row).eq("id", p.id) : await sb.from("subscription_plans").insert(row);
      if (error) return (msg.textContent = errMsg(error));
      toast("تم الحفظ");
      show();
    });
  }

  // ================================================================ طلبات الاشتراك
  const REQSTATUS = { pending: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض", cancelled: "ملغى" };

  async function subreqs(box, ok) {
    const { data, error } = await sb.from("subscription_requests")
      .select("*")
      .order("created_at", { ascending: false }).limit(100);
    if (error) {
      if (!ok()) return;
      if (/PGRST205|42P01|does not exist/i.test(error.message || "")) {
        box.innerHTML = `<div class="card note"><p>جدول طلبات الاشتراك غير موجود بعد. شغّل ملف <code>subscription-requests.sql</code> في Supabase ← SQL Editor.</p></div>`;
        return;
      }
      throw error;
    }

    const ids = [...new Set(data.map((r) => r.hospital_id))];
    let names = {};
    if (ids.length) {
      const { data: hs } = await sb.from("hospitals").select("id,name_ar").in("id", ids);
      names = Object.fromEntries((hs || []).map((x) => [x.id, x.name_ar]));
    }
    if (!ok()) return;

    const money = (v) => `<bdi dir="ltr">$${Number(v || 0).toLocaleString()}</bdi>`;
    const date = (d) => esc(new Date(d).toLocaleDateString("ar"));
    const receiptBtn = (r) => (r.receipt_path
      ? `<button class="ghost sm" data-receipt="${esc(r.receipt_path)}" type="button">عرض السند</button>` : "");
    const pending = data.filter((r) => r.status === "pending");
    const done = data.filter((r) => r.status !== "pending");

    const pendingCard = (r) => `<div class="card reqpending">
      <strong>${esc(names[r.hospital_id] || "منشأة")}</strong> <span class="badge warn">${REQSTATUS.pending}</span>
      <small class="mut">الباقة: ${esc(r.plan_name || "—")} · ${r.billing_period === "yearly" ? "سنوي" : "شهري"} · ${money(r.amount)} · ${date(r.created_at)}</small>
      ${bankSnap(r) ? `<p class="info">الحساب البنكي المختار: ${bankSnap(r)}</p>` : (r.payment_setting_id ? `<p class="mut smallnote">الحساب البنكي: بيانات الحساب غير محفوظة لهذا الطلب القديم.</p>` : "")}
      ${r.note ? `<p class="info">ملاحظة المنشأة: ${esc(r.note)}</p>` : ""}
      <label>ملاحظة الاعتماد أو سبب الرفض<input id="rn-${r.id}" maxlength="300" placeholder="سبب الرفض يظهر لمدير المنشأة"></label>
      <p class="msg" id="rm-${r.id}" role="alert"></p>
      <div class="acts">${receiptBtn(r)}
        <button class="btn sm" data-ok="${r.id}" type="button">اعتماد وتفعيل</button>
        <button class="ghost sm" data-no="${r.id}" type="button">رفض</button></div>
    </div>`;

    const doneRow = (r) => `<div class="rowx">
      <span><b>${esc(names[r.hospital_id] || "منشأة")}</b>
        <small class="mut">${esc(r.plan_name || "—")} · ${money(r.amount)} · ${date(r.created_at)}</small>
        ${bankSnap(r) ? `<small class="mut">الحساب البنكي: ${bankSnap(r)}</small>` : ""}
        ${r.review_note ? `<small class="mut">ملاحظة: ${esc(r.review_note)}</small>` : ""}</span>
      <span class="badge ${r.status === "approved" ? "ok" : "off"}">${esc(REQSTATUS[r.status] || r.status)}</span>
    </div>`;

    box.innerHTML = pending.length
      ? `<h2 class="sec">بانتظار الاعتماد (${pending.length})</h2>${pending.map(pendingCard).join("")}`
      : `<div class="card empty"><p>لا توجد طلبات اشتراك بانتظار الاعتماد.</p></div>`;
    if (done.length) box.innerHTML += `<h2 class="sec">طلبات مراجَعة</h2><div class="card">${done.map(doneRow).join("")}</div>`;

    const review = async (id, approve) => {
      const note = box.querySelector(`#rn-${id}`)?.value.trim() || null;
      const msg = box.querySelector(`#rm-${id}`);
      if (!approve && !note) return toast("اكتب سبب الرفض ليظهر لمدير المنشأة.", false);
      if (approve && !confirm("اعتماد الطلب وتفعيل الباقة على المنشأة الآن؟")) return;
      if (msg) msg.textContent = "";
      const { error: er } = await sb.rpc("owner_review_subscription_request", { p_id: id, p_approve: approve, p_note: note });
      if (er) {
        const raw = [er.message, er.details, er.hint].filter(Boolean).join(" · ");
        if (msg) msg.textContent = raw || errMsg(er);
        return toast(errMsg(er), false);
      }
      toast(approve ? "تم اعتماد الاشتراك" : "تم رفض الطلب");
      show();
    };
    box.querySelectorAll("[data-ok]").forEach((b) => b.addEventListener("click", () => review(Number(b.dataset.ok), true)));
    box.querySelectorAll("[data-no]").forEach((b) => b.addEventListener("click", () => review(Number(b.dataset.no), false)));
    box.querySelectorAll("[data-receipt]").forEach((b) => b.addEventListener("click", async () => {
      const { data: sg, error: er } = await sb.storage.from("payment-receipts").createSignedUrl(b.dataset.receipt, 600);
      if (er || !sg?.signedUrl) return toast("تعذر فتح السند: " + (er?.message || "الملف غير موجود"), false);
      const a = document.createElement("a");
      a.href = sg.signedUrl; a.target = "_blank"; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
    }));
  }

  // ================================================================ الحسابات البنكية
  async function payments(box, ok) {
    if (profile.role !== "super_admin") {
      box.innerHTML = `<div class="card note"><p>هذه الصفحة مخصصة لمالك المنصة فقط.</p></div>`;
      return;
    }

    const { data, error } = await sb.from("payment_settings")
      .select("*")
      .order("sort_order");
    if (error) {
      if (!ok()) return;
      if (/PGRST205|42P01|does not exist/i.test(error.message || "")) {
        box.innerHTML = `<div class="card note"><p>جدول الحسابات البنكية غير موجود بعد. شغّل ملف <code>payment-settings.sql</code> في Supabase ← SQL Editor.</p></div>`;
        return;
      }
      throw error;
    }
    if (!ok()) return;

    const money = (v) => `<bdi dir="ltr">${Number(v || 0).toLocaleString()}</bdi>`;
    const date = (d) => esc(new Date(d).toLocaleDateString("ar"));
    const banks = data || [];

    const row = (b) => `<div class="card">
      <strong>${esc(b.bank_name)}</strong> <span class="badge ${b.is_active ? "ok" : "off"}">${b.is_active ? "فعال" : "متوقف"}</span>
      <small class="mut">${esc(b.account_name)} · <span dir="ltr">${esc(b.account_number)}</span>
        ${b.iban ? `· IBAN: <span dir="ltr">${esc(b.iban)}</span>` : ""}
        · ${curLabel(b.currency)}
        ${b.swift ? `· SWIFT: <span dir="ltr">${esc(b.swift)}</span>` : ""}</small>
      ${b.note ? `<p class="mut smallnote">${esc(b.note)}</p>` : ""}
      <div class="acts">
        <button class="ghost sm" data-edit="${b.id}" type="button">تعديل</button>
        <button class="ghost sm" data-tog="${b.id}" data-v="${b.is_active ? 0 : 1}" type="button">${b.is_active ? "إيقاف" : "تفعيل"}</button>
        <button class="ghost sm danger" data-del="${b.id}" type="button">حذف</button>
      </div>
    </div>`;

    box.innerHTML = `
      <h2 class="sec">الحسابات البنكية</h2>
      <button class="btn" id="addbank" type="button">+ إضافة حساب بنكي جديد</button>
      <div style="margin-top:12px">${banks.length ? banks.map(row).join("") : `<div class="card empty"><p>لا توجد حسابات بنكية مضافة.</p></div>`}</div>`;

    box.querySelector("#addbank").addEventListener("click", () => bankForm(box, null));
    box.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => bankForm(box, banks.find((x) => x.id === Number(b.dataset.edit)))));
    box.querySelectorAll("[data-tog]").forEach((b) => b.addEventListener("click", async () => {
      const id = Number(b.dataset.id || b.dataset.tog);
      const v = b.dataset.v === "1";
      const { error: er } = await sb.from("payment_settings").update({ is_active: v }).eq("id", id);
      if (er) return toast(errMsg(er), false);
      toast(v ? "تم تفعيل الحساب" : "تم إيقاف الحساب");
      draw();
    }));
    box.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      const id = Number(b.dataset.del);
      if (!confirm("تأكيد حذف الحساب البنكي؟")) return;
      const { error: er } = await sb.from("payment_settings").delete().eq("id", id);
      if (er) return toast(errMsg(er), false);
      toast("تم الحذف");
      draw();
    }));
  }

  function bankForm(box, p) {
    const isEdit = !!p;
    const html = `<div class="card">
      <h3>${isEdit ? "تعديل حساب بنكي" : "إضافة حساب بنكي جديد"}</h3>
      <form id="bankf" novalidate>
        <label>اسم البنك<input name="bank_name" required value="${esc(p?.bank_name || "")}"></label>
        <label>اسم صاحب الحساب<input name="account_name" required value="${esc(p?.account_name || "")}"></label>
        <label>رقم الحساب<input name="account_number" required value="${esc(p?.account_number || "")}"></label>
        <label>رقم الآيبان (اختياري)<input name="iban" value="${esc(p?.iban || "")}"></label>
        <label>العملة<select name="currency">
          <option value="YER" ${p?.currency === "YER" ? "selected" : ""}>ريال يمني</option>
          <option value="SAR" ${p?.currency === "SAR" ? "selected" : ""}>ريال سعودي</option>
          <option value="USD" ${p?.currency === "USD" ? "selected" : ""}>دولار أمريكي</option>
        </select></label>
        <label>كود سويفت (اختياري)<input name="swift" value="${esc(p?.swift || "")}"></label>
        <label>ملاحظة<input name="note" value="${esc(p?.note || "")}"></label>
        <label>تفعيل<input type="checkbox" name="is_active" ${p?.is_active !== false ? "checked" : ""}></label>
        <p class="msg" id="bankmsg" role="alert"></p>
        <button class="btn" type="submit">${isEdit ? "تحديث" : "إضافة"}</button>
        <button class="ghost wide" id="bankcancel" type="button">إلغاء</button>
      </form>
    </div>`;
    box.innerHTML = html;

    const f = box.querySelector("#bankf");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const val = (k) => String(fd.get(k) || "").trim();
      const msg = box.querySelector("#bankmsg");
      msg.textContent = "";
      const bank_name = val("bank_name");
      const account_name = val("account_name");
      const account_number = val("account_number");
      if (!bank_name || !account_name || !account_number) {
        msg.textContent = "أكمل اسم البنك واسم صاحب الحساب ورقم الحساب.";
        return;
      }
      const row = {
        bank_name,
        account_name,
        account_number,
        iban: val("iban") || null,
        currency: fd.get("currency") || "YER",
        swift: val("swift") || null,
        note: val("note") || null,
        is_active: fd.get("is_active") === "on",
      };
      const { error } = isEdit
        ? await sb.from("payment_settings").update(row).eq("id", p.id)
        : await sb.from("payment_settings").insert(row);
      if (error) return (msg.textContent = errMsg(error));
      toast(isEdit ? "تم التحديث" : "تم الإضافة");
      draw();
    });
    box.querySelector("#bankcancel").addEventListener("click", draw);
  }

  // ================================================================ المحافظات والمديريات
  async function geo(box, ok) {
    const { data: cities, error } = await sb.from("cities").select("id,name_ar,is_active,areas(id,name_ar,is_active)").order("name_ar");
    if (error) throw error;
    if (!ok()) return;
    box.innerHTML = `
      <form id="cf" class="card" novalidate><h2>إضافة محافظة</h2>
        <label>اسم المحافظة<input name="name" required></label><button class="btn" type="submit">إضافة</button></form>
      ${cities.map((c) => `<div class="card">
        <strong>${esc(c.name_ar)}</strong> ${c.is_active ? "" : `<span class="badge off">موقوفة</span>`}
        <button class="ghost sm" data-togc="${c.id}" data-v="${!c.is_active}" type="button">${c.is_active ? "إيقاف" : "تفعيل"}</button>
        <details class="geoareas"><summary>المديريات (${(c.areas || []).length})</summary>
          <div>${(c.areas || []).length ? (c.areas || []).map((a) => `<div class="rowx"><span>${esc(a.name_ar)} ${a.is_active ? "" : `<span class="badge off">موقوفة</span>`}</span>
            <button class="ghost sm" data-toga="${a.id}" data-v="${!a.is_active}" type="button">${a.is_active ? "إيقاف" : "تفعيل"}</button></div>`).join("") : `<p class="mut">لا توجد مديريات بعد.</p>`}</div>
        </details>
        <form class="sub-form" data-areaf="${c.id}"><input name="name" placeholder="اسم مديرية جديدة" required><button class="btn sm" type="submit">إضافة مديرية</button></form>
      </div>`).join("")}`;
    box.querySelector("#cf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = String(new FormData(e.target).get("name") || "").trim();
      if (!name) return;
      const { error: er } = await sb.from("cities").insert({ name_ar: name });
      er ? toast(errMsg(er), false) : (toast("تمت الإضافة"), show());
    });
    box.querySelectorAll("[data-areaf]").forEach((f) => f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = String(new FormData(f).get("name") || "").trim();
      if (!name) return;
      const { error: er } = await sb.from("areas").insert({ city_id: Number(f.dataset.areaf), name_ar: name });
      er ? toast(errMsg(er), false) : (toast("تمت الإضافة"), show());
    }));
    box.querySelectorAll("[data-togc]").forEach((b) => b.addEventListener("click", async () => {
      const { error: er } = await sb.from("cities").update({ is_active: b.dataset.v === "true" }).eq("id", b.dataset.togc);
      er ? toast(errMsg(er), false) : show();
    }));
    box.querySelectorAll("[data-toga]").forEach((b) => b.addEventListener("click", async () => {
      const { error: er } = await sb.from("areas").update({ is_active: b.dataset.v === "true" }).eq("id", b.dataset.toga);
      er ? toast(errMsg(er), false) : show();
    }));
  }

  // ================================================================ التخصصات
  async function specs(box, ok) {
    const { data, error } = await sb.from("specialties").select("id,name_ar,slug,is_active,sort_order").order("sort_order");
    if (error) throw error;
    if (!ok()) return;
    box.innerHTML = `
      <form id="sf" class="card" novalidate><h2>إضافة تخصص</h2>
        <label>الاسم<input name="name" required></label>
        <label>المعرّف (slug، إنجليزي)<input name="slug" dir="ltr" pattern="[a-z0-9-]+" autocapitalize="off" autocorrect="off" spellcheck="false" required></label>
        <button class="btn" type="submit">إضافة</button></form>
      ${data.map((s) => `<div class="rowx"><span>${esc(s.name_ar)} ${s.is_active ? "" : `<span class="badge off">موقوف</span>`}</span>
        <button class="ghost sm" data-tog="${s.id}" data-v="${!s.is_active}" type="button">${s.is_active ? "إيقاف" : "تفعيل"}</button></div>`).join("")}`;
    box.querySelector("#sf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      x.slug = (x.slug || "").trim().toLowerCase();
      if ((x.name || "").trim().length < 2 || !/^[a-z0-9-]+$/.test(x.slug)) return toast("تحقق من الاسم والمعرّف (أحرف إنجليزية صغيرة وأرقام وشرطات فقط).", false);
      const { error: er } = await sb.from("specialties").insert({ name_ar: x.name.trim(), slug: x.slug.trim(), sort_order: data.length + 1 });
      er ? toast(errMsg(er), false) : (toast("تمت الإضافة"), show());
    });
    box.querySelectorAll("[data-tog]").forEach((b) => b.addEventListener("click", async () => {
      const { error: er } = await sb.from("specialties").update({ is_active: b.dataset.v === "true" }).eq("id", b.dataset.tog);
      er ? toast(errMsg(er), false) : show();
    }));
  }

  // ================================================================ مراجعة الإعلانات
  async function ads(box, ok) {
    const KIND = { announcement: "إعلان", offer: "عرض طبي", new_doctor: "طبيب جديد", new_department: "قسم جديد", news: "خبر" };
    const { data, error } = await sb.from("advertisements").select("*,hospitals(name_ar)").order("status", { ascending: true }).order("created_at", { ascending: false });
    if (error) throw error;
    if (!ok()) return;
    const cls = { pending: "warn", approved: "ok", rejected: "off" };
    const lbl = { pending: "قيد المراجعة", approved: "معتمد", rejected: "مرفوض" };
    box.innerHTML = data.length ? data.map((a) => `<div class="card">
        <strong>${esc(a.title)}</strong> <span class="badge ${cls[a.status]}">${lbl[a.status]}</span>
        <small class="mut">${esc(a.hospitals?.name_ar || "")} · ${esc(KIND[a.kind] || a.kind)}</small>
        ${a.body ? `<p class="info">${esc(a.body)}</p>` : ""}
        ${a.status === "pending" ? `<div class="acts"><button class="btn sm" data-ap="${esc(a.id)}" type="button">اعتماد</button>
          <button class="ghost sm" data-rj="${esc(a.id)}" type="button">رفض</button></div>`
          : a.status === "approved" ? `<div class="acts"><button class="ghost sm" data-rt="${esc(a.id)}" type="button">سحب الاعتماد</button></div>` : ""}
      </div>`).join("") : `<div class="card empty"><p>لا توجد إعلانات.</p></div>`;
    box.querySelectorAll("[data-ap]").forEach((b) => b.addEventListener("click", async () => {
      const days = prompt("مدة عرض الإعلان بالأيام:", "30");
      if (days === null) return;
      const { error: er } = await sb.rpc("owner_review_ad", { p_ad_id: b.dataset.ap, p_approve: true, p_days: Number(days) || 30, p_price: 0, p_sort_order: 0, p_note: null });
      er ? toast(errMsg(er), false) : (toast("تم الاعتماد"), show());
    }));
    box.querySelectorAll("[data-rj]").forEach((b) => b.addEventListener("click", async () => {
      const note = prompt("سبب الرفض؟");
      if (!note || !note.trim()) return;
      const { error: er } = await sb.rpc("owner_review_ad", { p_ad_id: b.dataset.rj, p_approve: false, p_note: note.trim() });
      er ? toast(errMsg(er), false) : (toast("تم الرفض"), show());
    }));
    box.querySelectorAll("[data-rt]").forEach((b) => b.addEventListener("click", async () => {
      const note = prompt("سبب سحب الاعتماد؟");
      if (!note || !note.trim()) return;
      const { error: er } = await sb.rpc("owner_retract_ad", { p_ad_id: b.dataset.rt, p_note: note.trim() });
      er ? toast(errMsg(er), false) : (toast("تم السحب"), show());
    }));
  }

  // ================================================================ مراجعة التقييمات
  async function reviews(box, ok) {
    const { data, error } = await sb.from("reviews").select("id,rating,comment,status,hospitals(name_ar),doctors(full_name)")
      .order("status", { ascending: true }).order("created_at", { ascending: false }).limit(200);
    if (error) throw error;
    if (!ok()) return;
    box.innerHTML = data.length ? data.map((r) => `<div class="card">
        <span>${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span>
        <span class="badge ${r.status === "pending" ? "warn" : r.status === "approved" ? "ok" : "off"}">${r.status === "pending" ? "قيد المراجعة" : r.status === "approved" ? "معتمد" : "مرفوض"}</span>
        <small class="mut">${esc(r.hospitals?.name_ar || "")}${r.doctors ? " · " + esc(r.doctors.full_name) : ""}</small>
        ${r.comment ? `<p class="info">${esc(r.comment)}</p>` : ""}
        ${r.status === "pending" ? `<div class="acts"><button class="btn sm" data-ap="${esc(r.id)}" type="button">اعتماد</button>
          <button class="ghost sm" data-rj="${esc(r.id)}" type="button">رفض</button></div>` : ""}
      </div>`).join("") : `<div class="card empty"><p>لا توجد تقييمات.</p></div>`;
    box.querySelectorAll("[data-ap],[data-rj]").forEach((b) => b.addEventListener("click", async () => {
      const approve = !!b.dataset.ap;
      const { error: er } = await sb.rpc("owner_review_review", { p_review_id: b.dataset.ap || b.dataset.rj, p_approve: approve });
      er ? toast(errMsg(er), false) : (toast(approve ? "تم الاعتماد" : "تم الرفض"), show());
    }));
  }

  // ================================================================ الإشعارات العامة
  async function notify(box) {
    box.innerHTML = `<form id="nf" class="card" novalidate>
      <h2>إرسال إشعار عام</h2>
      <label>الفئة المستهدفة<select name="aud">
        <option value="patients">المرضى</option>
        <option value="hospital_admins">مديرو المنشآت</option>
        <option value="all">الجميع</option></select></label>
      <label>العنوان<input name="title" required></label>
      <label>النص<textarea name="body" rows="3"></textarea></label>
      <p class="msg" id="nmsg" role="alert"></p>
      <button class="btn" type="submit">إرسال</button></form>`;
    box.querySelector("#nf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      const msg = box.querySelector("#nmsg");
      if ((x.title || "").trim().length < 2) return (msg.textContent = "اكتب عنوان الإشعار.");
      if (!confirm("إرسال هذا الإشعار لكل المستخدمين في هذه الفئة؟")) return;
      msg.textContent = "";
      const { data, error: er } = await sb.rpc("owner_broadcast_notification", { p_title: x.title.trim(), p_body: x.body?.trim() || null, p_audience: x.aud });
      if (er) return (msg.textContent = errMsg(er));
      toast(`تم الإرسال إلى ${data} مستخدم`);
      e.target.reset();
    });
  }

  // ================================================================ الدعم الفني
  async function tickets(box, ok) {
    const { data, error } = await sb.from("support_tickets").select("id,subject,body,status,created_at,profiles(full_name,phone)").order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    if (!ok()) return;
    box.innerHTML = data.length ? data.map((t) => `<div class="card">
        <strong>${esc(t.subject)}</strong> <span class="badge ${t.status === "open" ? "warn" : "off"}">${t.status === "open" ? "مفتوحة" : t.status === "in_progress" ? "قيد المعالجة" : "مغلقة"}</span>
        <p class="info">${esc(t.body)}</p>
        <small class="mut">${esc(t.profiles?.full_name || "")} · ${esc(new Date(t.created_at).toLocaleString("ar"))}</small>
        ${t.status !== "closed" ? `<div class="acts"><button class="ghost sm" data-tk="${t.id}" data-v="in_progress" type="button">قيد المعالجة</button>
          <button class="ghost sm" data-tk="${t.id}" data-v="closed" type="button">إغلاق</button></div>` : ""}
      </div>`).join("") : `<div class="card empty"><p>لا توجد تذاكر دعم.</p></div>`;
    box.querySelectorAll("[data-tk]").forEach((b) => b.addEventListener("click", async () => {
      const { error: er } = await sb.from("support_tickets").update({ status: b.dataset.v }).eq("id", b.dataset.tk);
      er ? toast(errMsg(er), false) : (toast("تم التحديث"), show());
    }));
  }

  draw();
}

export const __tabeebModuleVer = 82;
