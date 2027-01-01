// Vérification automatique de l'adaptateur Neon (sans base réelle : HTTP Neon simulé).
// Lancement : npm run test:neon
// - traduction des placeholders SQLite `?` → Postgres `$1…` (chaînes préservées) ;
// - DB : prepare/bind/first/all/run (dont RETURNING), batch en transaction, undefined → null ;
// - stockage kv_store : texte, binaire base64, suppression, expiration TTL ;
// - purge des entrées expirées.
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const failures = [];
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL  ${name} — ${e.message}`);
  }
}

const TEXT = 25;
const INT8 = 20;
const INT4 = 23;
const FLOAT8 = 701;
const calls = [];
const store = new Map();

function result(fields, rows) {
  return { fields: fields.map(([name, dataTypeID]) => ({ name, dataTypeID })), rows };
}

globalThis.fetch = async (url, init = {}) => {
  assert.match(String(url), /\/sql$/);
  assert.equal(init.method, "POST");
  assert.ok(init.headers["Neon-Connection-String"], "chaîne de connexion transmise");
  const body = JSON.parse(String(init.body));
  if (Array.isArray(body.queries)) {
    calls.push({ batch: body.queries });
    return new Response(JSON.stringify({ results: body.queries.map(() => result([["n", INT8]], [[1]])) }), { status: 200 });
  }
  calls.push({ query: body.query, params: body.params });
  const q = body.query;
  const p = body.params || [];
  if (q.startsWith("SELECT key, value FROM settings")) {
    return new Response(JSON.stringify(result([["key", TEXT], ["value", TEXT]], [["k1", "v1"]])), { status: 200 });
  }
  if (q.startsWith("UPDATE projects") && q.includes("RETURNING")) {
    return new Response(JSON.stringify(result([["id", TEXT], ["status", TEXT], ["attempts", INT4], ["created_at", FLOAT8]], [["p1", "claimed", "1", "1798549000000"]])), { status: 200 });
  }
  if (q.startsWith("SELECT text_value")) {
    const row = store.get(p[0]);
    const fields = [["text_value", TEXT], ["data_b64", TEXT], ["expires_at", FLOAT8]];
    if (!row) return new Response(JSON.stringify(result(fields, [])), { status: 200 });
    return new Response(JSON.stringify(result(fields, [[row.text, row.b64, row.expires]])), { status: 200 });
  }
  if (q.startsWith("DELETE FROM kv_store")) {
    store.delete(p[0]);
    return new Response(JSON.stringify(result([], [])), { status: 200 });
  }
  if (q.startsWith("INSERT INTO kv_store")) {
    const isText = p[1] !== null && typeof p[1] === "string" && q.includes("VALUES ($1, $2, NULL");
    if (isText) store.set(p[0], { text: p[1], b64: null, expires: p[2] });
    else store.set(p[0], { text: null, b64: p[1], expires: p[2] });
    return new Response(JSON.stringify(result([], [])), { status: 200 });
  }
  return new Response(JSON.stringify(result([], [])), { status: 200 });
};

const dir = await mkdtemp(path.join(tmpdir(), "cg-neon-"));
const outfile = path.join(dir, "neon.mjs");
const modulePath = path.resolve("src/worker/neon.ts");
await build({ entryPoints: [modulePath], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error" });
const { sqliteToPg, withNeon, purgeExpiredNeonKV, qualifyTables, neonD1, neonKV } = await import(pathToFileURL(outfile).href);
const URL_TEST = "postgresql://u:p@ep-test.eu-central-1.aws.neon.tech/db?sslmode=require";
const env = withNeon({ NEON_DATABASE_URL: URL_TEST, DB: null, UPLOADS: null });

try {
  await check("traduction ? → $n hors chaînes", async () => {
    assert.equal(sqliteToPg("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?"), "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2");
    assert.equal(sqliteToPg("UPDATE t SET e = 'n''a pas ?' WHERE id = ?"), "UPDATE t SET e = 'n''a pas ?' WHERE id = $1");
  });

  await check("DB : first/all/run, bind et undefined → null", async () => {
    const row = await env.DB.prepare("SELECT key, value FROM settings").first();
    assert.deepEqual(row, { key: "k1", value: "v1" });
    const all = await env.DB.prepare("SELECT key, value FROM settings").all();
    assert.equal(all.results.length, 1);
    const res = await env.DB.prepare("UPDATE projects SET status='queued' WHERE id = ? AND error IS NOT ?").bind("p1", undefined).run();
    const last = calls[calls.length - 1];
    assert.equal(last.query, "UPDATE projects SET status='queued' WHERE id = $1 AND error IS NOT $2");
    assert.deepEqual(last.params, ["p1", null]);
    assert.equal(res.success, true);
  });

  await check("DB : run() expose les lignes RETURNING et les nombres restent des nombres", async () => {
    const res = await env.DB.prepare("UPDATE projects SET status='claimed' WHERE id = ? RETURNING *").bind("p1").run();
    const rows = res.results;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "claimed");
    assert.equal(typeof rows[0].created_at, "number");
    assert.equal(rows[0].attempts, 1);
  });

  await check("DB : batch envoie une transaction unique", async () => {
    calls.length = 0;
    const out = await env.DB.batch([
      env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind("p1"),
      env.DB.prepare("UPDATE projects SET status=? WHERE id=?").bind("done", "p1"),
    ]);
    assert.equal(out.length, 2);
    assert.equal(calls[0].batch.length, 2);
    assert.equal(calls[0].batch[1].query, "UPDATE projects SET status=$1 WHERE id=$2");
    assert.deepEqual(calls[0].batch[1].params, ["done", "p1"]);
  });

  await check("stockage : texte, binaire base64, suppression, expiration TTL", async () => {
    await env.UPLOADS.put("manifest/p1", "{\"ok\":true}");
    assert.equal(await env.UPLOADS.get("manifest/p1"), "{\"ok\":true}");
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    await env.UPLOADS.put("up/p1/0", bytes.buffer, { expirationTtl: 3600 });
    const b64 = Buffer.from(bytes).toString("base64");
    assert.equal(store.get("up/p1/0").b64, b64);
    assert.ok(store.get("up/p1/0").expires > Date.now());
    const back = new Uint8Array(await env.UPLOADS.get("up/p1/0", "arrayBuffer"));
    assert.deepEqual([...back], [...bytes]);
    await env.UPLOADS.delete("up/p1/0");
    assert.equal(await env.UPLOADS.get("up/p1/0", "arrayBuffer"), null);
    store.set("up/old/0", { text: null, b64, expires: Date.now() - 1000 });
    assert.equal(await env.UPLOADS.get("up/old/0", "arrayBuffer"), null);
    assert.equal(store.has("up/old/0"), false, "entrée expirée supprimée à la lecture");
  });

  await check("espace ami : tables qualifiées (schéma ami) et stockage isolé", async () => {
    assert.equal(qualifyTables("SELECT * FROM projects WHERE id = ?", "ami"), "SELECT * FROM ami.projects WHERE id = ?");
    assert.equal(
      qualifyTables("SELECT * FROM campaigns c JOIN projects p ON p.campaign_id = c.id WHERE p.id = ?", "ami"),
      "SELECT * FROM ami.campaigns c JOIN ami.projects p ON p.campaign_id = c.id WHERE p.id = ?",
    );
    assert.equal(
      qualifyTables("CREATE TABLE IF NOT EXISTS agent_conversations (id TEXT PRIMARY KEY)", "ami"),
      "CREATE TABLE IF NOT EXISTS ami.agent_conversations (id TEXT PRIMARY KEY)",
    );
    assert.equal(
      qualifyTables("CREATE INDEX IF NOT EXISTS idx_m ON agent_messages (conversation_id)", "ami"),
      "CREATE INDEX IF NOT EXISTS idx_m ON ami.agent_messages (conversation_id)",
    );
    assert.equal(
      qualifyTables("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", "ami"),
      "INSERT INTO ami.settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );
    assert.equal(
      qualifyTables("SELECT 'FROM projects' AS x FROM settings WHERE key = ? AND note = ?", "ami"),
      "SELECT 'FROM projects' AS x FROM ami.settings WHERE key = ? AND note = ?",
    );
    assert.equal(qualifyTables("SELECT * FROM public.projects", "ami"), "SELECT * FROM public.projects");
    assert.equal(qualifyTables("SELECT * FROM projects", null), "SELECT * FROM projects");
    calls.length = 0;
    const db = neonD1(URL_TEST, "friend");
    await db.prepare("SELECT key, value FROM settings WHERE key = ?").bind("k").all();
    assert.equal(calls[calls.length - 1].query, "SELECT key, value FROM ami.settings WHERE key = $1");
    calls.length = 0;
    await db.batch([db.prepare("DELETE FROM clips WHERE project_id = ?").bind("p1")]);
    assert.equal(calls[calls.length - 1].batch[0].query, "DELETE FROM ami.clips WHERE project_id = $1");
    calls.length = 0;
    const kv = neonKV(URL_TEST, "friend");
    await kv.put("k", "v");
    assert.match(calls[calls.length - 1].query, /^INSERT INTO ami\.kv_store /);
    calls.length = 0;
    await kv.get("k");
    assert.equal(
      calls[calls.length - 1].query,
      "SELECT text_value, encode(data, 'base64') AS data_b64, expires_at FROM ami.kv_store WHERE key = $1",
    );
    calls.length = 0;
    await kv.delete("k");
    assert.equal(calls[calls.length - 1].query, "DELETE FROM ami.kv_store WHERE key = $1");
  });

  await check("purge des entrées expirées : actif seulement avec Neon", async () => {
    calls.length = 0;
    await purgeExpiredNeonKV({ NEON_DATABASE_URL: undefined, DB: { prepare() { throw new Error("ne doit pas être appelé"); } } });
    assert.equal(calls.length, 0);
    store.set("up/exp/0", { text: null, b64: null, expires: 1 });
    store.set("up/keep/0", { text: null, b64: null, expires: Date.now() + 60000 });
    // Simulation de la purge SQL : on vérifie la requête émise.
    const before = calls.length;
    await purgeExpiredNeonKV(env, Date.now());
    assert.equal(calls.length, before + 1);
    assert.match(calls[calls.length - 1].query, /^DELETE FROM kv_store WHERE expires_at IS NOT NULL AND expires_at < \$1$/);
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nAdaptateur Neon : toutes les vérifications passent.");
