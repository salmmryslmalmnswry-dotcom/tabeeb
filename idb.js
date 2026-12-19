// TABEEB | المرحلة 10: تخزين محلي بسيط (IndexedDB) لعرض بيانات سابقة دون إنترنت،
// ولتسجيل حضور المرضى مؤقتاً محلياً عند الاستقبال ثم مزامنته تلقائياً بعد عودة الاتصال.
// لا يُستخدم هذا التخزين أبداً لتأكيد حجز جديد أو ضمان توفر موعد دون اتصال بالخادم.
const DB_NAME = "tabeeb-offline";
const DB_VER = 1;
let dbPromise = null;

function openDB() {
  if (!("indexedDB" in window)) return Promise.reject(new Error("NO_IDB"));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("cache")) db.createObjectStore("cache", { keyPath: "key" });
      if (!db.objectStoreNames.contains("queue")) db.createObjectStore("queue", { keyPath: "client_op_id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const result = fn(s);
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
    });
  } catch {
    return undefined; // بيئة بلا IndexedDB (وضع خاص صارم مثلاً): نتجاهل بصمت ونكمل بلا تخزين محلي
  }
}

// ---------------- تخزين عرض بيانات سابقة (آخر نسخة ناجحة) ----------------
export async function cacheSet(key, value) {
  return tx("cache", "readwrite", (s) => s.put({ key, value, savedAt: Date.now() }));
}
export async function cacheGet(key) {
  const row = await tx("cache", "readonly", (s) => {
    let r;
    const req = s.get(key);
    req.onsuccess = () => (r = req.result);
    return () => r;
  });
  return typeof row === "function" ? row() : undefined;
}

export async function cacheClear() {
  return tx("cache", "readwrite", (s) => s.clear());
}

export async function queueClear() {
  return tx("queue", "readwrite", (s) => s.clear());
}

// ---------------- طابور حضور دون إنترنت ----------------
// عنصر الطابور: { client_op_id, token|booking_number, queued_at (ISO), status: 'pending'|'failed', error? }
export async function queueCheckin(item) {
  return tx("queue", "readwrite", (s) => s.put(item));
}
export async function listQueue() {
  const rows = await tx("queue", "readonly", (s) => {
    let r = [];
    const req = s.getAll();
    req.onsuccess = () => (r = req.result || []);
    return () => r;
  });
  return typeof rows === "function" ? rows() : [];
}
export async function removeFromQueue(id) {
  return tx("queue", "readwrite", (s) => s.delete(id));
}
export async function markQueueFailed(id, message) {
  const items = await listQueue();
  const item = items.find((x) => x.client_op_id === id);
  if (item) await queueCheckin({ ...item, status: "failed", error: message });
}

// يُستدعى عند فتح التطبيق وعند عودة الاتصال، من أي شاشة
export async function flushQueue(sb) {
  const { data: sess } = await sb.auth.getSession();
  const uid = sess?.session?.user?.id;
  if (!uid) return 0; // لا جلسة: لا نعيد تشغيل أي عملية
  const items = await listQueue();
  let synced = 0;
  const MAX_AGE = 24 * 60 * 60 * 1000; // 24 ساعة
  for (const item of items) {
    // عنصر من جلسة أخرى (أو مستخدم آخر على نفس الجهاز) لا يُعاد تشغيله أبداً
    if (item.user_id !== uid) continue;
    // صلاحية قصيرة للتوكن المحفوظ
    if (Date.now() - new Date(item.queued_at).getTime() > MAX_AGE) {
      await markQueueFailed(item.client_op_id, "انتهت صلاحية العملية المحفوظة");
      continue;
    }
    const { data, error } = await sb.rpc("check_in", {
      p_token: item.token ?? null,
      p_booking_number: item.booking_number ?? null,
      p_client_op_id: item.client_op_id,
      p_checked_in_at: item.queued_at,
    });
    if (!error) {
      await removeFromQueue(item.client_op_id);
      synced++;
    } else if (String(error.message || "").includes("Failed to fetch")) {
      break; // ما زلنا دون إنترنت فعلياً، نتوقف ونحاول لاحقاً
    } else {
      await markQueueFailed(item.client_op_id, String(error.message || "خطأ"));
    }
  }
  if (synced) window.dispatchEvent(new CustomEvent("tabeeb:queue-synced", { detail: { synced } }));
  return synced;
}
