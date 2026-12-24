// Sonda externa sin credenciales. La salida nunca incluye el cuerpo ni la URL.
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";

export async function medir(origen, esperado, request = fetch) {
  const url = new URL(origen);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw Error("origen_invalido");
  if (esperado && !/^[0-9a-f]{7,40}$/.test(esperado)) throw Error("version_invalida");
  const start = performance.now();
  const res = await request(new URL("/api/health?ready=1", url), {
    redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store",
  });
  if (res.status !== 200) throw Error("servicio_no_disponible");
  const data = await res.json();
  if (data.ok !== true || data.rls !== true) throw Error("disponibilidad_no_confirmada");
  if (data.commitVerified !== true || !/^[0-9a-f]{7,40}$/.test(data.commit) || typeof data.commit !== "string")
    throw Error("version_no_verificada");
  if (esperado && esperado.slice(0, 7) !== data.commit.slice(0, 7)) throw Error("version_distinta");
  return { commit: data.commit, ms: Math.round(performance.now() - start) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const estado = await medir(process.env.HEALTH_ORIGIN, process.env.EXPECTED_COMMIT);
      console.log(JSON.stringify({ intento, ...estado }));
      break;
    } catch (e) {
      const causa = /^(origen_invalido|version_invalida|servicio_no_disponible|disponibilidad_no_confirmada|version_no_verificada|version_distinta)$/.test(e.message)
        ? e.message : "sin_respuesta_valida";
      console.error(JSON.stringify({ intento, causa }));
      if (intento === 3) process.exitCode = 1;
      else await wait(5000);
    }
  }
}
