// ===== 3.0.75: текст на «Общем поле» — добавить, править, размер, поворот, цвет, шрифт, обводка =====
// Тексты хранятся у поля: f.texts = [{ text, size, x, y, rotation, color, sty }].
// x, y — центр текста от центра поля (в пикселях поля, y вниз), как у надписи поля; size — высота букв в px поля.
fld.tsel = -1;
const FT_DEF = { text: "Текст", size: 120, x: 0, y: 0, rotation: 0, color: "#FFFFFF" };
function ftNorm(a) {
  return (Array.isArray(a) ? a : []).filter((x) => x && typeof x === "object").slice(0, 200).map((x) => {
    const sty = normSty(x.sty);
    return {
      text: String(x.text == null ? "Текст" : x.text).slice(0, 2000),
      size: Math.max(4, Math.min(20000, Math.round(+x.size || 120))),
      x: Math.round(+x.x || 0),
      y: Math.round(+x.y || 0),
      rotation: Math.round((+x.rotation || 0) * 100) / 100,
      color: typeof x.color === "string" && /^#[0-9a-f]{6}$/i.test(x.color) ? x.color.toUpperCase() : "#FFFFFF",
      ...(sty ? { sty } : {})
    };
  });
}
const ftList = (f) => f.texts || (f.texts = []);
const ftLines = (t, sz) => String(t.text || "Текст").split("\n").map((l) => [l, sz]);
// центр текста в координатах поля
function ftCenter(f, b, t) {
  return [b.x + b.w / 2 + (+t.x || 0), b.y + b.h / 2 + (+t.y || 0)];
}
// размер блока текста на экране (масштаб s)
function ftBox(t, s) {
  return withSty(t.sty, () => blockSize(ftLines(t, t.size * s), 0));
}
// нарисовать все тексты поля: ox, oy — где на холсте левый верхний угол поля (b.x, b.y); s — масштаб
function ftDrawAll(c, f, b, s, ox, oy) {
  for (const t of ftList(f)) {
    const [cx, cy] = ftCenter(f, b, t);
    c.fillStyle = t.color || "#FFFFFF";
    drawBlock(c, ftLines(t, t.size * s), 0, ox + (cx - b.x) * s, oy + (cy - b.y) * s, +t.rotation || 0, t.sty, t);
  }
}
// рамка выбранного текста на экране: углы, ручка размера, ручка поворота
function ftFrame(f, b, i) {
  const t = ftList(f)[i];
  if (!t) return null;
  const bx = ftBox(t, FV.s), [wx, wy] = ftCenter(f, b, t), cx = FX(wx), cy = FY(wy), a = -(+t.rotation || 0) * Math.PI / 180;
  const ca = Math.cos(a), sa = Math.sin(a), hw = bx.w / 2 + 6, hh = bx.h / 2 + 4;
  const P = (lx, ly) => [cx + lx * ca - ly * sa, cy + lx * sa + ly * ca];
  return { t, cx, cy, hw, hh, a, P, corners: [P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh)], size: P(hw, hh), rot: P(0, -hh - 28), top: P(0, -hh) };
}
function ftHit(p) {
  const f = CF(), b = fieldBBox(fieldRects(f));
  if (!b) return null;
  const L = ftList(f);
  // выбранный — первым, потом сверху вниз
  const order = L.map((_, i) => i).filter((i) => i === fld.tsel).concat(L.map((_, i) => i).filter((i) => i !== fld.tsel).reverse());
  for (const i of order) {
    const fr = ftFrame(f, b, i);
    if (i === fld.tsel) {
      if (Math.hypot(p[0] - fr.rot[0], p[1] - fr.rot[1]) <= 12) return { i, part: "rot", fr };
      if (Math.hypot(p[0] - fr.size[0], p[1] - fr.size[1]) <= 12) return { i, part: "size", fr };
    }
    const dx = p[0] - fr.cx, dy = p[1] - fr.cy, lx = dx * Math.cos(-fr.a) - dy * Math.sin(-fr.a), ly = dx * Math.sin(-fr.a) + dy * Math.cos(-fr.a);
    if (Math.abs(lx) <= fr.hw && Math.abs(ly) <= fr.hh) return { i, part: "move", fr };
  }
  return null;
}
function ftDrawSel(c, f, b) {
  if (!(fld.tsel >= 0)) return;
  const fr = ftFrame(f, b, fld.tsel);
  if (!fr) return;
  c.save();
  c.strokeStyle = "#ffdb0d";
  c.lineWidth = 1.5;
  c.setLineDash([5, 3]);
  c.beginPath();
  fr.corners.forEach((q, k) => k ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]));
  c.closePath();
  c.stroke();
  c.setLineDash([]);
  c.strokeStyle = "#7CFC9A";
  c.beginPath();
  c.moveTo(fr.top[0], fr.top[1]);
  c.lineTo(fr.rot[0], fr.rot[1]);
  c.stroke();
  c.fillStyle = "#7CFC9A";
  c.beginPath();
  c.arc(fr.rot[0], fr.rot[1], 7, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "#000";
  c.lineWidth = 1;
  c.stroke();
  c.fillStyle = "#ffdb0d";
  c.fillRect(fr.size[0] - 6, fr.size[1] - 6, 12, 12);
  c.strokeRect(fr.size[0] - 6, fr.size[1] - 6, 12, 12);
  c.restore();
}
// мышь: true — нажатие забрал текст
function ftDown(p, e) {
  const h = ftHit(p);
  if (!h) return false;
  const f = CF(), t = ftList(f)[h.i];
  ftSetMode(h.i + 1);
  if (h.part === "rot") fld.drag = { kind: "ftRot", i: h.i, cx: h.fr.cx, cy: h.fr.cy };
  else if (h.part === "size") fld.drag = { kind: "ftSize", i: h.i, cx: h.fr.cx, cy: h.fr.cy, d0: Math.max(4, Math.hypot(p[0] - h.fr.cx, p[1] - h.fr.cy)), s0: t.size };
  else fld.drag = { kind: "ftMove", i: h.i, sx: p[0], sy: p[1], x0: t.x, y0: t.y };
  refreshFieldPanel();
  requestDraw();
  return true;
}
function ftMove(g, p, e) {
  const f = CF(), t = ftList(f)[g.i];
  if (!t) return;
  if (g.kind === "ftMove") {
    let nx = Math.round(g.x0 + (p[0] - g.sx) / FV.s), ny = Math.round(g.y0 + (p[1] - g.sy) / FV.s);
    fld.gx = fld.gy = null;
    if (ui.magnet && !e.altKey) {
      // к центру поля (как надпись поля)
      const T = Math.max(1, 12 / FV.s), b = fieldBBox(fieldRects());
      if (Math.abs(nx) < T) {
        nx = 0;
        fld.gx = b.x + b.w / 2;
      }
      if (Math.abs(ny) < T) {
        ny = 0;
        fld.gy = b.y + b.h / 2;
      }
    }
    t.x = nx;
    t.y = ny;
  } else if (g.kind === "ftSize") {
    const d = Math.max(4, Math.hypot(p[0] - g.cx, p[1] - g.cy));
    t.size = Math.max(4, Math.min(20000, Math.round(g.s0 * d / g.d0)));
  } else if (g.kind === "ftRot") {
    let deg = -Math.atan2(p[0] - g.cx, -(p[1] - g.cy)) * 180 / Math.PI;
    if (e.shiftKey) deg = Math.round(deg / 15) * 15;
    t.rotation = Math.round(deg * 100) / 100;
  }
  ftSync();
  fieldChanged(false);
}
// двойное нажатие по тексту — правка в панели (поле текста получает фокус, текст выделен)
function ftDbl(p) {
  const h = ftHit(p);
  if (!h) return false;
  ftSetMode(h.i + 1);
  refreshFieldPanel();
  requestDraw();
  ftEditText(h.i);
  return true;
}
// ---- 3.0.77: панель «Текст» поля — такая же, как у маски: шрифт, доп. тексты (добавить, копировать, изменить,
// удалить), активный текст (основной или доп.), размер, поворот по 45°, положение 9 кнопками, цвет, магнит,
// основной текст — три строки с «показ». Основной текст поля — его надпись (разрешение, название, метраж).
fld.tmode = -1; // как activeText у маски: -1 — не выбран, 0 — основной, n — доп. текст n
const ftMain = () => fld.tmode === 0;
const ftCur = () => {
  const L = ftList(CF());
  return fld.tsel >= 0 && L[fld.tsel] ? L[fld.tsel] : null;
};
function ftSetMode(m) {
  fld.tmode = m;
  fld.tsel = m > 0 ? m - 1 : -1;
  if (m >= 0) fld.sel = null;
}
// размер основного текста поля в px (первая строка) — как его считает fieldTitleLines
function ftMainPx(f) {
  const rs = fieldRects(f), b = fieldBBox(rs);
  if (!b) return 120;
  const si = clampI(f.title.size, INSC.length);
  return si ? Math.max(6, Math.min(900, pfloat(INSC[si]))) : autoSize(b.w, b.h, f.name || "Общее поле");
}
const ftIdx = (px) => {
  let best = 1, bd = Infinity;
  for (let i = 1; i < INSC.length; i++) {
    const d = Math.abs(pfloat(INSC[i]) - px);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
};
function ftSync() {
  if (!$("ftSel")) return;
  const f = CF(), L = ftList(f);
  if (fld.tsel >= L.length) ftSetMode(-1);
  if (fld.tsel >= 0) fld.tmode = fld.tsel + 1;
  else if (fld.tmode > 0) fld.tmode = -1;
  fillSelect($("ftSel"), ["Текст не выбран", "Основной текст", ...L.map((l, i) => "Доп. ".concat(i + 1, ": ").concat(String(l.text || "Текст").split("\n")[0]))]);
  setVal($("ftSel"), String(fld.tmode + 1));
  // шрифт — общий для проекта (тот же список, что у маски)
  if ($("ftFont").innerHTML !== $("mFont").innerHTML) $("ftFont").innerHTML = $("mFont").innerHTML;
  setVal($("ftFont"), $("mFont").value);
  if (!$("ftSize").options.length) fillSelect($("ftSize"), INSC);
  const t = ftCur();
  setVal($("ftSize"), String(t ? sizeIndexFor(t.size) : clampI(f.title.size, INSC.length)));
  setTxt($("ftRotVal"), angS(t ? +t.rotation || 0 : +f.title.rot || 0) + "°");
  setVal($("ftColor"), ((t ? t.color : f.title.color) || "#FFFFFF").toLowerCase());
  $("ftColorReset").disabled = !(t ? t.color && t.color !== "#FFFFFF" : f.title.color);
  setTxt($("ftWho"), t ? "Настройки ниже — для доп. текста ".concat(fld.tsel + 1, ": «").concat(String(t.text || "Текст").split("\n")[0], "»") : "Настройки ниже — для основного текста");
  for (const id of ["ftCopy", "ftEdit", "ftDel"]) $(id).disabled = !t;
  $("ftMagnet").checked = ui.magnet !== false;
  // основной текст
  const rs = fieldRects(f), b = fieldBBox(rs), ph = b ? fieldPhys(rs, b) : null;
  setVal($("ftL1Text"), b ? "".concat(b.w, "×").concat(b.h) : "");
  if (document.activeElement !== $("ftL2Text")) setVal($("ftL2Text"), f.name || "Общее поле");
  setVal($("ftL3Text"), ph ? "".concat(compactM(ph.w), "х").concat(compactM(ph.h), " м") : "");
  $("ftL1").checked = f.title.on && f.title.l1 !== false;
  $("ftL2").checked = f.title.on && f.title.l2 !== false;
  $("ftL3").checked = f.title.on && !!f.title.meters;
  if (typeof fbQueue === "function") fbQueue(); // 3.0.81: быстрая панель — тот же выбранный текст
}
function ftEdit(fn) {
  const t = ftCur();
  if (!t) return;
  fn(t);
  ftSync();
  fieldChanged(false);
  scheduleHistory();
}
function ftMainEdit(fn) {
  const f = CF();
  fn(f.title, f);
  ftSync();
  fieldChanged(false);
  scheduleHistory();
}
// изменить текст — то же окно, что у маски
async function ftEditText(i) {
  const L = ftList(CF()), t = L[i];
  if (!t) return status("Сначала выберите дополнительный текст", true);
  const v = await ask("Изменить текст", "", t.text, "Сохранить");
  if (v == null) return;
  t.text = v;
  refreshFieldPanel();
  fieldChanged(false);
  scheduleHistory();
}
// поставить выбранный текст: 9 положений внутри поля (отступ 3%), как у маски
function ftPlace(pos) {
  const f = CF(), rs = fieldRects(f), b = fieldBBox(rs);
  if (!b) return;
  const m = Math.round(Math.min(b.w, b.h) * 0.03), t = ftCur();
  let hw, hh;
  if (t) {
    const bx = ftBox(t, 1);
    hw = bx.w / 2;
    hh = bx.h / 2;
  } else {
    if (!fieldTitleLines(f, rs, b, 1).length) return status("Основной текст выключен", true);
    const bs = blockSize(fieldTitleLines(f, rs, b, 1), TITLE_GAP);
    hw = bs.w / 2;
    hh = bs.h / 2;
  }
  const dx = Math.max(0, b.w / 2 - hw - m), dy = Math.max(0, b.h / 2 - hh - m);
  const x = Math.round(pos.includes("l") ? -dx : pos.includes("r") ? dx : 0), y = Math.round(pos.includes("t") ? -dy : pos.includes("b") ? dy : 0);
  if (t) ftEdit((q) => {
    q.x = x;
    q.y = y;
  });
  else {
    if (fld.tmode !== 0) ftSetMode(0);
    ftMainEdit((T) => {
      T.x = x;
      T.y = y;
    });
  }
}
function ftSize(px) {
  px = Math.max(6, Math.min(900, Math.round(px)));
  const t = ftCur();
  if (t) ftEdit((q) => q.size = px);
  else ftMainEdit((T) => T.size = ftIdx(px));
}
function ftRot(fn) {
  const t = ftCur(), nd = (d) => {
    let v = (Math.round(d * 100) / 100) % 360;
    if (v > 180) v -= 360;
    if (v <= -180) v += 360;
    return v;
  };
  if (t) ftEdit((q) => q.rotation = nd(fn(+q.rotation || 0)));
  else ftMainEdit((T) => T.rot = nd(fn(+T.rot || 0)));
}
if ($("ftAdd")) {
  $("ftAdd").onclick = async () => {
    const v = await ask("Добавить текст", "", "Новый текст", "Добавить");
    if (!v) return;
    const f = CF(), L = ftList(f);
    L.push({ ...FT_DEF, text: v, size: 120 });
    ftSetMode(L.length);
    refreshFieldPanel();
    fieldChanged(false);
    scheduleHistory();
  };
  $("ftCopy").onclick = () => {
    const f = CF(), L = ftList(f), t = L[fld.tsel];
    if (!t) return;
    const c = JSON.parse(JSON.stringify(t)), off = Math.max(8, Math.round(t.size * 0.6));
    c.text = typeof nextNumText === "function" ? nextNumText(String(c.text || ""), L.map((q) => String(q.text || ""))) : c.text;
    c.x += off;
    c.y += off;
    L.push(c);
    ftSetMode(L.length);
    refreshFieldPanel();
    fieldChanged(false);
    scheduleHistory();
  };
  $("ftEdit").onclick = () => ftEditText(fld.tsel);
  $("ftDel").onclick = () => {
    const f = CF(), L = ftList(f);
    if (!(fld.tsel >= 0 && L[fld.tsel])) return;
    L.splice(fld.tsel, 1);
    ftSetMode(-1);
    refreshFieldPanel();
    fieldChanged(false);
    scheduleHistory();
  };
  $("ftSel").onchange = () => {
    ftSetMode(+$("ftSel").value - 1);
    refreshFieldPanel();
    requestDraw();
  };
  $("ftFont").onchange = () => {
    setVal($("mFont"), $("ftFont").value);
    $("mFont").dispatchEvent(new Event("change", { bubbles: true }));
    fieldChanged(false);
  };
  $("ftFontAdd").onclick = () => $("mFontAdd").click();
  $("ftSize").addEventListener("change", () => {
    const i = +$("ftSize").value, t = ftCur();
    if (t) ftSize(i ? pfloat(INSC[i]) : 120);
    else ftMainEdit((T) => T.size = i);
  });
  $("ftMinus").onclick = () => ftSize((ftCur() ? ftCur().size : ftMainPx(CF())) - 10);
  $("ftPlus").onclick = () => ftSize((ftCur() ? ftCur().size : ftMainPx(CF())) + 10);
  $("ftRotCCW").onclick = () => ftRot((d) => d + 45);
  $("ftRotCW").onclick = () => ftRot((d) => d - 45);
  $("ftRot0").onclick = () => ftRot(() => 0);
  document.querySelectorAll("#ftPos button").forEach((b) => b.onclick = () => ftPlace(b.dataset.pos));
  $("ftColor").addEventListener("input", () => {
    const v = $("ftColor").value.toUpperCase();
    if (ftCur()) ftEdit((q) => q.color = v);
    else ftMainEdit((T) => T.color = v);
  });
  $("ftColorReset").onclick = () => {
    if (ftCur()) ftEdit((q) => q.color = "#FFFFFF");
    else ftMainEdit((T) => delete T.color);
  };
  $("ftMagnet").onchange = () => {
    ui.magnet = $("ftMagnet").checked;
    if ($("fMagnet")) $("fMagnet").checked = ui.magnet;
  };
  // основной текст: строки и название поля
  for (const [id, k] of [["ftL1", "l1"], ["ftL2", "l2"], ["ftL3", "meters"]]) $(id).onchange = () => ftMainEdit((T) => {
    if (!T.on) {
      // надпись была выключена целиком: включаем только отмеченную строку
      T.on = true;
      T.l1 = T.l2 = false;
      T.meters = false;
    }
    T[k] = $(id).checked;
    if (!T.l1 && T.l2 === false && !T.meters) T.on = false;
  });
  $("ftL2Text").addEventListener("change", () => {
    const v = $("ftL2Text").value.trim();
    if (!v) return;
    CF().name = v;
    refreshFieldPanel();
    fieldChanged(true);
  });
}
// клавиши: стрелки двигают выбранный текст (Shift — на 10 px), Delete удаляет
document.addEventListener("keydown", (e) => {
  if (ui.page !== "field" || !(fld.tsel >= 0)) return;
  const tg = e.target;
  if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.tagName === "SELECT" || tg.isContentEditable)) return;
  const t = ftCur();
  if (!t) return;
  const st = e.shiftKey ? 10 : 1, mv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
  if (mv) {
    e.preventDefault();
    e.stopImmediatePropagation();
    ftEdit((q) => {
      q.x += mv[0];
      q.y += mv[1];
    });
  } else if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    e.stopImmediatePropagation();
    $("ftDel").onclick();
  } else if (e.key === "Escape") {
    ftSetMode(-1);
    refreshFieldPanel();
    requestDraw();
  }
}, true);
