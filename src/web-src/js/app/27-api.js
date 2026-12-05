// ---- 4.1: вход для автоматизации — страница «Из материалов менеджера — в ТЗ» управляет программой из iframe.
// window.LEDMASK_API: каталог кабинетов, сборка проекта по описанию, архив ТЗ и файл проекта — без диалогов
(function () {
  const TPLS = ["Resolume", "D3", "MP4"];
  const typeOf = (name) => TYPES.find((t) => t[0] === name) || TYPES.find((t) => t[0] === DEFAULT_TYPE);
  const capture = async (fn) => {
    // файл, который программа «сохранила бы», отдаём вызывающему, а не скачиваем
    const orig = save;
    let got = null;
    save = async (name, data) => {
      got = { name, data: data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data };
      return true;
    };
    try {
      await fn();
    } finally {
      save = orig;
    }
    return got;
  };
  // 4.6.2: надписи не накладываются. Главная (разрешение маски / общее разрешение поля) — в приоритете,
  // подписи частей и надписи масок в поле подстраиваются: меньше, в другое место, с зазором.
  const boxOf = (cx, cy, w, h, g) => ({ x0: cx - w / 2 - g, x1: cx + w / 2 + g, y0: cy - h / 2 - g, y1: cy + h / 2 + g });
  const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  function mainBox(st, W, H) { // главная надпись маски, координаты: x вправо, y вниз от левого верхнего угла
    const b = withSty(st.tSty, () => blockSize(titleLines(st, 1), TITLE_GAP)), rot = Math.abs(titleRot(st) % 180) === 90;
    const w = rot ? b.h : b.w, h = rot ? b.w : b.h;
    return { cx: W / 2 + (st.titleOffsetX || 0), cy: H / 2 - (st.titleOffsetY || 0), w, h };
  }
  // главная надпись, поставленная в чёрную зону, должна целиком в неё помещаться (с отступом) — иначе меньше
  function fitMainInBlack(st) {
    const bl = new Set(st.blackCabinets || []);
    if (!bl.size || !(st.titleOffsetX || st.titleOffsetY) || !(st.inscriptionIndex > 1)) return;
    const [W, H] = dims(st), cw = W / st.cabCols, ch = H / st.cabRows;
    const ok = () => {
      const m = mainBox(st, W, H), pad = Math.min(cw, ch) * 0.2;
      const c0 = Math.floor((m.cx - m.w / 2 - pad) / cw), c1 = Math.floor((m.cx + m.w / 2 + pad) / cw), t0 = Math.floor((m.cy - m.h / 2 - pad) / ch), t1 = Math.floor((m.cy + m.h / 2 + pad) / ch);
      if (c0 < 0 || t0 < 0 || c1 >= st.cabCols || t1 >= st.cabRows) return false;
      for (let c = c0; c <= c1; c++) for (let t = t0; t <= t1; t++) if (!bl.has(c + "," + (st.cabRows - 1 - t))) return false;
      return true;
    };
    const start = st.inscriptionIndex;
    while (st.inscriptionIndex > 2 && !ok()) st.inscriptionIndex--;
    // зона мала: главная надпись не мельчает — крупно по центру (подписи частей подстроятся вокруг).
    // Как у инженера: «3200x1200» в чёрной зоне — если там она не мельче ~6% меньшей стороны маски
    void start;
    if (!ok() || pfloat(INSC[st.inscriptionIndex]) < Math.min(W, H) * 0.06) { st.inscriptionIndex = 0; st.titleOffsetX = 0; st.titleOffsetY = 0; }
  }
  // подписи частей маски: area — клетки "c,r" своей части (r=0 — нижний ряд)
  function placeLabels(st, areas) {
    const L = st.extraLabels || [];
    if (!L.length || !Array.isArray(areas) || areas.length !== L.length) return;
    const [W, H] = dims(st), cw = W / st.cabCols, ch = H / st.cabRows, mb = mainBox(st, W, H);
    // главная надпись главнее: подписи частей не крупнее 60% её первой строки
    const mainFs = (() => { const ln = titleLines(st, 1); return ln.length ? ln[0][1] : 200; })(), capFs = Math.max(20, Math.floor(mainFs * 0.55 / 10) * 10); // у инженера подписи частей ≈ 0,35–0,6 главной
    const gapOf = (h) => Math.max(8, h * 0.3);
    const busy = [boxOf(mb.cx, mb.cy, mb.w, mb.h, gapOf(Math.min(mb.w, mb.h) * 0.4))];
    const sets = areas.map((a) => new Set(a));
    const inside = (set, x0, y0, x1, y1) => { // прямоугольник в px (y вниз) целиком на клетках части
      const c0 = Math.floor(x0 / cw + 1e-6), c1 = Math.ceil(x1 / cw - 1e-6) - 1, rTop = Math.floor(y0 / ch + 1e-6), rBot = Math.ceil(y1 / ch - 1e-6) - 1;
      if (c0 < 0 || rTop < 0 || c1 >= st.cabCols || rBot >= st.cabRows) return false;
      for (let c = c0; c <= c1; c++) for (let r = rTop; r <= rBot; r++) if (!set.has(c + "," + (st.cabRows - 1 - r))) return false;
      return true;
    };
    // лучшее место для одной подписи заданного размера: горизонтально — пониже, вертикально — по центру части
    const fit = (k, size, rot, taken) => {
      const set = sets[k], m = measure(L[k].text, size), w = rot ? m.h : m.w, h = rot ? m.w : m.h, g = gapOf(m.h);
      const cells = [...set].map((q) => q.split(",").map(Number));
      if (!cells.length) return null;
      const ax = cells.reduce((a, q) => a + q[0], 0) / cells.length, ay = cells.reduce((a, q) => a + q[1], 0) / cells.length;
      let best = null;
      for (const [c, r] of cells) for (const dx of [0, 0.5]) for (const dy of [0, 0.5]) {
        const cx = (c + 0.5 + dx) * cw, cy = (st.cabRows - 1 - r + 0.5 + dy) * ch;
        const pad = Math.min(cw, ch) * 0.25; // отступ от края части
        if (!inside(set, cx - w / 2 - pad, cy - h / 2 - pad, cx + w / 2 + pad, cy + h / 2 + pad)) continue;
        const bx = boxOf(cx, cy, w, h, g);
        if (taken.some((q) => hit(q, bx))) continue;
        const score = rot ? Math.hypot(cx / cw - (ax + 0.5), (st.cabRows - cy / ch) - (ay + 0.5)) : -(cy / ch) * 1000 + Math.abs(cx / cw - (ax + 0.5));
        if (!best || score < best.score) best = { score, cx, cy, box: bx };
      }
      return best;
    };
    const maxSize = (k, rot, top) => { for (let sz = top; sz >= 20; sz -= 10) if (fit(k, sz, rot, busy)) return sz; return 0; };
    // ориентация каждой подписи; размер — общий для маски (самый крупный, что помещается везде)
    // поворот — по полному месту в части (узкая стойка → вертикально), размер — не больше 65% главной
    // горизонтально, если помещается нужного размера; вертикально — только когда горизонтально тесно (узкая стойка)
    const plan = L.map((_, k) => { const h = maxSize(k, false, capFs); if (h >= capFs) return { rot: false, sz: h }; const v = maxSize(k, true, capFs); return v > h ? { rot: true, sz: v } : { rot: false, sz: h }; });
    let size = Math.min(...plan.map((q) => q.sz).filter((v) => v > 0));
    if (!isFinite(size)) return;
    // сначала — все горизонтальные подписи на одной высоте (как ряд табличек), если так помещаются
    const aligned = (sz) => {
      if (plan.some((q) => q.rot)) return null;
      const ms = L.map((l) => measure(l.text, sz)), hmax = Math.max(...ms.map((m) => m.h)), g = gapOf(hmax), pad = Math.min(cw, ch) * 0.25;
      const rowsY = [];
      for (let r2 = 1; r2 <= 2 * st.cabRows - 1; r2++) rowsY.push(r2 * ch / 2);
      rowsY.sort((a, b) => Math.abs(a - H * 0.83) - Math.abs(b - H * 0.83)); // ряд подписей — около 17% от низа, как у инженера
      for (const cy of rowsY) {
        const taken = busy.slice(), out = [];
        for (let k = 0; k < L.length; k++) {
          const cells = [...sets[k]].map((q) => q.split(",").map(Number)), xs = cells.map((q) => q[0]);
          const ax = (Math.min(...xs) + Math.max(...xs) + 1) / 2 * cw, w = ms[k].w, h = ms[k].h;
          let got = null;
          for (const dx of [0, -0.5, 0.5, -1, 1, -1.5, 1.5, -2, 2]) {
            const cx = ax + dx * cw, bx = boxOf(cx, cy, w, h, g);
            if (!inside(sets[k], cx - w / 2 - pad, cy - h / 2 - pad, cx + w / 2 + pad, cy + h / 2 + pad) || taken.some((q) => hit(q, bx))) continue;
            got = { cx, cy, box: bx };
            break;
          }
          if (!got) break;
          taken.push(got.box);
          out.push(got);
        }
        if (out.length === L.length) return out;
      }
      return null;
    };
    // части одна под другой — подписи колонками: у каждой стопки своя колонка (левая — у левого края,
    // правая — у правого, общая на всю ширину — по центру), каждая подпись по центру своей полосы по высоте
    const alignedCol = (sz) => {
      if (plan.some((q) => q.rot)) return null;
      const ms = L.map((l) => measure(l.text, sz)), hmax = Math.max(...ms.map((m) => m.h)), g = gapOf(hmax), pad = Math.min(cw, ch) * 0.25;
      const sp = sets.map((set) => { const xs = [...set].map((x) => +x.split(",")[0]); return [Math.min(...xs), Math.max(...xs)]; });
      const cl = sp.map((_, i) => i); // стопки: части, перекрывающиеся по ширине
      const root = (i) => (cl[i] === i ? i : (cl[i] = root(cl[i])));
      sp.forEach((a, i) => sp.forEach((b, j) => { if (i < j && a[0] <= b[1] && b[0] <= a[1]) cl[root(i)] = root(j); }));
      const groups = {};
      sp.forEach((_, i) => (groups[root(i)] = groups[root(i)] || []).push(i));
      const taken = busy.slice(), out = new Array(L.length);
      for (const ids of Object.values(groups)) {
        const x0 = Math.min(...ids.map((i) => sp[i][0])) * cw, x1 = (Math.max(...ids.map((i) => sp[i][1])) + 1) * cw;
        const wmax = Math.max(...ids.map((i) => ms[i].w)), left = x0 < cw * 0.5, right = x1 > W - cw * 0.5;
        const ind = Math.max(2 * cw, wmax * 0.3), want = left && !right ? x0 + wmax / 2 + ind : right && !left ? x1 - wmax / 2 - ind : (x0 + x1) / 2; // отступ от края — около двух кабинетов
        const xs = [];
        for (let i = 0; i <= 2 * st.cabCols; i++) xs.push(i * cw / 2);
        xs.sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
        let done = null;
        for (const cx of xs) {
          const t2 = taken.slice(), got = [];
          for (const k of ids) {
            const rows = [...sets[k]].map((q) => st.cabRows - 1 - +q.split(",")[1]), my = (Math.min(...rows) + Math.max(...rows) + 1) / 2 * ch, w = ms[k].w, h = ms[k].h;
            let one = null;
            for (const dy of [0, -0.5, 0.5, -1, 1]) {
              const cy = my + dy * ch, bx = boxOf(cx, cy, w, h, g);
              if (!inside(sets[k], cx - w / 2 - pad, cy - h / 2 - pad, cx + w / 2 + pad, cy + h / 2 + pad) || t2.some((q) => hit(q, bx))) continue;
              one = { k, cx, cy, box: bx };
              break;
            }
            if (!one) break;
            t2.push(one.box);
            got.push(one);
          }
          if (got.length === ids.length) { done = got; got.forEach((o) => taken.push(o.box)); break; }
        }
        if (!done) return null;
        done.forEach((o) => { out[o.k] = o; });
      }
      return out;
    };
    // ряд частей (по ширине) или столбик (по высоте) — по тому, как они разложены
    const spans = sets.map((set) => { const q = [...set].map((x) => x.split(",").map(Number)); return [Math.min(...q.map((v) => v[0])), Math.max(...q.map((v) => v[0])), Math.min(...q.map((v) => v[1])), Math.max(...q.map((v) => v[1]))]; });
    const stacked = spans.every((a, i) => spans.every((b, j) => i === j || a[3] < b[2] || b[3] < a[2])); // части не делят ряды кабинетов
    for (; size >= 20; size -= 10) {
      const al = stacked ? alignedCol(size) || aligned(size) : aligned(size) || alignedCol(size);
      if (al) {
        al.forEach((b, k) => { L[k].size = size; L[k].rotation = 0; L[k].x = Math.round(b.cx - W / 2); L[k].y = Math.round(H / 2 - b.cy); });
        return;
      }
      const taken = busy.slice(), out = [];
      let ok = true;
      for (let k = 0; k < L.length && ok; k++) {
        let rot = plan[k].rot, b = fit(k, size, rot, taken);
        if (!b) { rot = !rot; b = fit(k, size, rot, taken); }
        if (!b) { ok = false; break; }
        taken.push(b.box);
        out.push({ b, rot });
      }
      if (!ok) continue;
      out.forEach((o, k) => { L[k].size = size; L[k].rotation = o.rot ? 90 : 0; L[k].x = Math.round(o.b.cx - W / 2); L[k].y = Math.round(H / 2 - o.b.cy); });
      return;
    }
  }
  // общее поле: надписи масок внутри — в 2,5 раза меньше и вниз; надпись поля — крупно, без наложений
  function fieldTitles(f) {
    // 4.6.2: подпись экрана в поле — от заголовка поля (≈ в 2,5 раза меньше), но в ширину своего экрана и не больше прежней
    const rs0 = fieldRects(f), bb = fieldBBox(rs0);
    const fsi = f.title && f.title.size | 0, fsz = !bb ? 0 : fsi ? pfloat(INSC[fsi]) : autoSize(bb.w, bb.h, f.name || "Общее поле");
    for (const r of rs0) {
      const st = r.st, [W, H] = dims(st);
      if (st.titleOffsetX || st.titleOffsetY) continue; // надпись уже стоит в своём месте (чёрная зона) — не трогаем
      const si = st.inscriptionIndex | 0, base = si ? pfloat(INSC[si]) : autoSize(W, H, st.name);
      const top = Math.max(2, Math.min(INSC.length - 1, Math.round(base / 10) + 1));
      let idx = Math.min(top, Math.max(2, Math.round((fsz ? fsz * 0.4 : base / 2.5) / 10) + 1));
      const lo = Math.max(2, Math.min(idx, Math.round(Math.min(base * 0.5, fsz * 0.25 || base) / 10) + 1));
      st.inscriptionIndex = idx;
      while (idx > lo && withSty(st.tSty, () => blockSize(titleLines(st, 1), TITLE_GAP)).w > W * 0.86) st.inscriptionIndex = --idx;
      const b = withSty(st.tSty, () => blockSize(titleLines(st, 1), TITLE_GAP)), margin = Math.max(b.h * 0.35, Math.min(W, H) * 0.04);
      st.titleOffsetY = -Math.round(H / 2 - margin - b.h / 2);
    }
    placeFieldTitle(f);
  }
  // 4.6.1: место для надписи поля без наложения на надписи масок (размеры — те же измерители, что рисуют)
  function placeFieldTitle(f) {
    const rs = fieldRects(f), b = fieldBBox(rs);
    if (!b || !f.title || f.title.on === false) return;
    const tb = blockSize(fieldTitleLines(f, rs, b, 1), TITLE_GAP), pad = 0.35;
    const boxes = rs.map((r) => {
      const st = r.st, mb = withSty(st.tSty, () => blockSize(titleLines(st, 1), TITLE_GAP));
      const cx = r.x - b.x + r.w0 / 2 + (st.titleOffsetX || 0), cy = r.y - b.y + r.h0 / 2 - (st.titleOffsetY || 0);
      return { x0: cx - mb.w / 2, x1: cx + mb.w / 2, y0: cy - mb.h / 2, y1: cy + mb.h / 2 };
    });
    const over = (cx, cy) => {
      const w = tb.w * (1 + pad), h = tb.h * (1 + pad), a = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
      if (a.x0 < 0 || a.y0 < 0 || a.x1 > b.w || a.y1 > b.h) return Infinity; // не за краем поля
      return boxes.reduce((sum, q) => sum + Math.max(0, Math.min(a.x1, q.x1) - Math.max(a.x0, q.x0)) * Math.max(0, Math.min(a.y1, q.y1) - Math.max(a.y0, q.y0)), 0);
    };
    let best = null;
    for (const fy of [0.5, 0.25, 0.75, 0.15, 0.85]) for (const fx of [0.5, 0.25, 0.75, 0.15, 0.85]) {
      const cx = b.w * fx, cy = b.h * fy, o = over(cx, cy), d = Math.abs(fx - 0.5) + Math.abs(fy - 0.5);
      if (!best || o < best.o - 1e-6 || (Math.abs(o - best.o) < 1e-6 && d < best.d)) best = { o, d, cx, cy };
    }
    if (best && isFinite(best.o)) { f.title.x = Math.round(best.cx - b.w / 2); f.title.y = Math.round(best.cy - b.h / 2); }
  }
  // 4.6.3: экраны из описания (как в build) — без загрузки в проект; нужны и build, и превью «Брифа»
  function specScreens(list) {
      const num = (v, d, lo, hi) => {
        const n = Math.round(+v);
        return isFinite(n) && n >= lo ? Math.min(hi, n) : d;
      };
      return list.slice(0, 64).map((s, i) => {
        // 4.2: проекция и ТВ-панели — те же маски, что в разделах «Проекция» и «ТВ-панели»
        if (s.kind === "proj" || s.kind === "tv") {
          const st = defaultScreen(String(s.name || (s.kind === "proj" ? "projection " : "tv ") + (i + 1)).slice(0, 80));
          st.kind = s.kind;
          if (s.kind === "proj") {
            const P = Object.assign(defProj(), { used: true });
            P.pw = num(s.pw, P.pw, 16, 16384);
            P.ph = num(s.ph, P.ph, 16, 16384);
            P.nx = num(s.nx, 1, 1, 64);
            P.ny = num(s.ny, 1, 1, 64);
            if (s.overlap != null && isFinite(+s.overlap)) P.ox = P.oy = Math.max(0, Math.min(50, +s.overlap));
            P.rot = +s.rot === 90 || +s.rot === -90 ? +s.rot : 0;
            if (+s.wm > 0 && +s.hm > 0) Object.assign(P, { cw: +s.wm, ch: +s.hm });
            else if (+s.wm > 0) P.wm = +s.wm;
            st.proj = P;
          } else {
            const T = defTV();
            T.pw = num(s.pw, T.pw, 16, 16384);
            T.ph = num(s.ph, T.ph, 16, 16384);
            T.nx = num(s.nx, 1, 1, 64);
            T.ny = num(s.ny, 1, 1, 64);
            T.rot = +s.rot ? 90 : 0;
            if (+s.diag > 0) T.diag = Math.min(300, +s.diag);
            st.tv = T;
          }
          return st;
        }
        const t = typeOf(s.cabinet), st = defaultScreen(String(s.name || "screen " + (i + 1)).slice(0, 80));
        st.cabinetTypeName = t[0];
        st.cabWpx = t[1];
        st.cabHpx = t[2];
        st.pixelColor = fromRGB(t[5]);
        st.cabCols = Math.max(1, Math.min(500, Math.round(+s.cols) || 1));
        st.cabRows = Math.max(1, Math.min(500, Math.round(+s.rows) || 1));
        // 4.3: маска из нескольких экранов или фигурный экран — разметку готовит вызывающий,
        // поля те же, что в файле проекта (их проверяет normalizeScreen при загрузке)
        for (const k of ["blackCabinets", "cabinetColors", "extraLabels", "borders", "autoContour", "titleOffsetX", "titleOffsetY", "inscriptionIndex", "line1Enabled", "line2Enabled", "line3Enabled"]) if (s[k] != null) st[k] = s[k];
        // labelAreas — клетки частей для подписей: раскладка подписей после загрузки (placeLabels)
        return st;
      });
  }
  window.LEDMASK_API = {
    version: typeof APP_VERSION !== "undefined" ? APP_VERSION : "",
    // каталог: имя, кабинет в пикселях и миллиметрах
    catalog: () => TYPES.map((t) => ({ name: t[0], wpx: t[1], hpx: t[2], wmm: t[3], hmm: t[4] })),
    defaultType: () => DEFAULT_TYPE,
    // spec: { name, server: Resolume|D3|MP4, fps: 25|30, screens: [{ name, cabinet, cols, rows } | { kind: "proj", pw, ph, nx, ny, overlap, rot, wm, hm } | { kind: "tv", pw, ph, nx, ny, rot, diag }], overview: { jpeg, w, h, caption, marks: [{ n, x, y }] }, guides: { circle, diag }, maskPer, fields: [{ name, dir: "row" | "column", masks: [номера] }] }, у маски: cut: { parts (0 — авто), dir: "h" | "v" }
    build(spec) {
      const sp = spec || {}, list = Array.isArray(sp.screens) && sp.screens.length ? sp.screens : [{}];
      const screens = specScreens(list);
      // 4.5: нарезка и общее поле — только когда их просят (cut у маски, field у проекта)
      const cuts = [];
      screens.forEach((st, i) => {
        if (!st.uid) st.uid = newUid();
        const q = list[i] && list[i].cut;
        if (!q || st.kind && st.kind !== "led") return;
        const dir = q.dir === "v" || q.dir === "h" ? q.dir : st.cabRows > st.cabCols ? "v" : "h", L = dir === "v" ? st.cabRows : st.cabCols;
        if (L < 2) return;
        const c = freshCut(cuts.length, st.uid);
        c.dir = dir;
        c.sizes = cutAutoSizes(+q.parts >= 2 ? Math.min(64, Math.round(+q.parts)) : cutBestParts(st, dir), L);
        cuts.push(c);
      });
      // общие поля: fields: [{ name, dir: "row" | "column", masks: [номера масок] }] (или field: "row" | "column" — все маски)
      const want = Array.isArray(sp.fields) ? sp.fields : sp.field === "row" || sp.field === "column" || sp.field === true ? [{ dir: sp.field, masks: screens.map((_, i) => i) }] : [];
      const fields = want.map((f, k) => {
        let pos = 0;
        const idx = (Array.isArray(f.masks) ? f.masks : []).map(Number).filter((i, j, a) => i >= 0 && i < screens.length && a.indexOf(i) === j);
        const items = idx.map((i) => {
          const st = screens[i], [w, h] = dims(st), it = { si: i, uid: st.uid, x: f.dir === "column" ? 0 : pos, y: f.dir === "column" ? pos : 0, rot: 0 };
          pos += f.dir === "column" ? h : w;
          return it;
        });
        return { name: String(f.name || (k ? "Общее поле " + (k + 1) : "Общее поле")).slice(0, 60), items };
      }).filter((f) => f.items.length);
      // 4.3: общий план — картинка площадки с номерами экранов (как «Общий план» в разделе ТЗ)
      const ov = sp.overview && typeof sp.overview.jpeg === "string" && sp.overview.jpeg.startsWith("data:image/") ? [{ jpeg: sp.overview.jpeg, w: sp.overview.w, h: sp.overview.h, caption: sp.overview.caption || "Общий план", marks: Array.isArray(sp.overview.marks) ? sp.overview.marks : [], markR: sp.overview.markR }] : [];
      // 4.3: направляющие (диагонали, круг) — как задаёт вызывающий; по умолчанию как в программе
      const guides = sp.guides && typeof sp.guides === "object" ? { circle: sp.guides.circle !== false, diag: sp.guides.diag !== false } : undefined;
      loadData({ projectName: String(sp.name || "Проект").slice(0, 80), mode: "led", screens, overviewImages: ov, guides, cuts, fields: fields.length ? fields : undefined });
      // 4.6.1: надпись общего поля — туда, где она не ложится на надписи масок поля
      // 4.6.4: надписи масок в поле уменьшает и опускает сама программа при рисовании поля (fieldMember)
      project.screens.forEach((st, i) => {
        // маска из нескольких экранов: длинное имя («screen 2-3-4-…») под разрешением не пишем — части подписаны сами
        if (list[i] && Array.isArray(list[i].labelAreas) && list[i].labelAreas.length > 1 && String(st.name).length > 12) st.line2Enabled = false;
        fitMainInBlack(st);
        // части стоят рядом и надпись по центру — приподнять её (~12% высоты), ряд подписей ниже
        const la = list[i] && list[i].labelAreas;
        if (Array.isArray(la) && la.length > 1 && !st.titleOffsetX && !st.titleOffsetY) {
          const ys = la.map((a) => { const r = a.map((q) => +String(q).split(",")[1]); return [Math.min(...r), Math.max(...r)]; });
          const sideBySide = ys.some((a, x) => ys.some((b, y) => x !== y && a[0] <= b[1] && b[0] <= a[1]));
          if (sideBySide) st.titleOffsetY = Math.round(dims(st)[1] * 0.12);
        }
        placeLabels(st, la);
      });
      const tpl = TPLS.indexOf(sp.server) >= 0 ? sp.server : "Resolume"; // сервер не указан — Resolume
      project.tz.tpl = tpl;
      ui.tzTpl = ui.tzFlatTpl = tpl;
      if (sp.fps === 30 || sp.fps === 25) project.tz.fpsSet = sp.fps;
      if (+sp.maskPer >= 1 && +sp.maskPer <= 10) project.tz.maskPer = Math.round(+sp.maskPer); // масок на слайде ТЗ
      syncUI();
      changed({ forcePhys: true });
      return { screens: project.screens.map((st) => ({ name: st.name, kind: st.kind || "led", w: dims(st)[0], h: dims(st)[1] })), server: tpl };
    },
    // архив ТЗ: { name, data: Uint8Array } — как кнопка «Сохранить ТЗ», но без вопросов
    async tz(label) {
      const tpl = TPLS.indexOf(label) >= 0 ? label : project.tz.tpl || "Resolume";
      await ui.ovReady; // картинка общего плана загружается не сразу
      return capture(() => exportTZ(tpl, true, true));
    },
    // 4.6.3: превью масок по описанию — открытый проект не трогается
    previewSpec(spec, maxW, maxH) {
      const sp = spec || {}, list = Array.isArray(sp.screens) ? sp.screens : [], mw = Math.max(64, +maxW || 900), mh = Math.max(64, +maxH || 400);
      const g = sp.guides && typeof sp.guides === "object" ? { circle: !!sp.guides.circle, diag: !!sp.guides.diag } : { circle: false, diag: false };
      return specScreens(list).map((st) => {
        const [W, H] = dims(st), k = Math.min(1, mw / W, mh / H), cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(W * k));
        cv.height = Math.max(1, Math.round(H * k));
        try { drawMask(cv.getContext("2d"), st, k, g); } catch (e) { /* не нарисовалось — пустая картинка */ }
        return { name: st.name, w: W, h: H, url: cv.toDataURL("image/png") };
      });
    },
    // 4.6.5: «Генератор масок» — живая генерация маски i: всё готовится один раз, дальше paint(ctx, кадр) — 1:1, без записи ролика
    gens: () => TV_GENS.map((g) => ({ id: g[0], name: g[1] })),
    async live(i, q) {
      const st = project.screens[i];
      if (!st) throw new Error("нет маски " + (i + 1));
      q = q || {};
      const [w, h] = dims(st), gen = TV_GENS.some((g) => g[0] === q.gen) ? q.gen : "pacman";
      const fps = [25, 30, 50, 60].indexOf(+q.fps) >= 0 ? +q.fps : 50, N = Math.max(fps * 2, Math.round(fps * (+q.dur > 0 ? +q.dur : 10)));
      const r = await renderPNG(st), bg = await tvBitmap(r.png);
      let logo = null;
      if (tvNeedLogo(gen)) {
        try { logo = gen === "logocabtz" ? await tvAppLogoImg() : await tvLogoImg("i"); } catch (e) { logo = null; }
      }
      const o = { bg, gen, fps, name: st.name, text: typeof q.text === "string" && q.text.trim() ? q.text : TV_TICKER_TEXT, geoFree: q.geo !== "cab", opt: tvOpt({ opts: { [gen]: q.opt || {} } }, gen), logo, cabs: tvCabs(st) };
      const L = await tvCapLayer(r.png, { kind: "mask", st }), cap = L ? L.cap : null;
      if (L && L.clean) o.bg = L.clean;
      if (L && L.box) o.capBox = L.box;
      const noMask = q.mask === false;
      if (noMask) o.bg = null;
      return { w, h, N, fps, gen, paint(c, k) { tvPaint(c, w, h, ((k % N) + N) % N, N, o); if (cap && !noMask) c.drawImage(cap, 0, 0, w, h); } };
    },
    // 4.4: превью масок — те же картинки, что уйдут в ТЗ (drawMask), уменьшенные: [{ name, w, h, url }]
    preview(maxW, maxH) {
      const mw = Math.max(64, +maxW || 900), mh = Math.max(64, +maxH || 400);
      return project.screens.map((st) => {
        const [W, H] = dims(st), k = Math.min(1, mw / W, mh / H), cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(W * k));
        cv.height = Math.max(1, Math.round(H * k));
        drawMask(cv.getContext("2d"), st, k, guidesOf(st));
        return { name: st.name, w: W, h: H, url: cv.toDataURL("image/png") };
      });
    },
    // 4.5: превью общих полей и нарезок — как они уйдут в ТЗ: { fields: [{ name, w, h, url, uids }], cuts: [{ name, w, h, url, uid }] }
    previewExtra(maxW, maxH) {
      const mw = Math.max(64, +maxW || 900), mh = Math.max(64, +maxH || 400), out = { fields: [], cuts: [] };
      for (const f of project.fields || []) {
        const b = fieldBBox(fieldRects(f));
        if (!b) continue;
        const k = Math.min(1, mw / b.w, mh / b.h), cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(b.w * k));
        cv.height = Math.max(1, Math.round(b.h * k));
        paintField(cv.getContext("2d"), f, k);
        out.fields.push({ name: f.name, w: b.w, h: b.h, url: cv.toDataURL("image/png"), si: f.items.map((it) => project.screens.findIndex((x) => x.uid === it.uid)) });
      }
      for (const c of project.cuts || []) {
        const G = cutGeom(c);
        if (!G) continue;
        const k = Math.min(1, mw / G.W, mh / G.H), cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(G.W * k));
        cv.height = Math.max(1, Math.round(G.H * k));
        paintCut(cv.getContext("2d"), c, k);
        out.cuts.push({ name: c.name, w: G.W, h: G.H, parts: G.parts.length, url: cv.toDataURL("image/png"), si: project.screens.findIndex((x) => x.uid === c.uid) });
      }
      return out;
    },
    // файл проекта .ledmask
    async project() {
      await ui.ovReady;
      const f = projectFile();
      return { name: f.name, data: typeof f.data === "string" ? new TextEncoder().encode(f.data) : f.data };
    }
  };
  // вызовы через сообщения — работает и там, где у вложенной страницы нет прямого доступа к функциям:
  // { ledmask: "call", id, fn: "catalog" | "build" | "tz" | "project", args: [] } → { ledmask: "ret", id, ok, value | error }
  window.addEventListener("message", async (e) => {
    const m = e.data;
    if (!m || m.ledmask !== "call") return;
    const A = window.LEDMASK_API, reply = (o) => {
      const tr = o.value && o.value.data && o.value.data.buffer instanceof ArrayBuffer ? [o.value.data.buffer] : [];
      try {
        e.source.postMessage(Object.assign({ ledmask: "ret", id: m.id }, o), "*", tr);
      } catch (x) {
        e.source.postMessage(Object.assign({ ledmask: "ret", id: m.id }, o), "*");
      }
    };
    try {
      const fn = A[m.fn];
      if (typeof fn !== "function") throw new Error("нет функции " + m.fn);
      reply({ ok: true, value: await fn.apply(A, m.args || []) });
    } catch (err) {
      reply({ ok: false, error: String(err && err.message || err) });
    }
  });
  // родительская страница узнаёт, что программа готова
  try {
    if (window.parent && window.parent !== window) window.parent.postMessage({ ledmask: "ready", version: window.LEDMASK_API.version }, "*");
  } catch (e) {}
})();
