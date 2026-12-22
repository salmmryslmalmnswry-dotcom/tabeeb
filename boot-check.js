// TABEEB | فحص الإقلاع: يمنع بقاء الشاشة عالقة على «جارٍ التحميل…»
// ويعرض سبب الفشل الحقيقي إن تعذر تحميل التطبيق أو تعطل التوجيه.
const app = document.getElementById("app");
const loading = () => !!app && !!app.querySelector(".loading");

function showError(detail) {
  if (!app) return;
  app.innerHTML = `<main class="wrap"><div class="card empty">
    <h2>تعذر تشغيل التطبيق</h2>
    <p>تأكد من اتصالك بالإنترنت ثم أعد المحاولة. إذا تكرر الخطأ أرسل هذه الرسالة للدعم.</p>
    <p class="mut" dir="ltr" style="word-break:break-word">${String(detail || "").slice(0, 300)
      .replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))}</p>
    <button class="btn" id="retry" type="button">إعادة المحاولة</button></div></main>`;
  app.querySelector("#retry")?.addEventListener("click", () => location.reload());
}

const timer = setTimeout(() => {
  if (loading()) showError("تأخر تحميل التطبيق أكثر من المتوقع (تعذر جلب أحد الملفات أو مكتبة CDN).");
}, 8000);

import("./app.js")
  .then(() => {
    clearTimeout(timer);
    // التطبيق حُمّل لكن التوجيه لم يرسم شيئاً: نكشفها بدل التعليق
    setTimeout(() => {
      if (loading()) showError("حُمّل التطبيق لكن التوجيه لم يكتمل (تحقق من الاتصال بـ Supabase).");
    }, 6000);
  })
  .catch((e) => {
    clearTimeout(timer);
    showError(e?.message || e);
  });
