// 4.6.22: быстрая панель сверху и в «Нарезке» (только ПК).
// Ничего не выбрано — строка нарезки (какая нарезка, текст, «исходник», раскладка, PNG).
// Выбран текст нарезки (щелчок по нему на холсте или «Настроить текст») — та же строка «Текст», что у маски:
// шрифт, Ж/К, размер, цвет, выравнивание строк, положение, поворот, обводка, прозрачность.
const fbCutPage = () => document.documentElement.dataset.page === "cut";
const fbCutTextOn = () => fbCutPage() && !!ui.cutTxtSel && !!CC() && CC().info.on && !ui.cutNoFor;
function fbSyncCut() {
  for (const id of ["fbNone", "fbText", "fbShape", "fbCab", "fbF", "fbFM", "fbT", "fbTT", "fbTI", "fbO", "fbOS", "fbC"]) $(id).hidden = true;
  const c = CC();
  if (fbCutTextOn()) {
    $("fbText").hidden = false;
    const I = c.info, sty = I.sty || {};
    setTxt($("fbWho"), "Текст нарезки");
    setVal($("fbFont"), sty.font || "");
    $("fbBold").setAttribute("aria-pressed", String(!!sty.b));
    $("fbItal").setAttribute("aria-pressed", String(!!sty.i));
    setVal($("fbSize"), I.size > 0 ? fbCutSizeOpt(I.size) : "0");
    setVal($("fbColor"), (I.color || "#FFFFFF").toLowerCase());
    const al = sty.al || "c";
    document.querySelectorAll("#fbAlign button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.al === al)));
    $("fbAlign").hidden = false;
    document.querySelector(".fb-alsep").hidden = false;
    setTxt($("fbRotVal"), (+I.rot || 0) + "°");
    fbOpt($("fbOw"), sty.ow || 0);
    setVal($("fbOc"), (sty.oc || "#000000").toLowerCase());
    fbOpt($("fbOp"), sty.op || 100);
    return;
  }
  $("fbC").hidden = false;
  if ($("fbCSel").innerHTML !== $("cSel").innerHTML) $("fbCSel").innerHTML = $("cSel").innerHTML;
  setVal($("fbCSel"), $("cSel").value);
  const has = !!c && !ui.cutNoFor;
  $("fbCSel").hidden = !project.cuts || !project.cuts.length;
  for (const id of ["fbCTxt", "fbCSrc", "fbCEdit", "fbCSnap", "fbCLay", "fbCPng"]) $(id).disabled = !has;
  $("fbCTxt").setAttribute("aria-pressed", String(has && !!c.info.on));
  $("fbCSrc").setAttribute("aria-pressed", String(has && !!c.info.src));
  $("fbCSnap").setAttribute("aria-pressed", String(has && c.snap !== false));
  $("fbCSrc").disabled = $("fbCEdit").disabled = !has || !c.info.on;
}
// размер из списка «Авто / 6 px / 10 px…» (значение пункта — его номер, пиксели — в подписи) — ближайший пункт
function fbCutSizeOpt(px) {
  let best = "0", d = Infinity;
  for (const o of $("fbSize").options) {
    const v = parseInt(o.textContent, 10);
    if (v > 0 && Math.abs(v - px) < d) {
      d = Math.abs(v - px);
      best = o.value;
    }
  }
  return best;
}
// в «Нарезке» кнопки строки «Текст» правят текст нарезки (перехват до обработчиков маски)
const fbCutGrab = (id, ev, fn) => $(id).addEventListener(ev, (e) => {
  if (!fbCutTextOn()) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  fn(e);
  fbSync();
}, true);
fbCutGrab("fbSize", "change", (e) => {
  const o = e.target.options[e.target.selectedIndex], v = o ? parseInt(o.textContent, 10) : 0;
  CC().info.size = v > 0 ? v : 0;
  $("cInfoSize").value = v > 0 ? v : "";
  cutChanged(false);
});
fbCutGrab("fbSzMinus", "click", () => cutInfoStep(-1));
fbCutGrab("fbSzPlus", "click", () => cutInfoStep(1));
const fbCutRot = (d) => () => {
  const I = CC().info;
  I.rot = d === 0 ? 0 : ((((+I.rot || 0) + d) % 360) + 540) % 360 - 180;
  if (I.rot === -180) I.rot = 180;
  cutChanged(false);
};
fbCutGrab("fbRotCCW", "click", fbCutRot(-45));
fbCutGrab("fbRotCW", "click", fbCutRot(45));
fbCutGrab("fbRot0", "click", fbCutRot(0));
fbCutGrab("fbColor", "input", (e) => {
  CC().info.color = e.target.value.toUpperCase();
  $("cInfoColor").value = e.target.value;
  cutChanged(false);
});
// «Положение ▾»: пункты меню — те же 9 мест, что у кнопок нарезки слева
$("fbPosPop").addEventListener("click", (e) => {
  if (!fbCutTextOn()) return;
  const b = e.target.closest("button");
  if (!b) return;
  e.stopImmediatePropagation();
  const i = [...$("fbPosPop").querySelectorAll("button")].indexOf(b), src = document.querySelectorAll("#txPos button")[i];
  const t = src && document.querySelector('#cInfoPos button[data-pos="' + src.dataset.pos + '"]');
  $("fbPosPop").hidden = true;
  if (t) t.click();
  fbSync();
}, true);
// строка нарезки — зеркало кнопок слева
$("fbCSel").onchange = (e) => {
  fbFire("cSel", e.target.value, "change");
  fbSync();
};
$("fbCAdd").onclick = () => {
  $("cAdd").click();
  fbSync();
};
for (const [id, src] of [["fbCTxt", "cInfoOn"], ["fbCSrc", "cInfoSrc"], ["fbCSnap", "cSnap"]]) $(id).onclick = () => {
  fbFire(src, !$(src).checked, "change");
  if (id === "fbCTxt" && !$(src).checked) ui.cutTxtSel = false;
  fbSync();
};
$("fbCEdit").onclick = () => {
  ui.cutTxtSel = true;
  requestDraw();
  fbSync();
};
$("fbCLay").onclick = () => {
  $("cLayReset").click();
  fbSync();
};
$("fbCPng").onclick = () => $("cPNG").click();
// Esc в «Нарезке» снимает выбор текста
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !fbCutPage() || !ui.cutTxtSel) return;
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
  ui.cutTxtSel = false;
  requestDraw();
  fbSync();
});
