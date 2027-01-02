// Кинетика — окно программы (Electron), как у других программ VIDEO LAND.
// Внутри работает невидимый движок KinetikaEngine.exe (Python): он шлёт Art-Net лебёдкам и отдаёт пульт по http://127.0.0.1.
// Окно запускает движок, узнаёт его порт и показывает пульт. Закрыли окно — движок выключает моторы, сохраняет шоу и выходит.
// Если окно упало — движок замечает это сам (--parent-pid) и тоже выключает моторы.
const { app, BrowserWindow, Menu, session, dialog, shell, screen, ipcMain, globalShortcut } = require("electron");
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { spawn } = require("child_process");

const TITLE = "Кинетика";
const ICON = path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
let win = null, eng = null, port = 0, quitting = false, engineGone = false;
let out = null, outDisp = null;   // окно видеовыхода и его дисплей
const PRELOAD = path.join(__dirname, "preload.js");
// журнал запуска окна (на случай, если что-то не стартует): %TEMP%\kinetika-main.log
const MLOG = path.join(os.tmpdir(), "kinetika-main.log");
const mlog = (m) => { try { fs.appendFileSync(MLOG, new Date().toISOString() + " " + m + "\n"); } catch (e) {} };

if (!app.requestSingleInstanceLock()) { app.quit(); return; }
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function enginePath() {
  const p = path.join(process.resourcesPath, "engine", process.platform === "win32" ? "KinetikaEngine.exe" : "KinetikaEngine");
  return fs.existsSync(p) ? p : null;
}

function post(p) {
  return new Promise((res) => {
    if (!port) return res(false);
    const rq = http.request({ host: "127.0.0.1", port, path: p, method: "POST", headers: { "Content-Type": "application/json" }, timeout: 2000 },
      (r) => { r.resume(); r.on("end", () => res(true)); });
    rq.on("error", () => res(false)); rq.on("timeout", () => { rq.destroy(); res(false); });
    rq.end("{}");
  });
}

function startEngine() {
  const exe = enginePath();
  mlog("engine path: " + exe + " resources=" + process.resourcesPath);
  if (!exe) return Promise.reject(new Error("Не найден движок KinetikaEngine — переустановите программу."));
  const pf = path.join(os.tmpdir(), "kinetika-port-" + process.pid + ".txt");
  try { fs.unlinkSync(pf); } catch (e) {}
  eng = spawn(exe, ["--no-browser", "--port", "8765", "--port-file", pf, "--parent-pid", String(process.pid)],
    { windowsHide: true, stdio: "ignore", cwd: path.dirname(exe) });
  eng.on("error", (e) => mlog("engine spawn error: " + (e && e.message)));
  mlog("engine spawned pid=" + eng.pid);
  eng.on("exit", (code) => {
    mlog("engine exit code=" + code);
    eng = null;
    if (!quitting) { engineGone = true; setTimeout(() => app.quit(), 1500); }   // движок вышел (обновление или сбой) — закрываемся и мы
  });
  return new Promise((res, rej) => {
    const t0 = Date.now();
    const tick = () => {
      try { const p = parseInt(fs.readFileSync(pf, "utf8"), 10); if (p) { port = p; mlog("engine port " + p); try { fs.unlinkSync(pf); } catch (e) {} return res(p); } } catch (e) {}
      if (!eng && !port) return rej(new Error("Движок программы не запустился."));
      if (Date.now() - t0 > 40000) return rej(new Error("Движок программы не ответил за 40 секунд."));
      setTimeout(tick, 150);
    };
    tick();
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 900, minHeight: 600, backgroundColor: "#0c0e11", title: TITLE, icon: ICON, show: false,
    autoHideMenuBar: true, webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.once("ready-to-show", () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.on("page-title-updated", (e, t) => { if (!/Кинетика/.test(t)) e.preventDefault(); });
  win.on("closed", () => { closeOutput(); win = null; });
  win.loadURL("http://127.0.0.1:" + port + "/");
}

// ВИДЕОВЫХОД — как в VLP и ProStage Timer: окно без рамки ровно по выбранному дисплею, поверх всего
// (кроме экрана самой программы — туда можно Alt+Tab). Ctrl+Shift+D гасит выход, даже если он закрыл программу.
function displaysInfo() {
  const prim = screen.getPrimaryDisplay().id;
  const mine = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()).id : prim;
  return screen.getAllDisplays().map((d, i) => ({
    id: String(d.id), index: i + 1, label: d.label || "Дисплей " + (i + 1),
    w: Math.round(d.bounds.width * (d.scaleFactor || 1)), h: Math.round(d.bounds.height * (d.scaleFactor || 1)),
    scale: d.scaleFactor || 1, hz: d.displayFrequency || 0, primary: d.id === prim, current: d.id === mine, busy: d.id === outDisp
  }));
}
function sendOutState() {
  if (win && !win.isDestroyed()) win.webContents.send("kin-output-state", { open: !!(out && !out.isDestroyed()), displayId: outDisp == null ? null : String(outDisp) });
}
function openOutput(displayId) {
  const d = screen.getAllDisplays().find((x) => String(x.id) === String(displayId));
  if (!d) return { ok: false, error: "Дисплей не найден — его отключили?" };
  if (!port) return { ok: false, error: "Движок программы ещё не запущен" };
  const toSelf = !!(win && !win.isDestroyed() && screen.getDisplayMatching(win.getBounds()).id === d.id);
  if (out && !out.isDestroyed()) out.destroy();
  const b = d.bounds;
  const w = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false, enableLargerThanScreen: true,
    skipTaskbar: !toSelf, focusable: toSelf, alwaysOnTop: !toSelf, backgroundColor: "#000000", title: "Видеовыход — " + TITLE, icon: ICON,
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false }
  });
  out = w; outDisp = d.id;
  w.setMenuBarVisibility(false);
  w.on("page-title-updated", (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.loadURL("http://127.0.0.1:" + port + "/?out=1");
  w.once("ready-to-show", () => {
    if (w.isDestroyed()) return;
    if (!toSelf) w.setAlwaysOnTop(true, "screen-saver");
    w.setBounds(b, false);
    if (toSelf) { w.show(); w.focus(); } else w.showInactive();
    setTimeout(() => { if (!w.isDestroyed()) w.setBounds(b, false); }, 150);   // Windows иногда подправляет окно при показе
    if (!toSelf && win && !win.isDestroyed()) win.focus();
  });
  try { globalShortcut.unregister("CommandOrControl+Shift+D"); globalShortcut.register("CommandOrControl+Shift+D", () => closeOutput()); } catch (e) { /* занято другой программой */ }
  w.on("closed", () => {
    if (out === w) { out = null; outDisp = null; try { globalShortcut.unregister("CommandOrControl+Shift+D"); } catch (e) {} sendOutState(); }
  });
  mlog("output on display " + d.id + " " + b.width + "x" + b.height + (toSelf ? " (self)" : ""));
  sendOutState();
  return { ok: true };
}
function closeOutput() { if (out && !out.isDestroyed()) out.close(); }
ipcMain.handle("kin-displays-info", () => displaysInfo());
ipcMain.handle("kin-output-open", (e, id) => openOutput(id));
ipcMain.on("kin-output-close", () => closeOutput());

async function stopEngine() {
  if (!eng) return;
  const e = eng;
  await post("/api/quit");                       // движок выключит моторы и сохранит шоу
  await new Promise((res) => { if (!eng) return res(); e.once("exit", res); setTimeout(res, 4000); });
  if (eng) { try { eng.kill(); } catch (x) {} }
}

app.on("before-quit", (ev) => {
  if (quitting || engineGone || !eng) return;
  ev.preventDefault(); quitting = true;
  stopEngine().finally(() => app.exit(0));
});
app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => { try { globalShortcut.unregisterAll(); } catch (e) {} });

mlog("start " + process.execPath + " v" + app.getVersion());
app.whenReady().then(async () => {
  // Mac: без меню не работают ⌘C / ⌘V / ⌘Q — даём обычное короткое меню; Windows — без меню, как раньше
  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([
    { label: TITLE, submenu: [{ role: "about", label: "О программе" }, { type: "separator" }, { role: "hide", label: "Скрыть" }, { role: "hideOthers", label: "Скрыть остальные" }, { type: "separator" }, { role: "quit", label: "Выйти из Кинетики" }] },
    { label: "Правка", submenu: [{ role: "undo", label: "Отменить" }, { role: "redo", label: "Повторить" }, { type: "separator" }, { role: "cut", label: "Вырезать" }, { role: "copy", label: "Копировать" }, { role: "paste", label: "Вставить" }, { role: "selectAll", label: "Выбрать всё" }] },
    { label: "Окно", submenu: [{ role: "minimize", label: "Свернуть" }, { role: "zoom", label: "Изменить масштаб" }, { role: "togglefullscreen", label: "Во весь экран" }] }
  ]) : null);
  // Mac: доступ к микрофону / звуковой карте для LTC macOS спросит сама при включении LTC (текст — в Info.plist)
  // подключили / отключили дисплей — сообщение в пульте; пропал дисплей выхода — выход убираем, чтобы он не упал на экран программы
  const notify = (kind, d) => { if (win && !win.isDestroyed()) win.webContents.send("kin-display-event", { kind, label: d ? (d.label || d.bounds.width + "×" + d.bounds.height) : "" }); };
  screen.on("display-removed", (e, d) => { if (outDisp !== null && !screen.getAllDisplays().some((x) => x.id === outDisp)) closeOutput(); notify("removed", d); });
  screen.on("display-added", (e, d) => notify("added", d));
  // микрофон / звуковая карта для LTC
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === "media" || perm === "fullscreen" || perm === "clipboard-sanitized-write"));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === "media" || perm === "fullscreen" || perm === "clipboard-sanitized-write");
  try {
    await startEngine();
    createWindow();
  } catch (e) {
    mlog("FAILED: " + (e && e.message || e));
    dialog.showErrorBox(TITLE, String(e && e.message || e) + "\n\nПодробности — в файле Документы\\Кинетика\\kinetika_log.txt");
    quitting = true; if (eng) try { eng.kill(); } catch (x) {}
    app.exit(1);
  }
});
