// 4.6.29: «Свой кабинет…» — окошки размера (мм) и разрешения (px), сохранение в список; список в ⚙ Настройках
function ucSyncRows(st, custom) {
  const led = !st.kind || st.kind === "led";
  custom = !!custom && led;
  for (const id of ["cuRow1", "cuRow2", "cuRow3"]) $(id).hidden = !custom;
  $("pxRow").hidden = custom;
  if (!custom) return;
  const [mw, mh] = typeMM(st), set = (id, v) => {
    if (document.activeElement !== $(id)) $(id).value = v;
  };
  set("cuMw", ucMM(mw));
  set("cuMh", ucMM(mh));
  set("cuPw", st.cabWpx);
  set("cuPh", st.cabHpx);
  const pw = mw / Math.max(1, st.cabWpx), ph = mh / Math.max(1, st.cabHpx);
  $("cuNote").textContent = "шаг " + ucMM(pw) + (Math.abs(pw - ph) > 0.01 ? "×" + ucMM(ph) : "") + " мм";
}
for (const [id, i] of [["cuMw", 0], ["cuMh", 1]]) {
  $(id).addEventListener("input", () => {
    const v = pfloat($(id).value);
    if (!(v > 0) || v > 1e4) return;
    const st = S(), m = typeMM(st);
    st.cabMM = [m[0], m[1]];
    st.cabMM[i] = v;
    st.cabinetTypeName = "";
    changed({ forcePhys: true });
  });
  $(id).addEventListener("change", () => syncUI());
}
for (const [id, k] of [["cuPw", "cabWpx"], ["cuPh", "cabHpx"]]) {
  $(id).addEventListener("input", () => {
    const v = Math.round(+$(id).value);
    if (!(v >= 1 && v <= 16384)) return;
    const st = S();
    if (!Array.isArray(st.cabMM)) st.cabMM = typeMM(st).slice(0, 2);
    st[k] = v;
    st.cabinetTypeName = "";
    $(k === "cabWpx" ? "wpx" : "hpx").value = v;
    changed({ forcePhys: true });
  });
  $(id).addEventListener("change", () => syncUI());
}
$("cuSave").onclick = () => {
  const st = S(), mw = pfloat($("cuMw").value), mh = pfloat($("cuMh").value), pw = Math.round(+$("cuPw").value), ph = Math.round(+$("cuPh").value);
  if (!(mw > 0 && mh > 0 && mw <= 1e4 && mh <= 1e4)) {
    status("Впишите размер кабинета в мм (ширина и высота)", true);
    $(mw > 0 ? "cuMh" : "cuMw").focus();
    return;
  }
  if (!(pw >= 1 && ph >= 1 && pw <= 16384 && ph <= 16384)) {
    status("Впишите разрешение кабинета в px (ширина и высота)", true);
    $(pw >= 1 ? "cuPh" : "cuPw").focus();
    return;
  }
  const name = ucAdd(mw, mh, pw, ph), t = TYPES.find((q) => q[0] === name);
  Object.assign(st, { cabinetTypeName: name, cabWpx: pw, cabHpx: ph, cabMM: [mw, mh], pixelColor: fromRGB(t[5]) });
  syncUI();
  changed({ forcePhys: true });
  status("Свой кабинет «".concat(name, "» сохранён — он в конце списка «Тип кабинета»"), true);
};
function ucSettingsList() {
  const box = $("setCabs");
  if (!box) return;
  box.innerHTML = "";
  if (!UC_LIST.length) {
    const e = document.createElement("div");
    e.className = "uc-empty";
    e.textContent = i18nL("Своих кабинетов пока нет");
    box.appendChild(e);
  }
  for (const t of UC_LIST) {
    const r = document.createElement("div"), dot = document.createElement("span"), n = document.createElement("span"), b = document.createElement("button");
    r.className = "uc-item";
    dot.className = "uc-dot";
    dot.style.background = "rgb(" + t[5].join(",") + ")";
    n.className = "uc-n no-i18n";
    n.textContent = UI_EN ? t[0].replace(/^Свой /, "Custom ").replace(" мм", " mm") : t[0];
    b.className = "b sq";
    b.textContent = "✕";
    b.title = i18nL("Удалить из списка");
    b.onclick = () => ucRemove(t[0]);
    r.append(dot, n, b);
    box.appendChild(r);
  }
  $("setCabsDel").disabled = !UC_LIST.length;
}
// экраны проекта с удалённым кабинетом остаются на «Своём кабинете» с теми же мм и пикселями
function ucRemove(name) {
  const names = name == null ? UC_LIST.map((t) => t[0]) : [name];
  if (!names.length) return;
  if (!confirm(i18nL(name == null ? "Удалить все свои кабинеты из списка?" : "Удалить «".concat(name, "» из списка кабинетов?")))) return;
  for (const st of project.screens) if (names.includes(st.cabinetTypeName)) {
    st.cabMM = typeMM(st).slice(0, 2);
    st.cabinetTypeName = "";
  }
  UC_SESSION = UC_SESSION.filter((t) => !names.includes(t[0]));
  ucDelete(name);
  changed();
  status(name == null ? "Свои кабинеты удалены" : "Кабинет удалён из списка", true);
}
$("setCabsDel").onclick = () => ucRemove(null);
// шрифт по умолчанию
function mfSettings() {
  const el = $("setFontName");
  if (!el) return;
  const k = mfDefault(), f = MASK_FONTS.find((q) => q[0] === k);
  el.textContent = k === "U" ? (typeof ufName === "function" && ufHas() ? ufName() : "HohSans") : f ? f[1] : "HohSans";
  el.classList.add("no-i18n");
  $("setFontReset").disabled = k === "HS" && maskFontKey() === "HS";
}
$("setFontReset").onclick = () => {
  mfRemember("HS");
  if (project && project.tz) project.tz.maskFont = "HS";
  applyMaskFont();
  changed();
  mfSettings();
  status("Шрифт надписей — снова HohSans", true);
};
{
  const open0 = $("btnSettings").onclick;
  $("btnSettings").onclick = () => {
    ucSettingsList();
    mfSettings();
    open0();
  };
}
ucSettingsList();
