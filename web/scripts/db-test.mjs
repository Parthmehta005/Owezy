// Run the pgTAP tests in supabase/tests/*.sql against the DEV database.
//
//   node scripts/db-test.mjs                 # all test files
//   node scripts/db-test.mjs rls             # only files whose name contains "rls"
//
// `supabase test db` needs Docker even for a remote database, so this runner
// sends each file to Postgres with node-postgres and reads pgTAP's TAP output.
// Each test file must wrap itself in begin; ... rollback; so it leaves no data.
// Reads SUPABASE_DEV_DB_URL only, so it cannot touch the prod project.
import { existsSync } from "node:fs";
import pg from "pg";
import { runTestFiles, TEST_DIR, testFiles } from "./lib/pgtap.mjs";

const ENV_FILE = ".env.test.local";

if (!existsSync(ENV_FILE)) {
  console.error(`Missing web/${ENV_FILE}. See "One-time setup" in web/README.md.`);
  process.exit(1);
}
process.loadEnvFile(ENV_FILE);
const url = process.env.SUPABASE_DEV_DB_URL;
if (!url) {
  console.error(`SUPABASE_DEV_DB_URL is missing from web/${ENV_FILE}.`);
  process.exit(1);
}

const filter = process.argv[2] ?? "";
const files = testFiles(filter);
if (files.length === 0) {
  console.error(`No test files in ${TEST_DIR} matching "${filter}".`);
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  // Supabase requires TLS. This runner only talks to the dev project.
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

let failedFiles = 0;
try {
  await client.connect();
  // Test-only extension; kept out of the migrations so prod never gets it.
  await client.query("create extension if not exists pgtap with schema extensions");
  failedFiles = await runTestFiles(client, files);
} catch (e) {
  console.error(`Could not run tests: ${e.message}`);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}

console.log(failedFiles === 0 ? `\nAll ${files.length} test file(s) passed.` : `\n${failedFiles} of ${files.length} test file(s) failed.`);
process.exit(failedFiles === 0 ? 0 : 1);
