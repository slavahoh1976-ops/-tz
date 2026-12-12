// ===== 2.0.181: единая панель масштаба «− 100% + Авто» во всех разделах =====
ui.cutV = { z: 1, x: 0, y: 0 };
function cutViewClamp(R) {
  const V = ui.cutV;
  R = R || $("wrap").getBoundingClientRect();
  if (V.z <= 1) return Object.assign(V, { z: 1, x: 0, y: 0 });
  V.x = Math.min(0, Math.max(R.width - R.width * V.z, V.x));
  V.y = Math.min(0, Math.max(R.height - R.height * V.z, V.y));
}
// масштаб вида {z, x, y} к точке (px, py) экрана
function viewZoomAt(V, z, px, py) {
  const ux = (px - V.x) / V.z, uy = (py - V.y) / V.z;
  V.z = z;
  V.x = px - ux * z;
  V.y = py - uy * z;
}
let cutDrag = null;
// 4.6.16: точка экрана → px результата нарезки
function cutResPt(p) {
  const V = ui.cutV, r = ui.cutRes;
  if (!r) return null;
  return [((p[0] - V.x) / V.z - r.ox) / r.s, ((p[1] - V.y) / V.z - r.oy) / r.s];
}
// 4.6.17: попали ли в главный текст (разрешение и название)
function cutTextAt(p) {
  const c = CC(), G = c && cutGeom(c), q = G && cutResPt(p), B = cutInfoBox;
  if (!q || !c.info.on || !B || B.id !== c.id) return null;
  const pad = Math.max(B.h * 0.1, 4 / ui.cutRes.s);
  return Math.abs(q[0] - B.cx) <= B.w / 2 + pad && Math.abs(q[1] - B.cy) <= B.h / 2 + pad ? { G, q } : null;
}
function cutPartAt(p) {
  const c = CC(), G = c && cutGeom(c), q = G && cutResPt(p);
  if (!q) return null;
  for (let k = G.parts.length - 1; k >= 0; k--) {
    const P = G.parts[k];
    if (q[0] >= P.dx && q[0] < P.dx + P.w && q[1] >= P.dy && q[1] < P.dy + P.h) return { G, P, q };
  }
  return null;
}
function cutPointer(e, type) {
  if (ui.cutNoFor) return; // 4.6.20: у этой маски нарезки нет — на холсте нечего двигать
  const p = local(e);
  if (type === "down") {
    // часть в окне результата — тащим её: вдоль полосы (кратно кабинетам) и на другую полосу
    const th = e.button === 0 && cutTextAt(p);
    // 4.6.22: щелчок по тексту выбирает его (панель сверху — настройки текста), мимо — снимает выбор
    if (e.button === 0 && !!th !== !!ui.cutTxtSel) {
      ui.cutTxtSel = !!th;
      if (typeof fbQueue === "function") fbQueue();
      requestDraw();
    }
    if (th) {
      pv.setPointerCapture(e.pointerId);
      cutDrag = { text: true, q0: th.q, xy0: [cutInfoBox.cx, cutInfoBox.cy], moved: false };
      pv.style.cursor = "move";
      return;
    }
    const hit = e.button === 0 && cutPartAt(p);
    if (hit) {
      pv.setPointerCapture(e.pointerId);
      cutDrag = { part: hit.P.i, q0: hit.q, b0: hit.P.band, o0: hit.P.o, moved: false };
      pv.style.cursor = "move";
      return;
    }
    if (ui.cutV.z <= 1) return;
    pv.setPointerCapture(e.pointerId);
    cutDrag = { px: p[0], py: p[1], x0: ui.cutV.x, y0: ui.cutV.y };
    pv.style.cursor = "grabbing";
  } else if (type === "move") {
    if (!cutDrag) {
      const tx = cutTextAt(p), pa = !tx && cutPartAt(p), hv = tx ? "text" : pa ? { part: pa.P.i } : null;
      pv.style.cursor = hv ? "move" : ui.cutV.z > 1 ? "grab" : "default";
      // 4.6.20: подсветка под курсором
      if (JSON.stringify(hv) !== JSON.stringify(ui.cutHov || null)) {
        ui.cutHov = hv;
        requestDraw();
      }
      return;
    }
    if (cutDrag.text) {
      const c = CC(), G = c && cutGeom(c), q = G && cutResPt(p), B = cutInfoBox;
      if (!q || !B) return;
      let x = cutDrag.xy0[0] + q[0] - cutDrag.q0[0], y = cutDrag.xy0[1] + q[1] - cutDrag.q0[1];
      // 4.6.20: Shift — только по горизонтали или вертикали; Alt — без магнита
      const lockX = e.shiftKey && Math.abs(q[0] - cutDrag.q0[0]) < Math.abs(q[1] - cutDrag.q0[1]), lockY = e.shiftKey && !lockX;
      if (lockX) x = cutDrag.xy0[0];
      if (lockY) y = cutDrag.xy0[1];
      // магнит: к центру поля и центрам частей и пустых мест
      if (!e.altKey) {
        const mag = Math.max(G.thick * 0.06, 6 / ui.cutRes.s), xs = [G.W / 2], ys = [G.H / 2];
        for (const P of G.parts) xs.push(P.dx + P.w / 2), ys.push(P.dy + P.h / 2);
        for (let band = 0; band < G.nb; band++) for (const [f0, f1] of cutFree(G, band)) {
          const t = band * (G.thick + G.gap) + G.thick / 2;
          if (G.h) xs.push((f0 + f1) / 2), ys.push(t);
          else ys.push((f0 + f1) / 2), xs.push(t);
        }
        const near = (v, arr) => arr.reduce((bst, a) => Math.abs(a - v) < Math.abs(bst - v) ? a : bst, Infinity);
        const nx = near(x, xs), ny = near(y, ys);
        if (!lockX && Math.abs(nx - x) < mag) x = nx;
        if (!lockY && Math.abs(ny - y) < mag) y = ny;
      }
      // не уводим текст за поле
      x = Math.max(Math.min(B.w / 2, G.W / 2), Math.min(G.W - Math.min(B.w / 2, G.W / 2), x));
      y = Math.max(Math.min(B.h / 2, G.H / 2), Math.min(G.H - Math.min(B.h / 2, G.H / 2), y));
      c.info.xy = [Math.round(x), Math.round(y)];
      c.info.on = true;
      cutDrag.moved = true;
      requestDraw();
      return;
    }
    if (cutDrag.part != null) {
      const c = CC(), G = c && cutGeom(c), q = G && cutResPt(p);
      if (!q) return;
      const P = G.parts[cutDrag.part];
      let along = G.h ? q[0] - cutDrag.q0[0] : q[1] - cutDrag.q0[1], across = G.h ? q[1] - cutDrag.q0[1] : q[0] - cutDrag.q0[0];
      // 4.6.20: Shift — только вдоль полосы или только на другую полосу
      if (e.shiftKey) {
        if (Math.abs(along) >= Math.abs(across)) across = 0;
        else along = 0;
      }
      let o = cutDrag.o0 + along;
      const end = cutEndLen(c, G, P.i) - P.len, mag = G.cab * 0.5;
      // магнит к началу и к концу поля
      const v = { b: cutDrag.b0 + Math.round(across / (G.thick + G.gap)), o: Math.max(0, o) };
      if (end > 0 && Math.abs(o - end) < mag) v.end = end;
      else if (o < mag) v.o = 0;
      cutDrag.moved = true;
      cutPlace(P.i, v, true);
      return;
    }
    ui.cutV.x = cutDrag.x0 + p[0] - cutDrag.px;
    ui.cutV.y = cutDrag.y0 + p[1] - cutDrag.py;
    requestDraw();
  } else {
    const was = cutDrag && cutDrag.part != null && cutDrag.moved, wasT = cutDrag && cutDrag.text && cutDrag.moved;
    cutDrag = null;
    if (was) {
      cutChanged(false);
      cutLayFields();
    }
    if (wasT) {
      cutChanged(false);
      cutInfoPosSync(CC());
    }
    pv.style.cursor = ui.cutV.z > 1 ? "grab" : "default";
  }
}
pv.addEventListener("wheel", (e) => {
  if (ui.page !== "cut") return;
  e.preventDefault();
  const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
  if (!dy) return;
  const V = ui.cutV, p = local(e);
  viewZoomAt(V, Math.max(1, Math.min(8, V.z * Math.max(0.5, Math.min(2, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)))))), p[0], p[1]);
  cutViewClamp();
  requestDraw();
}, { passive: false });
// какой масштаб у текущего раздела: проценты, «шаг» (к центру окна) и «Авто»
function zoomTarget() {
  const R = $("wrap").getBoundingClientRect(), cx = R.width / 2, cy = R.height / 2;
  if (ui.page === "field") return {
    pct: () => FV.s / (FV.base || FV.s || 1),
    step: (f) => zoomFieldAt(FV.s * f, cx, cy),
    auto: () => fitField()
  };
  if (ui.page === "cut") return {
    pct: () => ui.cutV.z,
    step: (f) => {
      viewZoomAt(ui.cutV, Math.max(1, Math.min(8, ui.cutV.z * f)), cx, cy);
      cutViewClamp(R);
    },
    auto: () => Object.assign(ui.cutV, { z: 1, x: 0, y: 0 })
  };
  if (ui.page === "out") return {
    pct: () => ui_out.V.z,
    step: (f) => {
      // вид мэппинга смещается от центра окна — при масштабе к центру смещение растёт так же
      const V = ui_out.V, z = Math.max(1, Math.min(40, V.z * f)), k = z / V.z;
      V.z = z;
      V.x = z === 1 ? 0 : V.x * k;
      V.y = z === 1 ? 0 : V.y * k;
    },
    auto: () => Object.assign(ui_out.V, { z: 1, x: 0, y: 0 })
  };
  if (ui.page === "tz") return {
    pct: () => ui.tzView.z,
    step: (f) => {
      viewZoomAt(ui.tzView, Math.max(1, Math.min(8, ui.tzView.z * f)), cx, cy);
      tzViewClamp();
    },
    auto: () => {
      ui.tzView = { z: 1, x: 0, y: 0 };
      if (ui.tzZoom >= 0) tzZoomTo(-1);
    }
  };
  if (S().kind === "vol") {
    // волюметрик: масштаб схемы коммутации
    const cv = $("volCom"), r = cv ? cv.getBoundingClientRect() : R;
    return {
      pct: () => ui.volView.z,
      step: (f) => {
        const vv = ui.volView;
        viewZoomAt(vv, Math.max(1, Math.min(12, vv.z * f)), r.width / 2, r.height / 2);
        if (vv.z === 1) vv.x = vv.y = 0;
        volComDraw();
      },
      auto: () => {
        Object.assign(ui.volView, { z: 1, x: 0, y: 0 });
        volComDraw();
      }
    };
  }
  return {
    pct: () => ui.zoom,
    step: (f) => setZoomAt(ui.zoom * f, cx, cy),
    auto: () => {
      ui.zoom = 1;
      ui.panX = ui.panY = 0;
      updateInfo();
    }
  };
}
function syncZoomLabel() {
  const el = $("zLabel");
  if (!el) return;
  let v = 1;
  try {
    v = zoomTarget().pct();
  } catch (e) {
  }
  setTxt(el, Math.round((isFinite(v) ? v : 1) * 100) + "%");
}
// 4.6.20: под курсором в окне результата — главный текст или часть: жёлтая пунктирная рамка, как в масках
function cutHoverPaint(c, G, s) {
  // 4.6.22: выбранный текст нарезки (для панели сверху) — рамка остаётся и без наведения
  const h = ui.cutHov || (ui.cutTxtSel ? "text" : null);
  if (!h || cutDrag && cutDrag.moved) return;
  const z = ui.cutV.z || 1;
  pctx.save();
  pctx.strokeStyle = "#ffdb0d";
  pctx.lineWidth = 1.5 / z;
  pctx.setLineDash([5 / z, 4 / z]);
  let cx, cy;
  if (h === "text") {
    const B = cutInfoBox;
    if (!B || B.id !== c.id || !c.info.on) return pctx.restore();
    pctx.strokeRect((B.cx - B.w / 2) * s - 6 / z, (B.cy - B.h / 2) * s - 4 / z, B.w * s + 12 / z, B.h * s + 8 / z);
    cx = B.cx * s;
    cy = B.cy * s;
  } else {
    const P = G.parts[h.part];
    if (!P) return pctx.restore();
    pctx.strokeRect(P.dx * s + 1 / z, P.dy * s + 1 / z, P.w * s - 2 / z, P.h * s - 2 / z);
    cx = (P.dx + P.w / 2) * s;
    cy = (P.dy + P.h / 2) * s;
  }
  // крестик в центре — как у масок
  pctx.setLineDash([]);
  const r = 6 / z;
  pctx.beginPath();
  pctx.moveTo(cx - r, cy);
  pctx.lineTo(cx + r, cy);
  pctx.moveTo(cx, cy - r);
  pctx.lineTo(cx, cy + r);
  pctx.stroke();
  pctx.restore();
}
function drawCut() {
  const nf = ui.cutNoFor && project.screens.includes(ui.cutNoFor) ? ui.cutNoFor : null, c = nf ? null : CC(), G = c && cutGeom(c);
  const R = prepCanvas(G ? [G.W, G.H] : [16, 9]);
  if (!G) {
    pctx.fillStyle = "#8c9bab";
    pctx.font = "15px ".concat(FONT);
    pctx.textAlign = "center";
    pctx.fillText(nf ? "У маски «".concat(nf.name || "screen", "» нарезки нет — нажмите «+ Нарезка»") : project.cuts.length ? "Выберите LED-маску для нарезки" : "Нажмите «+ Нарезка», чтобы разрезать длинную маску на части", R.width / 2, R.height / 2);
    pctx.textAlign = "left";
    return;
  }
  // 2.0.181: масштаб нарезки — колесо, кнопки «− + Авто», сдвиг перетаскиванием
  cutViewClamp(R);
  pctx.translate(ui.cutV.x, ui.cutV.y);
  pctx.scale(ui.cutV.z, ui.cutV.z);
  // 2.0.174: два окна — сверху исходная маска с разметкой и линиями разреза, снизу результат нарезки
  const pad = R.width < 600 ? 20 : 48, cap = 18, gapY = 14, slotH = (R.height - pad * 2 - gapY) / 2 - cap;
  const win = (title, W, H, y0, paint) => {
    const s = Math.min((R.width - pad * 2) / W, slotH / H);
    pctx.fillStyle = "#8c9bab";
    pctx.font = "12px ".concat(FONT);
    pctx.textAlign = "left";
    pctx.fillText(title, pad, y0 + 12);
    pctx.save();
    const ox = Math.round((R.width - W * s) / 2), oy = Math.round(y0 + cap + (slotH - H * s) / 2);
    if (paint === paintCut) ui.cutRes = { ox, oy, s }; // 4.6.16: где окно результата — для перетаскивания частей
    pctx.translate(ox, oy);
    paint(pctx, c, s);
    if (paint === paintCut) cutHoverPaint(c, G, s);
    pctx.strokeStyle = "rgba(255,255,255,0.35)";
    pctx.lineWidth = 1;
    pctx.strokeRect(-0.5, -0.5, W * s + 1, H * s + 1);
    pctx.restore();
  };
  win("Исходная маска ".concat(G.W0, "×").concat(G.H0, " — красные линии разреза"), G.W0, G.H0, pad - 6, paintCutSrc);
  win("Результат нарезки ".concat(G.W, "×").concat(G.H, " px · ").concat(G.parts.length, " ").concat(G.parts.length < 5 ? "части" : "частей"), G.W, G.H, pad - 6 + cap + slotH + gapY, paintCut);
}
