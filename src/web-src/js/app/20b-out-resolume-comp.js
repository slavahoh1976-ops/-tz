// ===== 3.0.75: Resolume Arena — композиция (.avc) + Advanced Output одним архивом =====
// Композиция нужного размера, каждая маска — на своём слое (маска 1 — Слой 1, как в пресете Advanced Output:
// слайс берёт картинку со «Слоя N»). Формат композиции официально не описан; структура повторяет настоящие
// файлы Arena 7.13–7.22 (composition, слой, колода, клип-картинка). Пути к картинкам — относительные
// (compositionIsRelative="1", как у композиций, собранных Media Manager → Collect): .avc и папка masks лежат рядом,
// и Arena находит файлы на любом компьютере. Разделитель путей у Windows и Mac разный — в архиве два .avc.
// 4.6.27: картинка слоя — оригинальная маска (её разрешение, имя как в ТЗ); Arena ставит её по центру 1:1.
// Режим слоя — Add (как по умолчанию в Arena 7.13): чёрное в маске не закрывает нижние слои.
function resCompXml(o, name, W, H, layers, win) {
  let id = Date.now();
  const T = (k) => "\t".repeat(k), E = resXmlEsc, nm = E(name), deckId = id++, cols = 4;
  const sep = win ? "\\" : "/", rel = (f) => "." + sep + "masks" + sep + f;
  const PR = (k, n, v) => [T(k) + '<ParamRange name="' + n + '" T="DOUBLE" default="' + v + '" value="' + v + '">', T(k + 1) + '<PhaseSourceStatic name="PhaseSourceStatic"/>', T(k) + "</ParamRange>"];
  const transform = (k) => [
    T(k) + '<RenderPass name="RenderPassChain" type="RenderPassChain" uniqueTypeId="RenderPassChain" uniqueId="' + id++ + '" baseType="RenderPassChain">',
    T(k + 1) + '<RenderPass storage="0" name="Transform" type="TransformEffect" uniqueTypeId="17122039101699797593" uniqueId="' + id++ + '" baseType="Effect" index="0">',
    T(k + 2) + '<View name="View" bCanBeDisabled="0" bCanBeRemoved="0"/>',
    T(k + 1) + "</RenderPass>",
    T(k) + "</RenderPass>"
  ];
  const L = [];
  L.push('<?xml version="1.0" encoding="utf-8"?>');
  L.push('<Composition name="Composition" uniqueId="' + id++ + '" numDecks="1" currentDeckIndex="0" numLayers="' + layers.length + '" numColumns="' + cols + '" compositionIsRelative="1">');
  // версия 7.13: такие композиции открывают 7.13 и все более новые 7.x (как пресет Advanced Output)
  L.push(T(1) + '<versionInfo name="Resolume Arena" majorVersion="7" minorVersion="13" microVersion="2" revision="17774"/>');
  L.push(T(1) + '<CompositionInfo name="' + nm + '" description="LED Pixel Mask Generator ' + E(APP_VERSION) + '" width="' + W + '" height="' + H + '">');
  L.push(T(2) + '<DeckInfo name="Masks" id="' + deckId + '" closed="0"/>');
  L.push(T(1) + "</CompositionInfo>");
  L.push(T(1) + '<Params name="Params">');
  L.push(T(2) + '<Param name="Name" T="STRING" default="" value="' + nm + '"/>');
  L.push(T(1) + "</Params>");
  L.push(T(1) + '<AudioTrack name="AudioTrack">');
  L.push(T(2) + '<AudioEffectChain name="AudioEffectChain"/>');
  L.push(T(1) + "</AudioTrack>");
  L.push(T(1) + '<VideoTrack name="VideoTrack">');
  L.push(T(2) + '<Params name="Params">', ...PR(3, "Width", W), ...PR(3, "Height", H), T(2) + "</Params>");
  L.push(...transform(2));
  L.push(T(2) + '<ChoosableMixer name="Blend"/>');
  L.push(T(1) + "</VideoTrack>");
  layers.forEach((ly, i) => {
    L.push(T(1) + '<Layer uniqueId="' + id++ + '" layerIndex="' + i + '">');
    L.push(T(2) + '<Params name="Params">');
    L.push(T(3) + '<Param name="Name" T="STRING" default="" value="' + E(ly.name) + '"/>');
    // маска видна сразу после открытия композиции
    L.push(T(3) + '<Param name="Trigger first clip on load" T="BOOL" default="0" value="1"/>');
    L.push(T(2) + "</Params>");
    L.push(T(2) + '<ClipTransition name="ClipTransition"/>');
    L.push(T(2) + '<LayerView name="LayerView">', T(3) + '<FoldParams name="FoldParams"/>', T(2) + "</LayerView>");
    L.push(T(2) + '<AudioTrack name="AudioTrack">', T(3) + '<AudioEffectChain name="AudioEffectChain"/>', T(2) + "</AudioTrack>");
    L.push(T(2) + '<VideoTrack name="VideoTrack">');
    L.push(T(3) + '<Params name="Params">', ...PR(4, "Width", W), ...PR(4, "Height", H), T(3) + "</Params>");
    L.push(...transform(3));
    L.push(T(3) + '<ChoosableMixer name="Blend">');
    L.push(T(4) + '<Params name="Params">', T(5) + '<ParamChoice name="Blend Mode" T="UINT64" default="67464114" value="67464114" storeChoices="0"/>', T(4) + "</Params>");
    L.push(T(4) + '<RenderPass name="Add" type="Add" uniqueTypeId="A005" uniqueId="' + id++ + '" baseType="Mixer"/>');
    L.push(T(3) + "</ChoosableMixer>");
    L.push(T(3) + '<ChoosableMixer name="Transition">');
    L.push(T(4) + '<Params name="Params">', T(5) + '<ParamChoice name="Blend Mode" T="UINT64" default="0" value="67464115" storeChoices="0"/>', T(4) + "</Params>");
    L.push(T(4) + '<RenderPass name="Alpha" type="Alpha" uniqueTypeId="A006" uniqueId="' + id++ + '" baseType="Mixer"/>');
    L.push(T(3) + "</ChoosableMixer>");
    L.push(T(2) + "</VideoTrack>");
    L.push(T(1) + "</Layer>");
  });
  L.push(T(1) + '<Deck name="Deck" uniqueId="' + deckId + '" closed="0" numLayersWithContent="' + layers.length + '" numColumnsWithContent="1" numLayers="' + layers.length + '" numColumns="' + cols + '" deckIndex="0">');
  L.push(T(2) + '<Params name="Params">', T(3) + '<Param name="Name" T="STRING" default="empty" value="Masks"/>', T(2) + "</Params>");
  for (let c = 0; c < cols; c++) L.push(T(2) + '<Column uniqueId="' + id++ + '" columnIndex="' + c + '"/>');
  layers.forEach((ly, i) => {
    const f = E(rel(ly.file)), cn = E(ly.name);
    L.push(T(2) + '<Clip name="Clip" uniqueId="' + id++ + '" layerIndex="' + i + '" columnIndex="0">');
    L.push(T(3) + "<PreloadData>", T(4) + '<VideoFile value="' + f + '"/>', T(3) + "</PreloadData>");
    L.push(T(3) + '<Params name="Params">');
    L.push(T(4) + '<Param name="Name" T="STRING" default="' + cn + '" value="' + cn + '"/>');
    L.push(T(4) + '<ParamChoice name="TransportType" default="0" value="0" storeChoices="0"/>');
    L.push(T(3) + "</Params>");
    // картинка: длительность 1 с, как у неподвижных картинок в настоящих композициях
    L.push(T(3) + '<Transport name="Transport">', T(4) + '<Params name="Params">');
    L.push(T(5) + '<ParamRange name="Position" T="DOUBLE" default="0" value="0">');
    L.push(T(6) + '<DurationSource name="DurationSource" defaultDuration="1s"/>');
    L.push(T(6) + '<PhaseSourceTransportTimeline name="PhaseSourceTransportTimeline" phase="0" defaultMillisecondsDuration="1000" defaultBeatsDuration="2">');
    L.push(T(7) + '<Params name="Params">', T(8) + '<ParamRange name="Max Distance" altName="Distance" T="DOUBLE" default="1" value="1">', T(9) + '<PhaseSourceStatic name="PhaseSourceStatic"/>', T(8) + "</ParamRange>", T(7) + "</Params>");
    L.push(T(7) + '<Beats_d name="Beats_d" numDetectedBeats="-1" numManualBeats="2" detectedTempo="-1"/>');
    L.push(T(6) + "</PhaseSourceTransportTimeline>");
    L.push(T(6) + '<ValueRange name="minMax" min="0" max="1000"/>');
    L.push(T(5) + "</ParamRange>", T(4) + "</Params>", T(3) + "</Transport>");
    L.push(T(3) + '<ClipView name="ClipView">', T(4) + '<FoldParams name="FoldParams"/>', T(3) + "</ClipView>");
    L.push(T(3) + '<VideoTrack name="VideoTrack" manualDuration="0">');
    L.push(T(4) + '<Params name="Params">', ...PR(5, "Width", ly.w || W), ...PR(5, "Height", ly.h || H));
    for (const ch of ["RScale", "GScale", "BScale", "AScale"]) L.push(T(5) + '<Param name="' + ch + '" T="BOOL" default="1" value="1"/>');
    L.push(T(4) + "</Params>");
    L.push(...transform(4));
    L.push(T(4) + '<ChoosableMixer name="Blend"/>');
    L.push(T(4) + "<PrimarySource>");
    L.push(T(5) + '<VideoSource name="VideoSource" width="' + (ly.w || W) + '" height="' + (ly.h || H) + '" type="VideoFormatReaderSource">');
    L.push(T(6) + '<RenderPass name="RenderPassChain" type="RenderPassChain" uniqueTypeId="RenderPassChain" uniqueId="' + id++ + '" baseType="RenderPassChain"/>');
    L.push(T(6) + '<VideoFormatReaderSource fileName="' + f + '"/>');
    L.push(T(5) + "</VideoSource>");
    L.push(T(4) + "</PrimarySource>");
    L.push(T(3) + "</VideoTrack>");
    L.push(T(2) + "</Clip>");
  });
  L.push(T(1) + "</Deck>");
  L.push("</Composition>", "");
  return L.join("\r\n");
}
// 4.6.27: картинки слоёв — оригинальные маски, как в ТЗ: своё разрешение, без фона композиции, то же имя файла.
// Arena ставит картинку по центру композиции в её родном разрешении — так же, как маска стоит в режиме «1:1 по центру».
// Каждая маска — на своём слое (в режиме «Композиция» слайсы всё равно берут картинку всей композиции).
async function resCompLayers(o, keys, byLayer, W, H) {
  const all = outSources(), out = [], uniq = uniqueNamer();
  for (let gi = 0; gi < keys.length; gi++) {
    const k = keys[gi], src = all.find((q) => q.k === k), id = k.slice(2);
    const label = outSrcShort(src && src.name) || "mask " + (gi + 1);
    busy("Resolume: маска ".concat(gi + 1, " из ", keys.length, "…"));
    await tick();
    let r = null, base = "";
    if (k[0] === "f") {
      const f = project.fields.find((q) => q.id === id);
      if (f) r = await renderFieldPNG(f), base = fieldFileBase(f);
    } else if (k[0] === "c") {
      const c = (project.cuts || []).find((q) => q.id === id);
      if (c) r = await renderCutPNG(c), base = cutFileBase(c);
    } else {
      const st = project.screens.find((q) => q.uid === id);
      if (st) r = await renderPNG(st), base = maskFileBase(st);
    }
    if (!r || !r.png) continue;
    const CM = outComp(o, k);
    out.push({ name: label, file: uniq(base) + ".png", png: r.png, w: r.w || (src ? src.w : W), h: r.h || (src ? src.h : H), CM });
  }
  return out;
}
async function outResolumeComp(o) {
  const r = outResolumeXml(o);
  if (!r || !r.slices) return status("Нет слайсов для выгрузки — разметьте источник", true);
  if (!await outExportCheck(o)) return;
  const keys = outAutoKeys(o), byLayer = outRoute(o) === "layers", W = r.W, H = r.H;
  try {
    const layers = await resCompLayers(o, keys, byLayer, W, H);
    const base = safeFile(o.name || "mapping", "mapping").slice(0, 80), dir = base + "/";
    const files = [
      { name: dir + base + "-windows.avc", data: new TextEncoder().encode(resCompXml(o, o.name || "Mapping", W, H, layers, true)) },
      { name: dir + base + "-mac.avc", data: new TextEncoder().encode(resCompXml(o, o.name || "Mapping", W, H, layers, false)) },
      { name: dir + base + "-advanced-output.xml", data: new TextEncoder().encode(r.xml) },
      ...layers.map((ly) => ({ name: dir + "masks/" + ly.file, data: ly.png }))
    ];
    const txt = [
      "Resolume Arena — композиция и Advanced Output «" + (o.name || "") + "» (LED Pixel Mask Generator " + APP_VERSION + ")", "",
      "Композиция " + W + "×" + H + ", слоёв: " + layers.length + " — каждая маска на своём слое (маска 1 — Слой 1)" + (byLayer ? "." : "; слайсы берут картинку всей композиции."),
      "В папке masks — оригинальные маски, как в ТЗ: их разрешение, без фона, те же имена. Arena ставит каждую по центру композиции 1:1.",
      ...layers.filter((ly) => ly.CM && (ly.CM.fit !== "native" || Math.abs(ly.CM.x * 2 + ly.w * ly.CM.sx - W) > 1 || Math.abs(ly.CM.y * 2 + ly.h * ly.CM.sy - H) > 1)).map((ly) => {
        const C = ly.CM, sc = (v) => +(v * 100).toFixed(2), px = Math.round(C.x + ly.w * C.sx / 2 - W / 2), py = Math.round(C.y + ly.h * C.sy / 2 - H / 2);
        return "  Слой «" + ly.name + "»: в мэппинге маска не 1:1 по центру — в Arena у клипа поставьте Transform: " + (Math.abs(C.sx - C.sy) < 1e-9 ? "Scale " + sc(C.sx) + "%" : "Scale W " + sc(C.sx) + "%, Scale H " + sc(C.sy) + "%") + (px || py ? ", Position X " + px + ", Position Y " + py : "") + ".";
      }),
      "",
      "1. Распакуйте папку «" + base + "» целиком (например, в «Документы / Resolume Arena / Compositions»).",
      "   Файл .avc и папка masks должны лежать рядом — пути к картинкам записаны относительно композиции.",
      "2. Arena: Composition → Open… → " + base + "-windows.avc (на Mac — " + base + "-mac.avc).",
      "   Композиция откроется размером " + W + "×" + H + ", маски уже на слоях и сразу видны.",
      "3. Скопируйте " + base + "-advanced-output.xml в «Документы / Resolume Arena / Presets / Advanced Output»",
      "   и выберите его в списке пресетов окна Advanced Output. Выходы приходят виртуальными — назначьте реальные.",
      "4. Если Arena пишет, что файлы не найдены: File → Media Manager → Locate All → папка masks.",
      "",
      "Формат композиции Resolume официально не описан: файл собран по образцу настоящих композиций Arena 7.13–7.22.",
      "Перед шоу откройте композицию и пресет в Arena и проверьте выходы.", ""
    ].join("\r\n");
    files.push({ name: dir + "README-RU.txt", data: new TextEncoder().encode(txt) });
    busy("Упаковка…");
    await tick();
    const z = await zip(files);
    busy("");
    const ok = await save(base + "-resolume.zip", z);
    if (ok !== false) status("Resolume: композиция ".concat(W, "×", H, ", слоёв ", layers.length, ", выходов ", r.screens, ", слайсов ", r.slices, ". Распакуйте папку целиком и откройте .avc в Arena."), true);
  } catch (e) {
    busy("");
    status("Ошибка: " + e.message, true);
  }
}
if ($("oResolumeComp")) $("oResolumeComp").onclick = () => {
  const o = OC();
  if (!o || !outSrc(o)) return status("Сначала выберите источник", true);
  outResolumeComp(o);
};
