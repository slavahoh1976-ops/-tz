// 4.6.29: «Свой кабинет…» — окошки размера (мм) и разрешения (px), сохранение в список; список в ⚙ Настройках
function ucSyncRows(st, custom) {
  const led = !st.kind || st.kind === "led";
  custom = !!custom && led;
  for (const id of ["cuRow1", "cuRow2", "cuRow3"]) $(id).hidden = !custom;
  $("pxRow").hidden = custom;
  if (!custom) return;
  const [mw, mh] = typeMM(st), set = (id, v) => {
    if (document.activeElement !== $(id)) $(id).value = v;
  };
  set("cuMw", ucMM(mw));
  set("cuMh", ucMM(mh));
  set("cuPw", st.cabWpx);
  set("cuPh", st.cabHpx);
  const pw = mw / Math.max(1, st.cabWpx), ph = mh / Math.max(1, st.cabHpx);
  $("cuNote").textContent = "шаг " + ucMM(pw) + (Math.abs(pw - ph) > 0.01 ? "×" + ucMM(ph) : "") + " мм";
}
for (const [id, i] of [["cuMw", 0], ["cuMh", 1]]) {
  $(id).addEventListener("input", () => {
    const v = pfloat($(id).value);
    if (!(v > 0) || v > 1e4) return;
    const st = S(), m = typeMM(st);
    st.cabMM = [m[0], m[1]];
    st.cabMM[i] = v;
    st.cabinetTypeName = "";
    changed({ forcePhys: true });
  });
  $(id).addEventListener("change", () => syncUI());
}
for (const [id, k] of [["cuPw", "cabWpx"], ["cuPh", "cabHpx"]]) {
  $(id).addEventListener("input", () => {
    const v = Math.round(+$(id).value);
    if (!(v >= 1 && v <= 16384)) return;
    const st = S();
    if (!Array.isArray(st.cabMM)) st.cabMM = typeMM(st).slice(0, 2);
    st[k] = v;
    st.cabinetTypeName = "";
    $(k === "cabWpx" ? "wpx" : "hpx").value = v;
    changed({ forcePhys: true });
  });
  $(id).addEventListener("change", () => syncUI());
}
$("cuSave").onclick = () => {
  const st = S(), mw = pfloat($("cuMw").value), mh = pfloat($("cuMh").value), pw = Math.round(+$("cuPw").value), ph = Math.round(+$("cuPh").value);
  if (!(mw > 0 && mh > 0 && mw <= 1e4 && mh <= 1e4)) {
    status("Впишите размер кабинета в мм (ширина и высота)", true);
    $(mw > 0 ? "cuMh" : "cuMw").focus();
    return;
  }
  if (!(pw >= 1 && ph >= 1 && pw <= 16384 && ph <= 16384)) {
    status("Впишите разрешение кабинета в px (ширина и высота)", true);
    $(pw >= 1 ? "cuPh" : "cuPw").focus();
    return;
  }
  const name = ucAdd(mw, mh, pw, ph), t = TYPES.find((q) => q[0] === name);
  Object.assign(st, { cabinetTypeName: name, cabWpx: pw, cabHpx: ph, cabMM: [mw, mh], pixelColor: fromRGB(t[5]) });
  syncUI();
  changed({ forcePhys: true });
  status("Свой кабинет «".concat(name, "» сохранён — он в конце списка «Тип кабинета»"), true);
};
function ucSettingsList() {
  const box = $("setCabs");
  if (!box) return;
  box.innerHTML = "";
  if (!UC_LIST.length) {
    const e = document.createElement("div");
    e.className = "uc-empty";
    e.textContent = i18nL("Своих кабинетов пока нет");
    box.appendChild(e);
  }
  for (const t of UC_LIST) {
    const r = document.createElement("div"), dot = document.createElement("span"), n = document.createElement("span"), b = document.createElement("button");
    r.className = "uc-item";
    dot.className = "uc-dot";
    dot.style.background = "rgb(" + t[5].join(",") + ")";
    n.className = "uc-n no-i18n";
    n.textContent = UI_EN ? t[0].replace(/^Свой /, "Custom ").replace(" мм", " mm") : t[0];
    b.className = "b sq";
    b.textContent = "✕";
    b.title = i18nL("Удалить из списка");
    b.onclick = () => ucRemove(t[0]);
    r.append(dot, n, b);
    box.appendChild(r);
  }
  $("setCabsDel").disabled = !UC_LIST.length;
}
// экраны проекта с удалённым кабинетом остаются на «Своём кабинете» с теми же мм и пикселями
function ucRemove(name) {
  const names = name == null ? UC_LIST.map((t) => t[0]) : [name];
  if (!names.length) return;
  if (!confirm(i18nL(name == null ? "Удалить все свои кабинеты из списка?" : "Удалить «".concat(name, "» из списка кабинетов?")))) return;
  for (const st of project.screens) if (names.includes(st.cabinetTypeName)) {
    st.cabMM = typeMM(st).slice(0, 2);
    st.cabinetTypeName = "";
  }
  UC_SESSION = UC_SESSION.filter((t) => !names.includes(t[0]));
  ucDelete(name);
  changed();
  status(name == null ? "Свои кабинеты удалены" : "Кабинет удалён из списка", true);
}
$("setCabsDel").onclick = () => ucRemove(null);
// шрифт по умолчанию
function mfSettings() {
  const el = $("setFontName");
  if (!el) return;
  const k = mfDefault(), f = MASK_FONTS.find((q) => q[0] === k);
  el.textContent = k === "U" ? (typeof ufName === "function" && ufHas() ? ufName() : "HohSans") : f ? f[1] : "HohSans";
  el.classList.add("no-i18n");
  $("setFontReset").disabled = k === "HS" && maskFontKey() === "HS";
}
$("setFontReset").onclick = () => {
  mfRemember("HS");
  if (project && project.tz) project.tz.maskFont = "HS";
  applyMaskFont();
  changed();
  mfSettings();
  status("Шрифт надписей — снова HohSans", true);
};
{
  const open0 = $("btnSettings").onclick;
  $("btnSettings").onclick = () => {
    ucSettingsList();
    mfSettings();
    open0();
  };
}
ucSettingsList();
// 4.6.33: настройки синхронизации «Последних проектов» (GitHub)
function rsSettingsStatus() {
  const el = $("rsStatus");
  if (!el) return;
  const c = rsCfg(), on = rsOn();
  el.classList.toggle("err", !!rsState.err);
  el.classList.toggle("ok", on && !rsState.err);
  const done = rsState.sTotal - rsState.sLeft + (rsState.what === "send" ? 1 : 0);
  el.textContent = rsState.busy ? rsState.sTotal > 1 ? i18nL("Отправляю проекты: ") + Math.max(1, Math.min(done, rsState.sTotal)) + i18nL(" из ") + rsState.sTotal + "…" : i18nL("Синхронизация…") : rsState.err ? i18nL("Ошибка: ") + rsState.err : on ? i18nL("Включена") + (rsState.last ? " · " + recentWhen(rsState.last) : "") : c.repo ? i18nL("Выключена") : i18nL("Не настроена");
  $("rsNow").disabled = !on || rsState.busy;
  $("rsOff").disabled = !on;
  if ($("rsDevBtn")) $("rsDevBtn").disabled = !on;
}
function rsSettingsFill() {
  const c = rsCfg();
  $("rsRepo").value = c.repo && c.repo !== RS_DEFAULT ? c.repo : "";
  $("rsToken").value = c.token || "";
  rsSettingsStatus();
}
$("rsOnBtn").onclick = async () => {
  const repo = $("rsRepo").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "") || RS_DEFAULT, token = $("rsToken").value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    rsState.err = i18nL("впишите хранилище как владелец/имя");
    return rsSettingsStatus();
  }
  if (!token) {
    rsState.err = i18nL("вставьте ключ доступа");
    return rsSettingsStatus();
  }
  rsState.busy = true;
  rsState.err = "";
  rsSettingsStatus();
  try {
    await rsCheck(repo, token);
    rsSetCfg({ repo, token, on: true });
    rsState.busy = false;
    rsSetDeviceName($("rsName").value || rsDevice().name); // отметиться в списке ПК
    // список этого ПК — в общий: проекты, у которых есть данные, отправляются по очереди
    rsPull();
    rsSeed();
    status("Синхронизация «Последних проектов» включена", true);
  } catch (e) {
    rsState.busy = false;
    rsState.err = e.message;
  }
  rsSettingsStatus();
};
$("rsNow").onclick = () => {
  rsPull();
  rsSettingsStatus();
};
$("rsOff").onclick = () => {
  const c = rsCfg();
  rsSetCfg({ ...c, on: false });
  rsState.err = "";
  rsSettingsStatus();
  status("Синхронизация выключена — список остаётся только на этом ПК", true);
};
// при включении — отправить в общий список то, что уже есть на этом ПК (сохранённые проекты)
async function rsSeed() {
  const l = recentGet().filter((it) => !it.sync && /^(сохранён|ТЗ |открыт файл)/.test(it.src || "")).slice(0, 50).reverse();
  for (const it of l) {
    const b = await recentBody(it);
    if (!b || !b.data) continue;
    rsRun(async () => {
      // полный проект с картинками общего плана
      const data = await rsFullData(b.data);
      const key = rsK(it.name, recentVer(it)), file = rsFile(key);
      const sha = await rsSha(file);
      await rsPut(file, JSON.stringify({ key, name: it.name, ver: recentVer(it), at: it.at, data }), sha, "Проект: " + it.name);
      const e = { key, file, name: it.name, ver: recentVer(it), src: it.src, at: it.at, screens: it.screens, res: it.res, thumb: b.thumb || "" };
      await rsEditIndex((list) => {
        const old = list.find((q) => q.key === key);
        if (old && old.at >= it.at) return list;
        return [...list.filter((q) => q.key !== key), e].sort((a, c) => c.at - a.at);
      }, "Последние: " + it.name);
      rsMark(it.name, recentVer(it), it.at, { sync: 1, rfile: file });
    }, "send");
  }
}
// копия «Последних» хранит общие планы ссылками на базу картинок — для GitHub подставляем сами JPEG
async function rsFullData(d) {
  const o = { ...d };
  if (Array.isArray(d.overviewImages)) {
    o.overviewImages = [];
    for (const im of d.overviewImages) {
      if (im && im.ref && !im.jpeg) {
        const b = await IMGDB.get(im.ref);
        if (!b) throw new Error("картинка общего плана не найдена в памяти программы");
        const { ref, ...rest } = im;
        o.overviewImages.push({ ...rest, jpeg: "data:image/jpeg;base64," + bytesToB64(b) });
      } else o.overviewImages.push(im);
    }
  }
  return o;
}
{
  const open1 = $("btnSettings").onclick;
  $("btnSettings").onclick = () => {
    rsSettingsFill();
    open1();
  };
}
// 4.7.1: имя этого ПК и окно «ПК в синхронизации»
{
  const fill0 = rsSettingsFill;
  rsSettingsFill = function () {
    fill0();
    $("rsName").value = rsDevice().name;
    $("rsDevBtn").disabled = !rsOn();
  };
}
$("rsName").addEventListener("change", () => {
  rsSetDeviceName($("rsName").value);
  $("rsName").value = rsDevice().name;
});
const rsAgo = (t) => {
  const m = Math.round((Date.now() - t) / 6e4);
  if (m < 2) return i18nL("сейчас на связи");
  if (m < 60) return m + " " + i18nL("мин назад");
  return recentWhen(t);
};
async function rsDevRender() {
  const box = $("rsDevList");
  box.innerHTML = '<div class="recent-empty">' + i18nL("Загружаю список…") + "</div>";
  let list;
  try {
    await rsTouch(true);
    list = (await rsDevicesRead()).list;
  } catch (e) {
    box.innerHTML = "";
    const er = document.createElement("div");
    er.className = "recent-empty";
    er.textContent = i18nL("Ошибка: ") + e.message;
    box.appendChild(er);
    return;
  }
  box.innerHTML = "";
  if (!list.length) box.innerHTML = '<div class="recent-empty">' + i18nL("Пока ни один ПК не подключён") + "</div>";
  const me = rsDevice().id;
  list.sort((a, b) => (b.id === me) - (a.id === me) || b.last - a.last);
  for (const d of list) {
    const r = document.createElement("div"), ic = document.createElement("div"), info = document.createElement("div"), b = document.createElement("b"), n = document.createElement("span");
    r.className = "rs-dev";
    ic.className = "rs-ic";
    ic.textContent = d.platform === "Mac" ? "💻" : d.platform === "Android" ? "📱" : d.platform === "Браузер" ? "🌐" : "🖥";
    n.className = "rs-n no-i18n";
    n.textContent = d.name || "—";
    b.appendChild(n);
    if (d.id === me) {
      const t = document.createElement("span");
      t.className = "rs-me";
      t.textContent = i18nL("этот ПК");
      b.appendChild(t);
    }
    const h1 = document.createElement("p"), h2 = document.createElement("p");
    h1.className = h2.className = "hint";
    h1.textContent = [d.platform === "Браузер" ? i18nL("Браузер") : d.platform, d.ver ? i18nL("версия") + " " + d.ver : ""].filter(Boolean).join(" · ");
    h2.textContent = (Date.now() - d.last < 2 * 6e4 ? "● " : "") + rsAgo(d.last) + (d.first ? " · " + i18nL("подключён") + " " + recentWhen(d.first) : "");
    if (Date.now() - d.last < 2 * 6e4) h2.classList.add("rs-on");
    info.append(b, h1, h2);
    const x = document.createElement("button");
    x.className = "b sq";
    x.textContent = "×";
    x.title = i18nL("Убрать из списка");
    x.hidden = d.id === me;
    x.onclick = async () => {
      // 4.7.4: убрать ПК — функция администратора, только с кодом
      if (!await rsNeedAdmin(i18nL("Убрать из синхронизации: ") + (d.name || ""))) return;
      await rsForgetDevice(d.id);
      rsDevRender();
    };
    r.append(ic, info, x);
    box.appendChild(r);
  }
}
$("rsDevBtn").onclick = () => {
  $("rsDevDlg").hidden = false;
  rsDevRender();
};
$("rsDevRefresh").onclick = () => rsDevRender();
$("rsDevClose").onclick = () => $("rsDevDlg").hidden = true;
$("rsDevDlg").addEventListener("click", (e) => {
  if (e.target === $("rsDevDlg")) $("rsDevDlg").hidden = true;
});
// 4.7.4: окно «Функция администратора» — код для удаления ПК из синхронизации
const RS_ADM = "9vgsw"; // хэш кода
const rsAdmHash = (t) => {
  let h = 7;
  for (const c of String(t)) h = (h * 131 + c.charCodeAt(0)) % 60466176;
  return h.toString(36);
};
function rsAdminCode(name) {
  return new Promise((res) => {
    const box = $("rsAdm"), inp = $("rsAdmCode"), msg = $("rsAdmMsg");
    $("rsAdmWhat").textContent = name || "";
    inp.value = "";
    msg.textContent = "";
    box.hidden = false;
    setTimeout(() => inp.focus(), 30);
    const done = (ok) => {
      box.hidden = true;
      $("rsAdmOk").onclick = $("rsAdmCancel").onclick = inp.onkeydown = null;
      res(ok);
    };
    $("rsAdmOk").onclick = () => {
      if (rsAdmHash(inp.value.trim()) === RS_ADM) return done(true);
      msg.textContent = i18nL("Неверный пароль");
      inp.select();
    };
    $("rsAdmCancel").onclick = () => done(false);
    inp.onkeydown = (e) => {
      if (e.key === "Enter") $("rsAdmOk").onclick();
      if (e.key === "Escape") done(false);
    };
  });
}
// 4.7.5: режим администратора на этом ПК (⚙ Настройки → «Пароль администратора»).
// Без него удаление ПК из синхронизации и удаление проектов из «Последних» спрашивают пароль.
const ADM_KEY = "ledmask.admin";
function rsIsAdmin() {
  try {
    return localStorage.getItem(ADM_KEY) === RS_ADM;
  } catch (e) {
    return false;
  }
}
async function rsNeedAdmin(what) {
  return rsIsAdmin() || await rsAdminCode(what);
}
function admSync() {
  const on = rsIsAdmin();
  $("admIn").hidden = on;
  $("admOn").hidden = !on;
  $("admPass").value = "";
}
$("admLogin").onclick = () => {
  if (rsAdmHash($("admPass").value.trim()) !== RS_ADM) {
    $("admMsg").textContent = i18nL("Неверный пароль");
    $("admPass").select();
    return;
  }
  try {
    localStorage.setItem(ADM_KEY, RS_ADM);
  } catch (e) {
  }
  $("admMsg").textContent = "";
  admSync();
  status("Режим администратора включён на этом ПК", true);
};
$("admPass").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("admLogin").onclick();
});
$("admLogout").onclick = () => {
  try {
    localStorage.removeItem(ADM_KEY);
  } catch (e) {
  }
  admSync();
  status("Режим администратора выключен", true);
};
{
  const fill2 = rsSettingsFill;
  rsSettingsFill = function () {
    fill2();
    $("admMsg").textContent = "";
    admSync();
  };
}
