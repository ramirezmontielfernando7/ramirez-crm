// Solo para publicar main. Nunca inferir éxito de la ausencia de una ejecución.
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export function verificar(sha, actual, series) {
  if (!/^[a-f0-9]{40}$/.test(sha) || actual !== sha) throw Error("main cambió de versión");
  let listo = true;
  for (const archivo of ["ci.yml", "seguridad.yml"]) {
    const run = series[archivo]?.find(r =>
      r.head_sha === sha && r.event === "push" && r.head_branch === "main");
    if (!run || run.status !== "completed") listo = false;
    else if (run.conclusion !== "success") throw Error(`${archivo} terminó con ${run.conclusion}`);
  }
  return listo;
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = process.env;
  const api = ruta => JSON.parse(execFileSync("gh", ["api", `repos/${repo}/${ruta}`], {
    encoding: "utf8", timeout: 20000,
  }));
  for (let i = 0; i < 60; i++) {
    const series = {};
    for (const archivo of ["ci.yml", "seguridad.yml"]) {
      series[archivo] = api(`actions/workflows/${archivo}/runs?branch=main&event=push&head_sha=${sha}&per_page=10`).workflow_runs;
    }
    if (verificar(sha, api("git/ref/heads/main").object.sha, series)) {
      console.log("CI y seguridad aprobadas para la punta actual de main", sha);
      return;
    }
    await wait(20000);
  }
  throw Error("No se pudo confirmar CI y seguridad del mismo commit en 20 minutos");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
