// 4.6.13: предохранитель размеров. Раньше в полях размера не было верхнего предела: 99999 проекторов,
// кабинетов или пикселей делали маску в миллионы пикселей — программа зависала или падала.
// Перед вводом в числовое поле запоминаем текущий экран; если после ввода маска стала больше
// SIZE_MAX по стороне (или кабинетов/проекторов слишком много) — возвращаем экран как было.
const SIZE_MAX = 32768, CAB_MAX = 1000, PROJ_MAX = 64, RING_MAX = 4000;
function sizeGuardBad(st) {
  try {
    const [W, H] = dims(st);
    if (!(W > 0 && H > 0 && W <= SIZE_MAX && H <= SIZE_MAX)) return "маска больше " + SIZE_MAX + " px по стороне";
    if (st.kind === "led" && (st.cabCols > CAB_MAX || st.cabRows > CAB_MAX)) return "больше " + CAB_MAX + " кабинетов в ряду или столбце";
    if (st.kind === "proj" && st.proj && ((st.proj.nx | 0) > PROJ_MAX || (st.proj.ny | 0) > PROJ_MAX)) return "больше " + PROJ_MAX + " проекторов в ряду или столбце";
    if (st.kind === "ring" && st.ring && (st.ring.rings || []).reduce((a, r) => a + (+r.n || 0), 0) > RING_MAX) return "больше " + RING_MAX + " кабинетов в кольцах";
  } catch (e) {
    return "";
  }
  return "";
}
const sizeGuard = { snap: null, cur: -1, was: "" };
function sizeGuardTarget(t) {
  return t && t.tagName === "INPUT" && (t.type === "number" || t.id === "physW" || t.id === "physH");
}
for (const ev of ["input", "change"]) {
  window.addEventListener(ev, (e) => {
    if (!sizeGuardTarget(e.target) || typeof project === "undefined") return;
    const st = project.screens && project.screens[project.cur];
    if (!st) return;
    sizeGuard.cur = project.cur;
    sizeGuard.was = sizeGuardBad(st);
    sizeGuard.snap = sizeGuard.was ? null : JSON.stringify(st); // экран уже был «больше нормы» (старый файл) — не мешаем
  }, true);
  window.addEventListener(ev, (e) => {
    if (!sizeGuardTarget(e.target) || !sizeGuard.snap) return;
    const snap = sizeGuard.snap;
    sizeGuard.snap = null;
    if (project.cur !== sizeGuard.cur) return;
    const why = sizeGuardBad(project.screens[project.cur]);
    if (!why) return;
    project.screens[project.cur] = JSON.parse(snap);
    syncUI();
    changed({ forcePhys: true });
    status("Слишком много: " + why + " — значение не принято", true);
  });
}
