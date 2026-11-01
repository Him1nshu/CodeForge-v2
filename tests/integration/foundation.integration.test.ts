import test from "node:test";
import assert from "node:assert/strict";
import { createPool } from "../../src/db/pool";
import { PostgresAnalysisRepository } from "../../src/db/repositories/analysis-repository";

test("PostgreSQL integration smoke test is available when DATABASE_URL is configured", async (t) => {
  const pool = createPool();
  try {
    await pool.query("SELECT 1");
  } catch {
    await t.test("database unavailable", (nested) => nested.skip("start PostgreSQL with docker compose before integration tests"));
    await pool.end();
    return;
  }
  const repository = new PostgresAnalysisRepository(pool);
  assert.ok(repository);
  await pool.end();
});
