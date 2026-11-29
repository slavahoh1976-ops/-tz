// ---- 3.1.14: проверка проекта перед ТЗ — одно окно со списком проблем; можно вернуться и исправить или сохранить как есть
function tzPreCheck(label) {
  const L = [], volOnly = /^Vol/.test(label || "");
  const q = (s) => "«" + (s || "—") + "»";
  const few = (a, f) => a.slice(0, 4).map(f).join(", ") + (a.length > 4 ? " и ещё " + (a.length - 4) : "");
  // маски, которых в ТЗ не будет нигде: не отмечены и не входят ни в общее поле, ни в нарезку
  const lost = project.screens.filter((st) => {
    const isVol = st.kind === "vol" && st.vol;
    if (!!isVol !== volOnly) return false;
    return !tzMaskOn(st) && !inAnyField(st.uid) && !inAnyCut(st.uid);
  });
  if (lost.length) L.push("Не отмечены в ТЗ (в ТЗ их не будет): " + few(lost, (st) => q(st.name || "screen")));
  if (!volOnly) for (const m of project.outs || []) {
    if (!tzOutOn(m)) continue;
    if (!outSrc(m)) {
      L.push("Мэппинг " + q(m.name) + ": не выбран источник — в ТЗ не попадёт");
      continue;
    }
    const empty = m.screens.filter((sc) => !m.slices.some((s) => s.on !== false && s.scr === sc.id));
    if (empty.length) L.push("Мэппинг " + q(m.name) + ": пустые выходы (без включённых слайсов) — " + few(empty, (sc) => q(sc.name)));
    const I = outIssues(m);
    for (const t of outIssueLines(I)) L.push("Мэппинг " + q(m.name) + ": " + t.charAt(0).toLowerCase() + t.slice(1));
  }
  return L;
}
// true — можно сохранять; false — пользователь вернулся исправлять
async function tzPreCheckAsk(label) {
  const L = tzPreCheck(label);
  if (!L.length) return true;
  const p = ask("Проверьте проект перед ТЗ", L.map((t) => "• " + t).join("\n"), "", "Сохранить как есть", false);
  $("modalCancel").textContent = "Вернуться и исправить";
  return !!await p;
}
