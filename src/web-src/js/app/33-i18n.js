// 4.6.21: перевод интерфейса на английский (язык — в ⚙ «Настройки» вверху, у кнопки версии).
// Подписи переводятся по словарю прямо в странице: кнопки, подсказки (title / aria-label / placeholder), списки,
// сообщения и всё, что программа дописывает позже (следит MutationObserver). Справка меняется целиком.
// Поля ввода, редактор текста ТЗ и свои названия не трогаются. Русский возвращается без перезагрузки.
const I18N_ATTRS = ["title", "aria-label", "placeholder", "alt"];
const I18N_SKIP = "script,style,[contenteditable=true],[contenteditable=''],#helpBody,.no-i18n";
const I18N_T = new WeakMap(), I18N_A = new WeakMap(), I18N_NODES = new Set();
let I18N_HELP_RU = "", I18N_OBS = null;
function i18nSkip(el) {
  return !el || el.closest && !!el.closest(I18N_SKIP);
}
function i18nText(n) {
  const v = n.nodeValue;
  if (!v || !I18N_CYR.test(v)) return;
  const r = I18N_T.get(n);
  if (r && r.en === v) return;
  const pe = n.parentElement;
  if (!pe || pe.tagName === "TEXTAREA" || i18nSkip(pe)) return;
  const e = i18nTr(v);
  if (e === v) return;
  I18N_T.set(n, { ru: v, en: e });
  I18N_NODES.add(n);
  n.nodeValue = e;
}
function i18nAttr(el, a) {
  const v = el.getAttribute(a);
  if (!v || !I18N_CYR.test(v)) return;
  const m = I18N_A.get(el) || {}, r = m[a];
  if (r && r.en === v) return;
  if (el.closest && el.closest(".no-i18n,#helpBody")) return;
  if (el.isContentEditable && el.parentElement && el.parentElement.isContentEditable) return;
  const e = i18nTr(v);
  if (e === v) return;
  m[a] = { ru: v, en: e };
  I18N_A.set(el, m);
  I18N_NODES.add(el);
  el.setAttribute(a, e);
}
function i18nWalk(root) {
  if (!root) return;
  if (root.nodeType === 3) return i18nText(root);
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
  if (root.nodeType === 1) {
    if (i18nSkip(root)) return;
    for (const a of I18N_ATTRS) if (root.hasAttribute(a)) i18nAttr(root, a);
  }
  const it = document.createTreeWalker(root, 5, {
    acceptNode: (n) => {
      if (n.nodeType !== 1 || !n.matches(I18N_SKIP)) return 1;
      // у редактора текста ТЗ переводятся только подсказки, содержимое — нет
      if (n.isContentEditable) for (const a of I18N_ATTRS) if (n.hasAttribute(a)) i18nAttr(n, a);
      return 2;
    }
  });
  let n;
  while (n = it.nextNode()) {
    if (n.nodeType === 3) i18nText(n);
    else for (const a of I18N_ATTRS) if (n.hasAttribute(a)) i18nAttr(n, a);
  }
}
function i18nRestore() {
  for (const n of I18N_NODES) {
    if (n.nodeType === 3) {
      const r = I18N_T.get(n);
      if (r && n.nodeValue === r.en) n.nodeValue = r.ru;
      I18N_T.delete(n);
    } else {
      const m = I18N_A.get(n) || {};
      for (const a in m) if (n.getAttribute(a) === m[a].en) n.setAttribute(a, m[a].ru);
      I18N_A.delete(n);
    }
  }
  I18N_NODES.clear();
}
function i18nObserve(on) {
  if (!I18N_OBS) I18N_OBS = new MutationObserver((ms) => {
    if (!UI_EN) return;
    for (const m of ms) {
      if (m.type === "characterData") i18nText(m.target);
      else if (m.type === "attributes") {
        if (!i18nSkip(m.target) || m.target.isContentEditable) i18nAttr(m.target, m.attributeName);
      } else for (const n of m.addedNodes) i18nWalk(n);
    }
    // ссылки на узлы, которых уже нет на странице, не держим
    if (I18N_NODES.size > 20000) for (const n of I18N_NODES) if (!n.isConnected) I18N_NODES.delete(n);
  });
  I18N_OBS.disconnect();
  if (on) I18N_OBS.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: I18N_ATTRS });
}
function i18nHelp() {
  const hb = $("helpBody");
  if (!hb) return;
  if (!I18N_HELP_RU) I18N_HELP_RU = hb.innerHTML;
  hb.innerHTML = UI_EN ? I18N_HELP_EN : I18N_HELP_RU;
}
function i18nApply() {
  document.documentElement.lang = UI_EN ? "en" : "ru";
  i18nHelp();
  if (UI_EN) {
    i18nWalk(document.body);
    i18nObserve(true);
  } else {
    i18nObserve(false);
    i18nRestore();
  }
  document.querySelectorAll("#setLang button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === UI_LANG)));
}
// перерисовать холсты и панели текущего раздела (подписи на холсте — на новом языке)
function i18nRedraw() {
  try {
    if (typeof setPage === "function" && typeof ui !== "undefined") setPage(ui.page);
  } catch (e) {}
  try {
    if (typeof refreshTZPanel === "function" && ui.page === "tz") refreshTZPanel();
  } catch (e) {}
  try {
    if (typeof draw === "function") draw();
  } catch (e) {}
}
function i18nSet(lang) {
  const en = lang === "en";
  if (en === UI_EN) return;
  UI_LANG = en ? "en" : "ru";
  UI_EN = en;
  try {
    localStorage.setItem("ledmask.lang", UI_LANG);
  } catch (e) {}
  i18nApply();
  i18nRedraw();
  status(en ? "Language: English" : "Язык: русский", true);
}
// превью ТЗ рисуется на языке ТЗ, а не программы
if (typeof drawTZ === "function") {
  const drawTZ0 = drawTZ;
  drawTZ = function() {
    const ru = UI_EN && typeof tzLang === "function" && tzLang() === "ru", was = TZ_RU;
    if (ru) TZ_RU = true;
    try {
      return drawTZ0.apply(this, arguments);
    } finally {
      TZ_RU = was;
    }
  };
}
// подписи PDF (векторная запись) — так же, как на холсте
if (typeof PdfVecCtx !== "undefined" && window.__i18nWrap) window.__i18nWrap(PdfVecCtx.prototype);

// ---- ⚙ Настройки
function openSettings() {
  $("settings").hidden = false;
  document.body.style.overflow = "hidden";
  const v = $("setVer");
  if (v) v.textContent = (UI_EN ? "Version " : "Версия ") + APP_VERSION + " · © 2026 Khokhryakov Viatcheslav, Nikonov Konstantin";
  $("setClose").focus({ preventScroll: true });
}
function closeSettings() {
  $("settings").hidden = true;
  document.body.style.overflow = "";
}
$("btnSettings").onclick = openSettings;
$("setClose").onclick = closeSettings;
$("settings").addEventListener("click", (e) => {
  if (e.target === $("settings")) closeSettings();
});
$("setHelp").onclick = () => {
  closeSettings();
  openHelp();
};
$("setAuthors").onclick = () => {
  closeSettings();
  $("btnAuthors").click();
};
document.querySelectorAll("#setLang button").forEach((b) => b.onclick = () => {
  i18nSet(b.dataset.v);
  openSettings();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("settings").hidden) {
    e.stopImmediatePropagation();
    closeSettings();
  }
}, true);
try {
  if (typeof placeStrip === "function") placeStrip();
} catch (e) {}
i18nApply();
if (UI_EN) i18nRedraw();
