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
  // 4.6.1: место для надписи поля без наложения на надписи масок (размеры — те же измерители, что рисуют)
  function placeFieldTitle(f) {
    const rs = fieldRects(f), b = fieldBBox(rs);
    if (!b || !f.title || f.title.on === false) return;
    const tb = blockSize(fieldTitleLines(f, rs, b, 1), TITLE_GAP), pad = 0.08;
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
  window.LEDMASK_API = {
    version: typeof APP_VERSION !== "undefined" ? APP_VERSION : "",
    // каталог: имя, кабинет в пикселях и миллиметрах
    catalog: () => TYPES.map((t) => ({ name: t[0], wpx: t[1], hpx: t[2], wmm: t[3], hmm: t[4] })),
    defaultType: () => DEFAULT_TYPE,
    // spec: { name, server: Resolume|D3|MP4, fps: 25|30, screens: [{ name, cabinet, cols, rows } | { kind: "proj", pw, ph, nx, ny, overlap, rot, wm, hm } | { kind: "tv", pw, ph, nx, ny, rot, diag }], overview: { jpeg, w, h, caption, marks: [{ n, x, y }] }, guides: { circle, diag }, maskPer, fields: [{ name, dir: "row" | "column", masks: [номера] }] }, у маски: cut: { parts (0 — авто), dir: "h" | "v" }
    build(spec) {
      const sp = spec || {}, list = Array.isArray(sp.screens) && sp.screens.length ? sp.screens : [{}];
      const num = (v, d, lo, hi) => {
        const n = Math.round(+v);
        return isFinite(n) && n >= lo ? Math.min(hi, n) : d;
      };
      const screens = list.slice(0, 64).map((s, i) => {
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
        for (const k of ["blackCabinets", "cabinetColors", "extraLabels", "borders", "autoContour", "titleOffsetX", "titleOffsetY", "inscriptionIndex"]) if (s[k] != null) st[k] = s[k];
        return st;
      });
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
      for (const f of project.fields || []) placeFieldTitle(f);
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
