// TABEEB | إشعارات خارج الموقع (Web Push): تسجيل اشتراك هذا الجهاز وإلغاؤه.
// الإرسال الفعلي تتولاه Edge Function باسم send-push عند إضافة صف في جدول notifications.
import { VAPID_PUBLIC_KEY } from "./config.js";

const b64ToBytes = (s) => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const toB64 = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const pushSupported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSub() {
  // لا ننتظر SW للأبد: مهلة قصيرة ثم نكمل بلا اشتراك (مهم عند الخروج حتى لا تعلّق الصفحة)
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((r) => setTimeout(() => r(null), 3000)),
  ]);
  if (!reg) return { reg: null, sub: null };
  return { reg, sub: await reg.pushManager.getSubscription() };
}

// الحالة: unsupported | denied | on | off
export async function pushState() {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  try {
    const { sub } = await currentSub();
    return sub && Notification.permission === "granted" ? "on" : "off";
  } catch {
    return "off";
  }
}

export async function enablePush(sb, userId) {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("denied");
  const { reg, sub: old } = await currentSub();
  const sub = old || (await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY),
  }));
  const j = sub.toJSON();
  const row = { user_id: userId, endpoint: j.endpoint, p256dh: j.keys?.p256dh || toB64(sub.getKey("p256dh")), auth: j.keys?.auth || toB64(sub.getKey("auth")) };
  // نحذف أي صف لنفس الجهاز ثم نُدخل (لا نعتمد على وجود قيد فريد في الجدول)
  await sb.from("push_subscriptions").delete().eq("endpoint", row.endpoint);
  const { error } = await sb.from("push_subscriptions").insert(row);
  if (error) throw error;
}

export async function disablePush(sb) {
  if (!pushSupported()) return;
  const { sub } = await currentSub();
  if (!sub) return;
  await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}
