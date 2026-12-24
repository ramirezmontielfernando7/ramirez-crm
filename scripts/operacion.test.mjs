import test from "node:test";
import assert from "node:assert/strict";
import { verificar } from "./verificar-publicacion.mjs";
import { medir } from "./vigilar-salud.mjs";

const sha = "abcd123".padEnd(40, "0");
const run = { head_sha: sha, head_branch: "main", event: "push", status: "completed", conclusion: "success" };
const series = { "ci.yml": [run], "seguridad.yml": [run] };
test("publicación exige los dos controles del SHA vigente", () => {
  assert.equal(verificar(sha, sha, series), true);
  assert.throws(() => verificar(sha, "0".repeat(40), series));
  assert.equal(verificar(sha, sha, {}), false);
  for (const diferencia of [{head_sha:"otro"}, {event:"pull_request"}, {head_branch:"otra"}, {status:"in_progress"}]) {
    assert.equal(verificar(sha, sha, { ...series, "ci.yml": [{ ...run, ...diferencia }] }), false);
  }
  for (const conclusion of ["failure","cancelled","skipped","timed_out"]) {
    assert.throws(() => verificar(sha, sha, { ...series, "seguridad.yml": [{ ...run, conclusion }] }));
  }
});

test("la sonda exige disponibilidad, aislamiento y versión verificada", async () => {
  const datos = { ok:true, rls:true, commitVerified:true, commit:sha.slice(0,7) };
  const probar = (cambios, status = 200) => medir("https://crm.example", sha, async (url, init) => {
    assert.equal(url.href, "https://crm.example/api/health?ready=1");
    assert.equal(init.redirect, "error");
    return Response.json({ ...datos, ...cambios }, {status});
  });
  assert.equal((await probar({})).commit, datos.commit);
  for (const cambios of [{ok:false},{rls:false},{commitVerified:false},{commit:"otra"},{commit:"abcdef0"}])
    await assert.rejects(probar(cambios));
  await assert.rejects(probar({},503));
  await assert.rejects(medir("http://crm.example",sha));
});
