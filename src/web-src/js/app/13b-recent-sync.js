// 4.6.33: синхронизация «Последних проектов» между ПК через закрытое хранилище GitHub.
// В хранилище: index.json — список (до 200, с превью), p/<хэш>.json — проект целиком (с картинками общего плана).
// Отправляется при сохранении, выгрузке ТЗ и открытии файла; подтягивается при запуске и при открытии «Последних».
// Проект с другого ПК скачивается, только когда его открывают. Удаление и «Очистить» расходятся на все ПК.
// Ключ доступа хранится только на этом компьютере (localStorage).
const RS_KEY = "ledmask.sync", RS_API = "https://api.github.com/repos/", RS_DEFAULT = "slavahoh1976-ops/ledmask-sync"; // 4.7.3: хранилище по умолчанию — вписывать только ключ
let rsState = { busy: false, last: 0, err: "", left: 0, sLeft: 0, sTotal: 0, what: "" }, rsChain = Promise.resolve();
function rsCfg() {
  try {
    return JSON.parse(localStorage.getItem(RS_KEY) || "null") || {};
  } catch (e) {
    return {};
  }
}
function rsSetCfg(c) {
  try {
    localStorage.setItem(RS_KEY, JSON.stringify(c));
  } catch (e) {
  }
}
const rsOn = () => {
  const c = rsCfg();
  return !!(c.on && c.repo && c.token);
};
const rsK = (name, ver) => String(name || "") + "\u0001" + String(ver || "").trim();
function rsFile(k) {
  const b = new TextEncoder().encode(k);
  let h = 2166136261, h2 = 5381;
  for (let i = 0; i < b.length; i++) {
    h = Math.imul(h ^ b[i], 16777619);
    h2 = Math.imul(h2, 33) ^ b[i];
  }
  return "p/" + (h >>> 0).toString(36) + (h2 >>> 0).toString(36) + ".json";
}
function rsB64(s) {
  const b = new TextEncoder().encode(s);
  let o = "";
  for (let i = 0; i < b.length; i += 32768) o += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
  return btoa(o);
}
async function rsFetch(url, init, ms) {
  const ac = typeof AbortController === "function" ? new AbortController() : null;
  let t = 0;
  let late = false;
  const to = new Promise((_, rej) => t = setTimeout(() => {
    late = true;
    rej(new Error("GitHub не ответил за " + Math.round(ms / 1e3) + " с — проверьте интернет и попробуйте ещё раз"));
    if (ac) ac.abort();
  }, ms));
  try {
    return await Promise.race([fetch(url, ac ? { ...init, signal: ac.signal } : init), to]);
  } catch (e) {
    if (late) throw new Error("GitHub не ответил за " + Math.round(ms / 1e3) + " с — проверьте интернет и попробуйте ещё раз");
    throw new Error("нет связи с GitHub — проверьте интернет");
  } finally {
    clearTimeout(t);
  }
}
const rsUnB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(String(s).replace(/\s/g, "")), (c) => c.charCodeAt(0)));
async function rsReq(path, opt = {}, cfg = rsCfg()) {
  const h = { Authorization: "Bearer " + cfg.token, Accept: opt.raw ? "application/vnd.github.raw" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (opt.body) h["Content-Type"] = "application/json";
  // 4.7.3: не ждать вечно — 30 с на обычный запрос, 3 мин на отправку большого проекта
  return rsFetch(RS_API + cfg.repo + path, { method: opt.method || "GET", headers: h, body: opt.body, cache: "no-store" }, opt.body && opt.body.length > 2e6 ? 18e4 : 3e4);
}
function rsErr(r, what) {
  if (r.status === 401) return new Error("ключ доступа не подходит или истёк");
  if (r.status === 403) return new Error("у ключа нет права записи в это хранилище (Contents: Read and write)");
  if (r.status === 404) return new Error("хранилище не найдено или у ключа нет к нему доступа");
  return new Error(what + ": GitHub ответил " + r.status);
}
// файл: { text, sha } или null
async function rsGet(path) {
  const r = await rsReq("/contents/" + path + "?t=" + Date.now());
  if (r.status === 404) return null;
  if (!r.ok) throw rsErr(r, "чтение " + path);
  const j = await r.json();
  if (j.encoding === "base64" && j.content) return { text: rsUnB64(j.content), sha: j.sha };
  const r2 = await rsReq("/contents/" + path + "?t=" + Date.now(), { raw: true });
  if (!r2.ok) throw rsErr(r2, "чтение " + path);
  return { text: await r2.text(), sha: j.sha };
}
async function rsSha(path) {
  const r = await rsReq("/contents/" + path + "?t=" + Date.now());
  if (r.status === 404) return null;
  if (!r.ok) throw rsErr(r, "чтение " + path);
  return (await r.json()).sha;
}
async function rsPut(path, text, sha, msg) {
  const r = await rsReq("/contents/" + path, { method: "PUT", body: JSON.stringify({ message: msg, content: rsB64(text), ...(sha ? { sha } : {}) }) });
  if (r.status === 409 || r.status === 422) return false; // кто-то успел раньше — повторим
  if (!r.ok) throw rsErr(r, "запись " + path);
  return true;
}
async function rsDel(path) {
  try {
    const sha = await rsSha(path);
    if (sha) await rsReq("/contents/" + path, { method: "DELETE", body: JSON.stringify({ message: "Последние проекты: удалён", sha }) });
  } catch (e) {
  }
}
async function rsIndex() {
  const f = await rsGet("index.json");
  let j = null;
  try {
    j = f ? JSON.parse(f.text) : null;
  } catch (e) {
  }
  return { list: j && Array.isArray(j.list) ? j.list : [], at: j && j.at || 0, sha: f ? f.sha : null };
}
// изменить index.json (с повтором, если другой ПК записал одновременно)
async function rsEditIndex(fn, msg) {
  for (let t = 0; t < 4; t++) {
    const idx = await rsIndex(), gone = [];
    const list = fn(idx.list.slice(), gone).slice(0, RECENT_MAX);
    for (const e of idx.list) if (!list.some((q) => q.key === e.key) && !gone.includes(e)) gone.push(e);
    const at = Date.now();
    if (await rsPut("index.json", JSON.stringify({ app: "LED Pixel Mask Generator", at, list }), idx.sha, msg)) {
      for (const e of gone) if (e.file && !list.some((q) => q.file === e.file)) rsDel(e.file);
      return at;
    }
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
  }
  throw new Error("список на GitHub меняют одновременно — попробуйте ещё раз");
}
function rsMark(name, ver, at, fields) {
  const l = recentGet(), m = l.find((it) => it.name === name && recentVer(it) === ver && it.at === at);
  if (m) {
    Object.assign(m, fields);
    recentPut(l);
  }
}
function rsDone(err) {
  rsState.busy = false;
  rsState.err = err ? err.message || String(err) : "";
  if (!err) rsState.last = Date.now();
  if (typeof rsSettingsStatus === "function") rsSettingsStatus();
}
// 4.7.3: очередь со счётчиком — в Настройках видно «Отправляю проекты: 3 из 25»
const rsRun = (job, what) => {
  const send = what === "send";
  rsState.left++;
  if (send) {
    rsState.sLeft = (rsState.sLeft || 0) + 1;
    rsState.sTotal = (rsState.sTotal || 0) + 1;
  }
  return rsChain = rsChain.then(async () => {
    rsState.busy = true;
    rsState.what = what || "";
    if (typeof rsSettingsStatus === "function") rsSettingsStatus();
    let err = null;
    try {
      await job();
    } catch (e) {
      err = e;
    }
    rsState.left--;
    if (send) rsState.sLeft--;
    if (!rsState.sLeft) rsState.sTotal = 0;
    if (err || !rsState.left) rsDone(err);
    else if (typeof rsSettingsStatus === "function") rsSettingsStatus();
  });
};
// вызывается из recentAdd — снимок проекта берётся сразу
function rsQueue(meta, thumb) {
  if (!rsOn() || !/^(сохранён|ТЗ |открыт файл)/.test(meta.src || "")) return;
  let data;
  try {
    data = projectData(false);
  } catch (e) {
    return;
  }
  const key = rsK(meta.name, meta.ver), file = rsFile(key);
  rsRun(async () => {
    const sha = await rsSha(file);
    if (!await rsPut(file, JSON.stringify({ key, name: meta.name, ver: meta.ver, at: meta.at, data }), sha, "Проект: " + meta.name + (meta.ver ? " " + meta.ver : ""))) {
      const sha2 = await rsSha(file);
      if (!await rsPut(file, JSON.stringify({ key, name: meta.name, ver: meta.ver, at: meta.at, data }), sha2, "Проект: " + meta.name)) throw new Error("не удалось записать проект");
    }
    const dv = rsDevice();
    const e = { key, file, name: meta.name, ver: meta.ver, src: meta.src, at: meta.at, screens: meta.screens, res: meta.res, thumb: thumb || "", by: dv.name, byId: dv.id, author: meta.author || "", editor: meta.editor || "" };
    await rsEditIndex((list) => {
      const old = list.find((q) => q.key === key);
      if (old && old.at > meta.at) return list; // на другом ПК есть новее
      return [e, ...list.filter((q) => q.key !== key)];
    }, "Последние: " + meta.name + (meta.ver ? " " + meta.ver : ""));
    rsMark(meta.name, meta.ver, meta.at, { sync: 1, rfile: file });
  }, "send");
}
// подтянуть список с GitHub
function rsPull() {
  if (!rsOn()) return Promise.resolve();
  rsTouch(false);
  return rsRun(async () => {
    const idx = await rsIndex();
    const local = recentGet(), keys = new Set(idx.list.map((e) => e.key));
    let changed = false;
    // убрано на другом ПК (было в общем списке, а теперь нет)
    const keep = local.filter((it) => !(it.sync && !keys.has(rsK(it.name, recentVer(it))) && it.at < idx.at));
    if (keep.length !== local.length) changed = true;
    for (const e of idx.list) {
      const i = keep.findIndex((it) => it.name === e.name && recentVer(it) === String(e.ver || "").trim());
      if (i >= 0 && keep[i].at >= e.at) {
        if (!keep[i].sync) {
          keep[i].sync = 1;
          keep[i].rfile = e.file;
          changed = true;
        }
        continue;
      }
      const id = recentNewId();
      await RDB.put(id, { thumb: e.thumb || "", data: null });
      const mine = e.byId && e.byId === rsDevice().id;
      const m = { id, name: e.name, ver: String(e.ver || "").trim(), src: e.src, at: e.at, screens: e.screens, res: e.res, sync: 1, rfile: e.file, cloud: 1, by: mine ? "" : e.by || "", ...e.author ? { author: e.author } : {}, ...e.editor ? { editor: e.editor } : {} };
      if (i >= 0) keep[i] = m;
      else keep.push(m);
      changed = true;
    }
    if (changed) {
      keep.sort((a, b) => b.at - a.at);
      const cut = keep.slice(0, RECENT_MAX);
      recentPut(cut);
      recentGc(cut);
      if (!$("recent").hidden) renderRecent();
    }
  });
}
// проект с другого ПК: скачать при открытии и оставить в базе программы
async function rsFetchProject(it) {
  if (!it || !it.rfile || !rsOn()) return null;
  status("Загружаю проект с GitHub…", true);
  const f = await rsGet(it.rfile);
  if (!f) throw new Error("проекта уже нет на GitHub");
  const j = JSON.parse(f.text);
  if (it.id) {
    const b = await RDB.get(it.id) || {};
    await RDB.put(it.id, { ...b, data: j.data });
    rsMark(it.name, recentVer(it), it.at, { cloud: 0 });
  }
  return j.data;
}
function rsForget(items) {
  if (!rsOn() || !items.length) return;
  const ks = items.map((it) => rsK(it.name, recentVer(it)));
  rsRun(() => rsEditIndex((list, gone) => list.filter((q) => {
    if (!ks.includes(q.key)) return true;
    gone.push(q);
    return false;
  }), "Последние: убрано из списка"));
}
function rsClearAll() {
  if (!rsOn()) return;
  rsRun(() => rsEditIndex((list, gone) => {
    gone.push(...list);
    return [];
  }, "Последние: список очищен"));
}
// проверка настроек: хранилище есть, закрытое, ключ может писать
async function rsCheck(repo, token) {
  const cfg = { repo, token };
  const r = await rsFetch("https://api.github.com/repos/" + repo, { headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" }, cache: "no-store" }, 3e4);
  if (!r.ok) throw rsErr(r, "проверка");
  const j = await r.json();
  if (!j.private) throw new Error("хранилище открытое — проекты клиентов увидят все. Нужно закрытое (Private)");
  if (j.permissions && !j.permissions.push) throw new Error("у ключа нет права записи (Contents: Read and write)");
  // пробная запись
  const p = "check/" + Math.random().toString(36).slice(2) + ".txt", r2 = await rsReq("/contents/" + p, { method: "PUT", body: JSON.stringify({ message: "Проверка доступа", content: btoa("ok") }) }, cfg);
  if (!r2.ok) throw rsErr(r2, "пробная запись");
  const sha = (await r2.json()).content.sha;
  await rsReq("/contents/" + p, { method: "DELETE", body: JSON.stringify({ message: "Проверка доступа", sha }) }, cfg);
  return true;
}
setTimeout(async () => {
  await rsRestore(); // 4.7.2: если после обновления памяти нет — из копии
  rsPull();
  rsTouch(false);
}, 4e3);
// 4.7.1: ПК в синхронизации — devices.json в хранилище: имя, система, версия программы, когда был на связи
const RS_DEV = "ledmask.syncDevice", RS_TOUCH = 30 * 60e3;
const rsPlat = () => ({ windows: "Windows", mac: "Mac", android: "Android" })[typeof PLATFORM !== "undefined" ? PLATFORM : ""] || "Браузер";
function rsDevice() {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem(RS_DEV) || "null");
  } catch (e) {
  }
  if (!d || !d.id) {
    const id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    d = { id, name: "", touched: 0 };
  }
  // имя по умолчанию: имя компьютера (установочная Windows-версия), иначе система и 4 знака
  if (!d.name) {
    const host = window.__info && typeof window.__info === "object" && window.__info.host;
    d.name = host ? String(host).slice(0, 40) : rsPlat() + " · " + d.id.slice(-4).toUpperCase();
  }
  try {
    localStorage.setItem(RS_DEV, JSON.stringify(d));
  } catch (e) {
  }
  return d;
}
function rsSetDeviceName(name) {
  const d = rsDevice();
  d.name = String(name || "").trim().slice(0, 40) || "";
  d.touched = 0;
  try {
    localStorage.setItem(RS_DEV, JSON.stringify(d));
  } catch (e) {
  }
  if (typeof rsBackup === "function") rsBackup();
  rsTouch(true);
}
async function rsDevicesRead() {
  const f = await rsGet("devices.json");
  let j = null;
  try {
    j = f ? JSON.parse(f.text) : null;
  } catch (e) {
  }
  return { list: j && Array.isArray(j.list) ? j.list : [], sha: f ? f.sha : null };
}
async function rsDevicesEdit(fn, msg) {
  for (let t = 0; t < 4; t++) {
    const cur = await rsDevicesRead(), list = fn(cur.list.slice());
    if (await rsPut("devices.json", JSON.stringify({ app: "LED Pixel Mask Generator", list }, null, 1), cur.sha, msg)) return list;
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
  }
  throw new Error("список ПК меняют одновременно — попробуйте ещё раз");
}
// отметиться в списке ПК (не чаще раза в 30 минут, если не force)
function rsTouch(force) {
  if (!rsOn()) return Promise.resolve();
  const d = rsDevice();
  if (!force && Date.now() - (d.touched || 0) < RS_TOUCH) return Promise.resolve();
  return rsRun(async () => {
    const now = Date.now(), me = { id: d.id, name: d.name, platform: rsPlat(), ver: typeof APP_VERSION !== "undefined" ? APP_VERSION : "", last: now };
    await rsDevicesEdit((list) => {
      const old = list.find((q) => q.id === d.id);
      return [{ ...me, first: old && old.first || now }, ...list.filter((q) => q.id !== d.id)];
    }, "ПК: " + d.name);
    const d2 = rsDevice();
    d2.touched = now;
    try {
      localStorage.setItem(RS_DEV, JSON.stringify(d2));
    } catch (e) {
    }
  });
}
function rsForgetDevice(id) {
  return rsRun(() => rsDevicesEdit((list) => list.filter((q) => q.id !== id), "ПК убран из списка"));
}
// 4.7.2: ключ и настройки синхронизации не теряются при обновлении. Основное место — память программы
// (localStorage); копии — во встроенной базе (IndexedDB) и в файле sync.json в папке программы (Windows,
// установочная версия). Если основное место пустое — программа восстанавливает настройки из копии.
const RS_BAK = "__sync";
function rsBackup() {
  const c = rsCfg();
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem(RS_DEV) || "null");
  } catch (e) {
  }
  if (!c.repo && !c.token) return;
  const b = { cfg: c, dev: d && d.id ? { id: d.id, name: d.name } : null, at: Date.now() };
  RDB.put(RS_BAK, b);
  if (typeof PLATFORM !== "undefined" && PLATFORM === "windows") Promise.race([desk("prefs", { key: "sync", value: JSON.stringify(b) }), new Promise((r) => setTimeout(r, 3e3))]).catch(() => {
  });
}
{
  const set0 = rsSetCfg;
  rsSetCfg = function (c) {
    set0(c);
    rsBackup();
  };
}
async function rsRestore() {
  const have = rsCfg();
  let devOk = false;
  try {
    devOk = !!(JSON.parse(localStorage.getItem(RS_DEV) || "null") || {}).id;
  } catch (e) {
  }
  if (have.repo && have.token && devOk) {
    rsBackup(); // копии — свежие
    return false;
  }
  let b = null;
  if (typeof PLATFORM !== "undefined" && PLATFORM === "windows") {
    try {
      const r = await Promise.race([desk("prefs", { key: "sync" }), new Promise((res) => setTimeout(() => res(null), 3e3))]);
      if (r) b = JSON.parse(r);
    } catch (e) {
    }
  }
  if (!b || !b.cfg) b = await RDB.get(RS_BAK);
  if (!b || !b.cfg || !b.cfg.repo || !b.cfg.token) return false;
  try {
    if (!(have.repo && have.token)) localStorage.setItem(RS_KEY, JSON.stringify(b.cfg));
    if (!devOk && b.dev && b.dev.id) localStorage.setItem(RS_DEV, JSON.stringify({ id: b.dev.id, name: b.dev.name || "", touched: 0 }));
  } catch (e) {
  }
  return true;
}
// 4.7.3: отметка в проекте при сохранении и выгрузке ТЗ — автор (один раз) и кто изменил последним
function rsStamp() {
  if (!rsOn() || typeof project === "undefined" || !project) return;
  const d = rsDevice();
  if (!project.author) {
    project.author = d.name;
    project.authorId = d.id;
  }
  project.editor = d.name;
  project.editorId = d.id;
  project.editedAt = Date.now();
}
