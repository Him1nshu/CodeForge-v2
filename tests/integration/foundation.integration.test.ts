import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildServer } from "../../src/server";
import { createPool } from "../../src/db/pool";
import { PostgresAnalysisRepository } from "../../src/db/repositories/analysis-repository";

const sha = "0123456789abcdef0123456789abcdef01234567";

async function applyMigrations(pool: ReturnType<typeof createPool>) {
  for (const file of ["001_foundation.sql", "002_contract_indexes.sql"]) {
    await pool.query(await readFile(join(process.cwd(), "src", "db", "migrations", file), "utf8"));
  }
}

test("PostgreSQL persists analysis runs through POST and GET", async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL is not configured; set it to run PostgreSQL integration tests");
    return;
  }

  const pool = createPool();
  try {
    await pool.query("SELECT 1");
    await applyMigrations(pool);
  } catch (error) {
    await pool.end();
    t.skip(`PostgreSQL is unavailable at DATABASE_URL (${error instanceof Error ? error.message : String(error)})`);
    return;
  }

  const app = buildServer(pool);
  let createdRun: any;
  const input = {
    repository: { provider: "github", owner: "integration-test", name: `persistence-${Date.now()}` },
    commit: { sha, branch: "main" },
    status: "completed",
    contractVersion: "v1",
    collectorVersion: "integration-collector",
    toolInputs: { compiler: "clang", flags: ["-O2"] },
    normalizedMetrics: [
      { category: "dependency", name: "edges", unit: "count", value: 2, normalizedValue: 2 }
    ],
    dependencyChanges: [
      { operation: "added", source: "include/a.h", target: "include/b.h", edgeType: "include" },
      { operation: "removed", source: "include/old.h", target: "include/b.h", edgeType: "include" }
    ],
    scoringInputs: { weight: 1 },
    rawArtifacts: []
  };

  try {
    const created = await app.inject({ method: "POST", url: "/v1/analysis-runs", payload: input });
    assert.equal(created.statusCode, 201);
    createdRun = created.json();
    assert.equal(createdRun.dependencyChanges.length, 2);

    const fetched = await app.inject({ method: "GET", url: `/v1/analysis-runs/${createdRun.id}` });
    assert.equal(fetched.statusCode, 200);
    const persisted = fetched.json();
    assert.deepEqual(persisted.normalizedMetrics, createdRun.normalizedMetrics);
    assert.deepEqual(persisted.dependencyChanges, createdRun.dependencyChanges);
    assert.deepEqual(persisted.hashes, createdRun.hashes);

    const replay = await app.inject({ method: "POST", url: "/v1/analysis-runs", payload: input });
    assert.equal(replay.statusCode, 200);
    const replayed = replay.json();
    assert.equal(replayed.id, createdRun.id);
    assert.deepEqual(replayed.hashes, createdRun.hashes);
    assert.deepEqual(replayed.normalizedMetrics, createdRun.normalizedMetrics);
    assert.deepEqual(replayed.dependencyChanges, createdRun.dependencyChanges);

    const history = await app.inject({
      method: "GET",
      url: `/v1/repositories/${createdRun.repositoryId}/commits/${sha}/analysis-runs`
    });
    assert.equal(history.statusCode, 200);
    assert.equal(history.json().length, 1);
  } finally {
    await app.close();
  }

  const freshPool = createPool();
  try {
    const freshRead = await new PostgresAnalysisRepository(freshPool).getById(createdRun.id);
    assert.ok(freshRead);
    assert.deepEqual(freshRead.hashes, createdRun.hashes);
    assert.deepEqual(freshRead.dependencyChanges, createdRun.dependencyChanges);
  } finally {
    await freshPool.end();
  }
});
