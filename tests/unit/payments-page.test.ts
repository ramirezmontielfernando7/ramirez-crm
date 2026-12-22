import { it, expect } from "vitest";
import { paymentPage, paymentRange } from "@/lib/payments-page";

it("separa las páginas de históricos y descarta parámetros fuera de contrato", () => {
  const request = (q: string) => paymentPage("https://local.test/api/payments?" + q);
  expect(request("tab=paid&page=2&history=1")).toEqual({ tab: "paid", page: 2, history: 1 });
  for (const q of ["page=-1", "history=2.5", "page=NaN", "tab=invalid", "page=999999999"]) {
    expect(request(q)).toBeNull();
  }
});

it("la misma operación cambia de día en Cancún y UTC con extremo exclusivo", () => {
  const at = "2026-12-21T03:00:00.000Z";
  expect(paymentRange("2026-12-20", "2026-12-20", "America/Cancun")!.to! > at).toBe(true);
  expect(paymentRange("2026-12-20", "2026-12-20", "UTC")!.to! < at).toBe(true);
  expect(paymentRange("2026-12-21", "2026-12-20", "UTC")).toBeNull();
  expect(paymentRange("2026-03-08", "2026-03-08", "America/Tijuana")).toEqual({
    from: "2026-03-08T08:00:00.000Z", to: "2026-03-09T07:00:00.000Z",
  });
});
