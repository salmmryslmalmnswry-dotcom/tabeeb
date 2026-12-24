// TABEEB | أدوات واجهة مشتركة بين كل الشاشات.
// لا تحتوي أي منطق بيانات، فقط ما يلمسه المتصفح مباشرة.

// عنوان التبويب: يظهر في سجل التصفح، ونتائج البحث، وعند حفظ الصفحة.
// كل شاشة تستدعيها عند جهوز بياناتها؛ المتصفح يُظهر التغيير فوراً.
// ونُعلن العنوان نفسه في منطقة حيّة ليسمعه مستخدمو قارئات الشاشة
// بعد كل تنقل، لأن التطبيق صفحة واحدة والتنقل لا يعيد تحميلها.
export const setTitle = (t) => {
  const full = t ? `${t} | طبيب TABEEB` : "طبيب | TABEEB";
  if (document.title === full) return;
  document.title = full;
  const live = document.getElementById("route-announcer");
  if (live) live.textContent = full;
};
