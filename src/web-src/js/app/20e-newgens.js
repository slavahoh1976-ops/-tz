// 4.6.8: генерации из «Генератора масок» 1.1.x (перенесены как есть)
// ---- Генератор масок 1.1.0: новые генерации. Все зацикливаются на длину ролика (кадр i из N), кроме «Часов»
// (по системному времени — одинаково на всех выходах). Кабинеты — o.cabs (центр, размер — в пикселях кадра).
const TV_NEW_GENS = [["plasma", "Плазма по кабинетам"], ["rainbow", "Радуга по диагонали"], ["matrix", "Цифровой дождь"], ["stars", "Полёт сквозь звёзды"], ["fireworks", "Салют"], ["eq", "Эквалайзер по кабинетам"], ["colortest", "Тест цветов R G B W"], ["clock", "Часы (синхронность выходов)"]];
const tvRnd = (s) => { // детерминированный случайный ряд — кадр всегда одинаковый
  let x = (s | 0) * 2654435761 >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
};
function tvNewCabs(o, w, h) { if (!o.cabs || !o.cabs.length) o.cabs = tvFakeCabs(w, h); return o.cabs; }
function tvCabRect(c, q, pad, fill) {
  const iw = q.w * (1 - pad * 2), ih = q.h * (1 - pad * 2);
  c.save();
  c.translate(q.cx, q.cy);
  if (q.rot) c.rotate(q.rot * Math.PI / 180);
  c.fillStyle = fill;
  c.fillRect(-iw / 2, -ih / 2, iw, ih);
  c.restore();
}
const TV_NEW = {
  plasma(c, w, h, i, N, o) {
    const u = i / N, k = tvK(o, N, 6), T = Math.PI * 2, cabs = tvNewCabs(o, w, h);
    c.globalAlpha = 0.85;
    for (const q of cabs) {
      const x = q.cx / w, y = q.cy / h;
      const v = Math.sin(T * (x * 1.7 + k * u)) + Math.sin(T * (y * 1.3 - k * u)) + Math.sin(T * ((x + y) * 1.1 + 2 * k * u)) + Math.sin(T * (Math.hypot(x - 0.5, y - 0.5) * 2 - k * u));
      tvCabRect(c, q, 0.04, "hsl(" + Math.round(((v + 4) / 8) * 360 + 360 * k * u) % 360 + ",95%,55%)");
    }
  },
  rainbow(c, w, h, i, N, o) {
    const u = i / N, k = tvK(o, N, 5), cabs = tvNewCabs(o, w, h);
    c.globalAlpha = 0.85;
    for (const q of cabs) tvCabRect(c, q, 0.04, "hsl(" + Math.round(((q.cx + q.cy) / (w + h)) * 360 * 1.5 - 360 * k * u + 7200) % 360 + ",100%,52%)");
  },
  matrix(c, w, h, i, N, o) {
    const u = i / N, cabs = tvNewCabs(o, w, h), cw = Math.max(8, Math.min(...cabs.map((q) => q.w))) / 4;
    const fs = Math.max(8, Math.round(cw * 1.1)), cols = Math.max(1, Math.floor(w / cw)), rows = Math.ceil(h / fs) + 1;
    const CH = "01ГЕНЕРАТОРМАСОК0123456789ABCDEFZXWΣΔΩ";
    c.fillStyle = "rgba(0,0,0,0.55)";
    c.fillRect(0, 0, w, h);
    c.font = "700 " + fs + "px ui-monospace, Consolas, Menlo, monospace";
    c.textAlign = "center";
    c.textBaseline = "top";
    for (let col = 0; col < cols; col++) {
      const r = tvRnd(col * 7919 + 13), sp = Math.max(1, Math.round(tvK(o, N, 3 + r() * 5))), ph = r(), len = 6 + Math.floor(r() * 18);
      const head = Math.floor(((ph + sp * u) % 1) * (rows + len));
      for (let j = 0; j < len; j++) {
        const row = head - j;
        if (row < 0 || row >= rows) continue;
        const rr = tvRnd(col * 131 + row * 17 + Math.floor(i / 3) * (j === 0 ? 1 : 0));
        const a = j === 0 ? 1 : Math.max(0, 1 - j / len);
        c.fillStyle = j === 0 ? "rgba(220,255,220," + a + ")" : "rgba(40,255,90," + a * 0.9 + ")";
        c.fillText(CH[Math.floor(rr() * CH.length)], col * cw + cw / 2, row * fs);
      }
    }
  },
  stars(c, w, h, i, N, o) {
    const u = i / N, k = tvK(o, N, 4), r = tvRnd(2024), n = 420, cx = w / 2, cy = h / 2, R = Math.hypot(w, h) / 2;
    c.fillStyle = "rgba(0,0,10,0.6)";
    c.fillRect(0, 0, w, h);
    for (let s = 0; s < n; s++) {
      const a = r() * Math.PI * 2, d0 = r(), z = 1 - ((d0 + k * u * (0.6 + r() * 0.8)) % 1);
      const z2 = Math.max(0.02, z), d = (0.05 / z2) * R, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      const size = Math.max(1, (1 - z2) * Math.max(2, Math.min(w, h) / 120)), al = Math.min(1, (1 - z2) * 1.6);
      const dt = 0.05, zb = Math.min(1, z2 + dt), db = (0.05 / zb) * R;
      c.strokeStyle = "rgba(220,235,255," + al + ")";
      c.lineWidth = size;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * db, cy + Math.sin(a) * db);
      c.lineTo(x, y);
      c.stroke();
    }
  },
  fireworks(c, w, h, i, N, o) {
    const u = i / N, nB = Math.max(6, Math.round(tvK(o, N, 0.55))), L = Math.min(0.45, 3.2 / nB), m = Math.min(w, h);
    const COLS = ["#ff3b30", "#ffd60a", "#30d158", "#0a84ff", "#bf5af2", "#ff9f0a", "#64d2ff", "#ffffff"];
    c.fillStyle = "rgba(0,0,0,0.35)";
    c.fillRect(0, 0, w, h);
    for (let b = 0; b < nB; b++) {
      const r = tvRnd(b * 977 + 5), t0 = b / nB + r() * 0.5 / nB, s = ((u - t0) % 1 + 1) % 1;
      if (s > L) continue;
      const p = s / L, x0 = w * (0.12 + r() * 0.76), y0 = h * (0.15 + r() * 0.5), col = COLS[Math.floor(r() * COLS.length)];
      const spd = m * (0.18 + r() * 0.22), np = 46 + Math.floor(r() * 30), al = Math.max(0, 1 - p * p);
      c.fillStyle = col;
      for (let j = 0; j < np; j++) {
        const a = (j / np) * Math.PI * 2 + r() * 0.2, v = spd * (0.6 + r() * 0.5), e = 1 - Math.pow(1 - p, 3);
        const x = x0 + Math.cos(a) * v * e, y = y0 + Math.sin(a) * v * e + m * 0.12 * p * p, sz = Math.max(1.5, m / 220) * (1.4 - p);
        c.globalAlpha = al;
        c.beginPath();
        c.arc(x, y, sz, 0, Math.PI * 2);
        c.fill();
      }
      if (p < 0.12) { c.globalAlpha = 1 - p / 0.12; c.fillStyle = "#fff"; c.beginPath(); c.arc(x0, y0, m / 40, 0, Math.PI * 2); c.fill(); }
    }
    c.globalAlpha = 1;
  },
  eq(c, w, h, i, N, o) {
    const u = i / N, T = Math.PI * 2, cabs = tvNewCabs(o, w, h), colsX = new Map();
    for (const q of cabs) { const k = Math.round(q.cx); if (!colsX.has(k)) colsX.set(k, []); colsX.get(k).push(q); }
    const keys = [...colsX.keys()].sort((a, b) => a - b), k1 = tvK(o, N, 1.6), k2 = tvK(o, N, 0.9), k3 = tvK(o, N, 3.1);
    keys.forEach((kx, j) => {
      const list = colsX.get(kx).sort((a, b) => b.cy - a.cy), x = j / Math.max(1, keys.length - 1);
      const lv = Math.max(0.05, Math.min(1, 0.45 + 0.3 * Math.sin(T * (k1 * u + x * 1.3)) + 0.2 * Math.sin(T * (k2 * u * 2 + x * 3.7)) + 0.12 * Math.sin(T * (k3 * u + x * 7))));
      const on = Math.round(lv * list.length);
      list.forEach((q, n) => {
        if (n >= on) return;
        const f = list.length > 1 ? n / (list.length - 1) : 0;
        tvCabRect(c, q, 0.06, f < 0.6 ? "rgba(48,209,88,0.9)" : f < 0.85 ? "rgba(255,214,10,0.92)" : "rgba(255,59,48,0.95)");
      });
    });
  },
  colortest(c, w, h, i, N, o) {
    const SEQ = ["#ff0000", "#00ff00", "#0000ff", "#ffffff", "#00ffff", "#ff00ff", "#ffff00", "#000000"];
    const k = Math.max(1, Math.round(tvK(o, N, 8))), idx = Math.floor(((i / N) * k % 1) * SEQ.length) % SEQ.length;
    c.fillStyle = SEQ[idx];
    c.fillRect(0, 0, w, h);
  },
  clock(c, w, h, i, N, o) {
    // по системным часам — на всех выходах одинаково: сразу видно, если выходы разошлись
    const now = Date.now(), d = new Date(now), fps = o.fps || 50, fr = Math.floor((now % 1000) / (1000 / fps));
    const p2 = (v) => String(v).padStart(2, "0"), txt = p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds()) + ":" + p2(fr);
    const bx = ((now % 2000) / 2000) * w, bw = Math.max(2, Math.round(w / 200));
    c.fillStyle = "rgba(0,0,0,0.45)";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#fff";
    c.fillRect(Math.round(bx), 0, bw, h); // полоса по времени: на соседних выходах — одна и та же
    const fs = Math.max(10, Math.min(h * 0.22, w / 7.5));
    c.font = "800 " + Math.round(fs) + "px ui-monospace, Consolas, Menlo, monospace";
    c.textAlign = "center";
    c.textBaseline = "middle";
    const y = h * 0.78;
    c.lineWidth = Math.max(2, fs / 10);
    c.strokeStyle = "#000";
    c.strokeText(txt, w / 2, y);
    c.fillStyle = "#ffd60a";
    c.fillText(txt, w / 2, y);
  }
};
TV_GENS.push(...TV_NEW_GENS);