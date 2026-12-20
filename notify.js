// TABEEB | تنبيه الإشعارات داخل الصفحة: صوت قصير + رسالة، من دون الحاجة لإذن إشعارات المتصفح.
// (إشعارات النظام خارج المتصفح تبقى عبر Web Push في push.js وتحتاج إذناً.)
let ac = null;

function audio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ac) ac = new AC();
    if (ac.state === "suspended") ac.resume().catch(() => {});
    return ac;
  } catch {
    return null;
  }
}

// بعض المتصفحات تمنع الصوت قبل أول تفاعل: نفكّ القفل عند أول لمسة أو ضغطة مفتاح
if (typeof document !== "undefined") {
  const unlock = () => audio();
  document.addEventListener("pointerdown", unlock, { passive: true });
  document.addEventListener("keydown", unlock);
}

export function beep() {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + 0.02;
  [880, 1175].forEach((f, i) => {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = "sine";
    o.frequency.value = f;
    const t = t0 + i * 0.18;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g);
    g.connect(a.destination);
    o.start(t);
    o.stop(t + 0.17);
  });
}

export function notifyToast(text) {
  const d = document.createElement("div");
  d.className = "toast";
  d.setAttribute("role", "status");
  d.setAttribute("aria-live", "polite");
  d.textContent = text;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 4000);
}

// يراقب إشعارات المستخدم الحالية ويستدعي onNew عند وصول إشعارات جديدة.
// لا يحتاج إذناً؛ الصفوف تُقرأ عبر RLS بجلسة المستخدم نفسها.
export function watchNotifications(sb, { onNew, isActive, interval = 20000 } = {}) {
  let known = null;
  let busy = false;

  const tick = async () => {
    if (busy || document.hidden || (isActive && !isActive())) return;
    busy = true;
    try {
      const { data } = await sb
        .from("notifications")
        .select("id,title,body,created_at")
        .eq("is_read", false)
        .order("created_at", { ascending: false })
        .limit(5);
      if (!data || (isActive && !isActive())) return;
      const ids = new Set(data.map((r) => r.id));
      if (known) {
        const fresh = data.filter((r) => !known.has(r.id));
        if (fresh.length) {
          beep();
          notifyToast(fresh[0].title || fresh[0].body || "لديك إشعار جديد");
          onNew?.(fresh);
        }
      }
      known = ids;
    } catch {
      /* نتجاهل أخطاء الشبكة ونحاول في الدورة التالية */
    } finally {
      busy = false;
    }
  };

  tick();
  const t = setInterval(tick, interval);
  const vis = () => {
    if (!document.hidden) tick();
  };
  document.addEventListener("visibilitychange", vis);
  return () => {
    clearInterval(t);
    document.removeEventListener("visibilitychange", vis);
  };
}
