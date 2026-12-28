const DB_NAME = "tabeeb-offline";
const DB_VERSION = 1;
const LOCK_NAME = "tabeeb:flushQueue";

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function acquireFlushLock() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["tabeeb-flushLocks"], "readwrite");
    const store = tx.objectStore("tabeeb-flushLocks");
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.continue();
        return;
      }
      const request = store.add({ id: LOCK_NAME, owner: "new" });
      request.onsuccess = () => resolve({ release: () => store.delete(LOCK_NAME) });
      request.onerror = () => reject(request.error);
    };
    req.onerror = () => reject(req.error);
  });
}
