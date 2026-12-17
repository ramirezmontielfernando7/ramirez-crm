/* Prueba de componentes reales con datos locales, sin conexión a Stripe ni WhatsApp. */
import pw from "playwright";
import assert from "node:assert/strict";
import path from "node:path";
import * as esbuild from "esbuild";
const out = process.env.SPEI_OUTPUT || "/tmp";
(async () => {
  const src = `
import {ViewerProvider} from '@/components/viewer-context'
import {createRoot} from 'react-dom/client'
import {NewLinkDialog} from '@/components/payments/payments-client'
import {Transfers} from '@/components/payments/spei'
createRoot(document.getElementById("app")).render(<ViewerProvider userId="local" role="owner">{location.pathname==="/panel"?<main className="max-w-5xl mx-auto p-6"><h1 className="text-2xl font-semibold mb-5">Movimientos · Prueba local</h1><Transfers canManage/></main>:<NewLinkDialog onCancel={()=>{}} onCreated={()=>{}}/>}</ViewerProvider>)
`;
  const js = (
    await esbuild.build({
      stdin: { contents: src, loader: "tsx", resolveDir: process.cwd() },
      plugins: [
        {
          name: "router",
          setup(b) {
            b.onResolve({ filter: /^next\\?\/navigation$/ }, () => ({ path: "router", namespace: "mock" }));
            b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
              contents: 'export const usePathname=()=>"/pagos";export const useRouter=()=>({})',
            }));
          },
        },
      ],
      bundle: true,
      write: false,
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    })
  ).outputFiles[0].text;
  const b = await pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const p = await b.newPage({
      viewport: { width: 1152, height: 900 },
      permissions: ["clipboard-read", "clipboard-write"],
      timezoneId: "America/Cancun",
    });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on("pageerror", (e) => {
      console.error(e);
      errors.push(e);
    });
    const bank = {
      name: "Andrea García",
      phone: null,
      contactId: "ct",
      url: "http://localhost/spei/ejemplo",
      clabe: "000000000000000000",
      bank: "Banco de prueba",
      live: false,
    };
    const at = "2026-03-12T15:00:00Z";
    const movements = [
      ["funded", 120000],
      ["order", 100000, "paid"],
      ["applied_to_payment", -100000],
      ["funded", 50000],
      ["order", 90000, "partial"],
    ].map(([kind, amount, status], i) => ({
      name: bank.name,
      contactId: "ct",
      id: "prueba_" + i,
      kind,
      reference: kind === "order" ? "VENTA-" + (240 + i) : undefined,
      amount,
      status,
      dated: true,
      at: new Date(Date.parse(at) - i * 3600000).toISOString(),
      remaining: status === "partial" ? 40000 : null,
    }));
    const ledger = { report: { paid: 100000, pending: 40000, received: 170000, deposits: 170000,
      size: 50, count: movements.length, duplicates: 0, failed: 0, undated: 0, last: movements[0] }, profiles: [{ ...bank, enabled: true, balance: 20000, syncedAt: at }], movements, activeSubs: 0 };
    await p.route("**/*", (r) => {
      const url = new URL(r.request().url());
      if (url.origin !== "http://localhost") {
        errors.push(url.host);
        return r.abort();
      }
      if (url.pathname.startsWith("/api/"))
        return r.fulfill({
          json: url.pathname.endsWith("contacts")
            ? { contacts: [{ ...bank, id: "ct" }] }
            : r.request().method() === "GET"
              ? url.searchParams.get("state") === "partial"
                ? { ...ledger, movements: movements.filter(m => m.status === "partial"),
                    report: { ...ledger.report, count: 1, paid: 0, received: 0 } }
                : ledger
              : bank,
        });
      return r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta charset="utf-8"><div id="app" style="font-family:Arial,sans-serif"></div>',
      });
    });
    const shot = async (n) => p.screenshot({ path: path.join(out, "Pagos-" + n + ".png"), fullPage: true });
    for (const width of [1152, 390, 320]) {
      await p.setViewportSize({ width, height: width > 500 ? 920 : 844 });
      await p.goto("http://localhost/");
      await p.addStyleTag({ path: process.env.SPEI_CSS || "/tmp/pagos.css" });
      await p.addScriptTag({ content: "window.process={env:{}};" + js });
      await p.getByText("Transferencia libre").waitFor();
      if (width !== 320) await shot(width === 390 ? "crear-movil" : "crear");
      await p.getByText("Suscripción mensual", { exact: true }).first().click();
      await p.getByText("Transferencia libre").click();
      await p.getByText("Obtener CLABE").waitFor();
      if (width !== 320) await shot(width === 390 ? "libre-movil" : "libre");
      await p.getByText("Obtener CLABE").click();
      await p.getByText("Copiar CLABE").waitFor();
      assert(
        await p.locator("[role=dialog]>div").evaluate((el) => el.scrollWidth <= el.clientWidth),
        "overflow " + width,
      );
      if (width !== 320) await shot(width === 390 ? "movil" : "CLABE");
      await p.getByText("Copiar CLABE").click();
      await p.getByText("CLABE copiada", { exact: false }).waitFor();
      assert.equal(await p.evaluate(() => navigator.clipboard.readText()), bank.clabe);
      await p.getByText("Enviar por WhatsApp").click();
      if (width === 1152) {
        await p.getByText("Abrir WhatsApp").scrollIntoViewIfNeeded();
        await shot("WhatsApp");
      }
      await p.locator("textarea").fill("Prueba editable");
      assert.match(await p.getByText("Abrir WhatsApp").getAttribute("href"), /Prueba%20editable/);
    }
    await p.setViewportSize({ width: 1152, height: 940 });
    await p.goto("http://localhost/panel");
    await p.addStyleTag({ path: process.env.SPEI_CSS || "/tmp/pagos.css" });
    await p.addScriptTag({ content: "window.process={env:{}};" + js });
    await p.getByText("Total cobrado").waitFor();
    await shot("movimientos");
    await p.setViewportSize({ width: 390, height: 844 });
    await shot("movimientos-movil");
    await p.setViewportSize({ width: 1152, height: 940 });
    await p.getByLabel("Estado", { exact: true }).selectOption("partial");
    await p.getByText(/Consultar movimientos · 1$/).waitFor();
    assert.equal(await p.locator("details details").count(), 1);
    await p.getByLabel("Estado", { exact: true }).selectOption("");
    await p.getByLabel("Consultar CLABE de un contacto").selectOption("ct");
    await p.getByText("Conciliar o autorizar una venta").click();
    await p.getByLabel("Referencia de venta").fill("FOLIO-145");
    await p.getByLabel("Importe autorizado").fill("1");
    assert(await p.getByText("Autorizar cobro", { exact: true }).isDisabled());
    await p.getByLabel("Importe autorizado").fill("200");
    assert(await p.getByText("Autorizar cobro", { exact: true }).isEnabled());
    await shot("conciliacion");
    await p.setViewportSize({ width: 390, height: 844 });
    await shot("conciliacion-movil");
    assert.deepEqual(errors, []);
    console.log("OK · 1152/390/320, selector, CLABE, copia, edición y filtro");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
