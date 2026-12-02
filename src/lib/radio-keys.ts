import type { KeyboardEvent } from "react";

/**
 * Flechas dentro de un grupo `role="radiogroup"` (Codex V-PERS-02 / V-ETIQ-02):
 * ←/↑ anterior, →/↓ siguiente (con vuelta), Inicio/Fin. Mueve el foco y
 * «elige» la opción como lo hace un radio nativo; elegir NO guarda nada, solo
 * cambia el borrador de la pantalla. Tab y Espacio siguen funcionando igual.
 */
export function radioGroupKeyDown(e: KeyboardEvent<HTMLElement>): void {
  const keys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const radios = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
    (r) => !r.hasAttribute("disabled") && r.getAttribute("aria-disabled") !== "true"
  );
  if (radios.length === 0) return;
  const at = radios.findIndex((r) => r === document.activeElement);
  let next: number;
  if (e.key === "Home") next = 0;
  else if (e.key === "End") next = radios.length - 1;
  else if (e.key === "ArrowDown" || e.key === "ArrowRight") next = at < 0 ? 0 : (at + 1) % radios.length;
  else next = at < 0 ? radios.length - 1 : (at - 1 + radios.length) % radios.length;
  e.preventDefault();
  const target = radios[next]!;
  target.focus();
  target.click();
}
