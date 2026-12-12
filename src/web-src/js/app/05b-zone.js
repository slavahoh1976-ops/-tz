// 4.6.22: «Разрешение по зоне» — доп. текст, привязанный к прямоугольнику кабинетов (столбцы c0…c1, ряды r0…r1).
// Текст — разрешение зоны «W×H»; при замене кабинетов (тип, пиксели, фигурные столбцы, количество) он сам
// пересчитывается и стоит на том же месте относительно своей зоны. Сдвинули мышью — запоминается сдвиг от центра зоны.
// Поменяли текст вручную — привязка снимается, остаётся обычный текст.
// В extraLabels: zone: {c0,c1,r0,r1}, zdx/zdy — сдвиг от центра зоны, _zt/_zx/_zy — последние посчитанные текст и место.
function zoneOfKeys(st, keys) {
  let c0 = Infinity, c1 = -1, r0 = Infinity, r1 = -1;
  for (const k of keys) {
    const p = parseKey(k);
    if (!p || p[0] < 0 || p[1] < 0 || p[0] >= st.cabCols || p[1] >= st.cabRows) continue;
    c0 = Math.min(c0, p[0]);
    c1 = Math.max(c1, p[0]);
    r0 = Math.min(r0, p[1]);
    r1 = Math.max(r1, p[1]);
  }
  return c1 < 0 ? null : { c0, c1, r0, r1 };
}
// прямоугольник зоны в пикселях маски (x вправо, y вверх от низа маски)
function zoneRect(st, z) {
  if (!z || st.kind && st.kind !== "led") return null;
  const C = Math.max(1, st.cabCols), R = Math.max(1, st.cabRows);
  if (z.c0 >= C || z.r0 >= R) return null;
  const c1 = Math.min(z.c1, C - 1), r1 = Math.min(z.r1, R - 1), { xs, ys } = grid(st), sb = shiftBox(st);
  const x0 = xs[z.c0] + sb.ox, x1 = xs[c1 + 1] + sb.ox, y0 = ys[z.r0] + sb.oy, y1 = ys[r1 + 1] + sb.oy;
  return { x0, x1, y0, y1, w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
}
const zoneResText = (r) => r.w + "x" + r.h; // как в именах файлов и на скрине: 896x1408
// размер зоны в метрах (как у всей маски: мм кабинета / пиксели кабинета)
function zoneMeters(st, r) {
  const t = typeMM(st);
  if (!t || !t[2] || !(t[0] > 0) || !(t[1] > 0)) return null;
  return [r.w * t[0] / Math.max(1, st.cabWpx) / 1e3, r.h * t[1] / Math.max(1, st.cabHpx) / 1e3];
}
// размер шрифта по умолчанию — около 40% ширины зоны и не выше четверти её высоты
function zoneFont(r, txt) {
  const byW = r.w * 0.4 / (0.56 * Math.max(3, txt.length)), byH = r.h * 0.25;
  return Math.max(12, Math.min(900, Math.round(Math.min(byW, byH))));
}
// 4.6.24: место и размер — доли от зоны (zfx — от ширины, zfy — от высоты, zfs — размер шрифта от ширины),
// поэтому при замене кабинетов текст растёт и сжимается вместе с зоной и стоит на том же месте.
// Сдвинули или поменяли размер вручную — доли пересчитываются от зоны, какой она была в этот момент.
function zoneSync(st) {
  if (!st || !st.extraLabels || st.kind && st.kind !== "led") return;
  let W = 0, H = 0;
  const r2 = (v) => Math.round(v * 100) / 100;
  for (const it of st.extraLabels) {
    if (!it.zone) continue;
    if (it._zt != null && it.text !== it._zt) {
      // текст поменяли руками — это уже обычный текст
      for (const k of ["zone", "zdx", "zdy", "zat", "zfx", "zfy", "zfs", "_zt", "_zx", "_zy", "_zw", "_zh", "_zs"]) delete it[k];
      continue;
    }
    const r = zoneRect(st, it.zone);
    if (!r || r.w <= 0 || r.h <= 0) continue;
    if (!W) [W, H] = dims(st);
    const bx = (r.x0 + r.x1) / 2, by = it.zat === "b" ? r.y0 : (r.y0 + r.y1) / 2;
    // текст из 4.6.22–4.6.23 (сдвиг в пикселях) — переводим в доли по текущей зоне
    if (it.zfx == null) {
      it.zfx = (+it.zdx || 0) / r.w;
      it.zfy = (+it.zdy || 0) / r.h;
      it.zfs = (+it.size || 120) / r.w;
      delete it.zdx;
      delete it.zdy;
    }
    const ow = +it._zw || r.w, oh = +it._zh || r.h;
    if (it._zx != null && (Math.abs(it.x - it._zx) > 1e-6 || Math.abs(it.y - it._zy) > 1e-6)) {
      it.zfx += (it.x - it._zx) / ow;
      it.zfy += (it.y - it._zy) / oh;
    }
    if (it._zs != null && +it.size !== +it._zs) it.zfs = (+it.size || 120) / ow;
    it.size = Math.max(6, Math.min(900, Math.round(it.zfs * r.w)));
    it.x = r2(bx - W / 2 + it.zfx * r.w);
    it.y = r2(by - H / 2 + it.zfy * r.h);
    it.text = zoneResText(r);
    it._zt = it.text;
    it._zx = it.x;
    it._zy = it.y;
    it._zw = r.w;
    it._zh = r.h;
    it._zs = it.size;
  }
}
function addZoneText() {
  const st = S();
  if (st.kind && st.kind !== "led") return;
  const z = zoneOfKeys(st, ui.selected);
  if (!z) return status("Сначала выделите кабинеты", true);
  const r = zoneRect(st, z), txt = zoneResText(r);
  // внизу зоны по центру: середина текста — на ~12% высоты зоны от низа (и не ниже, чем позволяет размер текста)
  const fs = zoneFont(r, txt), up = Math.round(Math.max(fs * 0.85, r.h * 0.12));
  st.extraLabels.push({ text: txt, size: fs, x: 0, y: 0, rotation: 0, zone: z, zat: "b", zfx: 0, zfy: up / r.h, zfs: fs / r.w });
  zoneSync(st);
  if (typeof clearSelMore === "function") clearSelMore();
  ui.textMode = st.extraLabels.length;
  refreshTextList();
  changed();
  status("Разрешение зоны " + txt + " — текст пересчитается сам при замене кабинетов", true);
}
// вторая строка плашки выделения: разрешение и размер выделенного участка
function selZoneLine(st) {
  if (!st || st.kind && st.kind !== "led") return "";
  const z = zoneOfKeys(st, ui.selected);
  if (!z) return "";
  const r = zoneRect(st, z);
  if (!r) return "";
  const m = zoneMeters(st, r);
  return r.w + "×" + r.h + " px" + (m ? " · " + compactM(m[0]) + "×" + compactM(m[1]) + " м" : "");
}
// при открытии проекта: привязка к зоне сохраняется
function zoneNorm(x) {
  const z = x && x.zone, ok = z && typeof z === "object" && [z.c0, z.c1, z.r0, z.r1].every((v) => Number.isInteger(+v) && +v >= 0) && +z.c0 <= +z.c1 && +z.r0 <= +z.r1;
  if (!ok) return {};
  const o = { zone: { c0: +z.c0, c1: +z.c1, r0: +z.r0, r1: +z.r1 }, ...(x.zat === "b" ? { zat: "b" } : {}) };
  const fin = (v) => v != null && Number.isFinite(+v);
  if (fin(x.zfx) && fin(x.zfy) && +x.zfs > 0) Object.assign(o, { zfx: +x.zfx, zfy: +x.zfy, zfs: +x.zfs });
  else Object.assign(o, { zdx: +x.zdx || 0, zdy: +x.zdy || 0 });
  if (typeof x._zt === "string") o._zt = String(x.text != null ? x.text : x._zt);
  if (fin(x._zx)) o._zx = +x.x || 0;
  if (fin(x._zy)) o._zy = +x.y || 0;
  if (+x._zw > 0) o._zw = +x._zw;
  if (+x._zh > 0) o._zh = +x._zh;
  if (fin(x._zs)) o._zs = +x.size || 120;
  return o;
}
