// Runs the pgTAP files in supabase/tests/ over an open node-postgres client.
// Shared by db-test.mjs (the dev project) and db-test-local.mjs (a throwaway
// local Postgres), so both judge a test file in exactly the same way.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const TEST_DIR = path.join("supabase", "tests");

/** Test files whose name contains `filter`, in order. */
export function testFiles(filter = "") {
  return readdirSync(TEST_DIR)
    .filter((f) => f.endsWith(".sql") && f.includes(filter))
    .sort();
}

/** All text rows from a (possibly multi-statement) query result, in order. */
function tapLines(result) {
  const results = Array.isArray(result) ? result : [result];
  return results
    .flatMap((r) => r.rows ?? [])
    .flatMap((row) => Object.values(row))
    .filter((v) => typeof v === "string")
    .flatMap((v) => v.split("\n"));
}

/** Run each file, print PASS/FAIL with details, and return how many files failed. */
export async function runTestFiles(client, files) {
  let failedFiles = 0;
  for (const file of files) {
    const sql = readFileSync(path.join(TEST_DIR, file), "utf8");
    let lines = [];
    let error;
    try {
      lines = tapLines(await client.query(sql));
    } catch (e) {
      error = e;
      await client.query("rollback").catch(() => {});
    }

    const plan = lines.map((l) => /^1\.\.(\d+)/.exec(l)).find(Boolean);
    const ok = lines.filter((l) => /^ok \d+/.test(l)).length;
    const notOk = lines.filter((l) => /^not ok \d+/.test(l));
    const planned = plan ? Number(plan[1]) : undefined;
    const passed = !error && notOk.length === 0 && planned !== undefined && planned === ok;

    console.log(`${passed ? "PASS" : "FAIL"}  ${file}  (${ok}/${planned ?? "?"} ok)`);
    if (!passed) {
      failedFiles++;
      if (error) console.log(`      error: ${error.message}${error.where ? `\n      at: ${error.where}` : ""}`);
      if (planned === undefined && !error) console.log("      no plan found (missing select plan(n) / finish()?)");
      if (planned !== undefined && planned !== ok + notOk.length) console.log(`      planned ${planned} tests but ran ${ok + notOk.length}`);
      // Print each failure with the diagnostic lines that follow it.
      for (let i = 0; i < lines.length; i++) {
        if (/^not ok \d+/.test(lines[i])) {
          console.log(`      ${lines[i]}`);
          for (let j = i + 1; j < lines.length && lines[j].startsWith("#"); j++) console.log(`      ${lines[j]}`);
        }
      }
    }
  }
  return failedFiles;
}
