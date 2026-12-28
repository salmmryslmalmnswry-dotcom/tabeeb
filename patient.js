// TABEEB | المرحلة 5: حجز المريض + لوحة المريض (حجوزاتي، الإشعارات، حسابي).
import { cacheGet, cacheSet, cacheClear } from "./idb.js";
import { pushState, enablePush, disablePush } from "./push.js";
import { setTitle } from "./ui.js";
import { validCoords, directionsLink } from "./map.js";
import { watchNotifications } from "./notify.js";
// قواعد الحجز (الحدود، التكرار، التزامن) تُنفَّذ كلها في قاعدة البيانات؛ الواجهة تعرض فقط.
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
const ASTATUS = {
  confirmed: ["مؤكد", "ok"],
  checked_in: ["تم تسجيل الحضور", "ok"],
  in_consultation: ["قيد الكشف", "ok"],
  completed: ["انتهى الكشف", "off"],
  cancelled: ["ملغى", "off"],
  no_show: ["لم يحضر", "warn"],
  rescheduled: ["أُعيدت جدولته", "off"],
};

function errMsg(e) {
  const m = String(e?.message || e || "");
  const map = [
    ["DUPLICATE_BOOKING", "لديك حجز مع هذا الطبيب في نفس اليوم."],
    ["SLOT_NOT_AVAILABLE", "هذا الموعد لم يعد متاحاً، اختر موعداً آخر."],
    ["SLOT_PASSED", "مضى وقت هذا الموعد."],
    ["SHIFT_FULL", "اكتمل عدد حجوزات هذه النوبة."],
    ["DAILY_LIMIT_REACHED", "اكتمل العدد اليومي للطبيب."],
    ["DOCTOR_ON_LEAVE", "الطبيب في إجازة في هذا اليوم."],
    ["DOCTOR_ABSENT", "الطبيب غائب في هذه النوبة."],
    ["SHIFT_CLOSED", "تم إغلاق الحجز لهذه النوبة."],
    ["BOOKING_PAUSED", "الحجز متوقف مؤقتاً لهذا الطبيب."],
    ["HOSPITAL_NOT_ACTIVE", "المنشأة غير متاحة للحجز حالياً."],
    ["DOCTOR_INACTIVE", "الطبيب غير متاح حالياً."],
    ["DATE_IN_PAST", "لا يمكن الحجز في تاريخ سابق."],
    ["CANCEL_WINDOW_PASSED", "انتهت المهلة المسموحة للإلغاء أو التعديل."],
    ["INVALID_STATUS", "لا يمكن تنفيذ هذا الإجراء على هذا الحجز."],
    ["AUTH_REQUIRED", "سجّل الدخول أولاً."],
  ];
  for (const [k, v] of map) if (m.includes(k)) return v;
  if (m.includes("Failed to fetch")) return "تعذر الاتصال. تحقق من الإنترنت.";
  return "تعذر تنفيذ العملية. حاول مرة أخرى.";
}

// رسم رمز QR (المحتوى: TABEEB: + رمز عشوائي لا يحمل أي بيانات شخصية)
async function drawQr(el, token) {
  if (!el) return;
  try {
    const m = await import("https://cdn.jsdelivr.net/npm/qrcode@1.5.4/+esm");
    const lib = m.default || m;
    const url = await lib.toDataURL("TABEEB:" + token, { margin: 1, width: 280, errorCorrectionLevel: "M" });
    el.innerHTML = `<img class="qrimg" src="${url}" alt="رمز QR للحجز">
      <p class="mut">اعرض هذا الرمز لموظف الاستقبال عند الوصول. لا تشاركه مع أحد.</p>`;
  } catch {
    el.innerHTML = `<p class="mut">تعذر تحميل مكتبة الرمز. استخدم رقم الحجز عند الاستقبال.</p>`;
  }
}

const CLOSE = {
  next: "أنت التالي",
  near: "قريب",
  waiting: "في الانتظار",
  in_consultation: "قيد الكشف الآن",
  done: "انتهى الكشف",
  skipped: "تم تخطي دورك، راجع الاستقبال",
  no_show: "لم يحضر",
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

const dparts = (ds) => {
  const d = new Date(ds + "T00:00:00");
  return { name: DAYS[d.getDay()], num: Number(ds.slice(8)), mon: ds.slice(5, 7) };
};
const IC = (inner) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
let stopNotesWatch = null;
const ICONS = {
  appts: IC('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>'),
  notes: IC('<path d="M6 17v-6a6 6 0 1 1 12 0v6l1.5 2h-15z"/><path d="M10 21a2 2 0 0 0 4 0"/>'),
  acct: IC('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.5-6 8-6s8 2 8 6"/>'),
  explore: IC('<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>'),
};
const dateLabel = (ds) => {
  const d = new Date(ds + "T00:00:00");
  return `${DAYS[d.getDay()]} ${ds.slice(8)}/${ds.slice(5, 7)}`;
};

// =====================================================================
// معالج الحجز: التاريخ ثم النوبة ثم الموعد ثم التأكيد
// =====================================================================
// ملف تقويم قياسي (.ics): الحدث يُفتح في تقويم الجوال مباشرة.
// الوقت محلي بلا منطقة زمنية، فيعرضه التقويم بتوقيت المستخدم نفسه.
function icsFile({ uid, date, time, minutes, title, location, description }) {
  const pad = (n) => String(n).padStart(2, "0");
  const [y, m, d] = String(date).split("-").map(Number);
  const [hh, mm] = String(time).slice(0, 5).split(":").map(Number);
  const start = new Date(y, m - 1, d, hh, mm);
  const end = new Date(start.getTime() + (Number(minutes) || 20) * 60000);
  const stamp = (dt) =>
    `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}T${pad(dt.getHours())}${pad(dt.getMinutes())}00`;
  const line = (k, v) => `${k}:${String(v).replace(/[\\;,]/g, (c) => "\\" + c).replace(/\r\n|\r|\n/g, "\\n")}`;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TABEEB//Appointment//AR",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${uid}@tabeeb`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    line("SUMMARY", title),
    location ? line("LOCATION", location) : "",
    description ? line("DESCRIPTION", description) : "",
    "BEGIN:VALARM",
    "TRIGGER:-PT60M",
    "ACTION:DISPLAY",
    line("DESCRIPTION", "موعدك في طبيب بعد ساعة"),
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}

// تنزيل الملف عبر رابط مؤقت (لا يُرسل أي شيء إلى أي خادم)
function downloadIcs(name, text) {
  const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function renderBook(ctx, doctorId, oldId) {
  const { sb, app, stale, profile } = ctx;
  const head = `<header class="top"><a class="brand" href="#/">طبيب | TABEEB</a>
    <nav><a class="navlink" href="#/app">حجوزاتي</a></nav></header>`;
  setTitle("حجز موعد");
  const shell = (inner) => (app.innerHTML = head + `<main class="wrap">${inner}</main>`);
  shell(`<p class="loading">جارٍ التحميل…</p>`);

  if (profile.role !== "patient") {
    return shell(`<div class="card empty"><p>الحجز متاح لحسابات المرضى فقط.</p><a class="switch" href="#/">العودة</a></div>`);
  }

  try {
    const { data: ds, error } = await sb
      .from("doctors")
      .select("id,full_name,photo_url,live_status,consultation_fee,consultation_minutes,specialties(name_ar),hospitals!inner(slug,name_ar,status,address,phone,lat,lng)")
      .eq("id", doctorId).eq("is_active", true).eq("hospitals.status", "active").limit(1);
    if (error) throw error;
    const av = await sb.rpc("doctor_availability", {
      p_doctor_id: doctorId, p_from: iso(new Date()), p_to: iso(addDays(14)),
    });
    if (av.error) throw av.error;
    if (stale()) return;

    const d = ds[0];
    if (!d) return shell(`<div class="card empty"><p>الطبيب غير موجود أو غير متاح.</p><a class="switch" href="#/">العودة</a></div>`);

    const days = new Map();
    av.data.forEach((s) => {
      if (!days.has(s.shift_date)) days.set(s.shift_date, []);
      days.get(s.shift_date).push(s);
    });
    const firstOk = [...days.entries()].find(([, arr]) => arr.some((s) => s.bookable));
    const sel = { date: firstOk ? firstOk[0] : null, shift: null, time: null, times: null };
    let seq = 0;

    const hMap = validCoords(d.hospitals.lat, d.hospitals.lng)
      ? ` · <a href="${directionsLink(d.hospitals.lat, d.hospitals.lng)}" target="_blank" rel="noopener">الاتجاهات</a>` : "";
    shell(`
      <section class="card" id="bsum">
        <div class="doc-head">
          ${d.photo_url
            ? `<img class="doc-photo" src="${esc(d.photo_url)}" alt="" loading="lazy" decoding="async">`
            : `<span class="doc-av" aria-hidden="true">${esc((d.full_name || "د").trim().charAt(0))}</span>`}
          <div class="grow">
            <h2>${esc(d.full_name)}${d.live_status === "on_duty" ? ` <span class="badge ok">مناوب الآن</span>` : ""}</h2>
            <small class="mut">${esc(d.specialties?.name_ar || "")} · ${esc(d.hospitals.name_ar)}</small>
            ${d.consultation_minutes ? `<p class="info">مدة الكشف ${esc(d.consultation_minutes)} دقيقة</p>` : ""}
          </div>
        </div>
        ${d.hospitals.address ? `<p class="info mut">📍 ${esc(d.hospitals.address)}${hMap}</p>` : ""}
        ${d.hospitals.phone ? `<p class="info mut">📞 <a href="tel:${esc(d.hospitals.phone)}" dir="ltr">${esc(d.hospitals.phone)}</a></p>` : ""}
        <p class="info" id="bsel">اختر اليوم والنوبة والوقت</p>
      </section>
      ${oldId ? `<div class="banner">أنت تعيد جدولة حجز قائم. سيُلغى الحجز القديم عند تأكيد الجديد.</div>` : ""}
      <div id="steps"></div>`);
    const box = app.querySelector("#steps");

    const draw = () => {
      if (!days.size) {
        box.innerHTML = `<div class="card empty"><p>لا توجد مواعيد متاحة حالياً لهذا الطبيب. تواصل مع المنشأة.</p></div>`;
        return;
      }
      const chips = [...days.entries()].map(([dt, arr]) => {
        const ok = arr.some((s) => s.bookable);
        const remain = arr.reduce((n, s) => n + (Number(s.remaining) || 0), 0);
        const booked = arr.reduce((n, s) => n + (Number(s.booked) || 0), 0);
        const p = dparts(dt);
        return `<button type="button" class="chip dchip ${dt === sel.date ? "on" : ""}" data-date="${dt}" ${ok ? "" : "disabled"} aria-label="${dateLabel(dt)} · محجوز ${booked} · متبقي ${remain}"><span>${p.name}</span><b>${p.num}</b><small>${remain > 0 ? `متبقي ${remain}` : "مكتمل"}</small></button>`;
      }).join("");

      const shifts = sel.date ? days.get(sel.date) : [];
      const shiftsHtml = shifts.map((s) => `
        <button type="button" class="opt ${s.shift_id === sel.shift ? "on" : ""}" data-shift="${esc(s.shift_id)}" ${s.bookable ? "" : "disabled"}>
          <b>${SHIFT[s.shift_type]} · <bdi dir="ltr">${hhmm(s.start_time)} - ${hhmm(s.end_time)}</bdi></b>
          <small>${s.bookable ? `المتبقي ${s.remaining} · المحجوز ${s.booked}` : `مكتمل · المحجوز ${s.booked}`}</small>
        </button>`).join("");

      const selEl = app.querySelector("#bsel");
      if (selEl) {
        const sh = sel.shift ? shifts.find((x) => x.shift_id === sel.shift) : null;
        selEl.innerHTML = sel.date
          ? `📅 ${dateLabel(sel.date)}${sh ? ` · ${hhmm(sh.start_time)}-${hhmm(sh.end_time)}` : ""}${sel.time ? ` · ⏰ ${hhmm(sel.time)}` : ""}`
          : "اختر اليوم والنوبة والوقت";
      }

      let timesHtml = "";
      if (sel.shift) {
        if (sel.times === null) timesHtml = `<p class="loading">جارٍ تحميل الأوقات…</p>`;
        else if (!sel.times.length) timesHtml = `<p class="mut">لا توجد أوقات متاحة في هذه النوبة.</p>`;
        else timesHtml = `<div class="times">${sel.times.map((t) => `<button type="button" class="chip ${t === sel.time ? "on" : ""}" data-time="${esc(t)}">${hhmm(t)}</button>`).join("")}</div>`;
      }

      box.innerHTML = `
        <section class="card"><h2>اختر اليوم</h2><div class="chips scroll">${chips}</div></section>
        ${sel.date ? `<section class="card"><h2>اختر النوبة</h2><div class="opts">${shiftsHtml}</div></section>` : ""}
        ${sel.shift ? `<section class="card"><h2>اختر الموعد</h2>${timesHtml}</section>` : ""}
        ${sel.time ? `<p class="msg" id="bmsg" role="alert"></p><div class="cta-gap"></div>
          <div class="cta" role="region" aria-label="تأكيد الحجز">
            <div class="cta-fee"><small>موعدك</small><strong>${dateLabel(sel.date)} · <bdi dir="ltr">${hhmm(sel.time)}</bdi></strong></div>
            <button class="btn" id="confirm" type="button">${oldId ? "تأكيد إعادة الجدولة" : "تأكيد الحجز"}</button></div>` : ""}`;
    };

    box.addEventListener("click", async (e) => {
      const t = e.target.closest("[data-date],[data-shift],[data-time],#confirm");
      if (!t || t.disabled) return;
      if (t.dataset.date) {
        Object.assign(sel, { date: t.dataset.date, shift: null, time: null, times: null });
        return draw();
      }
      if (t.dataset.shift) {
        const my = ++seq;
        Object.assign(sel, { shift: t.dataset.shift, time: null, times: null });
        draw();
        const { data, error: er } = await sb.rpc("shift_free_slots", { p_shift_id: sel.shift });
        if (my !== seq || stale()) return;
        let times = er ? [] : data || [];
        const shiftRow = days.get(sel.date).find((s) => s.shift_id === sel.shift);
        if (sel.date === iso(new Date()) && shiftRow && shiftRow.end_time > shiftRow.start_time) {
          const now = new Date().toTimeString().slice(0, 5);
          times = times.filter((x) => hhmm(x) >= now);
        }
        sel.times = times;
        return draw();
      }
      if (t.dataset.time) {
        sel.time = t.dataset.time;
        return draw();
      }
      if (t.id === "confirm") {
        t.disabled = true;
        const msg = box.querySelector("#bmsg");
        if (oldId) {
          // نتأكد أن الحجز القديم يخص هذا المريض قبل إعادة جدولته (الخادم يجب أن يتحقق أيضاً)
          const { data: own } = await sb.from("appointments").select("id").eq("id", oldId).eq("patient_id", profile.id).maybeSingle();
          if (stale()) return;
          if (!own) {
            t.disabled = false;
            msg.textContent = "الحجز القديم غير موجود في حسابك.";
            return;
          }
        }
        const { data, error: er } = oldId
          ? await sb.rpc("reschedule_appointment", { p_appointment_id: oldId, p_shift_id: sel.shift, p_time: sel.time })
          : await sb.rpc("book_appointment", { p_shift_id: sel.shift, p_time: sel.time });
        if (stale()) return;
        if (er) {
          t.disabled = false;
          msg.textContent = errMsg(er);
          return;
        }
        app.querySelector("#bsum")?.remove();
        box.innerHTML = `<section class="card done">
          <div class="done-ic" aria-hidden="true">${IC('<path d="M5 12.5l4.5 4.5L19 7.5"/>')}</div>
          <h2>تم تأكيد حجزك</h2>
          <p class="bno"><small>رقم الحجز</small><b dir="ltr">${esc(data.booking_number)}</b></p>
          <dl class="facts">
            <div><dt>الطبيب</dt><dd>${esc(d.full_name)}</dd></div>
            <div><dt>المنشأة</dt><dd>${esc(d.hospitals.name_ar)}</dd></div>
            <div><dt>الموعد</dt><dd>${dateLabel(data.date)} · <bdi dir="ltr">${hhmm(data.time)}</bdi></dd></div>
          </dl>
          <div class="qrbox" id="bqr"></div>
          <p class="mut">احتفظ برقم الحجز ورمز QR، وتجده دائماً في حجوزاتي.</p>
          <button class="btn alt" id="ics" type="button">أضف الموعد إلى تقويمك</button>
          <a class="btn" href="#/app">حجوزاتي</a></section>`;
        drawQr(box.querySelector("#bqr"), data.qr_token);
        box.querySelector("#ics")?.addEventListener("click", (e) => {
          const btn = e.currentTarget;
          const place = [d.hospitals?.name_ar, d.hospitals?.address].filter(Boolean).join(" — ");
          downloadIcs(
            `tabeeb-${data.booking_number}.ics`,
            icsFile({
              uid: data.booking_number,
              date: data.date,
              time: data.time,
              minutes: d.consultation_minutes,
              title: `موعد مع د. ${d.full_name}${d.specialties?.name_ar ? " — " + d.specialties.name_ar : ""}`,
              location: place,
              description: `رقم الحجز ${data.booking_number}${d.hospitals?.phone ? " · هاتف المنشأة " + d.hospitals.phone : ""}`,
            })
          );
          btn.textContent = "تم تنزيل الملف";
          setTimeout(() => (btn.textContent = "أضف الموعد إلى تقويمك"), 2500);
        });
      }
    });

    draw();
  } catch {
    if (!stale()) shell(`<div class="card empty"><p>تعذر تحميل المواعيد. أعد المحاولة.</p></div>`);
  }
}

// =====================================================================
// لوحة المريض
// =====================================================================
// التبويب المفتوح: يُحفظ في الرابط أيضاً فيبقى بعد أي إعادة تحميل قسرية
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

export async function renderPatient(ctx, profile) {
  setTitle("حسابي");
  const { sb, app, stale, normalizePhone } = ctx;
  // عند الخروج نمسح النسخة المحلية من الحجوزات (حماية الخصوصية على الأجهزة المشتركة)
  const logout = async () => {
    await cacheClear();
    // نلغي اشتراك الإشعارات لهذا الجهاز قبل الخروج حتى لا تصل إشعارات هذا الحساب لمن يستخدم الجهاز بعده
    try { await disablePush(sb); } catch {}
    return ctx.logout();
  };
  let tab = "appts";
  let seq = 0;
  let pollTimer = null;
  const TABS = [["explore", "الرئيسية", ICONS.explore], ["appts", "حجوزاتي", ICONS.appts], ["notes", "الإشعارات", ICONS.notes], ["acct", "حسابي", ICONS.acct]];
  // استرجاع آخر تبويب بعد أي إعادة تحميل مفاجئة
  tab = readTab("tabeeb:tab:patient", tab, TABS.map(([k]) => k));

  function draw() {
    app.innerHTML = `
    <header class="top ptop">
      <div class="who"><h1 class="brand">طبيب | TABEEB</h1><small class="who-name">${esc(profile.full_name || "مريض")}</small></div>
      <nav><button class="ghost out-btn" id="out" type="button">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg>
        خروج</button></nav>
    </header>
    <main class="wrap has-bnav" id="tabc"></main>
    <nav class="bnav" aria-label="أقسام لوحة المريض">${TABS.map(([k, l, ic]) => `<button type="button" class="bn ${k === tab ? "on" : ""}" data-tab="${k}" ${k === tab ? 'aria-current="page"' : ""}>${ic}<span>${l}</span></button>`).join("")}</nav>`;
    app.querySelector("#out").addEventListener("click", logout);
    app.querySelectorAll(".bn").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.tab === "explore") return void (location.hash = "#/");
        tab = b.dataset.tab;
        saveTab("tabeeb:tab:patient", tab);
        draw();
      })
    );
    show();
  }

  async function show() {
    clearInterval(pollTimer);
    const my = ++seq;
    const ok = () => my === seq && !stale();
    const box = app.querySelector("#tabc");
    box.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;
    try {
      await { appts, notes, acct }[tab](box, ok);
    } catch (e) {
      console.error("patient tab error:", e);
      // رمز الخطأ التقني (صغير) يساعد على التشخيص دون كشف بيانات حساسة
      const code = String(e?.code || e?.message || "").slice(0, 120);
      if (ok()) box.innerHTML = `<div class="card empty"><p>تعذر تحميل البيانات.</p>${code ? `<small class="mut" dir="ltr">${esc(code)}</small>` : ""}</div>`;
    }
  }

  async function appts(box, ok) {
    // آخر نسخة ناجحة تُحفظ محلياً (باسم هذا المستخدم) لعرضها عند انقطاع الإنترنت فقط
    const cacheKey = "appts:" + profile.id;
    let offline = false;
    let data, reviewed;
    try {
      const [ap, rv] = await Promise.all([
        sb.from("appointments")
          .select("id,booking_number,appointment_date,appointment_time,status,doctor_id,hospital_id,doctors(full_name,specialties(name_ar)),hospitals(name_ar,slug,address)")
          .eq("patient_id", profile.id) // لا نعتمد على RLS وحدها: موظف المنشأة يرى كل حجوزاتها بحكم صلاحيته
          .order("appointment_date", { ascending: false })
          .order("appointment_time", { ascending: false })
          .limit(60),
        sb.from("reviews").select("appointment_id").eq("patient_id", profile.id).limit(500),
      ]);
      if (ap.error) throw ap.error;
      data = ap.data || [];
      reviewed = new Set((rv.data || []).map((r) => r.appointment_id));
      cacheSet(cacheKey, { data, reviewed: [...reviewed] });
    } catch (e) {
      const c = navigator.onLine ? null : await cacheGet(cacheKey);
      if (!c) throw e;
      offline = true;
      data = c.value.data;
      reviewed = new Set(c.value.reviewed);
    }
    if (!ok()) return;

    const today = iso(new Date());
    const live = ["confirmed", "checked_in", "in_consultation"];
    const upcoming = data.filter((a) => live.includes(a.status) && a.appointment_date >= today).reverse();
    const past = data.filter((a) => !upcoming.includes(a));

    const card = (a) => {
      const [label, cls] = ASTATUS[a.status] || [a.status, "off"];
      const p = dparts(a.appointment_date);
      return `<div class="card appt">
        <div class="appt-top">
          <div class="appt-date" aria-hidden="true"><span>${p.name}</span><b>${p.num}</b></div>
          <div class="grow"><strong>${esc(a.doctors?.full_name || "طبيب")}</strong>
            <small class="mut">${esc(a.doctors?.specialties?.name_ar || "")} · ${esc(a.hospitals?.name_ar || "")}</small>
            <p class="appt-meta"><span class="sr">${dateLabel(a.appointment_date)}</span><bdi dir="ltr">${hhmm(a.appointment_time)}</bdi> <span class="badge ${cls}">${label}</span></p></div>
        </div>
        <p class="appt-no">رقم الحجز <b dir="ltr">${esc(a.booking_number)}</b></p>
        ${["checked_in", "in_consultation"].includes(a.status) ? `<div class="qs" data-qs="${esc(a.id)}" data-did="${esc(a.doctor_id)}"></div>` : ""}
        <div class="qrbox" data-qrbox="${esc(a.id)}"></div>
        ${a.status === "completed" && !reviewed.has(a.id) ? `<div class="rev" data-rev="${esc(a.id)}" data-hid="${esc(a.hospital_id)}" data-did="${esc(a.doctor_id)}"></div>` : ""}
        ${a.status === "confirmed" ? `<div class="acts">
          <button class="ghost sm" data-ics="${esc(a.id)}" type="button">أضف للتقويم</button>
          <button class="ghost sm" data-qr="${esc(a.id)}" type="button">عرض رمز QR</button>
          <a class="ghost sm" href="#/book/${esc(a.doctor_id)}/${esc(a.id)}">إعادة جدولة</a>
          <button class="ghost sm danger" data-cancel="${esc(a.id)}" type="button">إلغاء الحجز</button></div>` : ""}
      </div>`;
    };

    box.innerHTML = `
      ${offline ? `<div class="banner">أنت غير متصل بالإنترنت. هذه آخر نسخة محفوظة من حجوزاتك وقد تكون قديمة.</div>` : ""}
      <h2 class="sec">القادمة</h2>
      ${upcoming.length ? upcoming.map(card).join("") : `<div class="card empty"><p>لا توجد حجوزات قادمة.</p><a class="switch" href="#/">ابحث عن طبيب واحجز</a></div>`}
      ${past.length ? `<h2 class="sec">السابقة</h2>${past.map(card).join("")}` : ""}`;
    // إضافة الموعد للتقويم تعمل دون إنترنت أيضاً: لا تحتاج الخادم
    box.querySelectorAll("[data-ics]").forEach((btn) => {
      const a = data.find((x) => String(x.id) === btn.dataset.ics);
      if (!a) return;
      btn.addEventListener("click", () => {
        const place = [a.hospitals?.name_ar, a.hospitals?.address].filter(Boolean).join(" — ");
        downloadIcs(
          `tabeeb-${a.booking_number}.ics`,
          icsFile({
            uid: a.booking_number,
            date: a.appointment_date,
            time: a.appointment_time,
            minutes: 20,
            title: `موعد مع د. ${a.doctors?.full_name || ""}${a.doctors?.specialties?.name_ar ? " — " + a.doctors.specialties.name_ar : ""}`,
            location: place,
            description: `رقم الحجز ${a.booking_number}`,
          })
        );
        btn.textContent = "تم تنزيل الملف";
        setTimeout(() => (btn.textContent = "أضف للتقويم"), 2500);
      });
    });

    if (offline) return; // بقية الأزرار تحتاج اتصالاً حقيقياً (إلغاء/حجز)

    box.querySelectorAll("[data-rev]").forEach((el) => {
      el.innerHTML = `<button class="ghost sm" type="button">أضف تقييماً</button>`;
      el.querySelector("button").addEventListener("click", () => {
        el.innerHTML = `<form class="rf" novalidate>
          <label>تقييمك<select name="rating">${[5,4,3,2,1].map((n) => `<option value="${n}">${"★".repeat(n)}${"☆".repeat(5-n)}</option>`).join("")}</select></label>
          <input name="comment" placeholder="تعليق (اختياري)">
          <button class="btn sm" type="submit">إرسال</button></form>`;
        el.querySelector(".rf").addEventListener("submit", async (e) => {
          e.preventDefault();
          const x = Object.fromEntries(new FormData(e.target));
          const { error: er } = await sb.from("reviews").insert({
            hospital_id: el.dataset.hid, doctor_id: el.dataset.did || null, patient_id: profile.id,
            appointment_id: el.dataset.rev, rating: Number(x.rating), comment: x.comment?.trim() || null,
          });
          if (er) return toast("تعذر إرسال التقييم.", false);
          toast("شكراً، سيُنشر تقييمك بعد المراجعة");
          el.innerHTML = `<p class="mut">تم إرسال تقييمك.</p>`;
        });
      });
    });
    box.querySelectorAll("[data-qr]").forEach((b) =>
      b.addEventListener("click", async () => {
        b.disabled = true;
        const { data: tok, error: er } = await sb.rpc("regenerate_qr_token", { p_appointment_id: b.dataset.qr });
        b.disabled = false;
        if (er) return toast(errMsg(er), false);
        drawQr(box.querySelector(`[data-qrbox="${b.dataset.qr}"]`), tok);
      })
    );

    const qInfoText = (t) => !t ? "" :
      (t.busy
        ? `الطبيب الآن معه مريض${t.current_ticket != null ? ` (رقم ${esc(t.current_ticket)})` : ""}`
        : "لا يوجد مريض قيد الكشف الآن") +
      (Number(t.waiting) > 0 ? ` · في الانتظار: ${esc(t.waiting)}` : "");
    const pollQs = async () => {
      for (const el of box.querySelectorAll("[data-qs]")) {
        const [qs, qi] = await Promise.all([
          sb.rpc("my_queue_status", { p_appointment_id: el.dataset.qs }),
          el.dataset.did
            ? sb.rpc("doctor_queue_info", { p_doctor_id: el.dataset.did })
            : Promise.resolve({ data: null }),
        ]);
        const s = qs?.data;
        if (!s || !el.isConnected) continue;
        const info = qi?.error ? null : qi?.data;
        el.innerHTML = `<p class="queue"><span class="big">رقم دورك: ${esc(s.ticket_number)}</span><br>
          ${s.status === "waiting" ? `أمامك: ${esc(s.ahead)} مرضى${s.rank ? ` · ترتيبك: ${esc(s.rank)}` : ""}<br>` : ""}حالة دورك: ${esc(CLOSE[s.closeness] || "")}</p>
          ${info ? `<p class="qdoc">${qInfoText(info)}</p>` : ""}`;
        const prev = el.dataset.close;
        if (prev && prev !== s.closeness && ["next", "in_consultation"].includes(s.closeness)) {
          toast(s.closeness === "next" ? "أنت التالي في الدور" : "حان دورك الآن");
        }
        el.dataset.close = s.closeness || "";
      }
    };
    if (box.querySelector("[data-qs]")) {
      pollQs();
      pollTimer = setInterval(() => {
        if (!box.isConnected) return clearInterval(pollTimer);
        if (document.hidden) return; // توفير البيانات: لا تحديث والدور أثناء إخفاء التبويب
        pollQs();
      }, 15000);
    }

    box.querySelectorAll("[data-cancel]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm("هل تريد إلغاء هذا الحجز؟")) return;
        b.disabled = true;
        const { error: er } = await sb.rpc("cancel_appointment", { p_appointment_id: b.dataset.cancel, p_reason: null });
        if (er) {
          b.disabled = false;
          return toast(errMsg(er), false);
        }
        toast("تم إلغاء الحجز");
        show();
      })
    );
  }

  async function pushUi(el) {
    const st = await pushState();
    if (st === "unsupported") {
      el.innerHTML = `<p class="info">متصفحك لا يدعم الإشعارات خارج الموقع. على الآيفون أضف الموقع للشاشة الرئيسية أولاً.</p>`;
      return;
    }
    if (st === "denied") {
      el.innerHTML = `<p class="info">الإشعارات محجوبة لهذا الموقع. فعّلها من إعدادات المتصفح ثم ارجع هنا.</p>`;
      return;
    }
    el.innerHTML = `<strong>إشعارات خارج الموقع</strong>
      <p class="info">${st === "on" ? "مفعّلة على هذا الجهاز: تصلك تنبيهات الحجز حتى والموقع مغلق." : "فعّلها ليصلك تنبيه على جهازك حتى والموقع مغلق."}</p>
      <button class="${st === "on" ? "ghost" : "btn"} wide" id="pushbtn" type="button">${st === "on" ? "إيقاف الإشعارات" : "تفعيل الإشعارات"}</button>
      <p class="msg" id="pushmsg" role="alert"></p>`;
    const btn = el.querySelector("#pushbtn");
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        if (st === "on") await disablePush(sb);
        else await enablePush(sb, profile.id);
        pushUi(el);
      } catch (e) {
        console.error(e);
        btn.disabled = false;
        el.querySelector("#pushmsg").textContent = e.message === "denied" ? "لم يُمنح الإذن." : "تعذر التفعيل. حاول مرة أخرى.";
      }
    });
  }

  async function notes(box, ok) {
    const { data, error } = await sb
      .from("notifications").select("id,title,body,is_read,created_at")
      .order("created_at", { ascending: false }).limit(40);
    if (error) throw error;
    if (!ok()) return;
    const unread = data.some((n) => !n.is_read);
    box.innerHTML = `
      <div class="card" id="pushbox"></div>
      ${unread ? `<button class="ghost wide" id="readall" type="button">تعليم الكل كمقروء</button>` : ""}
      ${data.length ? data.map((n) => `<div class="card ${n.is_read ? "" : "unread"}">
        <strong>${esc(n.title)}</strong>
        ${n.body ? `<p class="info">${esc(n.body)}</p>` : ""}
        <small class="mut">${esc(new Date(n.created_at).toLocaleString("ar"))}</small></div>`).join("")
        : `<div class="card empty"><p>لا توجد إشعارات.</p></div>`}`;
    pushUi(box.querySelector("#pushbox"));
    box.querySelector("#readall")?.addEventListener("click", async () => {
      const { error: er } = await sb.from("notifications").update({ is_read: true }).eq("is_read", false);
      if (er) return toast("تعذر التحديث", false);
      show();
    });
  }

  async function acct(box) {
    box.innerHTML = `
      <form id="pf" class="card" novalidate>
        <h2>حسابي</h2>
        <label>الاسم<input name="name" value="${esc(profile.full_name)}" autocomplete="name" required></label>
        <label>الهاتف<input name="phone" value="${esc(profile.phone)}" dir="ltr" inputmode="tel" autocomplete="tel"></label>
        <p class="msg" id="pmsg" role="alert"></p>
        <button class="btn" id="save" type="submit">حفظ</button>
      </form>`;
    const pf = box.querySelector("#pf");
    const pmsg = box.querySelector("#pmsg");
    pf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(pf));
      const name = (v.name || "").trim();
      if (name.length < 2) return (pmsg.textContent = "اكتب اسماً صحيحاً.");
      const phone = v.phone ? normalizePhone(v.phone) : null;
      const { error } = await sb.from("profiles").update({ full_name: name, phone }).eq("id", profile.id);
      if (error) return (pmsg.textContent = "تعذر الحفظ. حاول مرة أخرى.");
      profile = { ...profile, full_name: name, phone };
      // إن أضاف المريض رقم جواله الآن، نربط حجوزاته السابقة المسجلة بالاسم والجوال
      sb.rpc("claim_guest_appointments")
        .then(({ data }) => data && toast(`تم ربط ${data} حجز بحسابك`))
        .catch(() => {});
      pmsg.textContent = "";
      toast("تم الحفظ");
    });
  }

  // تنبيه حي داخل الصفحة عند وصول إشعار جديد (صوت + رسالة) دون انتظار إشعارات النظام
  stopNotesWatch?.();
  stopNotesWatch = watchNotifications(sb, {
    isActive: () => !stale(),
    onNew: () => { if (tab === "notes") show(); },
  });

  draw();
}

export const __tabeebModuleVer = 82;
