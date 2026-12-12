// ===== 2.0.155: контекстное меню (ПКМ) — копировать / вставить / дублировать / удалить и т.д. =====
let ctxEl = null, ctxSub = null;
function closeCtxSub() {
  if (ctxSub) {
    ctxSub.remove();
    ctxSub = null;
  }
  if (ctxEl) for (const b of ctxEl.querySelectorAll(".ctx-it.open")) b.classList.remove("open");
}
function closeCtx() {
  closeCtxSub();
  if (ctxEl) {
    ctxEl.remove();
    ctxEl = null;
  }
}
// 2.0.198: вложенное меню (it.sub — список пунктов): открывается справа (нет места — слева) при наведении или щелчке
function openCtxSub(b, sub) {
  closeCtxSub();
  b.classList.add("open");
  const m = ctxBuild(sub, true), r = b.getBoundingClientRect();
  document.body.appendChild(m);
  ctxSub = m;
  const w = m.getBoundingClientRect().width, h = m.getBoundingClientRect().height;
  const x = r.right + w + 4 < innerWidth ? r.right + 2 : Math.max(4, r.left - w - 2);
  m.style.left = x + "px";
  m.style.top = Math.max(4, Math.min(r.top - 6, innerHeight - h - 6)) + "px";
}
function showCtx(cx, cy, items) {
  closeCtx();
  items = (items || []).filter(Boolean);
  if (!items.length) return;
  const m = ctxBuild(items, false);
  document.body.appendChild(m);
  ctxEl = m;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(cx, innerWidth - r.width - 6)) + "px";
  m.style.top = Math.max(4, Math.min(cy, innerHeight - r.height - 6)) + "px";
}
function ctxBuild(items, isSub) {
  const m = document.createElement("div");
  m.className = "ctxmenu" + (isSub ? " sub" : "");
  for (const it of items.filter(Boolean)) {
    if (it.sep) {
      const s = document.createElement("div");
      s.className = "ctx-sep";
      m.appendChild(s);
      continue;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ctx-it" + (it.danger ? " danger" : "") + (it.sub ? " has-sub" : "") + (it.checked ? " checked" : "") + (it.tog ? " tog" : "");
    b.textContent = it.label;
    if (it.disabled) b.disabled = true;
    else if (it.sub) {
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        // щелчок всегда открывает (наведение могло уже открыть — не закрываем обратно)
        if (!(ctxSub && b.classList.contains("open"))) openCtxSub(b, it.sub);
      });
      b.addEventListener("mouseenter", () => openCtxSub(b, it.sub));
    } else {
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        closeCtx();
        it.fn();
      });
      // в главном меню наведение на обычный пункт закрывает вложенное
      if (!isSub) b.addEventListener("mouseenter", closeCtxSub);
    }
    m.appendChild(b);
  }
  return m;
}
document.addEventListener("pointerdown", (e) => {
  if (ctxEl && !ctxEl.contains(e.target) && !(ctxSub && ctxSub.contains(e.target))) closeCtx();
}, true);
window.addEventListener("blur", closeCtx);
window.addEventListener("resize", closeCtx);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeCtx();
});
// 3.0.86: пункты меню из кнопок и галочек панелей — та же логика, та же отмена (Ctrl+Z)
// cB — кнопка (disabled берётся с кнопки, если не задан явно), cT — галочка-переключатель (✓, когда включена)
function cB(label, id, o) {
  const b = $(id);
  if (!b) return null;
  const it = { label, disabled: b.disabled, fn: () => { const x = $(id); if (x && !x.disabled) x.click(); } };
  return o ? Object.assign(it, o) : it;
}
function cT(label, id, o) {
  const b = $(id);
  if (!b) return null;
  const it = { label, tog: true, checked: !!b.checked, disabled: b.disabled, fn: () => { const x = $(id); if (x && !x.disabled) x.click(); } };
  return o ? Object.assign(it, o) : it;
}
const cSub = (label, sub) => (sub = sub.filter(Boolean)).length ? { label, sub } : null;
pv.addEventListener("contextmenu", (e) => {
  if (ui.page === "out") {
    e.preventDefault();
    ctxOut(e);
  } else if (ui.page === "mask") {
    e.preventDefault();
    ctxMask(e);
  } else if (ui.page === "field") {
    e.preventDefault();
    ctxField(e);
  } else if (ui.page === "cut") {
    e.preventDefault();
    ctxCut(e);
  }
});
// ---- 4.6.20: ПКМ в нарезке — главный текст, часть под курсором, раскладка, нарезка целиком
function ctxCut(e) {
  const c = CC(), G = c && cutGeom(c), p = local(e), items = [];
  if (!G || ui.cutNoFor) return showCtx(e.clientX, e.clientY, [cB("+ Нарезка", "cAdd")]);
  const tx = cutTextAt(p), pa = !tx && cutPartAt(p), set = () => {
    cutChanged(false);
    refreshCutPanel();
  };
  const POS = [["tl", "↖ слева сверху"], ["t", "↑ по центру сверху"], ["tr", "↗ справа сверху"], ["l", "← слева"], ["c", "· по центру"], ["r", "→ справа"], ["bl", "↙ слева снизу"], ["b", "↓ по центру снизу"], ["br", "↘ справа снизу"]];
  if (tx) {
    items.push({ label: "Главный текст", disabled: true }, { sep: true });
    items.push({ label: "Положение в первой части", sub: POS.map(([k, t]) => ({ label: t, checked: !c.info.xy && c.info.pos === k, tog: true, fn: () => {
      c.info.pos = k;
      c.info.xy = null;
      set();
    } })) });
    items.push({ label: "Вернуть в первую часть", disabled: !c.info.xy, fn: () => {
      c.info.xy = null;
      set();
    } });
    items.push({ label: "В центр поля", fn: () => {
      c.info.xy = [Math.round(G.W / 2), Math.round(G.H / 2)];
      set();
    } });
    items.push({ sep: true }, cT("Показывать текст", "cInfoOn"), cT("Подпись исходника", "cInfoSrc"));
  } else if (pa) {
    const P = pa.P, i = P.i, band = G.h ? "полосу" : "колонку";
    items.push({ label: "Часть ".concat(i + 1, " · ").concat(P.b - P.a, " каб."), disabled: true }, { sep: true });
    items.push({ label: "⇤ Прижать к началу", fn: () => cutPress(i, false) }, { label: "⇥ Прижать к концу", fn: () => cutPress(i, true) });
    items.push({ label: (G.h ? "↑ " : "← ") + "На " + band + " " + (G.h ? "выше" : "левее"), disabled: P.band <= 0, fn: () => cutPlace(i, { b: P.band - 1 }) });
    items.push({ label: (G.h ? "↓ " : "→ ") + "На " + band + " " + (G.h ? "ниже" : "правее"), disabled: P.band >= G.parts.length - 1, fn: () => cutPlace(i, { b: P.band + 1 }) });
    items.push({ label: "Сдвинуть на кабинет " + (G.h ? "←" : "↑"), disabled: P.o <= 0, fn: () => cutPlace(i, { o: P.o - G.cab }) });
    items.push({ label: "Сдвинуть на кабинет " + (G.h ? "→" : "↓"), fn: () => cutPlace(i, { o: P.o + G.cab }) });
  }
  if (items.length) items.push({ sep: true });
  items.push(cSub("Раскладка", [cT("Сдвиг кратно кабинетам", "cSnap"), cB("Сбросить раскладку", "cLayReset")]));
  items.push(cT("Поле по краю кабинетов", "cFit"));
  items.push({ sep: true }, cB("Сохранить PNG нарезки", "cPNG"), cB("+ Нарезка", "cAdd"), cB("Удалить нарезку", "cDel", { danger: true }));
  showCtx(e.clientX, e.clientY, items);
}
// ---- ПКМ в мэппинге: слайсы
function ctxOut(e) {
  const o = OC();
  if (!o) return;
  const [x, y, , , P] = outPt(e), v = P && o.view === "both" ? P.v : o.view;
  const s = outHit(o, x, y, v);
  if (s && outSelIds(o).size > 1 && outSelIds(o).has(s.id)) return ctxSlices(e, o);
  const items = [];
  if (s) {
    ui_out.sel = s.id;
    ui_out.more = new Set();
    o.src = sliceSrc(o, s);
    if (v !== "in") o.scr = s.scr;
    refreshOutPanel();
    requestDraw();
    items.push(
      { label: "Слайс: " + (s.name || ""), disabled: true },
      { sep: true },
      { label: "Копировать", fn: () => { ui.clipSlice = JSON.parse(JSON.stringify(s)); status("Слайс скопирован", true); } },
      { label: "Вставить", disabled: !ui.clipSlice, fn: () => ctxPasteSlice(o) },
      cB("Дублировать", "oSlDup", { disabled: false }),
      { label: s.on ? "Выключить" : "Включить", fn: () => { s.on = !s.on; outChanged(false); } },
      { sep: true },
      { label: "Поворот и отражение", sub: [
        { label: "Повернуть 90°", fn: () => { s.rot = ((s.rot || 0) + 90) % 360; outChanged(true); } },
        { label: "Повернуть −90°", fn: () => { s.rot = ((s.rot || 0) + 270) % 360; outChanged(true); } },
        { label: "Повернуть 180°", fn: () => { s.rot = ((s.rot || 0) + 180) % 360; outChanged(true); } },
        { sep: true },
        { label: "Отразить ↔", fn: () => { s.fh = !s.fh; outChanged(true); } },
        { label: "Отразить ↕", fn: () => { s.fv = !s.fv; outChanged(true); } },
        cB("Сбросить точный угол", "oSlRA0", { disabled: false })
      ] },
      cB("Размер 1:1 (как на входе)", "oSl11", { disabled: false }),
      { label: "Отправить на выход", sub: outSendMenu(o, [s]) },
      { label: "Положить на свободное место", fn: () => { outPackSel(o, [s]); outChanged(true); } },
      { label: "Разбить по кабинетам", fn: () => outSplit(o) },
      cB("Разгруппировать", "oUngroup", { disabled: !s.grp }),
      cB("Переименовать…", "oSlRename", { disabled: false }),
      { sep: true },
      cB("Удалить", "oSlDel", { danger: true, disabled: false })
    );
  } else {
    items.push(
      cB("+ Слайс", "oAddSlice"),
      { label: "Вставить слайс", disabled: !ui.clipSlice, fn: () => ctxPasteSlice(o) },
      { label: "Выделить все слайсы", disabled: !o.slices.length, fn: () => { outSelSet(o, o.slices.map((q) => q.id), o.slices[0].id); refreshOutPanel(); requestDraw(); } },
      { sep: true },
      cSub("Разметка", [cB("✦ Умная разметка", "oMapSmart"), { sep: true }, cB("По кабинетам", "oMapCab"), cB("По рядам", "oMapRows"), cB("По столбцам", "oMapCols"), cB("По блокам", "oMapGroup"), cB("По экранам", "oMapScreen")]),
      cB("Разложить по выходам", "oPack"),
      cB("+ Выход", "oScrAdd"),
      { sep: true },
      cB("PNG текущего выхода", "oPNG"),
      cB("Все выходы (ZIP)", "oPNGAll"),
      cB("Resolume — Advanced Output (.xml)", "oResolume"),
      cB("Resolume — композиция + Advanced Output (.zip)", "oResolumeComp"),
      { sep: true },
      cB("Удалить все слайсы", "oSlClear", { danger: true, disabled: !o.slices.length })
    );
  }
  showCtx(e.clientX, e.clientY, items);
}
// меню для нескольких выбранных слайсов
function ctxSlices(e, o) {
  const L = outSelList(o), allOn = L.every((q) => q.on !== false);
  showCtx(e.clientX, e.clientY, [
    { label: "Выбрано слайсов: " + L.length, disabled: true },
    { sep: true },
    { label: "Объединить в один", fn: () => outMerge(o) },
    { label: "Разбить по кабинетам", fn: () => outSplit(o) },
    cB("Сгруппировать", "oGroup", { disabled: false }),
    cB("Разгруппировать", "oUngroup", { disabled: false }),
    { label: "Переименовать по шаблону…", fn: () => outRenameTpl(o) },
    { label: "Положить на свободные места", fn: () => { outPackSel(o, L); outChanged(true); } },
    { label: allOn ? "Выключить" : "Включить", fn: () => outSelOn(o, !allOn) },
    { label: "Отправить на выход", sub: outSendMenu(o, L) },
    cB("Снять выделение", "oSlMultiNone", { disabled: false }),
    { sep: true },
    { label: "Удалить (" + L.length + ")", danger: true, fn: () => outSelDelete(o) }
  ]);
}
function ctxPasteSlice(o) {
  if (!ui.clipSlice) return;
  const scr = outScr(o), c = { ...ui.clipSlice, id: newUid(), name: outNextName(o.slices.map((z) => z.name), ui.clipSlice.name), scr: scr.id, ox: (ui.clipSlice.ox | 0) + 40, oy: (ui.clipSlice.oy | 0) + 40 };
  o.slices.push(c);
  ui_out.sel = c.id;
  outChanged(true);
  status("Слайс вставлен", true);
}
// общий «хвост» меню маски: добавить / вставить / сохранить
function ctxMaskCommon() {
  return [
    { sep: true },
    cSub("Добавить", [cB("Текст", "btnAddText", { disabled: false }), cB("Фигуру (каше)", "shapeAdd", { disabled: false })]),
    ui.textClip ? { label: "Вставить текст", fn: () => pasteTexts(ui.textClip.list, ui.textClip.uid === S().uid) } : null,
    ui.shapeClip ? { label: "Вставить фигуру", fn: () => shapePaste(ui.shapeClip) } : null,
    { sep: true },
    cB("Сохранить PNG маски", "btnPNG", { disabled: false }),
    { label: "Дублировать экран", fn: () => copyScreen() }
  ];
}
// ---- ПКМ на холсте масок: текст, фигура, кольцо или кабинеты
function ctxMask(e) {
  const [x, y] = local(e), st = S();
  if (!L || !st) return;
  const th = textHoverAt(x, y, e);
  if (th && th.k[0] === "l") return ctxText(e, +th.k.slice(1));
  if (th && th.k === "t") return ctxTitle(e);
  // 3.0.2: ПКМ по фигуре каше
  const si = shapeAt(st, x, y);
  if (si >= 0 && !(st.kind === "led" || !st.kind) || si >= 0 && si === ui.selShape) return ctxShape(e, si);
  if (si >= 0 && (st.kind === "led" || !st.kind) && !ui.selected.size) return ctxShape(e, si);
  if (st.kind === "ring") return ctxRing(e, x, y);
  if (st.kind && st.kind !== "led") return showCtx(e.clientX, e.clientY, ctxMaskCommon().slice(1));
  // кабинеты (LED): ПКМ по невыделенному — выделяем его одного
  const cell = pointToCell(x, y);
  if (cell && !ui.selected.has(key(...cell))) {
    ui.selected.clear();
    ui.selected.add(key(...cell));
    ui.anchor = cell;
  }
  changed(false);
  const sel = [...ui.selected], items = [];
  const selRC = (fn) => { ui.selected.clear(); for (let r = 0; r < st.cabRows; r++) for (let c = 0; c < st.cabCols; c++) if (fn(c, r)) ui.selected.add(key(c, r)); changed(false); };
  if (sel.length) {
    const anyBlack = sel.some((k) => st.blackCabinets.includes(k)), anyOn = sel.some((k) => !st.blackCabinets.includes(k));
    const nf = { disabled: false };
    items.push(
      { label: sel.length === 1 ? "Кабинет " + fmtSelName(sel[0]) : "Выделено кабинетов: " + sel.length, disabled: true },
      { sep: true },
      { label: "Гасить (выключить)", disabled: !anyOn, fn: () => { for (const k of sel) applyBlack(k, true); changed(false); } },
      { label: "Вернуть (включить)", disabled: !anyBlack, fn: () => { for (const k of sel) applyBlack(k, false); changed(false); } },
      cSub("Цвет", [cB("Покрасить последним цветом", "btnPaint", nf), cB("Другой цвет…", "palOther", nf), cB("Снять цвет", "palNone", nf)]),
      cSub("Сдвиг", [cB("◀ Влево", "shiftL", nf), cB("Вправо ▶", "shiftR", nf), cB("▲ Вверх", "shiftU", nf), cB("Вниз ▼", "shiftD", nf)]),
      cSub("Поворот", [cB("⟲ −45°", "cabRotCCW", nf), cB("⟳ +45°", "cabRotCW", nf), cB("0°", "cabRot0", nf)]),
      cB("Сбросить сдвиг и поворот", "shiftReset", nf),
      cB("Сгруппировать", "btnCabGroup", { disabled: sel.length < 2 }),
      cB("Разгруппировать", "btnCabUngroup", nf),
      { sep: true },
      { label: "Разрешение по зоне", fn: () => addZoneText() },
      { sep: true }
    );
  }
  items.push(cSub("Выделить", [
    cell ? { label: "Весь ряд", fn: () => selRC((c, r) => r === cell[1]) } : null,
    cell ? { label: "Весь столбец", fn: () => selRC((c) => c === cell[0]) } : null,
    { label: "Все кабинеты", fn: () => selRC(() => true) },
    { label: "Только включённые", fn: () => selRC((c, r) => !st.blackCabinets.includes(key(c, r))) },
    { label: "Только выключенные", fn: () => selRC((c, r) => st.blackCabinets.includes(key(c, r))) },
    { label: "Обратить выделение", fn: () => { const was = new Set(ui.selected); selRC((c, r) => !was.has(key(c, r))); } }
  ]));
  items.push(
    { label: "Снять выделение", disabled: !ui.selected.size, fn: () => clearSelection() },
    cB("Выключить все", "btnAllBlack", { disabled: false }),
    cB("Включить все", "btnAllOn", { disabled: false })
  );
  showCtx(e.clientX, e.clientY, items.concat(ctxMaskCommon()));
}
const fmtSelName = (k) => { const p = parseKey(k); return p ? "столбец " + (p[0] + 1) + ", ряд " + (p[1] + 1) : k; };
// ---- ПКМ по кольцу: кабинет кольца
function ctxRing(e, x, y) {
  const st = S(), [mx, my] = ringToMask(x, y), g = ringGeom(st), m = g.list.slice().reverse().find((q) => ringHit(q, mx, my));
  if (m && !ui.ringSel.has(m.k)) {
    ui.ringSel.clear();
    ui.ringSel.add(m.k);
    ui.ringPri = m.k;
    ui.ringAnchor = m.k;
    ui.ringCur = m.ri;
  }
  if (typeof syncRingUI === "function") syncRingUI();
  requestDraw();
  const n = ui.ringSel.size, items = [];
  if (n) items.push(
    { label: "Выбрано кабинетов: " + n, disabled: true },
    { sep: true },
    cB("Погасить / включить", "rgOff", { disabled: false }),
    cSub("Поворот", [cB("⟲ 15°", "rgRotM15", { disabled: false }), cB("⟲ 1°", "rgRotM1", { disabled: false }), cB("⟳ 1°", "rgRotP1", { disabled: false }), cB("⟳ 15°", "rgRotP15", { disabled: false })]),
    cB("Вернуть на кольцо", "rgReset", { disabled: false }),
    cB("Цвет — как у кольца", "rgSelColorReset", { disabled: false }),
    cB("Сгруппировать", "rgGroup", { disabled: n < 2 }),
    cB("Разгруппировать", "rgUngroup", { disabled: false }),
    { sep: true }
  );
  items.push(
    cB("Выбрать всё кольцо", "rgSelRing", { disabled: false }),
    { label: "Снять выделение", disabled: !n, fn: () => { ui.ringSel.clear(); ui.ringPri = ""; if (typeof syncRingUI === "function") syncRingUI(); requestDraw(); } },
    cB("+ Кольцо", "rgAdd", { disabled: false })
  );
  showCtx(e.clientX, e.clientY, items.concat(ctxMaskCommon()));
}
// 4.6.22: «Разрешение по зоне» — и в меню текста, если кабинеты выделены (текст часто лежит поверх зоны)
function ctxZoneItems() {
  const st = S();
  return (!st.kind || st.kind === "led") && zoneOfKeys(st, ui.selected) ? [{ label: "Разрешение по зоне", fn: () => addZoneText() }, { sep: true }] : [];
}
// ---- ПКМ на основном тексте маски (название / разрешение)
function ctxTitle(e) {
  ui.textMode = 0;
  if ($("activeText")) $("activeText").value = 0;
  changed(false);
  showCtx(e.clientX, e.clientY, [
    { label: "Основной текст", disabled: true },
    { sep: true },
    ...ctxZoneItems(),
    cSub("Размер", [cB("Больше", "mainPlus", { disabled: false }), cB("Меньше", "mainMinus", { disabled: false })]),
    cSub("Поворот", [cB("⟲ 45°", "rotCCW", { disabled: false }), cB("0°", "rot0", { disabled: false }), cB("⟳ 45°", "rotCW", { disabled: false })])
  ].concat(ctxMaskCommon()));
}
// ---- ПКМ на дополнительном тексте
function ctxText(e, i) {
  const st = S();
  if (!st.extraLabels || !st.extraLabels[i]) return;
  ui.selLabel = i;
  ui.textMode = i + 1;
  if (ui.selMore) clearSelMore();
  if ($("activeText")) $("activeText").value = i + 1;
  changed(false);
  const nf = { disabled: false };
  showCtx(e.clientX, e.clientY, [
    ...ctxZoneItems(),
    cB("Изменить текст", "btnEditText", nf),
    { label: "Копировать", fn: () => { ui.lastClip = "text"; ui.textClip = { uid: st.uid, list: JSON.parse(JSON.stringify([st.extraLabels[i]])) }; status("Текст скопирован", true); } },
    { label: "Вставить", disabled: !ui.textClip, fn: () => pasteTexts(ui.textClip.list, ui.textClip.uid === st.uid) },
    cB("Дублировать", "btnCopyText", nf),
    { sep: true },
    cSub("Размер", [cB("Больше", "txPlus", nf), cB("Меньше", "txMinus", nf)]),
    cSub("Поворот", [cB("⟲ 45°", "txRotCCW", nf), cB("0°", "txRot0", nf), cB("⟳ 45°", "txRotCW", nf)]),
    cB("Цвет по умолчанию", "txColorReset", nf),
    { sep: true },
    cB("Удалить", "btnDelText", { danger: true, disabled: false })
  ]);
}
// ---- ПКМ в общем поле: текст, надпись, маска или пустое место
function ctxField(e) {
  const p = local(e), f = CF(), nf = { disabled: false };
  const common = () => {
    const off = project.screens.filter((st) => !f.items.some((q) => q.uid === st.uid));
    return [
      { sep: true },
      cB("+ Текст", "ftAdd", nf),
      cSub("Добавить маску на поле", off.map((st) => ({ label: (project.screens.indexOf(st) + 1) + ". " + (st.name || "screen"), fn: () => { placeAtRight(st.uid); fieldChanged(true); } }))),
      cB("Все маски на поле", "fAll", nf),
      cB("В ряд", "fRow", nf),
      cB("В столбик", "fCol", nf),
      cT("Магнит", "fMagnet"),
      cT("Надпись поля", "fTitle"),
      { sep: true },
      cB("Сохранить PNG поля", "fPNG", nf),
      cB("Убрать все с поля", "fClear", { danger: true, disabled: !f.items.length })
    ];
  };
  const th = ftHit(p);
  if (th) {
    ftSetMode(th.i + 1);
    refreshFieldPanel();
    requestDraw();
    return showCtx(e.clientX, e.clientY, [
      cB("Изменить текст", "ftEdit", nf),
      cB("Копия", "ftCopy", nf),
      cSub("Размер", [cB("Больше", "ftPlus", nf), cB("Меньше", "ftMinus", nf)]),
      cSub("Поворот", [cB("⟲ 45°", "ftRotCCW", nf), cB("0°", "ftRot0", nf), cB("⟳ 45°", "ftRotCW", nf)]),
      cB("Цвет по умолчанию", "ftColorReset", nf),
      { sep: true },
      cB("Удалить", "ftDel", { danger: true, disabled: false })
    ].concat(common()));
  }
  if (titleHit(p)) {
    ftSetMode(0);
    refreshFieldPanel();
    requestDraw();
    return showCtx(e.clientX, e.clientY, [
      { label: "Надпись поля", disabled: true },
      { sep: true },
      cSub("Размер", [cB("Больше", "fTitlePlus", nf), cB("Меньше", "fTitleMinus", nf)]),
      cB("В центр поля", "fTitleCenter", nf),
      cT("Размер в метрах", "fMeters")
    ].concat(common()));
  }
  const hit = fieldHit(p);
  if (hit) {
    fld.sel = hit.uid;
    if (fld.tmode !== -1) ftSetMode(-1);
    refreshFieldPanel();
    requestDraw();
    const si = project.screens.findIndex((q) => q.uid === hit.uid), st = project.screens[si];
    return showCtx(e.clientX, e.clientY, [
      { label: (si + 1) + ". " + (st && st.name || "screen"), disabled: true },
      { sep: true },
      { label: "Открыть маску", fn: () => { project.cur = si; ui.selected.clear(); ui.textMode = -1; syncUI(); setPage("mask"); } },
      cSub("Поворот", [cB("⟲ 45°", "fRotCCW", nf), cB("0°", "fRot0", nf), cB("⟳ 45°", "fRotCW", nf)]),
      cSub("Слои", [cB("⤒ На передний план", "fZTop", nf), cB("↑ Выше на слой", "fZUp", nf), cB("↓ Ниже на слой", "fZDown", nf), cB("⤓ На задний план", "fZBottom", nf)]),
      cB("Убрать с поля", "fbFOff", { danger: true, disabled: false })
    ].concat(common()));
  }
  showCtx(e.clientX, e.clientY, common().slice(1));
}
window.addEventListener("keydown", (e) => {
  if (ui.page !== "out" || !$("modal").hidden) return;
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== "checkbox" || t.isContentEditable)) return;
  const o = OC(), s = curSlice();
  if (e.key === "Escape") {
    ui_out.V = { z: 1, x: 0, y: 0 };
    requestDraw();
    return;
  }
  if (!o) return;
  // 3.1.14: Ctrl+D (Cmd+D) — дублировать выбранный слайс, а если слайс не выбран — текущий выход
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === "KeyD" || /^[dв]$/i.test(e.key))) {
    e.preventDefault();
    if (s) $("oSlDup").click();
    else copyOutScreen();
    return;
  }
  // Delete — удалить выбранные слайсы, а если слайс не выбран — текущий выход вместе с его слайсами
  if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    if (s) outSelDelete(o);
    else $("oScrDel").click();
    return;
  }
  if (!s) return;
  // 2.0.196: стрелки двигают все выбранные слайсы (1 px, с Shift — 10 px) — на входе или на выходе, где работали мышью
  const d = e.shiftKey ? 10 : 1, mv = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
  if (!mv || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const onIn = o.view === "in" || o.view === "both" && ui_out.focus === "in";
  for (const q of onIn ? outSelSlices(o) : outSelList(o)) {
    if (onIn) {
      q.ix += mv[0];
      q.iy += mv[1];
    } else {
      q.ox += mv[0];
      q.oy += mv[1];
    }
  }
  outChanged(false);
});
document.querySelectorAll(".seg.pages button").forEach((b) => b.onclick = () => setPage(b.dataset.page));
$("fAll").onclick = () => {
  project.screens.forEach((st) => {
    if (!CF().items.some((q) => q.uid === st.uid)) placeAtRight(st.uid);
  });
  FV.fitted = false;
  fieldChanged(true);
};
$("fRow").onclick = () => arrange(true);
$("fCol").onclick = () => arrange(false);
$("fClear").onclick = () => {
  CF().items = [];
  fld.sel = null;
  fieldChanged(true);
};
$("fMagnet").onchange = (e) => {
  ui.magnet = e.target.checked;
};
$("fTitle").onchange = (e) => {
  CF().title.on = e.target.checked;
  fieldChanged(false);
};
$("fMeters").onchange = (e) => {
  CF().title.meters = e.target.checked;
  fieldChanged(false);
};
$("fTitleSize").addEventListener("change", (e) => {
  CF().title.size = +e.target.value;
  fieldChanged(false);
});
function fieldTitleStep(delta) {
  const f = CF(), rs = fieldRects(f), b = fieldBBox(rs);
  if (!b) return;
  const cur = fieldTitleLines(f, rs, b, 1)[0][1], target = Math.min(900, Math.max(6, cur + delta));
  let best = 1, bd = Infinity;
  for (let i = 1; i < INSC.length; i++) {
    const d = Math.abs(pfloat(INSC[i]) - target);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  f.title.size = best;
  $("fTitleSize").value = best;
  fieldChanged(false);
}
$("fTitleMinus").onclick = () => fieldTitleStep(-10);
$("fTitlePlus").onclick = () => fieldTitleStep(10);
$("fTitleCenter").onclick = () => {
  CF().title.x = 0;
  CF().title.y = 0;
  fieldChanged(false);
  status("Надпись поля — по центру");
};
$("fRotCCW").onclick = () => rotateSel(-45);
$("fRotCW").onclick = () => rotateSel(45);
$("fRot0").onclick = () => rotateSel(null);
