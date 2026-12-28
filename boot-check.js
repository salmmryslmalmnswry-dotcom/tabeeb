// TABEEB | فحص الإقلاع: يمنع بقاء الشاشة عالقة على «جارٍ التحميل…»
// ويعرض سبب الفشل الحقيقي إن تعذر تحميل التطبيق أو تعطل التوجيه.
const app = document.getElementById("app");
const loading = () => !!app && !!app.querySelector(".loading");

function showError(detail) {
  if (!app) return;
  document.getElementById("boot-splash")?.remove();
  app.innerHTML = `<main class="wrap"><div class="card empty">
    <h2>تعذر تشغيل التطبيق</h2>
    <p>تأكد من اتصالك بالإنترنت ثم أعد المحاولة. إذا تكرر الخطأ أرسل هذه الرسالة للدعم.</p>
    <p class="mut" dir="ltr" style="word-break:break-word">${String(detail || "").slice(0, 300)
      .replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))}</p>
    <button class="btn" id="retry" type="button">إعادة المحاولة</button></div></main>`;
  app.querySelector("#retry")?.addEventListener("click", () => location.reload());
}

const timer = setTimeout(() => {
  if (loading()) showError("تأخر تحميل التطبيق أكثر من المتوقع (تعذر جلب أحد ملفات التطبيق).");
}, 15000);

// تحميل تنسيقات التطبيق الكاملة بعد أن يبدأ رسم شاشة الإقلاع المضمّنة:
// لا تحجب أول رسم على 2G (preload في index.html بدأ تنزيلها مبكراً)، وننتظرها قبل إظهار المحتوى.
window.__tabeebCssReady = Promise.race([
  Promise.all(
    ["styles.css", "./theme.css"].map(
      (href) =>
        new Promise((resolve) => {
          const l = document.createElement("link");
          l.rel = "stylesheet";
          l.href = href;
          l.addEventListener("load", resolve, { once: true });
          l.addEventListener("error", resolve, { once: true }); // لا نعلّق الإقلاع إن فشل ملف تنسيق
          document.head.appendChild(l);
        })
    )
  ),
  // احتياط: لو تعطّل طلب تنسيق تماماً لا تبقى شاشة الإقلاع حاجبة للتطبيق للأبد
  new Promise((resolve) => setTimeout(resolve, 12000)),
]);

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
