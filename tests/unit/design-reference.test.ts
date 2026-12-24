import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");
const baseline = JSON.parse(readFileSync("tests/unit/design-reference.json", "utf8"));

/** Solo valores de diseño globales. El resto se revisa en las capturas de CI. */
function properties(source: string) {
  const out: Record<string, string[]> = {};
  for (const match of source.matchAll(/^\s*--(accent(?:-[\w-]+)?|radius-[\w-]+|surface(?:-[\w-]+)?|text-[1-4]|spacing(?:-[\w-]+)?):\s*([^;]+);/gm)) {
    (out[match[1]!] ??= []).push(match[2]!.trim());
  }
  return out;
}

it("el cambio de paleta y medidas requiere revisar la referencia de diseño", () => {
  expect(properties(css)).toEqual(baseline);
});

it("detecta una diferencia intencional de color y de radio", () => {
  expect(properties(css.replace("--accent: #0e7c80", "--accent: #ffffff"))).not.toEqual(baseline);
  expect(properties(css.replace("--radius-control: 8px", "--radius-control: 19px"))).not.toEqual(baseline);
});
