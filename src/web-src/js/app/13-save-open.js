// ---- 2.0.74: Сохранить / Сохранить как / Открыть, учёт несохранённых изменений ----
// В Chrome/Edge (веб) — File System Access: «Сохранить» пишет в тот же файл без вопросов.
// В программах для Windows/Mac/Android и в других браузерах «Сохранить» без известного файла = «Сохранить как».
let projHandle = null;
const SAVED_KEY = "ledmask.savedHash";
const FSA = !DESKTOP && !window.AndroidBridge && typeof window.showSaveFilePicker === "function" && typeof window.showOpenFilePicker === "function";
const FSA_TYPES = [{ description: "Проект LED Mask", accept: { "application/octet-stream": [".ledmask", ".json"] } }];
function projHash() {
  const t = histSnap() + JSON.stringify(ui.images.map((im) => [im.id, im.caption, im.marks, im.markR]));
  let h = 0;
  for (let i = 0; i < t.length; i++) h = h * 31 + t.charCodeAt(i) | 0;
  return t.length + ":" + h;
}
function savedHash() {
  try {
    return localStorage.getItem(SAVED_KEY);
  } catch (e) {
    return null;
  }
}
function markSaved() {
  try {
    localStorage.setItem(SAVED_KEY, projHash());
  } catch (e) {
  }
  updateProjState();
}
const isDirty = () => savedHash() !== projHash();
function updateProjState() {
  const el = $("projState");
  if (el) setTxt(el, isDirty() ? "● Есть несохранённые изменения" : projHandle ? "Сохранено в файл: " + projHandle.name : "");
}
function askUnsaved() {
  return new Promise((res) => {
    $("modalTitle").textContent = "Сохранить изменения в «".concat(project.name || "Проект", "»?");
    $("modalText").textContent = "Если не сохранить, несохранённые изменения будут потеряны.";
    $("modalText").hidden = false;
    $("modalInput").hidden = true;
    $("modalOk").textContent = "Сохранить";
    // 2.0.180: подписи задаются явно — окно версии ТЗ (askBump) меняет эту же кнопку на «Оставить имя»
    $("modalAlt").textContent = "Не сохранять";
    $("modalCancel").textContent = "Отмена";
    $("modalAlt").hidden = false;
    $("modal").hidden = false;
    const done = (v) => {
      $("modal").hidden = true;
      $("modalAlt").hidden = true;
      $("modalOk").onclick = $("modalCancel").onclick = $("modalAlt").onclick = null;
      res(v);
    };
    $("modalOk").onclick = () => done("save");
    $("modalAlt").onclick = () => done("discard");
    $("modalCancel").onclick = () => done(null);
  });
}
async function guardUnsaved() {
  if (!isDirty()) return true;
  const a = await askUnsaved();
  if (!a) return false;
  if (a === "save") return await projSave() !== false;
  return true;
}
async function writeHandle(h, data) {
  if (h.queryPermission && await h.queryPermission({ mode: "readwrite" }) !== "granted" && h.requestPermission && await h.requestPermission({ mode: "readwrite" }) !== "granted") return false;
  const w = await h.createWritable();
  await w.write(typeof data === "string" ? new Blob([data]) : data);
  await w.close();
  return true;
}
async function projSaveAs() {
  const f = projectFile();
  if (FSA) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: f.name, types: FSA_TYPES });
      if (!await writeHandle(h, f.data)) return false;
      projHandle = h;
      markSaved();
      recentAdd("сохранён: " + h.name);
      status("Сохранено: " + h.name, true);
      return true;
    } catch (e) {
      if (e && e.name === "AbortError") return false;
    }
  }
  const ok = await save(f.name, f.data);
  if (ok !== false) {
    markSaved();
    recentAdd("сохранён: " + f.name);
  }
  return ok;
}
async function projSave() {
  if (projHandle) {
    try {
      const f = projectFile();
      if (await writeHandle(projHandle, f.data)) {
        markSaved();
        recentAdd("сохранён: " + projHandle.name);
        status("Сохранено: " + projHandle.name, true);
        return true;
      }
    } catch (e) {
      status("Не удалось записать в тот же файл — выберите, куда сохранить", true);
    }
  }
  return projSaveAs();
}
$("btnSaveProj").onclick = () => projSave();
$("btnSaveAsProj").onclick = () => projSaveAs();
window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "s" || k === "ы") {
    e.preventDefault();
    if (e.shiftKey) projSaveAs();
    else projSave();
  } else if ((k === "o" || k === "щ") && !e.shiftKey) {
    e.preventDefault();
    $("btnOpenProj").click();
  }
});
window.addEventListener("beforeunload", (e) => {
  // в браузере предупреждаем при закрытии вкладки с несохранёнными изменениями
  // 2.0.199: перезагрузка кнопкой версии — проект уже сохранён в браузере, не спрашиваем
  if (window.__reloading || DESKTOP || window.AndroidBridge || !isDirty()) return;
  e.preventDefault();
  e.returnValue = "";
});
// 2.0.48: «Последние проекты» — сам проект запоминается в хранилище программы
// 3.0.66: до 50 штук; весь список — не больше ~3 млн знаков, чтобы оставить место автосохранению и своему шрифту
const RECENT_KEY = "ledmask.recent", RECENT_MAX = 200, RECENT_BUDGET = 3e6;
// 4.6.32: до 200 проектов. Сами проекты и превью — в IndexedDB («ledmask-recent», запись по id), в localStorage —
// только короткий список (название, версия, даты). Если IndexedDB не отвечает (старый WebKit на Mac 10.14) —
// как раньше: проект и превью прямо в списке, в пределах RECENT_BUDGET.
const RDB = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res) => {
    try {
      const r = indexedDB.open("ledmask-recent", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("p");
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch (e) {
      res(null);
    }
  }));
  const lim = (pr) => Promise.race([pr, new Promise((r) => setTimeout(() => r(null), 4e3))]);
  const run = (mode, fn) => lim(open()).then((db) => db ? lim(new Promise((res) => {
    try {
      const t = db.transaction("p", mode), q = fn(t.objectStore("p"));
      t.oncomplete = () => res(mode === "readwrite" ? true : q.result);
      t.onerror = t.onabort = () => res(null);
    } catch (e) {
      res(null);
    }
  })) : null);
  return { put: (k, v) => run("readwrite", (s) => s.put(v, k)), get: (k) => run("readonly", (s) => s.get(k)), keys: () => run("readonly", (s) => s.getAllKeys()), del: (k) => run("readwrite", (s) => s.delete(k)) };
})();
const recentNewId = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
// данные записи: из списка (старые записи и запасной режим) или из IndexedDB
async function recentBody(it) {
  if (!it) return null;
  if (it.data) return { data: it.data, thumb: it.thumb || "" };
  return it.id ? await RDB.get(it.id) : null;
}
// убрать из IndexedDB записи, которых больше нет в списке
async function recentGc(list) {
  const keep = new Set((list || recentGet()).map((it) => it.id).filter(Boolean)), keys = await RDB.keys();
  if (keys) for (const k of keys) if (!keep.has(k) && !String(k).startsWith("__")) await RDB.del(k); // «__…» — служебные (копия настроек)
}
// перенос старых записей (проект прямо в списке) в IndexedDB
setTimeout(async () => {
  try {
    const list = recentGet();
    let moved = false;
    for (const it of list) {
      if (!it.data) continue;
      const id = it.id || recentNewId();
      if (await RDB.put(id, { data: it.data, thumb: it.thumb || "" })) {
        it.id = id;
        it.ver = recentVer(it); // версия была только внутри проекта
        delete it.data;
        delete it.thumb;
        moved = true;
      } else return;
    }
    if (moved) recentPut(list);
    await recentGc(list);
  } catch (e) {
  }
}, 3e3);
function recentGet() {
  try {
    const a = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) {
    return [];
  }
}
function recentPut(list) {
  for (let tries = 0; tries < 200; tries++) {
    try {
      const js = JSON.stringify(list);
      if (js.length > RECENT_BUDGET && list.length > 1) throw new Error("budget");
      localStorage.setItem(RECENT_KEY, js);
      return true;
    } catch (e) {
      // места не хватает: сначала убираем картинки у старых записей, потом сами старые записи
      const heavy = [...list].reverse().find((it) => it.data && (it.data.refImages && Object.keys(it.data.refImages).length || it.data.overviewImages && it.data.overviewImages.length));
      if (heavy) heavy.data = { ...heavy.data, refImages: {}, overviewImages: [] };
      else if (list.length > 1) list.pop();
      else return false;
    }
  }
  return false;
}
function recentThumb() {
  try {
    const st = project.screens[0], [W, H] = dims(st), k = Math.min(192 / W, 108 / H);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(W * k));
    c.height = Math.max(1, Math.round(H * k));
    drawMask(c.getContext("2d"), st, k, guidesOf(st));
    return c.toDataURL("image/jpeg", 0.7);
  } catch (e) {
    return "";
  }
}
// 4.6.31: версия проекта (v1, v2…) — у старых записей берётся из сохранённых данных
const recentVer = (it) => String((it && (it.ver != null ? it.ver : it.data && it.data.projectVersion)) || "").trim();
function recentAdd(src) {
  try {
    // снимок проекта берётся сразу (дальше проект может смениться), запись — после ответа IndexedDB
    const name = project.name || "Проект", ver = String(project.ver || "").trim();
    // 4.7.6: наверх — только созданные и изменённые (сохранение, ТЗ, правки). Просто открытый проект,
    // который уже есть в списке, остаётся на своём месте — с прежними датой и подписью.
    const justOpen = /^открыт/.test(src) || src === "последнее состояние" && !isDirty();
    if (justOpen && recentGet().some((it) => it.name === name && recentVer(it) === ver)) return Promise.resolve();
    const st = project.screens[0], [W, H] = st ? dims(st) : [0, 0];
    const body = { data: projectData(true), thumb: recentThumb() }, at = Date.now();
    const meta = { name, ver, src, at, screens: project.screens.length, res: "".concat(W, "×").concat(H), ...project.author ? { author: project.author } : {}, ...project.editor ? { editor: project.editor } : {} };
    const id0 = (recentGet().find((it) => it.name === name && recentVer(it) === ver) || {}).id || recentNewId();
    if (typeof rsQueue === "function") rsQueue(meta, body.thumb); // 4.6.33: на GitHub — полный проект
    return RDB.put(id0, body).then((ok) => {
      const all = recentGet(), old = all.find((it) => it.name === name && recentVer(it) === ver), list = all.filter((it) => it !== old);
      const id = ok ? id0 : old && old.id || id0;
      list.unshift(ok ? { id, ...meta } : { id, ...meta, ...body });
      const cut = list.slice(0, RECENT_MAX);
      recentPut(cut);
      if (old && old.id && old.id !== id) RDB.del(old.id);
      if (ok) recentGc(cut);
    }).catch(() => {
    });
  } catch (e) {
  }
}
// 4.6.32: месяц словом — «22 декабря 2026, 13:55»
const RECENT_MON = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const RECENT_MON_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const recentWhen = (t) => {
  const d = new Date(t), p2 = (n) => String(n).padStart(2, "0"), en = typeof UI_EN !== "undefined" && UI_EN;
  return "".concat(d.getDate(), " ").concat((en ? RECENT_MON_EN : RECENT_MON)[d.getMonth()], " ").concat(d.getFullYear(), ", ").concat(p2(d.getHours()), ":").concat(p2(d.getMinutes()));
};
const screensWord = (n) => n % 10 === 1 && n % 100 !== 11 ? "экран" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "экрана" : "экранов";
function renderRecent() {
  const box = $("recentList"), list = recentGet();
  box.innerHTML = "";
  if (!list.length) {
    box.innerHTML = '<div class="recent-empty">Пока пусто. Откройте или сохраните проект — он появится здесь.</div>';
    return;
  }
  list.forEach((it, i) => {
    const row = document.createElement("div");
    row.className = "recent-item";
    const img = document.createElement("img");
    img.alt = "";
    if (it.thumb) img.src = it.thumb;
    else if (it.id) RDB.get(it.id).then((r) => {
      if (r && r.thumb) img.src = r.thumb;
    });
    const info = document.createElement("div");
    const b = document.createElement("b"), bn = document.createElement("span");
    bn.className = "recent-n";
    bn.textContent = it.name;
    b.appendChild(bn);
    const v = recentVer(it);
    if (v) {
      const vs = document.createElement("span");
      vs.className = "recent-ver no-i18n";
      vs.textContent = v;
      b.appendChild(vs);
    }
    const h1 = document.createElement("p");
    h1.className = "hint";
    h1.textContent = "".concat(it.screens || 1, " ").concat(screensWord(it.screens || 1), " · ").concat(it.res || "");
    const h2 = document.createElement("p");
    h2.className = "hint";
    h2.textContent = "".concat(recentWhen(it.at), " · ").concat(it.src || "").concat(it.cloud ? it.by ? " · ☁ с ПК «" + it.by + "»" : " · ☁ с другого ПК" : "");
    info.append(b, h1, h2);
    // 4.7.3: автор и кто изменял последним (имена ПК из синхронизации)
    if (it.author || it.editor) {
      const h3 = document.createElement("p"), a = it.author || "", e = it.editor || "";
      h3.className = "hint recent-who no-i18n";
      h3.textContent = a && e && a !== e ? i18nL("Автор: ") + a + " · " + i18nL("изменил: ") + e : a ? i18nL("Автор: ") + a : i18nL("Изменил: ") + e;
      info.appendChild(h3);
    }
    const acts = document.createElement("div");
    acts.className = "acts";
    const op = document.createElement("button");
    op.className = "b";
    op.textContent = "Открыть";
    op.onclick = () => recentOpen(i);
    const del = document.createElement("button");
    del.className = "b sq";
    del.textContent = "×";
    del.title = "Убрать из списка";
    del.onclick = async () => {
      // 4.7.5: удаление проекта — функция администратора
      if (typeof rsNeedAdmin === "function" && !await rsNeedAdmin(i18nL("Удалить проект из списка: ") + it.name + (recentVer(it) ? " " + recentVer(it) : ""))) return;
      const l = recentGet(), gone = l.splice(i, 1)[0];
      recentPut(l);
      if (gone && gone.id) RDB.del(gone.id);
      if (gone && typeof rsForget === "function") rsForget([gone]);
      renderRecent();
    };
    acts.append(op, del);
    row.append(img, info, acts);
    box.appendChild(row);
  });
}
async function recentOpen(i) {
  const it0 = recentGet()[i];
  let body = await recentBody(it0);
  if (it0 && (!body || !body.data) && it0.rfile && typeof rsFetchProject === "function") {
    // 4.6.33: проект с другого ПК — скачать с GitHub
    try {
      const d = await rsFetchProject(it0);
      if (d) body = { data: d };
    } catch (e) {
      status("Не удалось загрузить проект с GitHub: " + e.message, true);
      return;
    }
  }
  if (!it0 || !body || !body.data) {
    status("Этот проект не найден в памяти программы — откройте файл проекта", true);
    return;
  }
  const it = { ...it0, data: body.data };
  $("recent").hidden = true;
  if (!await guardUnsaved()) {
    $("recent").hidden = false;
    return;
  }
  if (it.name !== project.name || recentVer(it) !== String(project.ver || "").trim()) recentAdd("последнее состояние");
  try {
    loadData(it.data);
    syncUI();
    changed({ forcePhys: true });
    await ui.ovReady;
    if (ui.ovMissing) status("Картинки общего плана не найдены в памяти программы — откройте файл проекта", true);
    recentAdd(it.src && it.src.indexOf("открыт из последних") === 0 ? it.src : "открыт из последних");
    projHandle = null;
    markSaved();
    status("Открыт проект: " + it.name + (recentVer(it) ? " " + recentVer(it) : ""), true);
  } catch (err) {
    status("Не удалось открыть проект: " + err.message, true);
  }
}
$("btnRecent").onclick = () => {
  renderRecent();
  $("recent").hidden = false;
  if (typeof rsPull === "function") rsPull(); // 4.6.33: подтянуть с других ПК
};
$("recentClose").onclick = () => $("recent").hidden = true;
$("recent").addEventListener("click", (e) => {
  if (e.target === $("recent")) $("recent").hidden = true;
});
$("recentClear").onclick = async () => {
  // 4.7.5: очистка списка — функция администратора
  if (typeof rsNeedAdmin === "function" && !await rsNeedAdmin(i18nL("Очистить список последних проектов"))) return;
  $("recent").hidden = true;
  if (armedOk() || await ask("Очистить список последних проектов?", "Сами файлы проектов не удаляются." + (typeof rsOn === "function" && rsOn() ? " Список общий — он очистится и на других ПК." : ""), "", "Очистить", false)) {
    if (typeof rsClearAll === "function") rsClearAll();
    recentPut([]);
    recentGc([]);
  }
  renderRecent();
  $("recent").hidden = false;
};
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("recent").hidden) $("recent").hidden = true;
});
function updateTZNote() {
  const w = tzVolWhat(), progs = /^Vol/.test(ui.tzTpl) ? [w.madrix && "MADRIX", w.madshow && "MAD-SHOW", w.td && "TouchDesigner"].filter(Boolean) : [];
  $("tNote").textContent = "ZIP с папкой: PPTX по шаблону, такой же PDF и PNG каждой маски и поля" + (progs.length ? ", папка «Адресация» (" + progs.join(", ") + ")" : "") + (project.tz.projZip !== false ? " и файл проекта." : ".");
}
// 2.0.113: File.text() нет в Safari 12–13 (Mac 10.14) — читаем через FileReader
const fileText = (f) => typeof f.text === "function" ? f.text() : new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result || ""));
  r.onerror = () => rej(r.error || new Error("не удалось прочитать файл"));
  r.readAsText(f);
});
async function openProjText(text, name, handle) {
  const d = /^\s*(<\?xml|<!DOCTYPE plist|<plist)/.test(text) ? parsePlist(text) : JSON.parse(text);
  loadData(d);
  syncUI();
  changed({ forcePhys: true });
  projHandle = handle || null;
  // 2.0.112: картинки общего плана открываются не сразу — в «Последние» и «сохранено» только после них
  const nOv = Array.isArray(d.overviewImages) ? d.overviewImages.length : 0;
  if (nOv) busy("Загрузка картинок общего плана…");
  try {
    await ui.ovReady;
  } finally {
    if (nOv) busy("");
  }
  recentAdd("открыт файл: " + name);
  markSaved();
  status("Открыт проект: ".concat(name).concat(nOv ? " · картинок общего плана: ".concat(ui.images.length) : ""), true);
}
$("btnOpenProj").onclick = async () => {
  if (!await guardUnsaved()) return;
  if (FSA) {
    try {
      const [h] = await window.showOpenFilePicker({ types: FSA_TYPES, multiple: false });
      const f = await h.getFile();
      await openProjText(await fileText(f), f.name, h);
    } catch (e) {
      if (e && e.name !== "AbortError") status("Не удалось открыть проект: " + e.message, true);
    }
    return;
  }
  $("fileProj").click();
};
$("fileProj").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    await openProjText(await fileText(f), f.name, null);
  } catch (err) {
    status("Не удалось открыть проект: " + err.message, true);
  }
});
ui.page = "mask";
ui.magnet = true;
