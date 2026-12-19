// 4.6.29: свои кабинеты — размер (мм) и разрешение (px). Хранятся в программе (localStorage «ledmask.userCabs»),
// в проект и сборки не попадают; каждый новый — последним в списке. Удаляются в ⚙ Настройках.
// В TYPES идут после стандартных (поле .user = true). Экран со своим кабинетом хранит и мм (st.cabMM) —
// проект откроется правильно и там, где такого кабинета в списке нет.
const UC_KEY = "ledmask.userCabs";
const UC_COLORS = [[70, 92, 38], [34, 72, 104], [104, 62, 22], [84, 32, 84], [26, 92, 80], [112, 40, 40], [62, 62, 112], [92, 92, 30], [40, 40, 40], [100, 30, 66]];
let UC_LIST = [], UC_SESSION = [];
function ucValid(t) {
  return Array.isArray(t) && t.length >= 6 && typeof t[0] === "string" && t[1] > 0 && t[2] > 0 && t[3] > 0 && t[4] > 0 && Array.isArray(t[5]);
}
function ucLoad() {
  try {
    const a = JSON.parse(localStorage.getItem(UC_KEY) || "[]");
    return Array.isArray(a) ? a.filter(ucValid).map((t) => [t[0], t[1] | 0, t[2] | 0, +t[3], +t[4], t[5].slice(0, 3)]) : [];
  } catch (e) {
    return [];
  }
}
function ucStore() {
  try {
    localStorage.setItem(UC_KEY, JSON.stringify(UC_LIST));
  } catch (e) {
  }
}
const ucMM = (v) => String(+(+v).toFixed(1)).replace(".", ",");
function ucName(wmm, hmm, wpx, hpx) {
  return "Свой ".concat(ucMM(wmm), "×").concat(ucMM(hmm), " мм - (").concat(wpx, "x").concat(hpx, ")");
}
function ucColor() {
  const used = new Set(TYPES.map((t) => t[5].join(",")));
  return (UC_COLORS.find((c) => !used.has(c.join(","))) || UC_COLORS[UC_LIST.length % UC_COLORS.length]).slice();
}
function ucSync() {
  for (let i = TYPES.length - 1; i >= 0; i--) if (TYPES[i].user) TYPES.splice(i, 1);
  const names = new Set(TYPES.map((t) => t[0]));
  for (const t of [...UC_LIST, ...UC_SESSION]) {
    if (names.has(t[0])) continue;
    names.add(t[0]);
    const q = t.slice(0, 6);
    q.user = true;
    TYPES.push(q);
  }
}
UC_LIST = ucLoad();
ucSync();
// добавить (или поднять в конец, если такой уже есть); вернуть имя
function ucAdd(wmm, hmm, wpx, hpx) {
  const name = ucName(wmm, hmm, wpx, hpx), old = UC_LIST.find((t) => t[0] === name) || UC_SESSION.find((t) => t[0] === name);
  UC_LIST = UC_LIST.filter((t) => t[0] !== name);
  UC_SESSION = UC_SESSION.filter((t) => t[0] !== name);
  UC_LIST.push([name, wpx, hpx, wmm, hmm, old ? old[5] : ucColor()]);
  ucStore();
  ucSync();
  ucRefresh();
  return name;
}
function ucDelete(name) {
  UC_LIST = name == null ? [] : UC_LIST.filter((t) => t[0] !== name);
  ucStore();
  ucSync();
  ucRefresh();
}
// кабинет из открытого проекта, которого нет в этой программе — только на время работы (не сохраняется)
function ucSessionFrom(st) {
  if (!st || !st.cabinetTypeName || TYPES.some((t) => t[0] === st.cabinetTypeName)) return;
  const m = st.cabMM;
  if (!/^Свой /.test(st.cabinetTypeName) || !Array.isArray(m) || !(m[0] > 0 && m[1] > 0)) return;
  UC_SESSION.push([st.cabinetTypeName, st.cabWpx, st.cabHpx, +m[0], +m[1], st.pixelColor ? [st.pixelColor.r, st.pixelColor.g, st.pixelColor.b].map((v) => Math.round(v * 255)) : ucColor()]);
  ucSync();
}
function ucFillCabType() {
  const sel = typeof $ === "function" && $("cabType");
  if (!sel) return;
  fillSelect(sel, TYPES.map((t) => t[0]));
  if (!sel.querySelector('option[value="custom"]')) {
    const o = document.createElement("option");
    o.value = "custom";
    o.textContent = "Свой кабинет…";
    sel.appendChild(o);
  }
}
function ucRefresh() {
  ucFillCabType();
  const rg = typeof $ === "function" && $("rgType");
  if (rg) rg.innerHTML = "";
  if (typeof syncUI === "function" && typeof project !== "undefined") syncUI();
  if (typeof ucSettingsList === "function") ucSettingsList();
}
// 4.6.29: шрифт надписей масок — последний выбранный остаётся для новых проектов и после «Нового»;
// сбрасывается только в ⚙ Настройках
const MF_KEY = "ledmask.maskFont";
function mfDefault() {
  try {
    return localStorage.getItem(MF_KEY) || "HS";
  } catch (e) {
    return "HS";
  }
}
function mfRemember(k) {
  try {
    if (k && k !== "HS") localStorage.setItem(MF_KEY, k);
    else localStorage.removeItem(MF_KEY);
  } catch (e) {
  }
}
