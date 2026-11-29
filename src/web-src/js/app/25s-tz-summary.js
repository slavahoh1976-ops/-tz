// ===== 3.0.80: «Сводка по экранам» — последний лист ТЗ (PPTX и PDF) и CSV в архиве =====
// По каждому экрану проекта: кабинет, количество (без выключенных), разрешение, площадь, вес, мощность, порты 1G.
// Кабинеты по типам, итого, примерный подсчёт контроллеров NovaStar и электричества.
// Веса и мощности кабинетов в каталоге нет — типовые значения на м² (аренда, 2,6–3,9 мм), у каждого типа их
// можно поправить в разделе «Сводка»; поправленное хранится в проекте (project.tz.sum.types).
// Ёмкости NovaStar — из спецификаций производителя: порт 1G — 650 000 px (8 bit, 60 Гц).
// 3.0.84: база контроллеров [модель, портов 1G, ёмкость px, серия]; по умолчанию MCTRL4K.
// MCTRL4K — 16 портов / 8,8 млн px (DP/HDMI; DVI — 8,3); MCTRL600/660 — 4 / 1920×1200; MCTRL660 PRO и
// MCTRL700 — 6 / 1920×1200; MCTRL R5 — 8 / 3840×1080; VX400 — 4 / 2,6; VX600 — 6 / 3,9; VX1000 — 10 / 6,5;
// VX2000 Pro — 20 / 13; MX20 — 6 / 3,9; MX40 Pro — 20 / 9.
const SUM_PORT_PX = 650000;
const SUM_CTRL_GROUPS = ["MCTRL — контроллеры", "VX — всё-в-одном", "COEX MX"];
const SUM_CTRL = [
  ["MCTRL4K", 16, 8.8e6, 0], ["MCTRL600", 4, 1920 * 1200, 0], ["MCTRL660", 4, 1920 * 1200, 0], ["MCTRL660 PRO", 6, 1920 * 1200, 0],
  ["MCTRL700", 6, 1920 * 1200, 0], ["MCTRL R5", 8, 3840 * 1080, 0],
  ["VX400", 4, 2.6e6, 1], ["VX600", 6, 3.9e6, 1], ["VX1000", 10, 6.5e6, 1], ["VX2000 Pro", 20, 13e6, 1],
  ["MX20", 6, 3.9e6, 2], ["MX40 Pro", 20, 9e6, 2]
];
const SUM_CTRL_DEF = "MCTRL4K";
const sumPortW = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? " порт" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? " порта" : " портов");
// 3.0.99: выход 4K — 3840×2160, заполнение 70 % (запас под мэппинг и раскладку экранов по выходу)
const SUM_4K = 3840 * 2160, SUM_4K_FILL = 0.7, SUM_4K_CAP = SUM_4K * SUM_4K_FILL;
const sumOutW = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? " выход" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? " выхода" : " выходов");
const sumSrvW = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? " сервер" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? " сервера" : " серверов");
const sumRg = (a, b) => a === b ? String(a) : a + "–" + b;
const SUM_SRV_R = 3, SUM_SRV_D = 4, SUM_PWR_RES = 0.3; // выходов 4K на сервер Resolume / d3; запас по питанию
const SUM_DEF = { kg: 30, wmax: 720, wavg: 240 }; // на 1 м² кабинета: вес, мощность макс / средняя (Вт)
function sumCfg() {
  const t = project.tz || (project.tz = {});
  const s = t.sum && typeof t.sum === "object" ? t.sum : (t.sum = {});
  if (s.on == null) s.on = false; // 3.0.83: по умолчанию выключена
  if (!SUM_CTRL.some((q) => q[0] === s.ctrl)) s.ctrl = SUM_CTRL_DEF;
  if (!s.types || typeof s.types !== "object") s.types = {};
  return s;
}
const sumOn = () => sumCfg().on === true && !/^Vol/.test(ui.tzTpl || "");
// 3.0.85: паспортные данные кабинетов (вес кг / мощность Вт на кабинет, или на м² — *m2), источник в src.
// Чего нет в паспорте — берётся типовое по площади (SUM_DEF) и помечается «*».
const SUM_CAB = {
  "ROE MC-7H - (80x80)": { kg: 14.8, src: "ROE Magic Cube spec (touring frame)" },
  "ROE MC-12 - (48x48)": { kg: 12.8, wmax: 320, wavg: 160, src: "ROE MC12H-T2, roevisual.com" },
  "ROE Carbon CB-3 - (136x136)": { kg: 7.5, wmax: 260, wavg: 130, src: "ROE CB3 Half 600×600" },
  "ABSEN  D2V - (168x168)": { kg: 8.8, src: "Absen D2V 500×500" },
  "ABSEN  D3V/A3 Pro - (128x128)": { kg: 9.2, wm2: 540, wam2: 180, src: "Absen A3 Pro spec sheet" },
  "Dicolor UC-260 - (192x192)": { kg: 7, wm2: 560, wam2: 187, src: "Dicolor UC-261" },
  "Dicolor 3.9 - (128x128)": { kg: 7, wm2: 530, wam2: 176, src: "Dicolor UC-391" },
  "Dicolor 4.8 - (104x104)": { kg: 7, wm2: 736, wam2: 245, src: "Dicolor UC-480" },
  "Dicolor UT-390 - (128х128) сетка": { kgm2: 10.6, wm2: 416, wam2: 139, src: "Dicolor UT-390 (5,3 кг на 1000×500)" },
  "Infiled ARmk-2 (5.95mm) - (84x84)": { kg: 8, wm2: 720, wam2: 240, src: "Infiled ARmk2 P5.9 (360/120 Вт на 500×1000)" },
  "Unilumin 1.9 - (256x256)": { kg: 6.3, src: "Unilumin UpadIV 1.9" },
  "Yestech MT P3.9x7.8 - (128х128) сетка": { wm2: 500, wam2: 200, src: "Yestech MT" }
};
// параметры типа кабинета: заданные в проекте → паспорт → типовые по площади
function sumTypeVals(key, mw, mh) {
  const a = mw * mh / 1e6, v = sumCfg().types[key] || {}, P = SUM_CAB[key] || {};
  const r1 = (x) => Math.round(x * 10) / 10;
  // 3.0.86: паспорт — на кабинет каталога; если в проекте у кабинета другой размер (мм) — пересчёт по площади
  const T = TYPES.find((q) => q[0] === key), ka = T && T[3] > 0 && T[4] > 0 ? a / (T[3] * T[4] / 1e6) : 1;
  let typ = false;
  const pick = (k, per, def, rnd) => {
    if (+v[k] > 0) return +v[k];
    if (+P[k] > 0) return rnd(P[k] * ka);
    if (+P[per] > 0) return rnd(P[per] * a);
    typ = true;
    return rnd(def * a);
  };
  const r = { kg: pick("kg", "kgm2", SUM_DEF.kg, r1), wmax: pick("wmax", "wm2", SUM_DEF.wmax, Math.round), wavg: pick("wavg", "wam2", SUM_DEF.wavg, Math.round) };
  r.own = !!(+v.kg > 0 || +v.wmax > 0 || +v.wavg > 0);
  r.typ = typ;
  r.src = P.src || "";
  return r;
}
function sumData() {
  const scr = [], types = new Map();
  const addType = (key, name, cw, ch, mw, mh, n) => {
    if (!n) return;
    const t = types.get(key) || { key, name, cw, ch, mw, mh, n: 0 };
    t.n += n;
    types.set(key, t);
  };
  project.screens.forEach((st, i) => {
    if (st.kind === "vol") return;
    const [W, H] = dims(st), name = "".concat(i + 1, ". ").concat(st.name || "screen"), row = { name, res: W + "×" + H, px: 0, n: 0, area: 0, kg: 0, wmax: 0, wavg: 0, cab: "—", ports: 0 };
    const kindName = { proj: "проекция", tv: "ТВ-панели", pix: "pixel drop", tube: "LED tube" }[st.kind];
    if (!st.kind || st.kind === "led") {
      const [mw, mh] = typeMM(st), black = new Set([...st.blackCabinets || [], ...shapeOff(st)]);
      let nb = 0;
      for (const k of black) {
        const p = parseKey(k);
        if (p && p[0] < st.cabCols && p[1] < st.cabRows) nb++;
      }
      const n = Math.max(0, st.cabCols * st.cabRows - nb), t = TYPES.find((q) => q[0] === st.cabinetTypeName);
      const key = t ? t[0] : "".concat(st.cabWpx, "×").concat(st.cabHpx, " px, ").concat(mw, "×").concat(mh, " мм");
      const v = sumTypeVals(key, mw, mh);
      Object.assign(row, { n, cab: t ? t[0] : key, px: n * st.cabWpx * st.cabHpx, area: n * mw * mh / 1e6, kg: n * v.kg, wmax: n * v.wmax, wavg: n * v.wavg });
      addType(key, t ? t[0] : key, st.cabWpx, st.cabHpx, mw, mh, n);
    } else if (st.kind === "ring") {
      const g = ringGeom(st), cnt = new Map();
      for (const m of g.list) if (!m.off) cnt.set(m.ri, (cnt.get(m.ri) || 0) + 1);
      const names = [];
      cnt.forEach((n, ri) => {
        const c = ringCab(g.R, g.R.rings[ri]), t = TYPES.find((q) => q[0] === c.type && q[1] === c.cw && q[2] === c.ch);
        const key = t ? t[0] : "".concat(c.cw, "×").concat(c.ch, " px, ").concat(c.mw, "×").concat(c.mh, " мм"), v = sumTypeVals(key, c.mw, c.mh);
        row.n += n;
        row.px += n * c.cw * c.ch;
        row.area += n * c.mw * c.mh / 1e6;
        row.kg += n * v.kg;
        row.wmax += n * v.wmax;
        row.wavg += n * v.wavg;
        if (!names.includes(key)) names.push(key);
        addType(key, key, c.cw, c.ch, c.mw, c.mh, n);
      });
      row.cab = names.join(" + ") || "—";
    } else row.cab = kindName || st.kind;
    row.ports = row.px ? Math.ceil(row.px / SUM_PORT_PX) : 0;
    // видео на выход: у LED — пиксели кабинетов, у проекции, ТВ и прочего — разрешение экрана
    row.vpx = row.px || W * H;
    row.out4k = row.vpx ? Math.ceil(row.vpx / SUM_4K_CAP) : 0;
    scr.push(row);
  });
  const T = scr.reduce((a, r) => ({ n: a.n + r.n, px: a.px + r.px, area: a.area + r.area, kg: a.kg + r.kg, wmax: a.wmax + r.wmax, wavg: a.wavg + r.wavg, ports: a.ports + r.ports }), { n: 0, px: 0, area: 0, kg: 0, wmax: 0, wavg: 0, ports: 0 });
  const C = SUM_CTRL.find((q) => q[0] === "MCTRL4K") || SUM_CTRL[0]; // 3.1.7: всегда NovaStar MCTRL4K
  T.ctrl = C;
  // выходы 4K: экраны можно раскладывать по выходам вместе (мэппинг), поэтому итог — по сумме пикселей
  T.out4kSep = scr.reduce((a, r) => a + (r.out4k || 0), 0);
  T.vpx = scr.reduce((a, r) => a + (r.vpx || 0), 0);
  T.out4k = T.vpx ? Math.ceil(T.vpx / SUM_4K_CAP) : 0;
  const srv = (k) => T.out4k ? Math.ceil(T.out4k / k) : 0;
  // 3.1.6: сервер Resolume — 3 выхода 4K, сервер disguise d3 — 4 выхода 4K (приблизительно)
  T.srv = { r: srv(SUM_SRV_R), d: srv(SUM_SRV_D) };
  // поток контента DXV / HAP (DXT1 — 0,5 байта на пиксель в кадре) при старшей частоте пары ТЗ
  T.fpsHi = (typeof tzFpsSet === "function" ? tzFpsSet() : 25) * 2;
  T.mbps = T.vpx * 0.5 * T.fpsHi / 1e6;
  T.ctrlN = T.ports ? Math.max(Math.ceil(T.ports / C[1]), Math.ceil(T.px / C[2])) : 0;
  // электричество (примерно): с запасом 30 % к макс. мощности; однофазно 230 В; трёхфазно 400 В, cos φ 0,95; линии 16 А с загрузкой 80 %
  T.pw = T.wmax * (1 + SUM_PWR_RES);
  T.i1 = T.pw / 230;
  T.i3 = T.pw / (Math.sqrt(3) * 400 * 0.95);
  T.lines16 = T.pw ? Math.ceil(T.pw / (230 * 16 * 0.8)) : 0;
  const brk = [16, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400];
  T.feed = T.pw ? brk.find((b) => b >= T.i3 * 1.25) || Math.ceil(T.i3 * 1.25) : 0;
  const tl = [...types.values()].map((t) => {
    const v = sumTypeVals(t.key, t.mw, t.mh);
    return { ...t, ...v, px: t.n * t.cw * t.ch, area: t.n * t.mw * t.mh / 1e6, kgT: t.n * v.kg, wmaxT: t.n * v.wmax, wavgT: t.n * v.wavg };
  });
  return { scr, types: tl, T, label: ui.tzTpl || "" };
}
// ---- формат чисел (по-русски: пробел в тысячах, запятая)
const sumN = (v, d = 0) => {
  const s = (+v || 0).toFixed(d).split("."), i = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return s[1] ? i + "," + s[1] : i;
};
const sumKW = (w) => sumN(w / 1000, 1);
// 3.1.0: серверы — «предварительно необходимо», по типу ТЗ: Resolume → Resolume Arena, D3 → disguise d3, MP4 → оба
// 3.1.6: серверы — приблизительно, по типу ТЗ: Resolume → Resolume Arena (3 выхода 4K), D3 → disguise d3 (4 выхода 4K), MP4 → оба
function sumSrvRows(D) {
  const T = D.T, isR = /^Resolume/.test(D.label), isD = /^D3/.test(D.label), out = [];
  if (!T.out4k) return [["Предварительно необходимо", "—"]];
  const r = (n) => "≈ " + sumSrvW(n) + " Resolume Arena (по " + SUM_SRV_R + " выхода 4K)";
  const d = (n) => "≈ " + sumSrvW(n) + " disguise d3 (по " + SUM_SRV_D + " выхода 4K)";
  if (!isD) out.push(["Предварительно необходимо", r(T.srv.r)]);
  if (!isR) out.push([isD ? "Предварительно необходимо" : "или", d(T.srv.d)]);
  if (!isD) out.push(["С резервом (основной + резервный)", r(T.srv.r * 2)]);
  if (!isR) out.push([isD ? "С резервом (основной + резервный)" : "или с резервом", d(T.srv.d * 2)]);
  return out;
}
// 3.1.7: «Техническая информация» — только для себя: выходы 4K (70 %), контроллеры MCTRL4K, кабинеты по типам
function sumTables(D) {
  const C = SUM_CTRL.find((q) => q[0] === "MCTRL4K") || SUM_CTRL[0];
  const t1 = {
    title: "Экраны",
    cols: [["№ / экран", 120, "l"], ["Кабинет", 170, "l"], ["Шт", 40, "r"], ["W × H, px", 80, "r"], ["Вых. 4K", 60, "r"], ["Порты", 52, "r"]],
    rows: D.scr.map((r) => [r.name, r.cab, r.n ? sumN(r.n) : "—", r.res, r.out4k ? sumN(r.out4k) : "—", r.ports ? sumN(r.ports) : "—"]),
    total: ["Итого", "", sumN(D.T.n), "", sumN(D.T.out4k), sumN(D.T.ports)]
  };
  const t2 = {
    title: "Кабинеты по типам",
    cols: [["Тип кабинета", 300, "l"], ["Шт", 70, "r"], ["Пиксели", 76, "r"], ["Размер, мм", 76, "r"]],
    rows: D.types.map((t) => [t.name, sumN(t.n), t.cw + "×" + t.ch, t.mw + "×" + t.mh]),
    total: ["Всего", sumN(D.T.n), "", ""]
  };
  const info = [
    ["Выходов 4K", D.T.out4k ? sumOutW(D.T.out4k) : "—"],
    ["Контроллеров NovaStar MCTRL4K", D.T.ctrlN ? D.T.ctrlN + " шт (" + sumPortW(C[1]) + ", " + sumN(C[2] / 1e6, 1) + " млн px на контроллер)" : "—"],
    ["Портов 1G (по 650 000 px)", sumN(D.T.ports)],
    ["Кабинетов всего", sumN(D.T.n) + (D.types.length > 1 ? " (" + D.types.length + " типа)" : "")]
  ];
  return { t1, t2, info };
}
// ---- лист сводки: рисуется в пунктах в прямоугольнике W×H (рабочая область листа). c — Canvas 2D или запись для PDF
function sumPaint(c, W, H, D) {
  const S = sumTables(D), F = (pt, b) => "".concat(b ? "700 " : "").concat(pt, 'px "LMG Sans", Arial, "Liberation Sans", Helvetica, sans-serif');
  // масштаб: всё должно поместиться по высоте
  const need = (k) => 22 * k + (S.t1.rows.length + 3) * 13 * k + 18 * k + (S.t2.rows.length + 2) * 13 * k + 18 * k + S.info.length * 13 * k + 40 * k;
  // 3.0.80: мало экранов — крупнее (до 1,3), много — мельче (до 0,45)
  let k = 1.3;
  while (need(k) > H && k > 0.45) k -= 0.05;
  const fs = 8 * k, rh = 13 * k;
  let y = 0;
  const text = (t, x, yy, w, al, b, col, pt) => {
    c.font = F(pt || fs, b);
    c.fillStyle = col || "#222222";
    let s = String(t);
    if (c.measureText(s).width > w - 4 * k) {
      while (s.length > 1 && c.measureText(s + "…").width > w - 4 * k) s = s.slice(0, -1);
      s += "…";
    }
    const tw = c.measureText(s).width;
    c.fillText(s, al === "r" ? x + w - 2 * k - tw : x + 2 * k, yy);
  };
  c.textBaseline = "alphabetic";
  text("Техническая информация", 0, y + 14 * k, W, "l", true, "#111111", 13 * k);
  y += 22 * k;
  const table = (T) => {
    text(T.title, 0, y + 9 * k, W, "l", true, "#111111", 9.5 * k);
    y += rh;
    const xs = [];
    let x = 0;
    const sw = T.cols.reduce((a, q) => a + q[1], 0), kx = W / sw;
    for (const q of T.cols) {
      xs.push(x);
      x += q[1] * kx;
    }
    const row = (cells, b, fill) => {
      if (fill) {
        c.fillStyle = fill;
        c.fillRect(0, y, W, rh);
      }
      cells.forEach((t, i) => text(t, xs[i], y + rh * 0.72, T.cols[i][1] * kx, T.cols[i][2], b));
      c.fillStyle = "#c9ced4";
      c.fillRect(0, y + rh - 0.5 * k, W, 0.5 * k);
      y += rh;
    };
    row(T.cols.map((q) => q[0]), true, "#e8ecf0");
    T.rows.forEach((r, i) => row(r, false, i % 2 ? "#f6f7f9" : null));
    if (T.total) row(T.total, true, "#e8ecf0");
    y += 18 * k - rh * 0.4;
  };
  table(S.t1);
  table(S.t2);
  text("Итого (примерно)", 0, y + 9 * k, W, "l", true, "#111111", 9.5 * k);
  y += rh;
  for (const [a, b] of S.info) {
    text(a, 0, y + rh * 0.72, W * 0.36, "l", false, "#555555");
    text(b, W * 0.36, y + rh * 0.72, W * 0.64, "l", true);
    y += rh;
  }
  y += 6 * k;
  const note = "Расчёт примерный, только для себя. Выход 4K — 3840×2160. Контроллер NovaStar MCTRL4K — 16 портов, 8,8 млн px; порт 1G — 650 000 px (8 bit, 60 Гц). Кабинеты — без выключенных.";
  c.font = F(6.5 * k);
  c.fillStyle = "#777777";
  const words = note.split(" ");
  let line = "";
  for (const w of words) {
    if (c.measureText(line + w + " ").width > W && line) {
      c.fillText(line.trim(), 0, y + 7 * k);
      y += 8.5 * k;
      line = "";
    }
    line += w + " ";
  }
  if (line.trim()) c.fillText(line.trim(), 0, y + 7 * k);
}
// ---- PPTX: настоящие таблицы (правятся в PowerPoint) + текстовые блоки
function sumPptxShapes(D) {
  const S = sumTables(D), B = BOX, W = B.w, E = 12700, shapes = [], esc = xmlEsc;
  let y = B.y, id = 300;
  const run = (t, sz, b, col) => '<a:r><a:rPr lang="ru-RU" sz="'.concat(Math.round(sz * 100), '"').concat(b ? ' b="1"' : "", '><a:solidFill><a:srgbClr val="').concat(col || "222222", '"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>').concat(esc(t), "</a:t></a:r>");
  const tbox = (x, yy, w, h, parasXml) => '<p:sp><p:nvSpPr><p:cNvPr id="'.concat(id++, '" name="Summary text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="').concat(Math.round(x), '" y="').concat(Math.round(yy), '"/><a:ext cx="').concat(Math.round(w), '" cy="').concat(Math.round(h), '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0" tIns="0" bIns="0"/><a:lstStyle/>').concat(parasXml, "</p:txBody></p:sp>");
  const n1 = S.t1.rows.length + 2, n2 = S.t2.rows.length + 1;
  let k = 1.3;
  const need = (kk) => (24 + (n1 + n2) * 14 + 40 + S.info.length * 13 + 50) * kk * E;
  while (need(k) > B.h && k > 0.45) k -= 0.05;
  const fs = 8 * k, rhE = Math.round(14 * k * E);
  shapes.push(tbox(B.x, y, W, 24 * k * E, "<a:p>" + run("Техническая информация", 13 * k, true, "111111") + "</a:p>"));
  y += 24 * k * E;
  const table = (T) => {
    shapes.push(tbox(B.x, y, W, 14 * k * E, "<a:p>" + run(T.title, 9.5 * k, true, "111111") + "</a:p>"));
    y += 14 * k * E;
    const sw = T.cols.reduce((a, q) => a + q[1], 0), ws = T.cols.map((q) => Math.round(q[1] / sw * W));
    const cell = (t, al, b, fill) => '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="'.concat(al === "r" ? "r" : "l", '"/>').concat(run(t, fs, b), '</a:p></a:txBody><a:tcPr marL="').concat(Math.round(2 * k * E), '" marR="').concat(Math.round(2 * k * E), '" marT="').concat(Math.round(1.5 * k * E), '" marB="').concat(Math.round(1 * k * E), '" anchor="ctr">').concat(["lnL", "lnR"].map((n) => "<a:" + n + ' w="0"><a:noFill/></a:' + n + ">").join(""), '<a:lnT w="0"><a:noFill/></a:lnT><a:lnB w="6350"><a:solidFill><a:srgbClr val="C9CED4"/></a:solidFill></a:lnB>').concat(fill ? '<a:solidFill><a:srgbClr val="' + fill + '"/></a:solidFill>' : "<a:noFill/>", "</a:tcPr></a:tc>");
    const tr = (cells, b, fill) => '<a:tr h="'.concat(rhE, '">').concat(cells.map((t, i) => cell(t, T.cols[i][2], b, fill)).join(""), "</a:tr>");
    const rows = [tr(T.cols.map((q) => q[0]), true, "E8ECF0"), ...T.rows.map((r, i) => tr(r, false, i % 2 ? "F6F7F9" : null))];
    if (T.total) rows.push(tr(T.total, true, "E8ECF0"));
    const h = rhE * rows.length;
    shapes.push('<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="'.concat(id++, '" name="').concat(esc(T.title), '"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="').concat(B.x, '" y="').concat(Math.round(y), '"/><a:ext cx="').concat(W, '" cy="').concat(h, '"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>').concat(ws.map((w) => '<a:gridCol w="' + w + '"/>').join(""), "</a:tblGrid>").concat(rows.join(""), "</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"));
    y += h + 14 * k * E;
  };
  table(S.t1);
  table(S.t2);
  const paras = "<a:p>" + run("Итого (примерно)", 9.5 * k, true, "111111") + "</a:p>" + S.info.map(([a, b]) => "<a:p>" + run(a + ": ", fs, false, "555555") + run(b, fs, true) + "</a:p>").join("");
  const hInfo = (S.info.length + 1) * 13 * k * E;
  shapes.push(tbox(B.x, y, W, hInfo, paras));
  y += hInfo + 6 * k * E;
  const note = "Расчёт примерный, только для себя. Выход 4K — 3840×2160. Контроллер NovaStar MCTRL4K — 16 портов, 8,8 млн px; порт 1G — 650 000 px (8 bit, 60 Гц). Кабинеты — без выключенных.";
  shapes.push(tbox(B.x, y, W, Math.max(30 * E, B.y + B.h - y), "<a:p>" + run(note, 6.5 * k, false, "777777") + "</a:p>"));
  return shapes;
}
// ---- CSV (Excel: «;», UTF-8 с BOM)
function sumCsv(D) {
  const S = sumTables(D), q = (v) => {
    const s2 = String(v == null ? "" : v);
    return /[";\n]/.test(s2) ? '"' + s2.replace(/"/g, '""') + '"' : s2;
  };
  const L = [], put = (a) => L.push(a.map(q).join(";"));
  put(["Экран", "Кабинет", "Кабинетов, шт", "Разрешение", "Выходов 4K", "Портов 1G"]);
  for (const r of D.scr) put([r.name, r.cab, r.n, r.res, r.out4k, r.ports]);
  put(["Итого", "", D.T.n, "", D.T.out4k, D.T.ports]);
  L.push("");
  put(["Тип кабинета", "Шт", "Пиксели кабинета", "Размер, мм"]);
  for (const t of D.types) put([t.name, t.n, t.cw + "x" + t.ch, t.mw + "x" + t.mh]);
  L.push("");
  for (const [a, b] of S.info) put([a, b]);
  return "\ufeff" + L.join("\r\n") + "\r\n";
}
// ---- раздел «Техническая информация» (3.1.7): только для себя, в ТЗ не входит; можно сохранить PDF / CSV
function sumSync() {
  const box = $("sumBox");
  if (!box) return;
  const D = sumData(), S = sumTables(D);
  const rows = S.info.map(([a, b]) => '<div class="row"><span class="lbl">' + xmlEsc(a) + '</span><b class="num">' + xmlEsc(b) + "</b></div>").join("");
  const types = D.types.length ? '<div class="tgroup">КАБИНЕТЫ ПО ТИПАМ</div>' + D.types.map((t) => '<div class="row"><span class="lbl">' + xmlEsc(t.name) + '</span><b class="num">' + sumN(t.n) + " шт</b></div>").join("") : "";
  const html = rows + types;
  if (box.dataset.h !== html) {
    box.innerHTML = html;
    box.dataset.h = html;
  }
}
async function sumSaveFile(kind) {
  try {
    const label = /^Vol/.test(ui.tzTpl || "") || !ui.tzTpl ? "Resolume" : ui.tzTpl, base = safeName(project.name, "Проект") + "_Техническая_информация" + verSfx();
    if (kind === "csv") return await save(base + ".csv", new TextEncoder().encode(sumCsv(sumData())));
    busy("Техническая информация…");
    await tick();
    const pdf = await buildPdf(label, [], null, { sumOnly: true });
    busy("");
    await save(base + ".pdf", new Uint8Array(await pdf.arrayBuffer()));
  } catch (e) {
    busy("");
    status("Не удалось сохранить: " + (e && e.message || e), true);
  }
}
if ($("sumSavePdf")) {
  $("sumSavePdf").onclick = () => sumSaveFile("pdf");
  $("sumSaveCsv").onclick = () => sumSaveFile("csv");
}
