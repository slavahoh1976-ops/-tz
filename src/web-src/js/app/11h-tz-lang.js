// 4.6.15: язык ТЗ — «Рус» / «Англ» / «Оба» (русское ТЗ + страница требований на английском сразу после русской).
// Английские шаблоны (тот же макет, текст переведён и проверен) и фоны первого листа волюметрика.
// Английские шаблоны хранятся только изменёнными частями (слайд, макет, фото кабинета) и накладываются на русские при первом обращении
const TPL_EN_D = { Resolume: "{{b64:templates/en/Resolume.diff.zip}}", D3: "{{b64:templates/en/D3.diff.zip}}", MP4: "{{b64:templates/en/MP4.diff.zip}}", Vol2: "{{b64:templates/en/Vol2.diff.zip}}", Vol3: "{{b64:templates/en/Vol3.diff.zip}}", Vol4: "{{b64:templates/en/Vol4.diff.zip}}" };
const TPL_EN = {};
async function tplEnPrep(label) {
  if (TPL_EN[label] || !TPL_EN_D[label] || !TPL[label]) return;
  const A = await unzip(b64ToBytes(TPL[label])), D = new Map((await unzip(b64ToBytes(TPL_EN_D[label]))).map((f) => [f.name, f.data]));
  const z = await zip(A.map((f) => D.has(f.name) ? { name: f.name, data: D.get(f.name) } : f));
  TPL_EN[label] = bytesToB64(new Uint8Array(await z.arrayBuffer()));
}
const PDF_BG_EN = {
  Vol2: "{{b64:pdf-backgrounds/en/Vol2.jpg}}", Vol3: "{{b64:pdf-backgrounds/en/Vol3.jpg}}", Vol4: "{{b64:pdf-backgrounds/en/Vol4.jpg}}",
  bare_Vol2: "{{b64:pdf-backgrounds/en/Vol2-bare.jpg}}", bare_Vol3: "{{b64:pdf-backgrounds/en/Vol3-bare.jpg}}", deco: "{{b64:pdf-backgrounds/en/deco.png}}"
};
const TZ_LANGS = [["ru", "Рус"], ["en", "Англ"]];
// 4.6.21: «Оба» убран; язык не выбран — как язык программы
const tzLang = () => {
  const l = typeof project !== "undefined" && project.tz ? project.tz.lang : "";
  return l === "en" || l === "ru" ? l : UI_EN ? "en" : "ru";
};
// основной язык документа: «Оба» — русский документ + одна английская страница требований
const tzMainEn = () => tzLang() === "en";
// ключ шаблона: «en|Resolume» — английские блоки первого листа (свои правки текста и положения)
const tzLbl = (label, en) => en ? "en|" + label : label;
const tzReal = (label) => String(label).replace(/^en\|/, "");
const tzSrc = (label, en) => en && TPL_EN[label] ? TPL_EN[label] : TPL[label];
const pdfBg = (key2, en) => en && PDF_BG_EN[key2] ? PDF_BG_EN[key2] : PDF_BG[key2];
// «ТЗ» в именах файлов; «Волюметрик 2 м» → «Volumetric_2m»
const tzWord = (en) => en ? "Spec" : "ТЗ";
const tzTagL = (label, en) => en ? tzTag(label).replace(/^Волюметрик_(\d)м$/, "Volumetric_$1m") : tzTag(label);

// ---- перевод подписей, которые программа пишет сама (только в английском ТЗ). Таблица — утверждённая.
// Сначала длинные фразы, потом куски, в конце — единицы. Названия экранов и свой текст не переводятся
// (в них нет этих фраз), кроме единиц «м/см/мм» после чисел.
const TZ_EN_RULES = [
  // нарезка — пояснение для контентщиков
  [/Внимание! Маска нарезана\./g, "Important! This mask is split into parts."],
  [/(^|\n|\*\*)Экран ([^\n]*?): /g, "$1Screen $2: "],
  [/(\d+)×(\d+) кабинетов по ([\d.,]+)×([\d.,]+) см — целиком (\d+)×(\d+) px\./g, "$1×$2 cabinets of $3×$4 cm — $5×$6 px in total."],
  [/Он слишком длинный, поэтому в маске для изготовления контента разрезан на (\d+) част(?:и|ей) по горизонтали и уложен частями друг под другом, как на маске \(/g, "It is too long, so in the content mask it is cut horizontally into $1 parts stacked one under another, as shown on the mask ("],
  [/Он слишком длинный, поэтому в маске для изготовления контента разрезан на (\d+) част(?:и|ей) по горизонтали и уложен частями со сдвигом, как на маске \(/g, "It is too long, so in the content mask it is cut horizontally into $1 parts laid out with offsets, as shown on the mask ("],
  [/Он слишком высокий, поэтому в маске для изготовления контента разрезан на (\d+) част(?:и|ей) по вертикали и уложен частями со сдвигом, как на маске \(/g, "It is too tall, so in the content mask it is cut vertically into $1 parts laid out with offsets, as shown on the mask ("],
  [/Он слишком высокий, поэтому в маске для изготовления контента разрезан на (\d+) част(?:и|ей) по вертикали и уложен частями рядом слева направо, как на маске \(/g, "It is too tall, so in the content mask it is cut vertically into $1 parts placed side by side from left to right, as shown on the mask ("],
  [/Делайте контент для всего экрана как одну картинку (\d+)×(\d+) px, затем разрежьте его по красным линиям разреза и сложите так же, как на маске — получится файл (\d+)×(\d+) px\./g, "Create the content for the whole screen as one $1×$2 px image, then cut it along the red cut lines and arrange the parts exactly as on the mask — the result is a $3×$4 px file."],
  [/Чёрное место «пусто — не заполнять» оставьте чёрным\./g, "Leave the black area marked “empty — do not fill” black."],
  [/Нарезка — исходная маска \(пример\)/g, "Split — original mask (example)"],
  [/Красным пунктиром отмечены места разреза, крупные метки режутся вместе с маской — по ним видно, какая часть с какой соединяется\. Это пример для контентщиков, отдельным файлом не сохраняется\./g, "The red dashed lines mark the cuts; the large markers are cut together with the mask and show which part joins which. This is an example for content creators and is not saved as a separate file."],
  [/часть (\d+) — /g, "part $1 — "],
  [/столбцы (\d+)–(\d+) слева/g, "columns $1–$2 from the left"],
  [/ряды (\d+)–(\d+) сверху/g, "rows $1–$2 from the top"],
  // нарезка — надписи на маске
  [/пусто — не заполнять/g, "empty — do not fill"],
  [/Часть (\d+) из (\d+)/g, "Part $1 of $2"],
  [/↳ продолжение части (\d+)/g, "↳ continuation of part $1"],
  [/✂ разрез — дальше часть (\d+)/g, "✂ cut — continued in part $1"],
  [/✂ разрез → часть (\d+)/g, "✂ cut → part $1"],
  [/исходник (\d+)×(\d+)/g, "original $1×$2"],
  [/ — нарезка на (\d+) част(?:и|ей)/g, " — split into $1 parts"],
  [/Съешь же ещё этих мягких французских булок, да выпей чаю/g, "The quick brown fox jumps over the lazy dog"],
  // «Информация»
  [/^Информация$/g, "Information"],
  [/\*\*Информация\*\*/g, "**Information**"],
  [/Разрешение экрана: /g, "Screen resolution: "],
  [/Физический размер: /g, "Physical size: "],
  [/ \(условно\)/g, " (assumed)"],
  [/Кабинетов всего: /g, "Total cabinets: "],
  [/Кабинеты: /g, "Cabinets: "],
  [/Кабинет: /g, "Cabinet: "],
  [/Панель: /g, "Panel: "],
  [/ · вертикально/g, " · portrait"],
  [/Панелей: /g, "Panels: "],
  [/Разрешение: /g, "Resolution: "],
  [/Трубка: /g, "Tube: "],
  [/Трубок: /g, "Tubes: "],
  [/Элемент: /g, "Element: "],
  [/Элементов: (\d+)×(\d+) \(всего (\d+)\)/g, "Elements: $1×$2 ($3 total)"],
  [/ · между элементами /g, " · gap between elements "],
  [/ \(по размеру: элемент /g, " (to scale: element "],
  [/ px, промежуток /g, " px, gap "],
  [/ \(по пикселям, вплотную\)/g, " (pixel by pixel, no gaps)"],
  [/ · масштаб ×/g, " · scale ×"],
  [/Купол \(domemaster\): /g, "Dome (domemaster): "],
  [/Угол обзора: /g, "Field of view: "],
  [/Шаг: азимут (\d+)° · высота (\d+)°/g, "Grid: azimuth $1° · elevation $2°"],
  [/Проектор: /g, "Projector: "],
  [/Проекторов: /g, "Projectors: "],
  [/Перекрытие: /g, "Overlap: "],
  [/Колец: (\d+) · кабинетов: (\d+)/g, "Rings: $1 · cabinets: $2"],
  [/ \(погашено (\d+)\)/g, " ($1 off)"],
  [/Кольцо (\d+): (\d+) шт · Ø /g, "Ring $1: $2 pcs · Ø "],
  // волюметрик
  [/Волюметрик: свой кабинет/g, "Volumetric: custom cabinet"],
  [/Волюметрик: /g, "Volumetric: "],
  [/Кабинетов: (\d+)×(\d+) \((\d+), погашено (\d+)\) · кабинет /g, "Cabinets: $1×$2 ($3, $4 off) · cabinet "],
  [/Кабинетов: (\d+)×(\d+) \((\d+)\) · кабинет /g, "Cabinets: $1×$2 ($3) · cabinet "],
  [/ см, нитей /g, " cm, strings "],
  [/Нитей: (\d+)×(\d+) = (\d+) · по (\d+) px, ([\d.,]+) м · всего (\d+) px/g, "Strings: $1×$2 = $3 · $4 px each, $5 m · $6 px total"],
  [/Размер: /g, "Size: "],
  [/ \(высота — длина нити\)/g, " (height = string length)"],
  [/DMX: нить (\d+) канал(?:а|ов)? · (\d+) нит\. в universe · (\d+) universe на кабинет · всего (\d+)/g, "DMX: $1 channels per string · $2 strings per universe · $3 universes per cabinet · $4 total"],
  [/ · Art-Net порт 6454 · Net 0 · Subnet 0/g, " · Art-Net port 6454 · Net 0 · Sub-Net 0"],
  [/Маска: по адресации \(нити подряд по коммутации\)/g, "Mask: by addressing (strings in cabling order)"],
  [/Маска: срезы по глубине \(срез 1 — передний ряд\)/g, "Mask: depth slices (slice 1 = front row)"],
  [/ · нить (\d+) м \((\d+) px\)/g, " · string $1 m ($2 px)"],
  [/ширина ([\d.,]+) × высота ([\d.,]+) × глубина ([\d.,]+) м/g, "width $1 × height $2 × depth $3 m"],
  [/3D-вид · (\d+) кабинетов · /g, "3D view · $1 cabinets · "],
  [/▲ ФРОНТ/g, "▲ FRONT"],
  [/^ширина /g, "width "], [/^высота /g, "height "], [/^глубина /g, "depth "],
  // проекция, виды масок
  [/ · портрет/g, " · portrait"],
  [/перекрытие (\d+) px/g, "overlap $1 px"],
  [/(^|  \|  )(проекция|ТВ-панели|волюметрик)(?=$|  \|  )/g, (m0, a, w) => a + { "проекция": "projection", "ТВ-панели": "TV panels", "волюметрик": "volumetric" }[w]],
  // подписи над картинками волюметрика и примером нарезки
  [/Коммутация  \|  /g, "Cabling  |  "],
  [/  \|  вид сверху/g, "  |  top view"],
  [/Вид снизу \(лицевая сторона\)/g, "Bottom view (front side)"],
  [/3D-вид  \|  /g, "3D view  |  "],
  [/ — исходная маска, красным — линии разреза \(пример\)/g, " — original mask, cut lines in red (example)"],
  // схемы волюметрика: коммутация (вид сверху) и адресация нитей (вид снизу)
  [/Коммутация кабинетов · /g, "Cabinet cabling · "],
  [/Адресация нитей · /g, "String addressing · "],
  [/вид снизу \(лицевая сторона\)/g, "bottom view (front side)"],
  [/вид сверху/g, "top view"],
  [/ФРОНТ ([▲▼])/g, "FRONT $1"],
  [/^ЗАД$/g, "REAR"], [/^ЛЕВО$/g, "LEFT"], [/^ПРАВО$/g, "RIGHT"], [/^ВХОД$/g, "INPUT"], [/^погашен$/g, "off"],
  [/^Кабинетов (\d+) из (\d+) · /g, "Cabinets: $1 of $2 · "],
  [/^Кабинетов (\d+) · /g, "Cabinets: $1 · "],
  [/ universe на кабинет · Art-Net 6454, Net 0, Subnet 0/g, " universes per cabinet · Art-Net 6454, Net 0, Sub-Net 0"],
  // названия по умолчанию
  [/^Общий план$/g, "Overview"],
  [/^Общее поле( \d+)?$/g, "Combined Field$1"],
  // шаг с запятой (волюметрик): «шаг 6,25» → «pitch 6.25»
  [/ · шаг ([\d]+),(\d+)/g, " · pitch $1.$2"], [/ · шаг /g, " · pitch "], [/ \(шаг /g, " (pitch "],
  // размеры: «8х4.5 м» (кириллическая х) → «8x4.5 m»; единицы после чисел
  [/(\d)х(\d)/g, "$1x$2"],
  [/(\d) мм\b/g, "$1 mm"], [/(\d) мм/g, "$1 mm"],
  [/(\d) см/g, "$1 cm"],
  [/(\d) м(?![А-Яа-яЁё])/g, "$1 m"]
];
let TZ_EN = false;
function tzEn(s) {
  if (typeof s !== "string" || !/[А-Яа-яЁё]/.test(s)) return s;
  let o = s;
  for (const [re, to] of TZ_EN_RULES) o = o.replace(re, to);
  return o;
}
// в превью и редакторе при «Англ» — тоже по-английски (подписи, «Информация», текст слайдов по умолчанию)
const tzT = (s) => TZ_EN || tzMainEn() ? tzEn(s) : s;
// на время сборки английского ТЗ: надписи масок, подписи под масками, «Информация» — по-английски
// (холст, запись вектором для PDF/SVG); редактор и превью проекта не трогаются
function tzEnBegin() {
  if (TZ_EN) return;
  TZ_EN = true;
  const wrap = (P) => {
    if (!P || P.__tzEn) return;
    const o = { f: P.fillText, s: P.strokeText, m: P.measureText };
    P.__tzEn = o;
    P.fillText = function(t, ...a) { return o.f.call(this, TZ_EN ? tzEn(t) : t, ...a); };
    P.strokeText = function(t, ...a) { return o.s.call(this, TZ_EN ? tzEn(t) : t, ...a); };
    P.measureText = function(t) { return o.m.call(this, TZ_EN ? tzEn(t) : t); };
  };
  wrap(CanvasRenderingContext2D.prototype);
  if (typeof OffscreenCanvasRenderingContext2D !== "undefined") wrap(OffscreenCanvasRenderingContext2D.prototype);
  if (typeof PdfVecCtx !== "undefined") wrap(PdfVecCtx.prototype);
}
function tzEnEnd() {
  TZ_EN = false;
  TZ_RU = false;
}

// ---- «Оба»: английская страница требований — вторым слайдом в русский PPTX (свой макет с английским адресом)
async function pptxInsertEnTitle(ruBytes, enBytes) {
  const A = await unzip(ruBytes), B = await unzip(enBytes);
  const am = new Map(A.map((f) => [f.name, f.data])), bm = new Map(B.map((f) => [f.name, f.data])), order = A.map((f) => f.name);
  const T = (m, n) => m.has(n) ? dec.decode(m.get(n)) : "";
  const put = (n, s) => {
    if (!am.has(n)) order.push(n);
    am.set(n, typeof s === "string" ? enc.encode(s) : s);
  };
  const nums = (re) => [...am.keys()].map((n) => (n.match(re) || [])[1]).filter(Boolean).map(Number);
  const nSlide = Math.max(0, ...nums(/^ppt\/slides\/slide(\d+)\.xml$/)) + 1, nLay = Math.max(0, ...nums(/^ppt\/slideLayouts\/slideLayout(\d+)\.xml$/)) + 1;
  const slideN = "ppt/slides/slide" + nSlide + ".xml", layN = "ppt/slideLayouts/slideLayout" + nLay + ".xml";
  // картинки английского слайда и макета — с новыми именами (en_…), чтобы не задеть русские
  const media = new Map();
  const relocate = (relsXml) => relsXml.replace(/Target="\.\.\/media\/([^"]+)"/g, (m0, f2) => {
    if (!media.has(f2)) {
      media.set(f2, "en_" + f2);
      put("ppt/media/en_" + f2, bm.get("ppt/media/" + f2));
    }
    return 'Target="../media/' + media.get(f2) + '"';
  });
  // макет: тот, на который ссылается слайд 1 английского шаблона
  const s1rels = T(bm, "ppt/slides/_rels/slide1.xml.rels"), layRel = (s1rels.match(/Target="\.\.\/slideLayouts\/(slideLayout\d+\.xml)"/) || [])[1] || "slideLayout1.xml";
  put(layN, bm.get("ppt/slideLayouts/" + layRel));
  put("ppt/slideLayouts/_rels/slideLayout" + nLay + ".xml.rels", relocate(T(bm, "ppt/slideLayouts/_rels/" + layRel + ".rels")));
  put(slideN, bm.get("ppt/slides/slide1.xml"));
  put("ppt/slides/_rels/slide" + nSlide + ".xml.rels", relocate(s1rels).replace(/Target="\.\.\/slideLayouts\/slideLayout\d+\.xml"/, 'Target="../slideLayouts/slideLayout' + nLay + '.xml"'));
  // мастер: новый макет в списке
  const mRels = "ppt/slideMasters/_rels/slideMaster1.xml.rels";
  let mr = T(am, mRels);
  const mid = "rIdEnLay" + nLay;
  mr = mr.replace("</Relationships>", '<Relationship Id="' + mid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout' + nLay + '.xml"/></Relationships>');
  put(mRels, mr);
  let mx = T(am, "ppt/slideMasters/slideMaster1.xml");
  const ids = [...mx.matchAll(/<p:sldLayoutId id="(\d+)"/g)].map((m) => +m[1]), allIds = [...T(am, "ppt/presentation.xml").matchAll(/<p:sldMasterId id="(\d+)"/g)].map((m) => +m[1]);
  const lid = Math.max(2147483649, ...ids, ...allIds) + 1;
  mx = mx.replace("</p:sldLayoutIdLst>", '<p:sldLayoutId id="' + lid + '" r:id="' + mid + '"/></p:sldLayoutIdLst>');
  put("ppt/slideMasters/slideMaster1.xml", mx);
  // типы содержимого
  let ct = T(am, "[Content_Types].xml");
  ct = ct.replace("</Types>", '<Override PartName="/' + slideN + '" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/' + layN + '" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/></Types>');
  for (const f2 of media.values()) {
    const ext = f2.split(".").pop().toLowerCase();
    if (!new RegExp('<Default Extension="' + ext + '"', "i").test(ct)) ct = ct.replace("</Types>", '<Default Extension="' + ext + '" ContentType="image/' + (ext === "jpg" ? "jpeg" : ext) + '"/></Types>');
  }
  put("[Content_Types].xml", ct);
  // презентация: слайд — вторым, сразу после русского листа требований
  let pr = T(am, "ppt/_rels/presentation.xml.rels");
  const rid = "rIdEnTitle";
  pr = pr.replace("</Relationships>", '<Relationship Id="' + rid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + nSlide + '.xml"/></Relationships>');
  put("ppt/_rels/presentation.xml.rels", pr);
  let px = T(am, "ppt/presentation.xml");
  const sids = [...px.matchAll(/<p:sldId id="(\d+)"/g)].map((m) => +m[1]), sid = Math.max(255, ...sids) + 1;
  px = px.replace(/(<p:sldIdLst>\s*<p:sldId [^>]*\/>)/, '$1<p:sldId id="' + sid + '" r:id="' + rid + '"/>');
  put("ppt/presentation.xml", px);
  // docProps/app.xml: число слайдов
  if (am.has("docProps/app.xml")) put("docProps/app.xml", T(am, "docProps/app.xml").replace(/<Slides>(\d+)<\/Slides>/, (m0, n) => "<Slides>" + (+n + 1) + "</Slides>"));
  return await zip(order.map((n) => ({ name: n, data: am.get(n) })));
}

// английский PPTX: язык текста — en-US (проверка орфографии в PowerPoint/Keynote)
async function pptxLangEn(bytes) {
  const A = await unzip(bytes);
  return await zip(A.map((f) => /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(f.name) ? { name: f.name, data: enc.encode(dec.decode(f.data).replace(/\blang="ru-RU"/g, 'lang="en-US"')) } : f)).then((z) => z.arrayBuffer ? z.arrayBuffer() : z).then((b) => new Uint8Array(b));
}
