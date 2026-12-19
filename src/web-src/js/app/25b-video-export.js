// ===== 4.6.27: «Экспорт видео» — генерации отдельными роликами, без ТЗ =====
// Окно: для каждой маски ТЗ — какие генерации сделать (все или выборочно). Разрешение, кодек, длительность и кадры/с —
// как у тестовых видео ТЗ (кодек — по выбранному шаблону: Resolume → DXV3, D3 → HAP, MP4 → H.264).
// Имена — как у масок в ТЗ, плюс генерация: «3072x1728-screen 1_pacman.mov». Выбор хранится в проекте (project.tz.vex).
function vexState() {
  const t = project.tz || (project.tz = {});
  const v = t.vex && typeof t.vex === "object" && !Array.isArray(t.vex) ? t.vex : (t.vex = {});
  if (!v.sel || typeof v.sel !== "object" || Array.isArray(v.sel)) v.sel = {};
  const ok = new Set(TV_GENS.map((g) => g[0]));
  for (const k of Object.keys(v.sel)) {
    const a = Array.isArray(v.sel[k]) ? v.sel[k].filter((g, i, A) => ok.has(g) && A.indexOf(g) === i) : [];
    v.sel[k] = a;
  }
  return v;
}
// маски для видео — те же, что в ТЗ (без «исходника» нарезки и волюметрика)
function vexItems() {
  return tzItems().filter((it) => ["mask", "field", "cut", "out"].indexOf(it.kind) >= 0);
}
function vexGens(key) {
  const v = vexState();
  if (Array.isArray(v.sel[key])) return v.sel[key];
  // ещё не выбирали — генерация этой маски из тестовых видео ТЗ
  const p = typeof tvPer === "function" ? tvPer(key) : null;
  return [p && p.gen ? p.gen : tvCfg().gen];
}
function vexSet(key, list) {
  vexState().sel[key] = list.slice();
  if (typeof scheduleAutosave === "function") scheduleAutosave();
}
function vexCount() {
  return vexItems().reduce((n, it) => n + vexGens(it.key).length, 0);
}
function vexRender() {
  const box = $("vexList"), items = vexItems(), cfg = tvCfg(), label = ui.tzTpl, cd = tvCodecFor(label, cfg);
  $("vexInfo").textContent = cd ? "Шаблон «" + label + "» · кодек " + cd.name + " · разрешение каждой маски — как в ТЗ" : "Для шаблона «" + label + "» видео не делаются — выберите Resolume, D3 или MP4";
  document.querySelectorAll("#vexDur button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.v === cfg.dur)));
  const set = tzFpsSet(), fps = [set, set * 2];
  $("vexFps").innerHTML = "";
  for (const f of fps) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = f;
    b.setAttribute("aria-pressed", String(cfg.fps === f));
    b.onclick = () => {
      tvCfg().fps = f;
      changed(false);
      vexRender();
    };
    $("vexFps").append(b);
  }
  // общая строка: генерация отмечена у всех масок — «нажата», у части — полупрозрачная
  const all = $("vexAll");
  all.innerHTML = "";
  for (const [g, nm] of TV_GENS) {
    const n = items.filter((it) => vexGens(it.key).indexOf(g) >= 0).length, b = document.createElement("button");
    b.type = "button";
    b.className = "vex-chip" + (n && n < items.length ? " part" : "");
    b.textContent = nm;
    b.setAttribute("aria-pressed", String(!!items.length && n === items.length));
    b.onclick = () => {
      const on = n !== items.length;
      for (const it of items) {
        const a = vexGens(it.key).filter((x) => x !== g);
        if (on) a.push(g);
        vexSet(it.key, TV_GENS.map((q) => q[0]).filter((q) => a.indexOf(q) >= 0));
      }
      vexRender();
    };
    all.append(b);
  }
  box.innerHTML = "";
  if (!items.length) box.innerHTML = '<p class="hint">В ТЗ ничего не отмечено — отметьте маски в списке «Что войдёт в ТЗ».</p>';
  for (const it of items) {
    const row = document.createElement("div"), head = document.createElement("div"), chips = document.createElement("div"), sel = vexGens(it.key);
    row.className = "vex-row";
    head.className = "vex-head";
    const nm = document.createElement("b");
    nm.textContent = it.name || "screen";
    const rs = document.createElement("span");
    rs.className = "vex-res";
    rs.textContent = it.w + "×" + it.h + " · " + sel.length + " из " + TV_GENS.length;
    const ball = document.createElement("button"), bnone = document.createElement("button");
    ball.type = bnone.type = "button";
    ball.className = bnone.className = "b vex-mini";
    ball.textContent = "Все";
    bnone.textContent = "Нет";
    ball.onclick = () => {
      vexSet(it.key, TV_GENS.map((q) => q[0]));
      vexRender();
    };
    bnone.onclick = () => {
      vexSet(it.key, []);
      vexRender();
    };
    head.append(nm, rs, ball, bnone);
    chips.className = "vex-chips";
    for (const [g, gn] of TV_GENS) {
      const lb = document.createElement("label"), cb = document.createElement("input");
      lb.className = "chk vex-g";
      cb.type = "checkbox";
      cb.checked = sel.indexOf(g) >= 0;
      cb.onchange = () => {
        const a = vexGens(it.key).filter((x) => x !== g);
        if (cb.checked) a.push(g);
        vexSet(it.key, TV_GENS.map((q) => q[0]).filter((q) => a.indexOf(q) >= 0));
        vexRender();
      };
      lb.append(cb, " " + gn);
      chips.append(lb);
    }
    row.append(head, chips);
    box.append(row);
  }
  const n = vexCount(), fr = cfg.dur * cfg.fps;
  $("vexSum").textContent = n ? "Будет роликов: " + n + " · по " + cfg.dur + " с, " + cfg.fps + " кадров/с (" + fr + " кадров каждый)" : "Ничего не выбрано";
  $("vexGo").disabled = !n || !cd;
}
function vexOpen() {
  vexRender();
  $("vexModal").hidden = false;
  document.body.style.overflow = "hidden";
  $("vexClose").focus({ preventScroll: true });
}
function vexClose() {
  $("vexModal").hidden = true;
  document.body.style.overflow = "";
}
async function vexRenderItem(it) {
  return it.kind === "out" ? await renderOutPNG(it.m, it.scr) : it.kind === "cut" ? await renderCutPNG(it.c) : it.kind === "field" ? await renderFieldPNG(it.f) : await renderPNG(it.st);
}
const vexBase = (it) => it.kind === "out" ? outFileName(it.m, it.scr).replace(/\.png$/, "") : it.kind === "cut" ? cutFileBase(it.c) : it.kind === "field" ? fieldFileBase(it.f) : maskFileBase(it.st);
async function vexExport() {
  const label = ui.tzTpl, cfg = tvCfg(), cd = tvCodecFor(label, cfg);
  if (!cd) return status("Для этого шаблона видео не делаются", true);
  const items = vexItems().filter((it) => vexGens(it.key).length), total = vexCount();
  if (!total) return status("Не выбрано ни одной генерации", true);
  vexClose();
  try {
    await SANS_READY;
    if (typeof UF_READY !== "undefined") await UF_READY;
  } catch (e) {
  }
  // язык надписей на масках — как у ТЗ
  const EN = tzLang() === "en", base0 = safeName(project.name, EN ? "Project" : "Проект") + "_video" + verSfx(), folder = base0 + "/", uniq = uniqueNamer();
  if (EN) tzEnBegin();
  else TZ_RU = true;
  tvRenderBusy++;
  const files = [], errs = [];
  let done = 0, bytes = 0;
  try {
    for (const it of items) {
      busy("Маска «" + (it.name || "screen") + "» " + it.w + "×" + it.h + "…");
      await tick();
      const r = await vexRenderItem(it), base = uniq(vexBase(it));
      const geo = it.kind === "cut" ? { kind: "cut", c: it.c } : it.kind === "out" ? { kind: "out", m: it.m, scr: it.scr } : it.kind === "field" ? { kind: "field", f: it.f } : { kind: "mask", st: it.st };
      for (const g of vexGens(it.key)) {
        const gn = (TV_GENS.find((q) => q[0] === g) || [g, g])[1];
        try {
          const v = await tvMakeOne(r.png, r.w || it.w, r.h || it.h, base, label, (k, N) => busy("Видео " + (done + 1) + " из " + total + " — «" + gn + "», " + (it.name || "screen") + ": кадр " + k + " из " + N + "…"), tvGeoCabs(geo), geo, g);
          if (!v.data || !v.data.length) throw new Error("кодировщик вернул пустой файл");
          bytes += v.data.length;
          if (bytes > 3.6e9) throw new Error("видео выходят больше 3,6 ГБ — архив не соберётся; выберите меньше генераций или уменьшите длительность");
          files.push({ name: folder + base + "_" + g + "." + v.ext, data: v.data });
        } catch (e) {
          errs.push(base + " · " + gn + ": " + (e && e.message || e));
          if (/3,6 ГБ/.test(String(e && e.message))) throw e;
        }
        done++;
      }
    }
  } catch (e) {
    errs.push(String(e && e.message || e));
  } finally {
    tvRenderBusy = Math.max(0, tvRenderBusy - 1);
    if (EN) tzEnEnd();
    else TZ_RU = false;
  }
  if (errs.length) files.push({ name: folder + "ERRORS.txt", data: new TextEncoder().encode("Video export errors / Ошибки экспорта видео (" + APP_VERSION + ")\n\n" + errs.join("\n") + "\n") });
  if (!files.some((f) => !/ERRORS\.txt$/.test(f.name))) {
    busy("");
    return status("Видео не получились: " + errs[0], true);
  }
  busy("Упаковка ZIP…");
  await tick();
  try {
    const z = await zip(files);
    busy("");
    const ok = await save(base0 + ".zip", z);
    if (ok !== false) status("Видео: " + (files.length - (errs.length ? 1 : 0)) + " из " + total + (errs.length ? " (ошибки — в ERRORS.txt)" : "") + ", " + (bytes / 1048576).toFixed(0) + " МБ", true);
  } catch (e) {
    busy("");
    status("Ошибка: " + e.message, true);
  }
  if (typeof tvPrevKick === "function") tvPrevKick();
}
$("tVidExp").onclick = vexOpen;
$("vexClose").onclick = vexClose;
$("vexGo").onclick = vexExport;
$("vexModal").addEventListener("click", (e) => {
  if (e.target === $("vexModal")) vexClose();
});
document.querySelectorAll("#vexDur button").forEach((b) => b.onclick = () => {
  tvCfg().dur = +b.dataset.v;
  changed(false);
  if (typeof refreshTZPanel === "function") refreshTZPanel();
  vexRender();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("vexModal").hidden) {
    e.stopImmediatePropagation();
    vexClose();
  }
}, true);
