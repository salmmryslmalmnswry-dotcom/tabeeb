// TABEEB | خرائط المنشآت. مكتبة Leaflet تُحمَّل عند الحاجة فقط (صفحة منشأة بإحداثيات، أو إعدادات المنشأة)،
// بإصدار ثابت وبصمة تحقق (SRI) تمنع تشغيل ملف معدَّل. الخرائط من OpenStreetMap.
const LEAFLET = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/";
const SRI = {
  js: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=",
  css: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=",
};
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const YEMEN = [15.4, 47.0]; // مركز العرض الافتراضي حين لا يوجد موقع محدد

let loading = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = LEAFLET + "leaflet.css";
    css.integrity = SRI.css;
    css.crossOrigin = "";
    document.head.appendChild(css);
    const js = document.createElement("script");
    js.src = LEAFLET + "leaflet.js";
    js.integrity = SRI.js;
    js.crossOrigin = "";
    js.onload = () => resolve(window.L);
    js.onerror = () => {
      loading = null;
      reject(new Error("MAP_LIB"));
    };
    document.head.appendChild(js);
  });
  return loading;
}

export function validCoords(lat, lng) {
  return (
    typeof lat === "number" && typeof lng === "number" &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

// روابط خارجية آمنة (الأرقام فقط تدخل في الرابط)
export const openLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
export const directionsLink = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

// استخراج الإحداثيات من رابط خرائط Google أو من نص "lat,lng"
export function parseCoords(text) {
  let s = String(text || "")
    .replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c))
    .replace(/،/g, ",")
    .trim();
  try { s = decodeURIComponent(s); } catch { /* نبقي النص كما هو */ }
  const n = "(-?\\d+(?:\\.\\d+)?)";
  const pats = [
    new RegExp(`@${n},\\s*${n}`),
    new RegExp(`!3d${n}!4d${n}`),
    new RegExp(`[?&](?:q|ll|query|destination|center)=${n},\\s*${n}`),
    new RegExp(`^${n}\\s*[,\\s]\\s*${n}$`),
  ];
  for (const p of pats) {
    const m = s.match(p);
    if (m) {
      const lat = Number(m[1]), lng = Number(m[2]);
      if (validCoords(lat, lng)) return { lat, lng };
    }
  }
  return null;
}

function baseMap(L, el, opts = {}) {
  const map = L.map(el, {
    scrollWheelZoom: false, // لا نخطف تمرير الصفحة
    dragging: !L.Browser.mobile, // على الجوال: إصبعان للتحريك، فيبقى التمرير بإصبع واحد للصفحة
    tap: false,
    ...opts,
  });
  L.tileLayer(TILES, { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  return map;
}
const pinIcon = (L, main = true) =>
  L.divIcon({ className: "pin" + (main ? "" : " alt"), html: "<span></span>", iconSize: [28, 28], iconAnchor: [14, 28] });

// عرض موقع واحد أو أكثر: points = [{lat, lng, title, main}]
export async function showMap(el, points) {
  const pts = points.filter((p) => validCoords(p.lat, p.lng));
  if (!pts.length) return null;
  const L = await loadLeaflet();
  if (!el.isConnected) return null;
  const map = baseMap(L, el);
  const group = [];
  pts.forEach((p) => {
    const mk = L.marker([p.lat, p.lng], { icon: pinIcon(L, p.main), keyboard: false }).addTo(map);
    if (p.title) {
      const tip = document.createElement("span");
      tip.textContent = p.title; // نص عادي، لا HTML
      mk.bindPopup(tip);
    }
    group.push([p.lat, p.lng]);
  });
  if (group.length === 1) map.setView(group[0], 15);
  else map.fitBounds(group, { padding: [30, 30], maxZoom: 16 });
  setTimeout(() => map.invalidateSize(), 200);
  return map;
}

// محدد موقع: اضغط على الخريطة أو اسحب العلامة. onChange(lat, lng) يُستدعى عند كل تغيير.
export async function pickLocation(el, start, onChange) {
  const L = await loadLeaflet();
  if (!el.isConnected) return null;
  const has = start && validCoords(start.lat, start.lng);
  const map = baseMap(L, el, { dragging: true });
  map.setView(has ? [start.lat, start.lng] : YEMEN, has ? 16 : 6);
  let marker = null;
  const place = (lat, lng, fire) => {
    if (!validCoords(lat, lng)) return;
    if (!marker) {
      marker = L.marker([lat, lng], { icon: pinIcon(L), draggable: true, keyboard: false }).addTo(map);
      marker.on("dragend", () => {
        const p = marker.getLatLng();
        onChange(p.lat, p.lng);
      });
    } else marker.setLatLng([lat, lng]);
    if (fire) onChange(lat, lng);
  };
  if (has) place(start.lat, start.lng, false);
  map.on("click", (e) => place(e.latlng.lat, e.latlng.lng, true));
  setTimeout(() => map.invalidateSize(), 200);
  return {
    setPoint(lat, lng, fire = false) {
      if (!validCoords(lat, lng)) return false;
      place(lat, lng, fire);
      map.setView([lat, lng], Math.max(map.getZoom(), 16));
      return true;
    },
  };
}
