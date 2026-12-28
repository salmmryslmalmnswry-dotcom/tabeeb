export function isTransientNetworkError(err) {
  if (!err) return false;
  const name = err.name || "";
  const msg = String(err && err.message || err);
  if (name === "TypeError" && (msg.includes("Load failed") || msg.includes("Failed to fetch"))) return true;
  if (name === "NetworkError") return true;
  if (name === "TimeoutError") return true;
  return false;
}
