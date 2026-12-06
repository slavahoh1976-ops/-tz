// ===== 4.6.7: игры по кабинетам — механика в духе популярных игр Nintendo, герои свои (техник VIDEO LAND).
// Всё — функция от u (0…1 за круг): кадр не зависит от предыдущих, ролик закольцован без скачка.
// «Бочки на балках», «Утиная охота»
const TV_GAMES = ["barrels", "duck"]; // 4.6.9: «Прыгун» убран; 4.6.8: «Ледолаз», «Лабиринт», «Мотогонка» убраны
// ряды кабинетов сверху вниз, в ряду — слева направо
function tvgRows(o) {
  if (o._rows && o._rows.cabs === o.cabs) return o._rows.R;
  const L = o.cabs.slice().sort((a, b) => a.cy - b.cy || a.cx - b.cx), R = [];
  for (const q of L) {
    const last = R[R.length - 1];
    if (last && Math.abs(q.cy - last.cy) < Math.min(q.h, last.cabs[0].h) * 0.5) last.cabs.push(q);
    else R.push({ cy: q.cy, cabs: [q] });
  }
  for (const r of R) {
    r.cabs.sort((a, b) => a.cx - b.cx);
    r.y0 = Math.min.apply(null, r.cabs.map((q) => q.cy - q.h / 2));
    r.y1 = Math.max.apply(null, r.cabs.map((q) => q.cy + q.h / 2));
    r.h = r.y1 - r.y0;
  }
  o._rows = { cabs: o.cabs, R };
  return R;
}
const tvgLerp = (a, b, f) => a + (b - a) * f;
// путь героя: отрезки с длительностями в условных единицах → u ∈ [ua, ub]
function tvgPath(list, ua, ub) {
  const tot = list.reduce((s, q) => s + q.d, 0) || 1;
  let t = ua;
  for (const q of list) {
    q.a = t;
    t += (q.d / tot) * (ub - ua);
    q.b = t;
  }
  return list;
}
// где герой в момент u: x, y (ноги), поза, куда смотрит, фаза шага
function tvgHero(P, u, H) {
  for (const s of P) {
    if (u < s.a || u >= s.b) continue;
    const f = (u - s.a) / Math.max(1e-6, s.b - s.a), x = tvgLerp(s.x0, s.x1, f);
    let y = tvgLerp(s.y0, s.y1, s.type === "jump" ? tvSm(f) : f);
    if (s.type === "jump") y -= Math.sin(Math.PI * f) * (s.apex || H * 0.5);
    const face = s.face || (s.x1 < s.x0 ? -1 : 1);
    const pose = s.pose || (s.type === "jump" ? "jump" : s.type === "climb" ? "climb" : s.type === "stay" ? "thumb" : "run");
    const ph = s.type === "climb" ? (y / (H * 0.12)) : s.type === "stay" ? f * 30 : x / (H * 0.22);
    return { x, y, pose, face, f, s };
  }
  return null;
}


// ---- «Бочки»: ряды — наклонные балки, по ним катятся бочки; герой перепрыгивает и поднимается по лестницам
function tvgBarrels(c, w, h, u, o) {
  const R = tvgRows(o), nR = R.length, k = Math.max(1, Math.ceil(nR / 5)), F = [];
  for (let j = 0; nR - 1 - j * k >= 0; j++) F.push(R[nR - 1 - j * k].y1); // полы снизу вверх
  const L = F.length, gap = L > 1 ? F[0] - F[1] : h, H = Math.max(14, Math.min(gap * 0.62, w * 0.12)), th = Math.max(3, gap * 0.07);
  const drop = gap * 0.3, gy = (j, x) => (j === 0 ? h - 1 : F[j] + (j % 2 ? 1 : -1) * drop * (x / w - 0.5));
  // балки и лестницы
  const lad = [];
  for (let j = 0; j < L - 1; j++) lad.push(j % 2 === 0 ? w - H * 1.2 : H * 1.2);
  c.save();
  for (let j = 1; j < L; j++) {
    c.fillStyle = "#c8381f";
    c.beginPath();
    c.moveTo(0, gy(j, 0));
    c.lineTo(w, gy(j, w));
    c.lineTo(w, gy(j, w) + th);
    c.lineTo(0, gy(j, 0) + th);
    c.closePath();
    c.fill();
    c.strokeStyle = "#ff8a5c";
    c.lineWidth = Math.max(1, th * 0.25);
    c.beginPath();
    for (let x = 0; x < w; x += th * 2.4) {
      c.moveTo(x, gy(j, x));
      c.lineTo(x + th * 1.2, gy(j, x + th * 1.2) + th);
      c.moveTo(x + th * 1.2, gy(j, x + th * 1.2) + th);
      c.lineTo(x + th * 2.4, gy(j, x + th * 2.4));
    }
    c.stroke();
  }
  c.strokeStyle = "#cfe3ff";
  c.lineWidth = Math.max(1.5, H * 0.04);
  lad.forEach((x, j) => {
    const yb = gy(j, x), yt = gy(j + 1, x), hw = H * 0.16;
    c.beginPath();
    c.moveTo(x - hw, yb);
    c.lineTo(x - hw, yt);
    c.moveTo(x + hw, yb);
    c.lineTo(x + hw, yt);
    for (let y = yb - H * 0.15; y > yt; y -= H * 0.18) {
      c.moveTo(x - hw, y);
      c.lineTo(x + hw, y);
    }
    c.stroke();
  });
  c.restore();
  // путь героя
  const segs = [];
  let x = -H;
  for (let j = 0; j < L; j++) {
    const dir = j % 2 === 0 ? 1 : -1, xe = j < L - 1 ? lad[j] : dir > 0 ? w + H : -H;
    segs.push({ type: "run", d: Math.abs(xe - x), x0: x, x1: xe, y0: gy(j, x), y1: gy(j, xe), j });
    if (j < L - 1) segs.push({ type: "climb", d: (gy(j, xe) - gy(j + 1, xe)) * 1.4, x0: xe, x1: xe, y0: gy(j, xe), y1: gy(j + 1, xe), face: dir });
    x = xe;
  }
  tvgPath(segs, 0.04, 0.96);
  // бочка на каждой балке встречает героя посередине пробега; он перепрыгивает
  const br = H * 0.22, jumps = [];
  for (const s of segs) {
    if (s.type !== "run") continue;
    const tm = (s.a + s.b) / 2, xm = (s.x0 + s.x1) / 2, dir = Math.sign(s.x1 - s.x0) || 1, vh = Math.abs(s.x1 - s.x0) / Math.max(1e-6, s.b - s.a), vb = vh * 1.5;
    const dj = (H * 0.9) / (vh + vb);
    jumps.push({ a: tm - dj, b: tm + dj });
    const bx = xm - dir * vb * (u - tm);
    if (bx > -br && bx < w + br && Math.abs(u - tm) < 0.25) {
      const by = gy(s.j, bx) - br;
      c.save();
      c.translate(bx, by);
      c.rotate((-dir * (bx / br)) % (Math.PI * 2));
      c.fillStyle = "#8a5426";
      c.beginPath();
      c.arc(0, 0, br, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = "#3d2410";
      c.lineWidth = br * 0.22;
      c.stroke();
      c.beginPath();
      c.moveTo(-br * 0.7, -br * 0.3);
      c.lineTo(br * 0.7, -br * 0.3);
      c.moveTo(-br * 0.7, br * 0.3);
      c.lineTo(br * 0.7, br * 0.3);
      c.stroke();
      c.restore();
    }
  }
  const hp = tvgHero(segs, u, H);
  if (!hp) return;
  let y = hp.y, pose = hp.pose;
  for (const jp of jumps) if (hp.s.type === "run" && u >= jp.a && u <= jp.b) {
    y -= Math.sin(Math.PI * (u - jp.a) / (jp.b - jp.a)) * H * 0.6;
    pose = "jump";
  }
  tvWorker(c, hp.x, y, H, hp.face, pose, hp.x / (H * 0.22) + (pose === "climb" ? y / (H * 0.1) : 0), o.logo);
}

// ---- «Утиная охота»: из кабинетов вылетают птицы, прицел ловит их — вспышка
function tvgBird(c, x, y, s, t, dir, falling) {
  c.save();
  c.translate(x, y);
  c.scale(dir, 1);
  if (falling) c.rotate(t * 3);
  c.fillStyle = "#7a5230";
  c.beginPath();
  c.ellipse(0, 0, s * 0.55, s * 0.32, -0.2, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#1f9a55";
  c.beginPath();
  c.arc(s * 0.5, -s * 0.28, s * 0.22, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#fff";
  c.beginPath();
  c.arc(s * 0.56, -s * 0.33, s * 0.07, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#111";
  c.beginPath();
  c.arc(s * 0.58, -s * 0.33, s * 0.035, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#ff9a1f";
  c.beginPath();
  c.moveTo(s * 0.68, -s * 0.3);
  c.lineTo(s * 0.92, -s * 0.24);
  c.lineTo(s * 0.68, -s * 0.18);
  c.fill();
  const flap = falling ? 0.9 : Math.sin(t * 40);
  c.fillStyle = "#a8794a";
  c.beginPath();
  c.moveTo(-s * 0.1, -s * 0.05);
  c.lineTo(-s * 0.45, -s * 0.05 - flap * s * 0.55);
  c.lineTo(s * 0.2, -s * 0.08);
  c.closePath();
  c.fill();
  c.restore();
}
function tvgCross(c, x, y, r, a) {
  c.save();
  c.globalAlpha = a;
  c.strokeStyle = "#ff2d2d";
  c.lineWidth = Math.max(2, r * 0.12);
  c.shadowColor = "rgba(0,0,0,0.6)";
  c.shadowBlur = r * 0.2;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.moveTo(x - r * 1.4, y);
  c.lineTo(x - r * 0.4, y);
  c.moveTo(x + r * 0.4, y);
  c.lineTo(x + r * 1.4, y);
  c.moveTo(x, y - r * 1.4);
  c.lineTo(x, y - r * 0.4);
  c.moveTo(x, y + r * 0.4);
  c.lineTo(x, y + r * 1.4);
  c.stroke();
  c.restore();
}
function tvgDuck(c, w, h, u, o, cyc) {
  const cabs = o.cabs, n = cabs.length, K = Math.max(3, Math.min(6, Math.round(n / 8))), D = 0.9 / K;
  const s = cabs.reduce((t, q) => t + Math.min(q.w, q.h), 0) / n * 0.6, near = (x, y) => cabs.reduce((b, q) => (Math.hypot(q.cx - x, q.cy - y) < Math.hypot(b.cx - x, b.cy - y) ? q : b), cabs[0]);
  const B = [];
  for (let k = 0; k < K; k++) {
    const q = cabs[Math.floor(tvHash(k * 7.31 + cyc * 3.7 + 1) * n)], t0 = 0.04 + k * D, dir = tvHash(k * 2.1 + cyc) < 0.5 ? -1 : 1;
    const pos = (f) => [Math.max(s, Math.min(w - s, q.cx + dir * f * w * 0.22 + Math.sin(f * Math.PI * 3) * s * 0.8)), Math.max(s, q.cy - f * h * 0.4)];
    const tc = t0 + D * 0.62;
    B.push({ q, t0, tc, dir, pos, hit: pos(1), hq: near(pos(1)[0], pos(1)[1]) });
  }
  // кабинеты: вылет — вспышка, попадание — вспышка ярче
  for (const b of B) {
    const e = u - b.t0;
    if (e >= 0 && e < 0.06) tvLit(c, o, b.q, 1 - e / 0.06, 1);
    const g = u - b.tc;
    if (g >= 0 && g < 0.08) tvLit(c, o, b.hq, 1 - g / 0.08, 2.5);
  }
  // птицы
  for (const b of B) {
    if (u < b.t0) continue;
    if (u < b.tc) {
      const f = (u - b.t0) / (b.tc - b.t0), p = b.pos(f);
      tvgBird(c, p[0], p[1], s, u, b.dir, false);
    } else if (u < b.tc + D * 0.35) {
      const f = (u - b.tc) / (D * 0.35);
      tvgBird(c, b.hit[0], b.hit[1] + f * f * (h - b.hit[1] + s * 2), s, f, b.dir, true);
    }
    const g = u - b.tc;
    if (g >= 0 && g < 0.03) {
      c.save();
      c.globalAlpha = 1 - g / 0.03;
      c.fillStyle = "#fff";
      c.beginPath();
      c.arc(b.hit[0], b.hit[1], s * (0.6 + g / 0.03), 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  }
  // прицел: от прошлой птицы к следующей и ловит её в момент выстрела
  let prev = [w / 2, h / 2];
  for (const b of B) {
    if (u < b.tc + D * 0.05) {
      const f = tvSm((u - (b.t0 - D * 0.3)) / (b.tc - b.t0 + D * 0.3)), p = b.pos(Math.max(0, Math.min(1, (u - b.t0) / (b.tc - b.t0))));
      const x = tvgLerp(prev[0], p[0], f), y = tvgLerp(prev[1], p[1], f), a = Math.min(1, (u - 0.01) / 0.03);
      tvgCross(c, x, y, s * 0.7, Math.max(0, a));
      return;
    }
    prev = b.hit;
  }
  const a = Math.max(0, 1 - (u - (B[B.length - 1].tc + D * 0.05)) / 0.05);
  tvgCross(c, prev[0], prev[1], s * 0.7, a);
}



function tvGamePaint(c, w, h, u, o, cyc) {
  const g = o.gen;
  if (g === "barrels") tvgBarrels(c, w, h, u, o);
  else if (g === "duck") tvgDuck(c, w, h, u, o, cyc);
}
