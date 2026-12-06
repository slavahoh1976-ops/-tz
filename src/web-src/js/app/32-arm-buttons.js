// 4.6.14: подтверждение как в «Генераторе масок»: первое нажатие — кнопка краснеет и спрашивает «Точно …?»,
// второе (в течение 4 с) — действие без лишнего окна. Нажатие из меню или с клавиатуры кодом — как раньше, с окном.
const ARM_BTNS = { btnNewProj: "Точно новый?", btnDelScreen: "Точно?", cDel: "Точно?", oDel: "Точно?", fDelete: "Точно?", oSlClear: "Точно удалить все?", recentClear: "Точно очистить?" };
let armPass = false;
// обработчик кнопки спрашивает «Да/Нет» — если кнопку уже подтвердили вторым нажатием, окно не нужно
function armedOk() {
  if (!armPass) return false;
  armPass = false;
  return true;
}
function armDisarm(b) {
  clearTimeout(b._armT);
  if (!b.classList.contains("arm")) return;
  b.classList.remove("arm");
  b.textContent = b._armTxt;
  if (b._armAria != null) b.setAttribute("aria-label", b._armAria);
}
for (const [id, q] of Object.entries(ARM_BTNS)) {
  const b = $(id);
  if (!b) continue;
  b.addEventListener("click", (e) => {
    if (!e.isTrusted || b.disabled) return;
    if (b.classList.contains("arm")) {
      armDisarm(b);
      armPass = true;
      setTimeout(() => armPass = false, 0);
      return; // дальше — обычный обработчик кнопки
    }
    e.stopImmediatePropagation();
    e.preventDefault();
    b._armTxt = b.textContent;
    b._armAria = b.getAttribute("aria-label");
    b.classList.add("arm");
    b.textContent = q;
    b._armT = setTimeout(() => armDisarm(b), 4000);
  }, true);
  b.addEventListener("blur", () => setTimeout(() => armDisarm(b), 150));
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") for (const id of Object.keys(ARM_BTNS)) if ($(id)) armDisarm($(id));
});
