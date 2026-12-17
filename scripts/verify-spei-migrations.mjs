// Ejecutar solo en un clúster de pruebas local y desechable, como dueño del
// esquema. Usa el migrador de arranque, incluidas las políticas de los roles.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import postgres from "postgres";

const root = new URL(process.env.DATABASE_URL_MIGRATE);
assert.equal(root.hostname, "127.0.0.1");
assert.equal(root.search, "");
assert.match(root.pathname, /^\/\w+_test$/);
assert.equal(process.env.CONFIRM_DISPOSABLE_CLUSTER, "yes");
const admin = postgres(root.href, { max: 1 });
const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
async function verify(start, interrupt = false) {
  const db = "upgrade_" + randomBytes(8).toString("hex") + "_test";
  const dir = mkdtempSync(join(tmpdir(), "spei-"));
  const url = new URL("/" + db, root);
  await admin.unsafe("create database " + db);
  const sql = postgres(url.href);
  function migrate(folder, expectFailure = false) {
    const result = spawnSync(process.execPath, ["scripts/migrate.mjs"], {
      encoding: "utf8",
      env: { ...process.env, MIGRATIONS_DIR: folder, DATABASE_URL_MIGRATE: url.href },
    });
    if (expectFailure) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, /interrupcion-0093/);
    } else assert.equal(result.status, 0, result.stderr);
  }
  const history = async () => (await sql`select created_at from drizzle.__drizzle_migrations order by id`).map(r => Number(r.created_at));
  try {
    if (start) {
      cpSync("drizzle", dir, { recursive: true });
      const entries = journal.entries.filter(e => e.idx <= start);
      writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
      migrate(dir);
      assert.deepEqual(await history(), entries.map(e => e.when));
      await sql`insert into organization(id, name) values ('demo','Demo')`;
      await sql`insert into payment_link(id, organization_id, token, concept, amount_cents)
                values ('legacy','demo','local','Anterior',1000)`;
      if (interrupt) {
        const file = join(dir, "0093_spei.sql");
        writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify(journal));
        writeFileSync(file, readFileSync(file, "utf8").replace("CREATE TABLE spei_order",
          "DO $$ BEGIN RAISE EXCEPTION 'interrupcion-0093'; END $$;\n--> statement-breakpoint\nCREATE TABLE spei_order"));
        migrate(dir, true);
        assert.deepEqual(await history(), entries.map(e => e.when));
        assert.equal((await sql`select to_regclass('spei_profile') as t, to_regclass('spei_entry') as e`)[0].t, null);
        assert.equal((await sql`select to_regclass('spei_entry') as t`)[0].t, null);
      }
    }
    for (let i = 0; i < 2; i++) {
      migrate("drizzle");
      assert.deepEqual(await history(), journal.entries.map(e => e.when));
      if (start) {
        const [link] = await sql`select * from payment_link where id='legacy'`;
        assert.equal(link.amount_cents, 1000);
        assert.equal(link.stripe_account, null);
        assert.equal(link.stripe_live, null);
        assert.equal(link.checkout_generation, 0);
      }
      const tables = await sql`select relname from pg_class where relname in
        ('spei_profile','spei_order','spei_entry','spei_audit') and relrowsecurity and relforcerowsecurity`;
      assert.equal(tables.length, 4);
      assert.equal((await sql`select count(*)::int as n from pg_constraint
        where conrelid in ('spei_profile'::regclass,'spei_order'::regclass,'spei_entry'::regclass,'spei_audit'::regclass)
        and confrelid='contact'::regclass and array_length(conkey,1)=2`)[0].n, 4);
    }
    console.log("OK", start || "limpia", interrupt ? "rollback y reintento" : "", "x2");
  } finally {
    await sql.end();
    await admin.unsafe("drop database " + db);
    rmSync(dir, { recursive: true, force: true });
  }
}
try {
  for (const start of [0, 89, 91, 92]) await verify(start);
  await verify(92, true);
} finally {
  await admin.end();
}
