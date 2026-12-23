// Кинетика — окно программы (Electron), как у других программ VIDEO LAND.
// Внутри работает невидимый движок KinetikaEngine.exe (Python): он шлёт Art-Net лебёдкам и отдаёт пульт по http://127.0.0.1.
// Окно запускает движок, узнаёт его порт и показывает пульт. Закрыли окно — движок выключает моторы, сохраняет шоу и выходит.
// Если окно упало — движок замечает это сам (--parent-pid) и тоже выключает моторы.
const { app, BrowserWindow, Menu, session, dialog, shell } = require("electron");
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { spawn } = require("child_process");

const TITLE = "Кинетика";
const ICON = path.join(__dirname, "build", "icon.ico");
let win = null, eng = null, port = 0, quitting = false, engineGone = false;
// журнал запуска окна (на случай, если что-то не стартует): %TEMP%\kinetika-main.log
const MLOG = path.join(os.tmpdir(), "kinetika-main.log");
const mlog = (m) => { try { fs.appendFileSync(MLOG, new Date().toISOString() + " " + m + "\n"); } catch (e) {} };

if (!app.requestSingleInstanceLock()) { app.quit(); return; }
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function enginePath() {
  const p = path.join(process.resourcesPath, "engine", "KinetikaEngine.exe");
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
  if (!exe) return Promise.reject(new Error("Не найден движок KinetikaEngine.exe — переустановите программу."));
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
    autoHideMenuBar: true, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.once("ready-to-show", () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.on("page-title-updated", (e, t) => { if (!/Кинетика/.test(t)) e.preventDefault(); });
  win.on("closed", () => { win = null; });
  win.loadURL("http://127.0.0.1:" + port + "/");
}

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

mlog("start " + process.execPath + " v" + app.getVersion());
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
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
