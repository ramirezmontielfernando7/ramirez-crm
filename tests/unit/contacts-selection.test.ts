import { describe, expect, it } from "vitest";
import { changeSelection, MAX_SELECTION, pageSelection } from "@/components/contacts/selection";

const contacts = Array.from({ length: 131 }, (_, i) => ({ id: String(i) }));
const first = contacts.slice(0, 50);
const second = contacts.slice(50, 100);
const last = contacts.slice(100);
const ids = (rows: typeof contacts) => rows.map(({ id }) => id);

describe("Selección paginada de contactos", () => {
  it("distingue dos páginas del mismo tamaño y una última página incompleta", () => {
    const selected = new Set(ids(first));
    expect(pageSelection(selected, first)).toMatchObject({ all: true, mixed: false, outside: 0 });
    expect(pageSelection(selected, second)).toMatchObject({ all: false, mixed: false, outside: 50 });
    expect(pageSelection(selected, last)).toMatchObject({ all: false, mixed: false, outside: 50 });
    expect(pageSelection(new Set(), [])).toMatchObject({ all: false, mixed: false, outside: 0 });
  });

  it("reconoce una selección mixta incluso si el total coincide con el tamaño de página", () => {
    const selected = new Set([...ids(first.slice(0, 49)), ...ids(second.slice(0, 1))]);
    expect(pageSelection(selected, second)).toMatchObject({ all: false, mixed: true, outside: 49 });
  });

  it("marca y desmarca solo la página solicitada, conservando las selecciones de otras páginas", () => {
    const initial = new Set(ids(first));
    const selected = changeSelection(initial, ids(last), true);
    expect(selected.size).toBe(81);
    expect(pageSelection(selected, last)).toMatchObject({ all: true, mixed: false, outside: 50 });
    expect(changeSelection(selected, ids(first), false)).toEqual(new Set(ids(last)));
    expect(initial.size).toBe(50);
  });

  it("respeta el máximo de la API sin añadir una página parcial", () => {
    const selected = new Set(Array.from({ length: MAX_SELECTION - 1 }, (_, i) => `other-${i}`));
    expect(pageSelection(selected, first).canAddPage).toBe(false);
    expect(changeSelection(selected, ids(first), true)).toEqual(selected);
    const firstId = ids(first.slice(0, 1));
    const full = changeSelection(selected, firstId, true);
    expect(full.size).toBe(500);
    expect(changeSelection(full, ids(first.slice(1, 2)), true)).toEqual(full);
    expect(changeSelection(full, firstId, false)).toEqual(selected);
  });
});
