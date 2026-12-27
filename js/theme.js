// Tmavý/světlý režim: výchozí podle systému. Vložená aplikace přebírá volbu z webu
// (personalWeb/theme.js): požádá o ni zprávou "theme-request" a dostane { type: "theme", theme }.
// Načítá se v <head> bez defer, aby stránka při načtení neproblikla.
(function () {
  var root = document.documentElement;
  var PARENTS = ["https://dobes-michal-tobias.github.io", "https://michaltobiasdobes.cz", "https://www.michaltobiasdobes.cz"];

  function apply(theme) {
    if (theme === "dark" || theme === "light") root.dataset.theme = theme;
    else delete root.dataset.theme;   // null = podle systému
    window.dispatchEvent(new Event("themechange"));
  }

  try { apply(localStorage.getItem("theme")); } catch (e) {}
  var system = window.matchMedia("(prefers-color-scheme: dark)");
  if (system.addEventListener) system.addEventListener("change", function () { window.dispatchEvent(new Event("themechange")); });

  if (window.parent === window) return;
  window.addEventListener("message", function (e) {
    var known = PARENTS.indexOf(e.origin) >= 0 || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(e.origin);
    if (e.source !== window.parent || !known || !e.data || e.data.type !== "theme") return;
    apply(e.data.theme);
    try {
      if (root.dataset.theme) localStorage.setItem("theme", root.dataset.theme); else localStorage.removeItem("theme");
    } catch (err) {}
  });
  window.parent.postMessage({ type: "theme-request" }, "*");
})();
