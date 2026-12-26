// Run every migration and database test on a throwaway LOCAL Postgres, plus the
// two-connection tests in supabase/tests/races/, which only run here.
//
//   npm run db:test:local            # all tests
//   npm run db:test:local -- rls     # only files whose name contains "rls"
//
// For machines that can't reach the dev project, such as cloud sessions, and
// for trying a migration before pushing it. It needs no Docker and no secrets:
// it reads no database URL, and the server only listens on a socket in a temp
// folder that is deleted at the end. It doesn't replace `npm run db:test` on
// dev, which is real Supabase.
//
// Needs Postgres and pgTAP installed (Ubuntu: apt-get install postgresql-16
// postgresql-16-pgtap). Linux and macOS only.
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { runTestFiles, TEST_DIR, testFiles } from "./lib/pgtap.mjs";
import { runRaces } from "./lib/races.mjs";

const DB = "owezy_test";
const MIGRATIONS = path.join("supabase", "migrations");
const RACES = path.join(TEST_DIR, "races");

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** The folder holding initdb and pg_ctl: the newest Debian/Ubuntu install, else pg_config's. */
function postgresBin() {
  const debian = "/usr/lib/postgresql";
  const versions = existsSync(debian) ? readdirSync(debian).sort((a, b) => Number(b) - Number(a)) : [];
  for (const v of versions) if (existsSync(`${debian}/${v}/bin/initdb`)) return `${debian}/${v}/bin`;
  try {
    const dir = execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
    if (existsSync(path.join(dir, "initdb"))) return dir;
  } catch {}
  return fail("Postgres isn't installed. On Ubuntu: apt-get install postgresql-16 postgresql-16-pgtap");
}

const filter = process.argv[2] ?? "";
const files = testFiles(filter);
// Tests that need several connections at once; see races/payments.mjs.
const races = readdirSync(RACES).filter((f) => f.endsWith(".mjs") && f.includes(filter)).sort();
if (files.length + races.length === 0) fail(`No test files in ${TEST_DIR} matching "${filter}".`);

const bin = postgresBin();
const dir = mkdtempSync(path.join(tmpdir(), "owezy-db-"));
const data = path.join(dir, "data");
// Postgres refuses to run as root, which is what cloud sessions are.
let owner = {};
if (process.getuid?.() === 0) {
  const id = (flag) => Number(execFileSync("id", [flag, "postgres"], { encoding: "utf8" }));
  owner = { uid: id("-u"), gid: id("-g") };
  chownSync(dir, owner.uid, owner.gid);
}
const run = (cmd, args) => execFileSync(path.join(bin, cmd), args, { ...owner, cwd: dir, stdio: ["ignore", "ignore", "inherit"] });

/** A new connection to the throwaway database. */
async function connect(user = "postgres", database = DB) {
  const client = new pg.Client({ host: dir, user, database });
  await client.connect();
  return client;
}

let started = false;
let failed = 0;
function cleanUp() {
  if (started) run("pg_ctl", ["-D", data, "-m", "immediate", "stop"]);
  started = false;
  rmSync(dir, { recursive: true, force: true });
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    cleanUp();
    process.exit(1);
  });
}

try {
  run("initdb", ["-D", data, "-U", "supabase_admin", "-A", "trust", "-E", "UTF8", "--no-sync"]);
  // Socket only (no network port); no fsync, since the data is thrown away.
  run("pg_ctl", ["-D", data, "-w", "-l", path.join(dir, "log"), "-o", `-c listen_addresses='' -c unix_socket_directories='${dir}' -c fsync=off`, "start"]);
  started = true;

  const root = await connect("supabase_admin", "postgres");
  await root.query(`create database ${DB}`);
  await root.end();
  const admin = await connect("supabase_admin");
  await admin.query(readFileSync(path.join("supabase", "local", "supabase-stubs.sql"), "utf8"));
  await admin.end();

  const client = await connect();
  const migrations = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  for (const file of migrations) {
    try {
      await client.query(readFileSync(path.join(MIGRATIONS, file), "utf8"));
    } catch (e) {
      throw new Error(`migration ${file}: ${e.message}`);
    }
  }
  console.log(`${migrations.length} migrations applied to a local Postgres ${(await client.query("show server_version")).rows[0].server_version}`);
  failed = await runTestFiles(client, files);
  await client.end();
  for (const file of races) {
    const { tests } = await import(pathToFileURL(path.resolve(RACES, file)).href);
    const result = await runRaces(tests, () => connect());
    console.log(`${result.failed ? "FAIL" : "PASS"}  races/${file}  (${result.total - result.failed}/${result.total} ok)`);
    if (result.failed) failed++;
  }
  const count = files.length + races.length;
  console.log(failed === 0 ? `\nAll ${count} test file(s) passed.` : `\n${failed} of ${count} test file(s) failed.`);
} catch (e) {
  console.error(`Could not run tests: ${e.message}`);
  failed = 1;
} finally {
  cleanUp();
}
process.exit(failed === 0 ? 0 : 1);
