// TABEEB | المرحلة 6: الاستقبال (مسح QR، تسجيل الحضور، الطابور) + شاشة الانتظار.
import { setTitle } from "./ui.js";
// كل العمليات تمر عبر دوال قاعدة البيانات (check_in, set_queue_status, ...) التي تتحقق من الصلاحيات.
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isNetworkError = (e) => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const m = `${e?.name || ""} ${e?.message || e || ""}`;
  return /Failed to fetch|FetchError|NetworkError|network error|Load failed|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|timed out|timeout/i.test(m);
};
const hhmm = (t) => String(t || "").slice(0, 5);

// أيقونات الحالة: SVG بنفس سماكة الخط بدل إيموجي في العناوين
const IC = (d) => `<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC_CLOCK = IC('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>');
const IC_CHECK = IC('<circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.7 2.7L16.4 9"/>');
const IC_WARN = IC('<path d="M12 4.5l8 14H4z"/><path d="M12 10v4"/><path d="M12 16.6h.01"/>');
const PATIENT_FK = "profiles!appointments_patient_id_fkey(full_name)";
const LIVE = { on_duty: "مناوب الآن", off_duty: "خارج الدوام", unavailable: "غير متاح" };
const SHIFT = { morning: "صباحية", evening: "مسائية", night: "ليلية", custom: "مخصصة" };
const dayLbl = (dt, today) => {
  if (dt === today) return "اليوم";
  const [y, m, d] = String(dt || "").split("-").map(Number);
  const [ty, tm, td] = String(today || "").split("-").map(Number);
  const diff = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
  if (diff === 1) return "غداً";
  try {
    const wk = new Intl.DateTimeFormat("ar", { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
    return `${wk} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
  } catch {
    return dt;
  }
};

function errMsg(e) {
  const m = String(e?.message || e || "");
  const map = [
    ["APPOINTMENT_NOT_FOUND", "لم يُعثر على حجز بهذا الرمز أو الرقم."],
    ["OUTSIDE_APPOINTMENT_WINDOW", "هذا الحجز ليس في موعده (اليوم المحدد فقط)."],
    ["INVALID_STATUS", "حالة هذا الحجز لا تسمح بتسجيل الحضور (ملغى أو منتهٍ)."],
    ["FEATURE_NOT_IN_PLAN", "باقة المنشأة لا تتضمن الحضور والطوابير."],
    ["FORBIDDEN", "ليست لديك صلاحية على هذا الحجز (قد يكون لمنشأة أخرى)."],
    ["DOCTOR_BUSY", "الطبيب لديه مريض قيد الكشف، أنهِ كشفه أولاً."],
    ["NOTE_REQUIRED", "اكتب السبب."],
    ["TOKEN_OR_NUMBER_REQUIRED", "أدخل رقم الحجز."],
    ["SHIFT_NOT_FOUND", "النوبة غير موجودة لهذا الطبيب."],
    ["SHIFT_UNAVAILABLE", "هذه النوبة غير متاحة للحجز."],
    ["SHIFT_FULL", "اكتمل عدد حجوزات هذه النوبة."],
    ["INVALID_INPUT", "تحقق من اسم المريض ورقم الجوال."],
  ];
  for (const [k, v] of map) if (m.includes(k)) return v;
  if (m.includes("Failed to fetch")) return "تعذر الاتصال. تحقق من الإنترنت.";
  return "تعذر تنفيذ العملية. حاول مرة أخرى.";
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

import { queueCheckin, listQueue, flushQueue } from "./idb.js";

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

// مسح QR بالكاميرا: BarcodeDetector إن توفر (أندرويد Chrome)، وإلا مكتبة html5-qrcode
async function startScan(container, onText) {
  if ("BarcodeDetector" in window) {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    const video = document.createElement("video");
    video.className = "cam";
    video.setAttribute("playsinline", "");
    video.muted = true;
    video.srcObject = stream;
    container.appendChild(video);
    await video.play();
    const det = new window.BarcodeDetector({ formats: ["qr_code"] });
    let on = true;
    (async () => {
      while (on && video.isConnected) {
        try {
          const codes = await det.detect(video);
          if (codes.length) {
            on = false;
            onText(codes[0].rawValue);
            break;
          }
        } catch {
          /* تجاهل أخطاء الإطار الواحد */
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    })();
    return () => {
      on = false;
      stream.getTracks().forEach((t) => t.stop());
      video.remove();
    };
  }
  await loadScript("https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js");
  const div = document.createElement("div");
  div.id = "qr-reader-" + Date.now();
  container.appendChild(div);
  const scanner = new window.Html5Qrcode(div.id);
  await scanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 240 }, (t) => onText(t), () => {});
  return async () => {
    try {
      await scanner.stop();
    } catch {
      /* متوقف مسبقاً */
    }
    div.remove();
  };
}

// =====================================================================
// وحدة الاستقبال (تُستخدم في لوحة الموظف وفي تبويب مدير المنشأة)
// =====================================================================
export function mountReception(ctx, box, h) {
  const { sb, profile } = ctx;
  let sub = "checkin";
  let stopScan = null;
  let todayTimer = null;
  let busy = false;
  const SUBS = [["checkin", "تسجيل الحضور"], ["queue", "الطابور"], ["late", "المتأخرون"], ["docs", "الأطباء"]];

  async function now() {
    const { data, error } = await sb.rpc("app_now");
    const s = !error && data ? String(data) : "";
    if (s.length >= 16) return { today: s.slice(0, 10), time: s.slice(11, 16) };
    const d = new Date();
    return {
      today: new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
      time: d.toTimeString().slice(0, 5),
    };
  }

  function frame() {
    clearInterval(todayTimer);
    box.innerHTML = `<div class="tabbar sub">${SUBS.map(([k, l]) => `<button type="button" class="tb ${k === sub ? "on" : ""}" data-sub="${k}" aria-pressed="${k === sub}">${l}</button>`).join("")}</div><div id="rc"></div>`;
    box.querySelectorAll("[data-sub]").forEach((b) =>
      b.addEventListener("click", () => {
        if (stopScan) {
          stopScan();
          stopScan = null;
        }
        sub = b.dataset.sub;
        frame();
      })
    );
    load(false);
  }

  async function load(silent) {
    const rc = box.querySelector("#rc");
    if (!rc) return;
    const mine = sub;
    if (!silent && mine !== "checkin") rc.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;
    try {
      if (mine === "checkin") {
        viewCheckin(rc);
      } else {
        // دون إنترنت: لا ننتظر إعادة محاولات الشبكة؛ نعرض حالة عدم الاتصال مع إعادة المحاولة
        if (navigator.onLine === false) {
          if (silent) return;
          throw new Error("OFFLINE");
        }
        if (mine === "queue") await viewQueue(rc, mine);
        else if (mine === "late") await viewLate(rc, mine);
        else await viewDocs(rc, mine);
      }
    } catch (e) {
      if (!silent && rc.isConnected) {
        rc.innerHTML = `<div class="card empty"><p>${isNetworkError(e) ? "لا يوجد اتصال بالإنترنت. تعذر تحميل البيانات." : "تعذر تحميل البيانات."}</p><button class="btn" type="button" data-retry>إعادة المحاولة</button></div>`;
        rc.querySelector("[data-retry]")?.addEventListener("click", () => load(false));
      }
    }
  }

  // ---------------- تسجيل الحضور ----------------
  async function doCheckin(args, res) {
    if (busy) return;
    busy = true;
    res.innerHTML = `<p class="loading">جارٍ التحقق…</p>`;
    const op = crypto.randomUUID();
    const { data, error } = await sb.rpc("check_in", {
      p_token: args.token ?? null,
      p_booking_number: args.booking ?? null,
      p_client_op_id: op,
      p_checked_in_at: null,
    });
    busy = false;
    if (error && (!navigator.onLine || String(error.message || "").includes("Failed to fetch"))) {
      // لا يوجد إنترنت الآن: نحفظ محلياً ونعتمد على المزامنة التلقائية لاحقاً (لا تأكيد حجز جديد هنا، فقط تسجيل حضور حجز قائم)
      await queueCheckin({
        client_op_id: op, token: args.token ?? null, booking_number: args.booking ?? null,
        user_id: profile?.id ?? null, queued_at: new Date().toISOString(), status: "pending",
      });
      res.innerHTML = `<div class="card note"><h2 class="ih">${IC_CLOCK}تم الحفظ محلياً</h2>
        <p>أنت غير متصل بالإنترنت الآن. سيُسجَّل حضور هذا المريض تلقائياً عند عودة الاتصال.</p></div>`;
      renderQueueBadge();
      return true;
    }
    if (error) {
      res.innerHTML = `<div class="card badc"><h2>تعذر التسجيل</h2><p>${esc(errMsg(error))}</p></div>`;
      return false;
    }
    const { data: a } = await sb
      .from("appointments")
      .select(`appointment_time,doctors(full_name),${PATIENT_FK}`)
      .eq("id", data.appointment_id).single();
    res.innerHTML = `<div class="card goodc">
      <h2 class="ih">${IC_CHECK}${data.already_checked_in ? "سُجّل حضوره سابقاً" : "تم تسجيل الحضور"}</h2>
      <p class="big">رقم الدور: ${esc(data.ticket_number)}</p>
      <p>${esc(a?.profiles?.full_name || "")}</p>
      <p class="mut">${esc(a?.doctors?.full_name || "")} · ${hhmm(a?.appointment_time)} · <span dir="ltr">${esc(data.booking_number)}</span></p>
      ${data.already_checked_in ? "" : `<p class="mut">المنتظرون أمامه: ${esc(data.ahead)}</p>`}</div>`;
    return true;
  }

  async function renderQueueBadge() {
    const el = box.querySelector("#qbadge");
    if (!el) return;
    const items = await listQueue();
    const pending = items.filter((x) => x.status !== "failed").length;
    const failed = items.filter((x) => x.status === "failed").length;
    if (!pending && !failed) {
      el.innerHTML = "";
      return;
    }
    el.innerHTML = `<div class="banner">
      ${pending ? `<span class="bicon">${IC_CLOCK}${pending} عملية حضور بانتظار المزامنة</span>` : ""}${failed ? `<span class="bicon">${IC_WARN}${failed} فشلت مزامنتها</span>` : ""}
      <button class="ghost sm" id="syncnow" type="button">مزامنة الآن</button></div>`;
    el.querySelector("#syncnow").addEventListener("click", async () => {
      const n = await flushQueue(sb);
      toast(n ? `تمت مزامنة ${n} عملية` : "لا يوجد اتصال، أو لا جديد للمزامنة", !!n);
      renderQueueBadge();
    });
  }

  function viewCheckin(rc) {
    rc.innerHTML = `
      <div id="qbadge"></div>
      <section class="card"><h2>مسح رمز QR</h2>
        <div id="cam"></div>
        <button class="btn" id="scan" type="button">فتح الكاميرا</button></section>
      <section class="card"><h2>تسجيل يدوي أو بقارئ الباركود</h2>
        <form id="mf" novalidate>
          <label>رقم الحجز أو محتوى رمز QR
            <input name="bn" dir="ltr" placeholder="TB-100001" autocapitalize="characters" autocomplete="off" autofocus></label>
          <button class="btn" type="submit">تسجيل الحضور</button></form>
        <p class="mut">يعمل مع قارئ الباركود/QR الذي يكتب النص ككيبورد (USB أو Bluetooth): اضغط في الحقل ثم امسح رمز المريض.</p>
        <label class="btn alt wide" style="cursor:pointer">رفع صورة رمز QR
          <input id="qrimg" type="file" accept="image/*" hidden></label></section>
      <section class="card" id="today"><h2>مواعيد اليوم</h2>
        <input id="tsearch" placeholder="ابحث باسم المريض أو رقم الحجز" autocomplete="off">
        <div id="tlist"><p class="loading">جارٍ التحميل…</p></div></section>
      <section class="card"><h2>حجز مباشر لمريض (بلا حساب)</h2>
        <form id="wf" novalidate>
          <label>اسم المريض الكامل<input name="name" autocomplete="name" required></label>
          <label>رقم الجوال<input name="phone" dir="ltr" inputmode="tel" autocomplete="tel" required></label>
          <label>الطبيب<select name="doc" id="wdoc" required></select></label>
          <label>النوبة (اليوم والقادمة)<select name="shift" id="wshift" required></select></label>
          <p class="mut" id="wshift-note" hidden></p>
          <label>الوقت<input name="time" id="wtime" type="time"></label>
          <div class="row2">
            <button class="btn" type="submit">حجز فقط</button>
            <button class="btn alt" type="button" id="wcheckin">حجز + تسجيل حضور</button>
          </div>
        </form>
        <div id="wres"></div></section>
      <div id="cres"></div>`;
    renderQueueBadge();
    const res = rc.querySelector("#cres");
    const cam = rc.querySelector("#cam");
    const scanBtn = rc.querySelector("#scan");

    const stop = async () => {
      if (stopScan) {
        await stopScan();
        stopScan = null;
      }
      scanBtn.textContent = "فتح الكاميرا";
    };

    scanBtn.addEventListener("click", async () => {
      if (stopScan) return stop();
      scanBtn.disabled = true;
      try {
        stopScan = await startScan(cam, async (text) => {
          await stop();
          const m = /^TABEEB:([0-9a-f]{48})$/i.exec(String(text).trim());
          if (!m) {
            res.innerHTML = `<div class="card badc"><h2>رمز غير صالح</h2><p>هذا ليس رمز حجز من TABEEB.</p></div>`;
            return;
          }
          navigator.vibrate?.(80);
          await doCheckin({ token: m[1].toLowerCase() }, res);
        });
        scanBtn.textContent = "إيقاف الكاميرا";
      } catch {
        toast("تعذر فتح الكاميرا. اسمح بالوصول للكاميرا أو استخدم التسجيل اليدوي.", false);
      }
      scanBtn.disabled = false;
    });

    // يقبل رقم الحجز أو النص الكامل لرمز QR (من كاميرا أو قارئ USB أو صورة)
    const parseCode = (raw) => {
      const v = String(raw || "").trim();
      const m = /^TABEEB:([0-9a-f]{48})$/i.exec(v);
      if (m) return { token: m[1].toLowerCase() };
      if (v.length >= 3) return { booking: v.toUpperCase() };
      return null;
    };

    // قائمة مواعيد اليوم: أسرع طريقة على الكمبيوتر (زر حضور بلا كاميرا ولا باركود)
    let todayRows = [];
    const AST = {
      confirmed: ["لم يحضر بعد", "warn"], checked_in: ["حاضر", "ok"], in_consultation: ["قيد الكشف", "ok"],
      completed: ["مكتمل", "off"], cancelled: ["ملغى", "off"], no_show: ["تم تجاوزه", "off"], rescheduled: ["أُعيدت جدولته", "off"],
    };
    const drawToday = (q = "") => {
      const list = rc.querySelector("#tlist");
      if (!list) return;
      const v = q.trim().toLowerCase();
      const rows = todayRows.filter((a) => !v ||
        String(a.booking_number || "").toLowerCase().includes(v) ||
        String(a.profiles?.full_name || a.guest_name || "").toLowerCase().includes(v));
      // إحصاءات اليوم (تبقى المواعيد المنتهية في السجل)
      const c = (f) => todayRows.filter(f).length;
      const present = c((a) => ["checked_in", "in_consultation", "completed"].includes(a.status));
      const stats = `<p class="mut">الإجمالي ${todayRows.length} · حاضر ${present} · لم يحضر ${c((a) => a.status === "confirmed")} · مكتمل ${c((a) => a.status === "completed")} · متجاوز ${c((a) => a.status === "no_show")}</p>`;
      list.innerHTML = stats + (rows.length
        ? rows.map((a) => {
            const qe = Array.isArray(a.queue_entries) ? a.queue_entries[0] : a.queue_entries;
            const [lbl, cls] = AST[a.status] || [a.status, "off"];
            const qlbl = qe?.status === "waiting" ? ` · بانتظار الكشف` : qe?.status === "in_consultation" ? ` · يُنادى الآن` : "";
            return `<div class="rowx"><span><b>${esc(a.profiles?.full_name || a.guest_name || "مريض")}</b>
              <small class="mut" dir="ltr">${esc(a.booking_number)}</small>
              <small class="mut"> ${hhmm(a.appointment_time)} · ${esc(a.doctors?.full_name || "")}${qe?.ticket_number ? ` · الدور ${esc(qe.ticket_number)}` : ""}${qlbl}</small></span>
              <span class="badge ${cls}">${esc(lbl)}</span>
              ${a.status === "confirmed" ? `<button class="btn sm" data-ci="${esc(a.booking_number)}" type="button">حضور</button>` : ""}</div>`;
          }).join("")
        : `<p class="mut">${todayRows.length ? "لا نتيجة للبحث." : "لا توجد مواعيد اليوم."}</p>`);
      list.querySelectorAll("[data-ci]").forEach((b) =>
        b.addEventListener("click", async () => {
          b.disabled = true;
          const ok = await doCheckin({ booking: b.dataset.ci }, res);
          if (!ok) b.disabled = false;
          loadToday();
        })
      );
    };
    const loadToday = async () => {
      const { today } = await now();
      const { data, error } = await sb
        .from("appointments")
        .select(`id,booking_number,appointment_time,status,guest_name,${PATIENT_FK},doctors(full_name),queue_entries(ticket_number,status)`)
        .eq("hospital_id", h.id).eq("appointment_date", today)
        .order("appointment_time");
      if (!rc.isConnected) return;
      if (error) {
        rc.querySelector("#tlist").innerHTML = `<p class="mut">تعذر تحميل مواعيد اليوم.</p>`;
        return;
      }
      todayRows = data || [];
      drawToday(rc.querySelector("#tsearch")?.value || "");
    };
    rc.querySelector("#tsearch").addEventListener("input", (e) => drawToday(e.target.value));
    loadToday();
    // تحديث تلقائي كل 30 ثانية: تبقى القائمة حيّة بعد كل حضور دون إعادة تحميل
    todayTimer = setInterval(() => { if (rc.isConnected && !document.hidden) loadToday(); }, 30000);

    // ---------- حجز مباشر لمريض لا يملك حساباً (اسم + جوال) ----------
    const wf = rc.querySelector("#wf");
    const wdoc = rc.querySelector("#wdoc");
    const wshift = rc.querySelector("#wshift");
    const wshiftNote = rc.querySelector("#wshift-note");
    const wtime = rc.querySelector("#wtime");
    const wcheckinBtn = rc.querySelector("#wcheckin");
    const wres = rc.querySelector("#wres");
    let walkinToday = "";
    const syncWalkinShift = () => {
      const opt = wshift.selectedOptions?.[0];
      const dt = opt?.dataset.date || "";
      const st = opt?.dataset.start || "";
      if (st) wtime.value = st;
      const isFuture = !!dt && !!walkinToday && dt !== walkinToday;
      wcheckinBtn.disabled = isFuture;
      if (wshiftNote) {
        wshiftNote.hidden = !isFuture;
        wshiftNote.textContent = isFuture ? `نوبة قادمة (${dt}): الحجز متاح الآن، وتسجيل الحضور يكون يوم الموعد.` : "";
      }
    };
    const loadShifts = async () => {
      wshift.innerHTML = `<option value="">جارٍ التحميل…</option>`;
      wcheckinBtn.disabled = false;
      if (wshiftNote) wshiftNote.hidden = true;
      if (!wdoc.value) return;
      const { today } = await now();
      walkinToday = today;
      const { data: sh, error: shErr } = await sb.from("doctor_shifts")
        .select("id,shift_date,shift_type,start_time,end_time,booked_count,max_patients,is_closed,is_absent")
        .eq("hospital_id", h.id).eq("doctor_id", wdoc.value).gte("shift_date", today)
        .order("shift_date").order("start_time").limit(60);
      if (shErr) {
        wshift.innerHTML = `<option value="">تعذر تحميل النوبات</option>`;
        return;
      }
      const open = (sh || []).filter((x) => !x.is_closed && !x.is_absent && x.booked_count < x.max_patients);
      wshift.innerHTML = open.length
        ? open.map((x) => `<option value="${esc(x.id)}" data-date="${esc(x.shift_date)}" data-start="${esc(hhmm(x.start_time))}">${esc(dayLbl(x.shift_date, today))} — ${esc(SHIFT[x.shift_type] || "")} ${hhmm(x.start_time)}-${hhmm(x.end_time)} · ${x.booked_count}/${x.max_patients}</option>`).join("")
        : `<option value="">لا توجد نوبات متاحة حالياً</option>`;
      if (open[0]) syncWalkinShift();
      else wtime.value = "";
    };
    wshift.addEventListener("change", syncWalkinShift);
    (async () => {
      const { data: docs } = await sb.from("doctors").select("id,full_name")
        .eq("hospital_id", h.id).eq("is_active", true).order("full_name");
      wdoc.innerHTML = (docs || []).map((d) => `<option value="${esc(d.id)}">${esc(d.full_name)}</option>`).join("")
        || `<option value="">لا يوجد أطباء</option>`;
      wdoc.addEventListener("change", loadShifts);
      await loadShifts();
    })();

    const submitWalkin = async (alsoCheckin) => {
      const name = String(wf.elements.name.value || "").trim();
      const phone = String(wf.elements.phone.value || "").trim();
      if (name.length < 2 || !phone) return toast("أدخل اسم المريض ورقم الجوال.", false);
      if (!wdoc.value || !wshift.value) return toast("اختر الطبيب والنوبة.", false);
      const selDate = wshift.selectedOptions?.[0]?.dataset.date || "";
      if (alsoCheckin && selDate && walkinToday && selDate !== walkinToday) {
        return toast("تسجيل الحضور الفوري متاح لنوبات اليوم فقط. اضغط «حجز فقط».", false);
      }
      const btn = alsoCheckin ? wcheckinBtn : wf.querySelector("[type=submit]");
      btn.disabled = true;
      try {
        const { data, error } = await sb.rpc("create_walkin_booking", {
          p_hospital_id: h.id, p_doctor_id: wdoc.value, p_shift_id: wshift.value,
          p_time: wtime.value || null, p_name: name, p_phone: phone,
        });
        if (error) throw error;
        let msg = `<div class="card goodc"><h2>تم الحجز</h2>
          <p>رقم الحجز: <b dir="ltr">${esc(data.booking_number)}</b></p>
          ${selDate ? `<p class="mut">التاريخ: ${esc(dayLbl(selDate, walkinToday))}${selDate !== walkinToday ? ` (${esc(selDate)})` : ""}</p>` : ""}`;
        msg += data.linked_patient
          ? `<p class="mut">رقم الجوال مرتبط بحساب مريض موجود، سيظهر الحجز في حسابه.</p>`
          : `<p class="mut">سيظهر الحجز تلقائياً عندما ينشئ المريض حساباً بنفس رقم الجوال.</p>`;
        if (alsoCheckin) {
          const c = await sb.rpc("check_in_guest", { p_booking_number: data.booking_number });
          if (c.error) msg += `<p class="mut">تم الحجز، لكن تعذر تسجيل الحضور: ${esc(errMsg(c.error))}</p>`;
          else msg += `<p class="big">رقم الدور: ${esc(c.data.ticket_number)}</p><p class="mut">المنتظرون قبله: ${esc(c.data.ahead)}</p>`;
        }
        wres.innerHTML = msg + `</div>`;
        wf.reset();
        await loadShifts();
        loadToday();
      } catch (e) {
        wres.innerHTML = `<div class="card badc"><p>${esc(errMsg(e))}</p></div>`;
      } finally {
        btn.disabled = false;
        syncWalkinShift();
      }
    };
    wf.addEventListener("submit", (e) => { e.preventDefault(); submitWalkin(false); });
    wcheckinBtn.addEventListener("click", () => submitWalkin(true));

    const mf = rc.querySelector("#mf");
    mf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const args = parseCode(new FormData(e.target).get("bn"));
      if (!args) return toast("أدخل رقم الحجز أو امسح رمز QR.", false);
      await doCheckin(args, res);
      mf.querySelector("input[name=bn]").value = "";
      mf.querySelector("input[name=bn]").focus();
    });

    rc.querySelector("#qrimg").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      res.innerHTML = `<p class="loading">جارٍ قراءة الرمز من الصورة…</p>`;
      try {
        await loadScript("https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js");
        const tmp = document.createElement("div");
        tmp.id = "qrfile-" + Date.now();
        tmp.style.display = "none";
        rc.appendChild(tmp);
        const scanner = new window.Html5Qrcode(tmp.id);
        const text = await scanner.scanFile(file, false);
        try { await scanner.clear(); } catch {}
        tmp.remove();
        const args = parseCode(text);
        if (!args) {
          res.innerHTML = `<div class="card badc"><h2>رمز غير صالح</h2><p>هذه الصورة لا تحتوي رمز حجز من TABEEB.</p></div>`;
          return;
        }
        await doCheckin(args, res);
      } catch {
        res.innerHTML = "";
        toast("تعذر قراءة الرمز من الصورة. جرّب صورة أوضح أو التسجيل اليدوي.", false);
      }
    });
  }

  // ---------------- الطابور ----------------
  async function viewQueue(rc, mine) {
    const { today } = await now();
    const { data, error } = await sb
      .from("queue_entries")
      .select(`id,ticket_number,status,note,postponed_count,doctor_id,doctors(full_name),appointments(booking_number,appointment_time,${PATIENT_FK})`)
      .eq("hospital_id", h.id).eq("queue_date", today).order("ticket_number");
    if (error) throw error;
    if (!rc.isConnected || sub !== mine) return;

    const groups = new Map();
    data.forEach((x) => {
      if (!groups.has(x.doctor_id)) groups.set(x.doctor_id, { name: x.doctors?.full_name || "طبيب", items: [] });
      groups.get(x.doctor_id).items.push(x);
    });

    const row = (x, acts) => `<div class="qrow">
      <span class="tk">${x.ticket_number}</span>
      <div class="grow"><strong>${esc(x.appointments?.profiles?.full_name || "مريض")}</strong>
        <small class="mut">${hhmm(x.appointments?.appointment_time)} · <span dir="ltr">${esc(x.appointments?.booking_number)}</span>${x.note ? " · " + esc(x.note) : ""}${x.postponed_count ? " · مؤجل" : ""}</small>
        <div class="acts">${acts.map(([a, l]) => `<button class="ghost sm" type="button" data-q="${esc(x.id)}" data-act="${a}">${l}</button>`).join("")}</div></div></div>`;

    const block = (g) => {
      const cur = g.items.find((x) => x.status === "in_consultation");
      const waiting = g.items.filter((x) => x.status === "waiting");
      const skipped = g.items.filter((x) => x.status === "skipped");
      const done = g.items.filter((x) => x.status === "done").length;
      return `<section class="card"><h2>${esc(g.name)}</h2>
        <p class="mut">ينتظر: ${waiting.length} · انتهى: ${done}</p>
        ${cur ? `<div class="curbox"><b>قيد الكشف</b>${row(cur, [["done", "إنهاء الكشف"], ["noshow", "لم يحضر"]])}</div>` : `<p class="mut">لا يوجد مريض قيد الكشف.</p>`}
        ${waiting.length ? `<h3 class="sub">المنتظرون</h3>${waiting.map((x) => row(x, [["call", "استدعاء"], ["postpone", "تأجيل"], ["skip", "تخطي"]])).join("")}` : ""}
        ${skipped.length ? `<h3 class="sub">تم تخطيهم</h3>${skipped.map((x) => row(x, [["requeue", "إعادة للانتظار"]])).join("")}` : ""}</section>`;
    };

    rc.innerHTML = `<p class="info"><a href="#/display/${esc(h.slug)}" target="_blank" rel="noopener">فتح شاشة الانتظار (لعرضها على شاشة المنشأة)</a></p>
      ${groups.size ? [...groups.values()].map(block).join("") : `<div class="card empty"><p>لا يوجد مرضى في الطابور اليوم بعد.</p></div>`}`;

    rc.onclick = async (e) => {
      const b = e.target.closest("[data-q]");
      if (!b) return;
      const act = b.dataset.act;
      const args = { p_queue_id: b.dataset.q };
      if (act === "call") args.p_status = "in_consultation";
      else if (act === "done") args.p_status = "done";
      else if (act === "noshow") args.p_status = "no_show";
      else if (act === "requeue") args.p_status = "waiting";
      else {
        const note = prompt(act === "skip" ? "سبب تخطي الدور؟" : "سبب تأجيل الدور؟");
        if (!note || !note.trim()) return;
        args.p_note = note.trim();
        if (act === "skip") args.p_status = "skipped";
        else {
          args.p_status = "waiting";
          args.p_postpone = true;
        }
      }
      b.disabled = true;
      const { error: er } = await sb.rpc("set_queue_status", args);
      if (er) {
        b.disabled = false;
        return toast(errMsg(er), false);
      }
      toast("تم");
      load(true);
    };
  }

  // ---------------- المتأخرون ----------------
  async function viewLate(rc, mine) {
    const { today, time } = await now();
    const { data, error } = await sb
      .from("appointments")
      .select(`id,booking_number,appointment_time,doctors(full_name),${PATIENT_FK}`)
      .eq("hospital_id", h.id).eq("appointment_date", today).eq("status", "confirmed")
      .lt("appointment_time", time).order("appointment_time");
    if (error) throw error;
    if (!rc.isConnected || sub !== mine) return;
    rc.innerHTML = data.length
      ? data.map((a) => `<div class="card"><strong>${esc(a.profiles?.full_name || "مريض")}</strong>
          <small class="mut">${esc(a.doctors?.full_name || "")} · موعده ${hhmm(a.appointment_time)} · <span dir="ltr">${esc(a.booking_number)}</span></small>
          <div class="acts"><button class="ghost sm" data-in="${esc(a.booking_number)}" type="button">تسجيل حضوره</button>
          <button class="ghost sm" data-ns="${esc(a.id)}" type="button">لم يحضر</button></div></div>`).join("")
      : `<div class="card empty"><p>لا توجد مواعيد متأخرة.</p></div>`;
    rc.onclick = async (e) => {
      const b = e.target.closest("[data-in],[data-ns]");
      if (!b) return;
      b.disabled = true;
      const { error: er } = b.dataset.in
        ? await sb.rpc("check_in", { p_token: null, p_booking_number: b.dataset.in, p_client_op_id: crypto.randomUUID(), p_checked_in_at: null })
        : await sb.rpc("mark_no_show", { p_appointment_id: b.dataset.ns });
      if (er) {
        b.disabled = false;
        return toast(errMsg(er), false);
      }
      toast("تم");
      load(true);
    };
  }

  // ---------------- الأطباء ----------------
  async function viewDocs(rc, mine) {
    const { data, error } = await sb
      .from("doctors").select("id,full_name,live_status,specialties(name_ar)")
      .eq("hospital_id", h.id).eq("is_active", true).order("full_name");
    if (error) throw error;
    if (!rc.isConnected || sub !== mine) return;
    rc.innerHTML = data.length
      ? data.map((d) => `<div class="card"><strong>${esc(d.full_name)}</strong>
          <small class="mut">${esc(d.specialties?.name_ar || "")}</small>
          <label>الحالة الفعلية الآن<select data-live="${esc(d.id)}">${Object.entries(LIVE).map(([k, l]) => `<option value="${k}" ${k === d.live_status ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>`).join("")
      : `<div class="card empty"><p>لا يوجد أطباء.</p></div>`;
    rc.querySelectorAll("[data-live]").forEach((s) =>
      s.addEventListener("change", async () => {
        const { error: er } = await sb.rpc("set_doctor_live_status", { p_doctor_id: s.dataset.live, p_status: s.value });
        er ? toast(errMsg(er), false) : toast("تم تحديث الحالة");
      })
    );
  }

  // تحديث تلقائي للطابور والمتأخرين كل 10 ثوانٍ، ويتوقف عند إزالة الواجهة
  const timer = setInterval(() => {
    if (!box.isConnected) return clearInterval(timer);
    if (document.hidden) return;
    if (sub === "queue" || sub === "late") load(true);
  }, 10000);

  frame();
}

// =====================================================================
// لوحة موظف الاستقبال
// =====================================================================
export async function renderReceptionPanel(ctx, profile) {
  const { sb, app, stale, logout } = ctx;
  app.innerHTML = `<p class="loading">جارٍ التحميل…</p>`;
  const head = (name) => `<header class="top ptop"><div class="who"><span class="brand">${esc(name || "طبيب | TABEEB")}</span>
    <small class="who-name">موظف استقبال · ${esc(profile.full_name)}</small></div><nav><button class="ghost out-btn" id="out" type="button"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg> خروج</button></nav></header>`;
  const out = () => app.querySelector("#out")?.addEventListener("click", logout);
  // خطأ مؤقت (شبكة/خادم): لا يُعرض كـ«غير مرتبط بمنشأة» ولا يُطرد المستخدم؛ إعادة محاولة + خروج
  const issue = (message) => {
    app.innerHTML = head() + `<main class="wrap"><div class="card empty"><p>${esc(message)}</p>
      <button class="btn" id="rretry" type="button">إعادة المحاولة</button></div></main>`;
    out();
    app.querySelector("#rretry")?.addEventListener("click", () => { renderReceptionPanel(ctx, profile); });
  };

  // دون إنترنت: حالة عدم الاتصال فوراً (بدل انتظار إعادة محاولات الشبكة) مع إعادة المحاولة والخروج
  if (navigator.onLine === false) {
    issue("لا يوجد اتصال بالإنترنت. تعذر تحميل بيانات المنشأة.");
    return;
  }

  const { data: st, error: stErr } = await sb
    .from("hospital_staff").select("hospital_id")
    .eq("user_id", profile.id).eq("is_active", true).limit(1);
  if (stale()) return;
  if (stErr) {
    issue(isNetworkError(stErr) ? "لا يوجد اتصال بالإنترنت. تعذر تحميل بيانات المنشأة." : "تعذر تحميل بيانات المنشأة. حاول مرة أخرى.");
    return;
  }

  if (!st || !st.length) {
    app.innerHTML = head() + `<main class="wrap"><div class="card empty"><p>حسابك غير مرتبط بمنشأة بعد. تواصل مع مدير المنشأة.</p></div></main>`;
    return out();
  }
  const { data: h, error: he } = await sb.from("hospitals").select("id,slug,name_ar,status").eq("id", st[0].hospital_id).single();
  if (stale()) return;
  if (he || !h) {
    issue(isNetworkError(he) ? "لا يوجد اتصال بالإنترنت. تعذر تحميل بيانات المنشأة." : "تعذر تحميل بيانات المنشأة. حاول مرة أخرى.");
    return;
  }
  setTitle(h.name_ar);
  app.innerHTML = head(h.name_ar) + `<main class="wrap" id="rbox"></main>`;
  out();
  mountReception({ sb, profile }, app.querySelector("#rbox"), h);
}

// =====================================================================
// شاشة الانتظار العامة: أرقام الأدوار فقط، بلا أسماء مرضى
// =====================================================================
export async function renderDisplay(ctx, slug) {
  const { sb, app, stale } = ctx;
  app.innerHTML = `<div class="disp"><p class="loading">جارٍ التحميل…</p></div>`;
  const { data: hs, error: he } = await sb.from("hospitals").select("name_ar").eq("slug", slug).eq("status", "active").limit(1);
  if (stale()) return;
  if (he) {
    app.innerHTML = `<div class="disp"><h1>تعذر تحميل شاشة الانتظار</h1><p>${isNetworkError(he) ? "لا يوجد اتصال بالإنترنت." : "حدث خطأ مؤقت."}</p><button class="btn" id="dretry" type="button">إعادة المحاولة</button></div>`;
    app.querySelector("#dretry")?.addEventListener("click", () => location.reload());
    return;
  }
  if (!hs || !hs.length) {
    app.innerHTML = `<div class="disp"><h1>المنشأة غير موجودة</h1></div>`;
    return;
  }
  app.innerHTML = `<div class="disp"><h1>${esc(hs[0].name_ar)}</h1><div id="dbody"></div></div>`;
  const body = app.querySelector("#dbody");

  const tick = async () => {
    if (!body.isConnected) return clearInterval(timer);
    if (document.hidden) return;
    const { data, error } = await sb.rpc("display_queue", { p_hospital_slug: slug });
    if (error || !body.isConnected) return;
    body.innerHTML = data.length
      ? data.map((d) => `<div class="dblock"><div class="dname">${esc(d.doctor_name)}</div>
          <div class="dlabel">يُنادى الآن</div>
          <div class="dnow">${d.current_ticket ?? "—"}</div>
          <div class="dnext">${d.waiting_tickets.length ? "التالي: " + d.waiting_tickets.map(esc).join(" · ") : "لا يوجد منتظرون"}</div></div>`).join("")
      : `<p class="dnext" style="text-align:center">لا يوجد مرضى في الانتظار حالياً</p>`;
  };
  const timer = setInterval(tick, 5000);
  tick();
}
