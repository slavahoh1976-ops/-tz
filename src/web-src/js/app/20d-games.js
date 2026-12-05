// ===== 4.6.7: игры по кабинетам — механика в духе популярных игр Nintendo, герои свои (техник VIDEO LAND).
// Всё — функция от u (0…1 за круг): кадр не зависит от предыдущих, ролик закольцован без скачка.
// «Прыгун», «Бочки», «Утиная охота», «Ледолаз», «Лабиринт с сундуком», «Мотогонка»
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
const tvgNear = (row, x) => row.cabs.reduce((b, q) => (Math.abs(q.cx - x) < Math.abs(b.cx - x) ? q : b), row.cabs[0]);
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
function tvgCoin(c, x, y, r, spin, a) {
  c.save();
  c.globalAlpha = a;
  c.translate(x, y);
  c.scale(Math.max(0.08, Math.abs(Math.cos(spin))), 1);
  c.fillStyle = "#ffd21f";
  c.strokeStyle = "#a66a00";
  c.lineWidth = r * 0.18;
  c.beginPath();
  c.arc(0, 0, r, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.fillStyle = "#fff6b0";
  c.fillRect(-r * 0.12, -r * 0.55, r * 0.24, r * 1.1);
  c.restore();
}
// кабинет подпрыгнул: на месте — чёрное, сам кабинет выше на dy
function tvgBump(c, o, q, dy) {
  tvHole(c, q);
  c.save();
  tvCabPath(c, q, 1, 1, 0, dy);
  c.clip();
  tvCabImg(c, o, q);
  c.restore();
}

// ---- «Прыгун»: бежит по нижнему ряду, головой бьёт кабинеты ряда выше — вспышка и монетка
function tvgJumper(c, w, h, u, o) {
  const R = tvgRows(o), bot = R[R.length - 1], tgt = R.length > 1 ? R[R.length - 2] : bot, rowH = bot.h;
  const H = Math.max(14, Math.min(rowH * 0.9, w * 0.14)), floor = h - 1, x0 = -H, x1 = w + H, ua = 0.04, ub = 0.94;
  const T = tgt.cabs.filter((q, i) => i % 2 === (tgt.cabs.length > 2 ? 1 : 0)).map((q) => {
    const ut = ua + (q.cx - x0) / (x1 - x0) * (ub - ua), head = q.cy + q.h / 2;
    return { q, ut, lift: Math.max(rowH * 0.3, floor - H - head) };
  });
  const J = Math.max(rowH * 0.7, H * 0.6), p = (u - ua) / (ub - ua), x = x0 + (x1 - x0) * p;
  for (const t of T) {
    const age = u - t.ut;
    if (age < 0) continue;
    const q = t.q;
    if (age < 0.025) tvgBump(c, o, q, -Math.sin(Math.PI * age / 0.025) * q.h * 0.18);
    if (age < 0.1) tvLit(c, o, q, 1 - age / 0.1, 1.5);
    if (age < 0.075) {
      const f = age / 0.075;
      tvgCoin(c, q.cx, q.cy - q.h * 0.55 - Math.sin(Math.PI * f) * q.h * 0.9, Math.min(q.w, q.h) * 0.2, f * 18, f < 0.8 ? 1 : (1 - f) / 0.2);
    }
  }
  if (p < 0 || p > 1) return;
  let y = floor, pose = "run";
  for (const t of T) {
    const d = x - (t.q.cx - J);
    if (d >= 0 && d <= 2 * J) {
      y = floor - Math.sin(Math.PI * d / (2 * J)) * t.lift;
      pose = "jump";
    }
  }
  tvWorker(c, x, y, H, 1, pose, x / (H * 0.22), o.logo);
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

// ---- «Ледолаз»: снизу вверх — бьёт головой кабинет над собой, он разлетается льдинками, запрыгивает в дыру
function tvgIce(c, w, h, u, o, cyc) {
  const R = tvgRows(o), nR = R.length, rowH = R[nR - 1].h, H = Math.max(14, Math.min(rowH * 0.8, w * 0.14));
  const P = o._ice && o._ice.cyc === cyc && o._ice.cabs === o.cabs ? o._ice : (o._ice = (() => {
    const segs = [], hits = [];
    let x = -H, y = h - 1;
    const start = tvgNear(R[nR - 1], w * (0.25 + tvHash(cyc * 1.7) * 0.2));
    segs.push({ type: "run", d: Math.abs(start.cx - x), x0: x, x1: start.cx, y0: y, y1: y });
    x = start.cx;
    let side = 1;
    for (let i = nR - 2; i >= 0; i--) {
      const rw = R[i], cw = rw.cabs[0].w, want = Math.max(cw / 2, Math.min(w - cw / 2, x + side * cw * (tvHash(i + cyc * 5.3) < 0.5 ? 0 : 1)));
      side = -side;
      const q = tvgNear(rw, want), yl = R[i + 1].y1;
      if (Math.abs(q.cx - x) > 1) segs.push({ type: "run", d: Math.abs(q.cx - x), x0: x, x1: q.cx, y0: y, y1: y });
      x = q.cx;
      const hit = { type: "jump", d: H * 1.1, x0: x, x1: x, y0: y, y1: y, apex: Math.max(H * 0.3, y - H - (q.cy + q.h / 2) + H * 0.05), q };
      segs.push(hit);
      hits.push(hit);
      segs.push({ type: "jump", d: H * 1.4, x0: x, x1: x, y0: y, y1: rw.y1, apex: H * 0.35 });
      y = rw.y1;
    }
    segs.push({ type: "jump", d: H * 2, x0: x, x1: x, y0: y, y1: -H * 1.2, apex: H * 0.2 });
    tvgPath(segs, 0.04, 0.8);
    hits.forEach((s, k) => { s.th = (s.a + s.b) / 2; s.tr = 0.84 + (k / Math.max(1, hits.length)) * 0.12; });
    return { cyc, cabs: o.cabs, segs, hits };
  })());
  for (const s of P.hits) {
    const q = s.q;
    if (u >= s.th && u < s.tr) tvHole(c, q);
    // льдинки
    const a = u - s.th;
    if (a >= 0 && a < 0.09) {
      c.save();
      c.fillStyle = "#bfeaff";
      c.strokeStyle = "#ffffff";
      c.lineWidth = 1;
      for (let k = 0; k < 7; k++) {
        const vx = (tvHash(k * 3.3 + q.cx) - 0.5) * q.w * 9, vy = -tvHash(k * 1.9 + q.cy) * q.h * 10, t = a / 0.09;
        const px = q.cx + vx * t * 0.09, py = q.cy + vy * t * 0.09 + t * t * q.h * 3, r = Math.min(q.w, q.h) * 0.16;
        c.globalAlpha = 1 - t;
        c.save();
        c.translate(px, py);
        c.rotate(t * 8 + k);
        c.beginPath();
        c.moveTo(0, -r);
        c.lineTo(r * 0.8, r * 0.6);
        c.lineTo(-r * 0.7, r * 0.4);
        c.closePath();
        c.fill();
        c.stroke();
        c.restore();
      }
      c.restore();
    }
    // лёд нарастает обратно — кабинет снова горит
    const g = u - s.tr;
    if (g >= 0 && g < 0.04) tvLit(c, o, q, 1 - g / 0.04, 2);
  }
  const hp = tvgHero(P.segs, u, H);
  if (hp) tvWorker(c, hp.x, hp.y, H, hp.face, hp.pose, hp.x / (H * 0.22) + u * 40, o.logo);
}

// ---- «Лабиринт с сундуком»: комната — кабинет; герой с мечом обходит комнаты и открывает сундук
function tvgMaze(c, w, h, u, o, cyc) {
  const R = tvgRows(o);
  const P = o._maze && o._maze.cyc === cyc && o._maze.cabs === o.cabs ? o._maze : (o._maze = (() => {
    const nb = (q) => {
      const out = [];
      R.forEach((r, i) => {
        const j = r.cabs.indexOf(q);
        if (j < 0) return;
        if (j > 0) out.push(r.cabs[j - 1]);
        if (j < r.cabs.length - 1) out.push(r.cabs[j + 1]);
        for (const i2 of [i - 1, i + 1]) if (R[i2]) {
          const v = tvgNear(R[i2], q.cx);
          if (Math.abs(v.cx - q.cx) < Math.max(v.w, q.w) * 0.6) out.push(v);
        }
      });
      return out;
    };
    const bot = R[R.length - 1], M = Math.max(3, Math.min(12, o.cabs.length)), start = bot.cabs[Math.floor(tvHash(cyc * 2.9) * Math.min(2, bot.cabs.length))];
    let best = [start];
    const seen = new Set([start]), stack = [start];
    let guard = 0;
    const dfs = () => {
      if (++guard > 4000 || best.length >= M) return;
      const q = stack[stack.length - 1], L = nb(q).filter((v) => !seen.has(v)).sort((a, b) => tvHash(a.cx * 0.13 + a.cy * 0.71 + cyc) - tvHash(b.cx * 0.13 + b.cy * 0.71 + cyc));
      for (const v of L) {
        seen.add(v);
        stack.push(v);
        if (stack.length > best.length) best = stack.slice();
        dfs();
        if (best.length >= M) return;
        stack.pop();
      }
    };
    dfs();
    const path = best, H = Math.max(14, Math.min.apply(null, path.map((q) => Math.min(q.w, q.h))) * 0.72), segs = [];
    path.forEach((q, k) => {
      if (k) segs.push({ type: "run", d: 1, x0: path[k - 1].cx, x1: q.cx, y0: path[k - 1].cy + H / 2, y1: q.cy + H / 2, pose: "swordrun" });
      const fight = k > 0 && k < path.length - 1 && tvHash(k * 4.7 + cyc) < 0.45;
      segs.push({ type: "stay", d: fight ? 0.7 : 0.25, x0: q.cx, x1: q.cx, y0: q.cy + H / 2, y1: q.cy + H / 2, pose: fight ? "slash" : "swordrun", room: k, fight });
    });
    const end = path[path.length - 1];
    segs.push({ type: "stay", d: 1.2, x0: end.cx, x1: end.cx, y0: end.cy + H / 2, y1: end.cy + H / 2, pose: "thumb", chest: true });
    tvgPath(segs, 0.04, 0.84);
    path.forEach((q, k) => { q._in = segs.find((s) => s.room === k).a; });
    return { cyc, cabs: o.cabs, path, segs, H, open: segs[segs.length - 1].a };
  })());
  const fade = u < 0.86 ? 1 : Math.max(0, 1 - (u - 0.86) / 0.1);
  // открытые комнаты светятся, стены — каменная рамка
  for (const q of P.path) if (u >= q._in) {
    tvLit(c, o, q, 0.5 * fade, 0);
    c.save();
    tvCabPath(c, q, 1, 1);
    c.globalAlpha = fade;
    c.lineWidth = Math.max(2, Math.min(q.w, q.h) * 0.06);
    c.strokeStyle = "#9c8a66";
    c.stroke();
    c.restore();
  }
  const end = P.path[P.path.length - 1], s = Math.min(end.w, end.h) * 0.42, op = Math.max(0, Math.min(1, (u - P.open) / 0.04));
  if (u >= P.open) tvLit(c, o, end, Math.max(0, 1 - (u - P.open) / 0.12) * 1.5, 2);
  // сундук
  if (fade > 0) {
    c.save();
    c.globalAlpha = fade;
    const x = end.cx + s * 0.55, y = end.cy + s * 0.35;
    if (op > 0) {
      const g = c.createRadialGradient(x, y - s * 0.4, 0, x, y - s * 0.4, s * 1.6);
      g.addColorStop(0, "rgba(255,226,90," + 0.85 * op + ")");
      g.addColorStop(1, "rgba(255,226,90,0)");
      c.fillStyle = g;
      c.fillRect(x - s * 1.6, y - s * 2, s * 3.2, s * 3.2);
    }
    c.fillStyle = "#7b4a1e";
    c.fillRect(x - s / 2, y - s * 0.35, s, s * 0.55);
    c.fillStyle = "#e0b21c";
    c.fillRect(x - s / 2, y - s * 0.12, s, s * 0.08);
    c.fillRect(x - s * 0.06, y - s * 0.2, s * 0.12, s * 0.22);
    c.translate(x - s / 2, y - s * 0.35);
    c.rotate(-op * 1.9);
    c.fillStyle = "#8f5826";
    c.fillRect(0, -s * 0.28, s, s * 0.28);
    c.fillStyle = "#e0b21c";
    c.fillRect(0, -s * 0.06, s, s * 0.06);
    c.restore();
  }
  const hp = tvgHero(P.segs, u, P.H);
  if (!hp) return;
  c.save();
  c.globalAlpha = fade;
  tvWorker(c, hp.x - (hp.s.chest ? s * 0.4 : 0), hp.y, P.H, hp.face, hp.pose, hp.pose === "slash" ? hp.f * 26 : hp.x / (P.H * 0.22), o.logo);
  if (hp.pose === "slash") {
    // взмах мечом — белая дуга
    const a = Math.sin(hp.f * 26);
    c.strokeStyle = "rgba(255,255,255," + (0.35 + 0.5 * Math.abs(a)).toFixed(2) + ")";
    c.lineWidth = Math.max(2, P.H * 0.05);
    c.beginPath();
    c.arc(hp.x + hp.face * P.H * 0.2, hp.y - P.H * 0.55, P.H * 0.42, -1.2 + a * 0.6, 0.3 + a * 0.6);
    c.stroke();
  }
  c.restore();
}

// ---- «Мотогонка»: мотоцикл по нижнему ряду, каждый третий кабинет — трамплин
function tvgBike(c, x, y, L, pitch, spin) {
  const r = L * 0.22;
  c.save();
  c.translate(x, y);
  c.rotate(pitch);
  const wheel = (wx) => {
    c.save();
    c.translate(wx, -r);
    c.fillStyle = "#151515";
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = "#bfc6cf";
    c.lineWidth = r * 0.12;
    c.beginPath();
    for (let k = 0; k < 3; k++) {
      const a = spin + k * Math.PI / 3;
      c.moveTo(Math.cos(a) * r * 0.75, Math.sin(a) * r * 0.75);
      c.lineTo(-Math.cos(a) * r * 0.75, -Math.sin(a) * r * 0.75);
    }
    c.stroke();
    c.restore();
  };
  wheel(-L * 0.36);
  wheel(L * 0.36);
  c.fillStyle = "#e0262b";
  c.beginPath();
  c.moveTo(-L * 0.36, -r);
  c.lineTo(-L * 0.1, -r * 2.1);
  c.lineTo(L * 0.25, -r * 2.2);
  c.lineTo(L * 0.36, -r);
  c.lineTo(L * 0.05, -r * 1.2);
  c.closePath();
  c.fill();
  c.strokeStyle = "#cfd5dd";
  c.lineWidth = r * 0.18;
  c.beginPath();
  c.moveTo(L * 0.36, -r);
  c.lineTo(L * 0.22, -r * 2.6);
  c.stroke();
  // гонщик
  c.fillStyle = "#2a5db0";
  c.beginPath();
  c.moveTo(-L * 0.12, -r * 2.1);
  c.lineTo(L * 0.1, -r * 3.6);
  c.lineTo(L * 0.22, -r * 3.3);
  c.lineTo(L * 0.05, -r * 2.0);
  c.closePath();
  c.fill();
  c.strokeStyle = "#2a5db0";
  c.lineWidth = r * 0.35;
  c.beginPath();
  c.moveTo(L * 0.14, -r * 3.3);
  c.lineTo(L * 0.22, -r * 2.6);
  c.stroke();
  c.fillStyle = "#f4f6f8";
  c.beginPath();
  c.arc(L * 0.16, -r * 4.0, r * 0.62, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#1b2a3a";
  c.fillRect(L * 0.18, -r * 4.15, r * 0.5, r * 0.3);
  c.restore();
}
function tvgMoto(c, w, h, u, o) {
  const R = tvgRows(o), bot = R[R.length - 1], rowH = bot.h, L = Math.max(24, Math.min(rowH * 1.4, w * 0.2)), floor = h - 1;
  const ramps = bot.cabs.filter((q, i) => i % 3 === 2 && i < bot.cabs.length - 1).map((q) => ({ q, xs: q.cx - q.w / 2, xe: q.cx + q.w / 2, rh: Math.min(q.h * 0.45, L * 0.55), dj: q.w * 1.7 }));
  // трамплины — всегда видны: светлый клин с полосами
  c.save();
  for (const r of ramps) {
    c.fillStyle = "rgba(255,214,64,0.55)";
    c.beginPath();
    c.moveTo(r.xs, floor);
    c.lineTo(r.xe, floor - r.rh);
    c.lineTo(r.xe, floor);
    c.closePath();
    c.fill();
    c.strokeStyle = "rgba(255,255,255,0.7)";
    c.lineWidth = Math.max(1, r.rh * 0.06);
    c.stroke();
  }
  c.restore();
  const ua = 0.04, ub = 0.94, x0 = -L, x1 = w + L, p = (u - ua) / (ub - ua), x = x0 + (x1 - x0) * p, ut = (xx) => ua + (xx - x0) / (x1 - x0) * (ub - ua);
  // след: кабинеты нижнего ряда загораются, когда по ним проехали
  for (const q of bot.cabs) {
    const a = u - ut(q.cx);
    if (a >= 0 && a < 0.06) tvLit(c, o, q, (1 - a / 0.06) * 0.8, 0.5);
  }
  if (p < 0 || p > 1) return;
  let y = floor, pitch = 0;
  for (const r of ramps) {
    if (x >= r.xs && x < r.xe) {
      y = floor - (x - r.xs) / (r.xe - r.xs) * r.rh;
      pitch = -Math.atan2(r.rh, r.xe - r.xs);
    } else if (x >= r.xe && x < r.xe + r.dj) {
      const f = (x - r.xe) / r.dj;
      y = floor - (r.rh * (1 - f) + 4 * r.rh * 1.2 * f * (1 - f));
      pitch = -Math.atan2(r.rh, r.xe - r.xs) * (1 - 2 * f) * 0.9;
    } else if (x >= r.xe + r.dj && x < r.xe + r.dj + L * 1.2) {
      // пыль после приземления
      const f = (x - r.xe - r.dj) / (L * 1.2);
      c.save();
      c.fillStyle = "rgba(200,190,170," + (0.6 * (1 - f)).toFixed(2) + ")";
      for (let k = 0; k < 4; k++) {
        c.beginPath();
        c.arc(r.xe + r.dj - k * L * 0.15, floor - L * 0.08 - f * L * 0.2, L * (0.08 + f * 0.12), 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
    }
  }
  tvgBike(c, x, y, L, pitch, x / (L * 0.22));
}
function tvGamePaint(c, w, h, u, o, cyc) {
  const g = o.gen;
  if (g === "jumper") tvgJumper(c, w, h, u, o);
  else if (g === "barrels") tvgBarrels(c, w, h, u, o);
  else if (g === "duck") tvgDuck(c, w, h, u, o, cyc);
  else if (g === "iceclimb") tvgIce(c, w, h, u, o, cyc);
  else if (g === "maze") tvgMaze(c, w, h, u, o, cyc);
  else if (g === "moto") tvgMoto(c, w, h, u, o);
}
