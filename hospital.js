// TABEEB | المرحلة 4: لوحة مدير المستشفى (الأطباء، النوبات، الإعدادات، الاشتراك).
// الصلاحيات الفعلية تُفرض في قاعدة البيانات (RLS + الدوال)؛ هذا الملف للعرض والتحكم فقط.
import { mountReception } from "./reception.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
  ["reception", "الاستقبال"],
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
  if (m.includes("duplicate")) return "هذا السجل موجود مسبقاً.";
  if (m.includes("check constraint")) return "قيمة غير صالحة. راجع الحقول.";
  return "تعذر تنفيذ العملية. حاول مرة أخرى.";
}

function toast(text, ok = true) {
  const d = document.createElement("div");
  d.className = "toast" + (ok ? "" : " bad");
  d.textContent = text;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2800);
}

export async function renderHospitalAdmin(ctx, profile) {
  const { sb, app, stale, logout } = ctx;
  app.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;

  const { data: st } = await sb
    .from("hospital_staff").select("hospital_id")
    .eq("user_id", profile.id).eq("staff_role", "hospital_admin").eq("is_active", true).limit(1);
  if (stale()) return;

  if (!st || !st.length) {
    app.innerHTML = `<header class="top"><span class="brand">TABEEB | طبيب</span>
      <button class="ghost" id="out" type="button">خروج</button></header>
      <main class="wrap"><div class="card empty"><p>حسابك غير مرتبط بمنشأة بعد. تواصل مع مالك المنصة.</p></div></main>`;
    app.querySelector("#out").addEventListener("click", logout);
    return;
  }

  const { data: h0, error: he } = await sb.from("hospitals").select("*").eq("id", st[0].hospital_id).single();
  if (stale()) return;
  if (he || !h0) {
    app.innerHTML = `<main class="wrap"><div class="card empty"><p>تعذر تحميل بيانات المنشأة.</p></div></main>`;
    return;
  }

  let h = h0;
  let tab = "home";
  let doctorId = null;
  let seq = 0;

  const count = async (q) => {
    const r = await q;
    if (r.error) throw r.error;
    return r.count || 0;
  };

  // ------------------------------------------------------------------
  function draw() {
    const banner =
      h.status !== "active"
        ? `<div class="banner">حالة المنشأة: ${esc(HSTATUS[h.status] || h.status)}. لن تظهر للمرضى إلا بعد اعتمادها من مالك المنصة.</div>`
        : "";
    app.innerHTML = `
    <header class="top">
      <div><span class="brand">${esc(h.name_ar)}</span><small>مدير المنشأة · ${esc(profile.full_name)}</small></div>
      <nav><a class="navlink" href="#/">الدليل</a> <button class="ghost" id="out" type="button">خروج</button></nav>
    </header>
    <div class="tabbar">${TABS.map(([k, l]) => `<button type="button" class="tb ${k === tab ? "on" : ""}" data-tab="${k}">${l}</button>`).join("")}</div>
    ${banner}
    <main class="wrap" id="tabc"></main>`;
    app.querySelector("#out").addEventListener("click", logout);
    app.querySelectorAll(".tb").forEach((b) =>
      b.addEventListener("click", () => {
        tab = b.dataset.tab;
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
      await { home, doctors, shifts, reception, settings, sub }[tab](box, ok);
    } catch (e) {
      if (ok()) box.innerHTML = `<div class="card empty"><p>تعذر تحميل البيانات.</p></div>`;
    }
  }

  // ------------------------------------------------------------------ الرئيسية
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
      <div class="card note"><p>الحجوزات والحضور والطوابير تُفعَّل في المراحل 5 و6 و7.</p></div>`;
  }

  // ------------------------------------------------------------------ الأطباء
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
          <button class="ghost" data-edit="${esc(d.id)}" type="button">تعديل</button>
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
      <label>الاسم<input name="full_name" value="${esc(v.full_name)}" required></label>
      <label>التخصص<select name="specialty_id" required><option value="">اختر…</option>${(specs || []).map((s) => `<option value="${s.id}" ${s.id === v.specialty_id ? "selected" : ""}>${esc(s.name_ar)}</option>`).join("")}</select></label>
      <label>المؤهلات<input name="qualifications" value="${esc(v.qualifications)}"></label>
      <label>سنوات الخبرة<input name="years_experience" type="number" min="0" inputmode="numeric" value="${esc(v.years_experience)}"></label>
      <label>نبذة تعريفية<input name="bio" value="${esc(v.bio)}"></label>
      <label>سعر الكشف ($)<input name="consultation_fee" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(v.consultation_fee)}"></label>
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
        consultation_fee: x.consultation_fee === "" ? null : Number(x.consultation_fee),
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

  // ------------------------------------------------------------------ النوبات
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
    const to = iso(addDays(14));
    const [a, b, c] = await Promise.all([
      sb.from("doctor_schedules").select("*").eq("doctor_id", id).order("weekday").order("start_time"),
      sb.from("doctor_shifts").select("*").eq("doctor_id", id).gte("shift_date", from).lte("shift_date", to).order("shift_date").order("start_time"),
      sb.from("doctor_leaves").select("*").eq("doctor_id", id).gte("end_date", from).order("start_date"),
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

    body.innerHTML = `
    <section class="card"><h2>الدوام الأسبوعي</h2>
      ${sched.length ? sched.map((s) => `<div class="rowx"><span>${DAYS[s.weekday]} · ${SHIFT[s.shift_type]} ${hhmm(s.start_time)}-${hhmm(s.end_time)} · حد ${s.max_patients}</span>
        <button class="ghost sm" data-delsch="${esc(s.id)}" type="button">حذف</button></div>`).join("") : `<p class="mut">لا يوجد دوام محدد.</p>`}
      <form id="sf" class="sub-form" novalidate>
        <select name="weekday">${DAYS.map((d, i) => `<option value="${i}">${d}</option>`).join("")}</select>
        <select name="shift_type">${Object.entries(SHIFT).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
        <label>من<input type="time" name="start" required></label>
        <label>إلى<input type="time" name="end" required></label>
        <label>الحد الأقصى للمرضى في النوبة<input type="number" name="max" min="1" value="20" inputmode="numeric" required></label>
        <p class="msg" id="smsg" role="alert"></p>
        <button class="btn" type="submit">إضافة دوام</button>
      </form>
    </section>

    <section class="card"><h2>توليد النوبات من الدوام</h2>
      <form id="gf" class="sub-form" novalidate>
        <label>من تاريخ<input type="date" name="from" value="${from}" required></label>
        <label>إلى تاريخ<input type="date" name="to" value="${iso(addDays(13))}" required></label>
        <button class="btn" type="submit">توليد النوبات</button>
      </form>
    </section>

    <section class="card"><h2>النوبات القادمة (14 يوماً)</h2>
      ${sh.length ? sh.map((s) => {
        const state = s.is_absent
          ? `<span class="badge warn">غائب${s.substitute_doctor_id ? " · البديل: " + esc(nameOf(s.substitute_doctor_id)) : ""}</span>`
          : s.is_closed ? `<span class="badge off">مغلقة</span>` : `<span class="badge ok">مفتوحة</span>`;
        return `<div class="shift"><div>${esc(s.shift_date)} (${dayName(s.shift_date)}) · ${SHIFT[s.shift_type]} ${hhmm(s.start_time)}-${hhmm(s.end_time)} · ${s.booked_count}/${s.max_patients} ${state}</div>
          <div class="acts">
            <button class="ghost sm" data-close="${esc(s.id)}" data-val="${!s.is_closed}" type="button">${s.is_closed ? "فتح" : "إغلاق"}</button>
            ${s.is_absent ? "" : `<details><summary class="ghost sm">تسجيل غياب</summary>
              <select data-sub="${esc(s.id)}"><option value="">بدون طبيب بديل</option>${others.map((o) => `<option value="${esc(o.id)}">${esc(o.full_name)}</option>`).join("")}</select>
              <button class="btn sm" data-absent="${esc(s.id)}" type="button">تأكيد الغياب</button></details>`}
          </div></div>`;
      }).join("") : `<p class="mut">لا توجد نوبات. أضف دواماً ثم ولّد النوبات.</p>`}
    </section>

    <section class="card"><h2>الإجازات</h2>
      ${leaves.length ? leaves.map((l) => `<div class="rowx"><span>${esc(l.start_date)} إلى ${esc(l.end_date)} ${l.reason ? "· " + esc(l.reason) : ""}</span>
        <button class="ghost sm" data-delleave="${esc(l.id)}" type="button">حذف</button></div>`).join("") : `<p class="mut">لا توجد إجازات قادمة.</p>`}
      <form id="lf" class="sub-form" novalidate>
        <label>من<input type="date" name="start" required></label>
        <label>إلى<input type="date" name="end" required></label>
        <label>السبب (اختياري)<input name="reason"></label>
        <button class="btn" type="submit">إضافة إجازة</button>
      </form>
    </section>`;

    const reload = () => loadShiftParts(body, docs, ok);
    const run = async (p, okMsg) => {
      const { data, error } = await p;
      if (error) return toast(errMsg(error), false), false;
      toast(typeof okMsg === "function" ? okMsg(data) : okMsg);
      reload();
      return true;
    };

    body.querySelector("#sf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      const m = body.querySelector("#smsg");
      if (!x.start || !x.end || x.start === x.end) return (m.textContent = "حدد وقت بداية ونهاية مختلفين.");
      if (!(Number(x.max) >= 1)) return (m.textContent = "الحد الأقصى 1 أو أكثر.");
      m.textContent = "";
      run(sb.from("doctor_schedules").insert({
        hospital_id: h.id, doctor_id: id, weekday: Number(x.weekday), shift_type: x.shift_type,
        start_time: x.start, end_time: x.end, max_patients: Number(x.max),
      }), "تمت إضافة الدوام");
    });
    body.querySelector("#gf").addEventListener("submit", (e) => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(e.target));
      if (!x.from || !x.to || x.to < x.from) return toast("التواريخ غير صحيحة", false);
      run(sb.rpc("generate_shifts", { p_doctor_id: id, p_from: x.from, p_to: x.to }), (n) => `تم إنشاء ${n} نوبة جديدة`);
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
    body.querySelectorAll("[data-absent]").forEach((b) => b.addEventListener("click", () => {
      const sel = body.querySelector(`[data-sub="${b.dataset.absent}"]`);
      if (confirm("تأكيد تسجيل الغياب؟ سيُرسل إشعار للمرضى المحجوزين.")) {
        run(sb.rpc("mark_doctor_absent", { p_shift_id: b.dataset.absent, p_substitute_id: sel.value || null }), "تم تسجيل الغياب");
      }
    }));
  }

  // ------------------------------------------------------------------ الاستقبال والطوابير
  async function reception(box) {
    box.innerHTML = "";
    mountReception({ sb }, box, h);
  }

  // ------------------------------------------------------------------ الإعدادات
  async function settings(box) {
    const hoursText = Object.entries(h.working_hours || {})
      .filter(([, v]) => typeof v === "string").map(([k, v]) => `${k}: ${v}`).join("\n");
    box.innerHTML = `
    <form id="hf" class="card" novalidate>
      <h2>بيانات المنشأة</h2>
      <label>الاسم<input name="name_ar" value="${esc(h.name_ar)}" required></label>
      <label>وصف<input name="description" value="${esc(h.description)}"></label>
      <label>رقم التواصل<input name="phone" dir="ltr" inputmode="tel" value="${esc(h.phone)}"></label>
      <label>العنوان<input name="address" value="${esc(h.address)}"></label>
      <label>خط العرض (Latitude)<input name="lat" dir="ltr" inputmode="decimal" value="${esc(h.lat)}"></label>
      <label>خط الطول (Longitude)<input name="lng" dir="ltr" inputmode="decimal" value="${esc(h.lng)}"></label>
      <label>ساعات العمل (سطر لكل يوم، بصيغة: اليوم: الوقت)
        <textarea name="hours" rows="4">${esc(hoursText)}</textarea></label>
      <label>الإلغاء مسموح قبل الموعد بـ (ساعات)<input name="cancel" type="number" min="0" inputmode="numeric" value="${esc(h.cancel_policy_hours)}"></label>
      <p class="msg" id="hmsg" role="alert"></p>
      <button class="btn" id="hsave" type="submit">حفظ</button>
    </form>`;
    const f = box.querySelector("#hf");
    const msg = box.querySelector("#hmsg");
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

  // ------------------------------------------------------------------ الاشتراك
  async function sub(box, ok) {
    const { data, error } = await sb
      .from("subscriptions")
      .select("status,billing_period,starts_at,ends_at,subscription_plans(name_ar,max_doctors,max_branches,max_staff)")
      .eq("hospital_id", h.id).order("ends_at", { ascending: false }).limit(1);
    if (error) throw error;
    const nDocs = await count(
      sb.from("doctors").select("id", { count: "exact", head: true }).eq("hospital_id", h.id).eq("is_active", true)
    );
    if (!ok()) return;
    const s = data[0];
    if (!s) {
      box.innerHTML = `<div class="card empty"><p>لا يوجد اشتراك مسجّل لمنشأتك. تواصل مع مالك المنصة.</p></div>`;
      return;
    }
    const p = s.subscription_plans || {};
    const lim = (v) => (v == null ? "غير محدود" : v);
    const days = Math.ceil((new Date(s.ends_at) - new Date()) / 86400000);
    box.innerHTML = `<div class="card">
      <h2>${esc(p.name_ar || "الباقة")} <span class="pill">${esc(SUBSTATUS[s.status] || s.status)}</span></h2>
      <p class="info">ينتهي في: ${esc(new Date(s.ends_at).toLocaleDateString("ar"))} ${days > 0 ? `(بعد ${days} يوماً)` : "(منتهٍ)"}</p>
      <p class="info">الأطباء: ${nDocs} من ${lim(p.max_doctors)}</p>
      <p class="info">الفروع المسموحة: ${lim(p.max_branches)}</p>
      <p class="info">الموظفون المسموحون: ${lim(p.max_staff)}</p>
      <p class="mut">لتجديد الاشتراك أو الترقية تواصل مع مالك المنصة.</p></div>`;
  }

  draw();
}
