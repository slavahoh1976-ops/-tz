// 4.6.21: язык программы (Русский / English). Хранится в браузере (localStorage «ledmask.lang»), не в проекте.
// Перевод — по словарю I18N_PAIRS: сначала строка целиком, потом известные куски сообщений (длинные — первыми),
// потом правила английского ТЗ (единицы «м/см/мм», фразы нарезки). Свои названия экранов, полей и тексты
// пользователя не переводятся — они закрываются перед подстановкой кусков.
let UI_LANG = "ru";
try {
  UI_LANG = localStorage.getItem("ledmask.lang") === "en" ? "en" : "ru";
} catch (e) {}
let UI_EN = UI_LANG === "en";
// на время сборки русского ТЗ в английской программе: маски и подписи — по-русски
let TZ_RU = false;
const I18N_CYR = /[А-Яа-яЁё]/;
const i18nNorm = (s) => String(s).replace(/\s+/g, " ").trim();
const I18N_EX = new Map();
// куски сообщений: индекс по первому слову (или первому знаку), внутри — длинные первыми
const I18N_IDX_L = new Map(), I18N_IDX = new Map();
const I18N_LT = /[А-Яа-яЁёA-Za-z]/;
const i18nTok = (s, i) => {
  if (!I18N_LT.test(s[i])) return s[i];
  let j = i;
  while (j < s.length && I18N_LT.test(s[j])) j++;
  return s.slice(i, j);
};
(function() {
  const fr = [];
  for (const p of I18N_PAIRS) {
    I18N_EX.set(p[0], p[1]);
    // куском подставляем только строки из 3+ букв (одиночные буквы и окончания — только целиком)
    if (p[0].replace(/[^А-Яа-яЁёA-Za-z]/g, "").length >= 3) fr.push(p[0]);
  }
  fr.sort((a, b) => b.length - a.length);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
  for (const f of fr) {
    const it = { f, re: null, end: I18N_LT.test(f[f.length - 1]) }, k = i18nTok(f, 0);
    it.mk = () => it.re || (it.re = new RegExp(esc(f) + (it.end ? "(?![А-Яа-яЁёA-Za-z])" : ""), "y"));
    for (const M of f.length >= 16 ? [I18N_IDX_L, I18N_IDX] : [I18N_IDX]) {
      if (!M.has(k)) M.set(k, []);
      M.get(k).push(it);
    }
  }
})();
function i18nFrag(s, M) {
  let o = "", i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === " " || c === "\n" || c === "\t") {
      o += c;
      i++;
      continue;
    }
    const tk = i18nTok(s, i), cs = M.get(tk);
    let hit = false;
    if (cs) for (const it of cs) {
      const re = it.mk();
      re.lastIndex = i;
      const m = re.exec(s);
      if (!m) continue;
      const t = I18N_EX.get(i18nNorm(m[0]));
      if (t == null) continue;
      o += t;
      i = re.lastIndex;
      hit = true;
      break;
    }
    if (!hit) {
      o += tk;
      i += tk.length;
    }
  }
  return o;
}
// названия по умолчанию («Нарезка 2», «Мэппинг 1», «Часть 3»…) — переводятся, остальные свои строки — нет
const I18N_DEF = /^(Нарезка|Мэппинг|Часть|Общее поле|Кольцо|Проект|Поле|Выход|Слайс|Группа)(:? .*| \d+)?$/;
let I18N_USR = [], I18N_USR_T = 0, I18N_USR_P = null;
function i18nUserStrs() {
  const now = Date.now(), P = typeof project !== "undefined" ? project : null;
  if (P === I18N_USR_P && now - I18N_USR_T < 800) return I18N_USR;
  I18N_USR_P = P;
  I18N_USR_T = now;
  const out = new Set(), KEY = /^(name|text|title|t|txt|label|cap|caption|lines|note|desc|l\d)$/;
  const take = (v) => {
    if (typeof v !== "string") return;
    for (const line of v.split(/\n/)) {
      const s = line.trim();
      if (s.length >= 2 && I18N_CYR.test(s) && !I18N_DEF.test(s) && !I18N_EX.has(i18nNorm(s))) out.add(s);
    }
  };
  const walk = (o, d) => {
    if (!o || typeof o !== "object" || d > 7) return;
    if (Array.isArray(o)) {
      if (o.length > 3000) return;
      for (const v of o) walk(v, d + 1);
      return;
    }
    for (const k in o) {
      const v = o[k];
      if (KEY.test(k)) {
        if (Array.isArray(v)) v.forEach(take);
        else take(v);
      }
      if (v && typeof v === "object") walk(v, d + 1);
    }
  };
  try {
    walk(P, 0);
  } catch (e) {}
  I18N_USR = [...out].sort((a, b) => b.length - a.length).slice(0, 400);
  return I18N_USR;
}
function i18nTr(s) {
  if (typeof s !== "string" || !I18N_CYR.test(s)) return s;
  const k = i18nNorm(s), e = I18N_EX.get(k);
  if (e != null) return s.replace(/^(\s*)[\s\S]*?(\s*)$/, (m0, a, b) => a + e + b);
  const usr = i18nUserStrs(), keep = [];
  let o = s;
  for (const u of usr) {
    if (o.indexOf(u) < 0) continue;
    if (o.trim() === u) return s;
    o = o.split(u).join("\uE000" + keep.length + "\uE001");
    keep.push(u);
  }
  if (typeof tzEn === "function") o = tzEn(o);
  o = i18nFrag(o, I18N_IDX_L);
  if (I18N_CYR.test(o)) o = i18nFrag(o, I18N_IDX);
  // «12 шт» → «12 pcs»
  if (I18N_CYR.test(o)) o = o.replace(/(\d)\s*шт\.?(?![А-Яа-яЁё])/g, "$1 pcs");
  if (keep.length) o = o.replace(/\uE000(\d+)\uE001/g, (m0, n) => keep[+n]);
  return o;
}
// надписи на холстах (маски, поле, нарезка, мэппинг, превью ТЗ, PNG): по языку программы;
// при сборке английского ТЗ — по-английски всегда, при сборке русского — по-русски всегда
const i18nCv = () => typeof TZ_EN !== "undefined" && TZ_EN || UI_EN && !TZ_RU;
(function() {
  const wrap = (P) => {
    if (!P || P.__i18n) return;
    const o = { f: P.fillText, s: P.strokeText, m: P.measureText };
    P.__i18n = o;
    P.fillText = function(t, ...a) {
      return o.f.call(this, i18nCv() ? i18nTr(t) : t, ...a);
    };
    P.strokeText = function(t, ...a) {
      return o.s.call(this, i18nCv() ? i18nTr(t) : t, ...a);
    };
    P.measureText = function(t) {
      return o.m.call(this, i18nCv() ? i18nTr(t) : t);
    };
  };
  if (typeof CanvasRenderingContext2D !== "undefined") wrap(CanvasRenderingContext2D.prototype);
  if (typeof OffscreenCanvasRenderingContext2D !== "undefined") wrap(OffscreenCanvasRenderingContext2D.prototype);
  window.__i18nWrap = wrap;
})();
// строки, которые программа показывает не через DOM (подтверждения браузера и т. п.)
const i18nL = (s) => UI_EN ? i18nTr(s) : s;
