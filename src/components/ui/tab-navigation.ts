import type { KeyboardEvent } from "react";

/** Las pestañas de estos paneles se activan al recibir foco con las flechas. */
export function navigateTabs(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const tabs = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
    'button[role="tab"]:not(:disabled)'
  ) ?? []);
  const index = tabs.indexOf(event.currentTarget);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case "ArrowRight": next = (index + 1) % tabs.length; break;
    case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
    case "Home": next = 0; break;
    case "End": next = tabs.length - 1; break;
    default: return;
  }
  event.preventDefault();
  tabs[next]?.focus();
  tabs[next]?.click();
}
