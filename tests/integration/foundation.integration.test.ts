import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildServer } from "../../src/server";
import { createPool } from "../../src/db/pool";
import { PostgresAnalysisRepository } from "../../src/db/repositories/analysis-repository";

const sha = "0123456789abcdef0123456789abcdef01234567";
const failedSha = "f".repeat(40);
const skippedSha = "e".repeat(40);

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
  let failedRunId: string;
  let skippedRunId: string;
  const additionalRunIds: string[] = [];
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

    const failedResponse = await app.inject({
      method: "POST",
      url: "/v1/analysis-runs",
      payload: {
        ...input,
        commit: { ...input.commit, sha: failedSha },
        status: "failed",
        reason: "compiler failed",
        rawArtifacts: [{ kind: "build-log", uri: "artifacts/failure.log", sha256: "a".repeat(64) }]
      }
    });
    assert.equal(failedResponse.statusCode, 201);
    const failedRun = failedResponse.json();
    failedRunId = failedRun.id;
    additionalRunIds.push(failedRun.id);

    const skippedResponse = await app.inject({
      method: "POST",
      url: "/v1/analysis-runs",
      payload: {
        ...input,
        commit: { ...input.commit, sha: skippedSha },
        status: "skipped",
        reason: "unsupported build configuration"
      }
    });
    assert.equal(skippedResponse.statusCode, 201);
    const skippedRun = skippedResponse.json();
    skippedRunId = skippedRun.id;
    additionalRunIds.push(skippedRun.id);

    const contractV2 = await app.inject({
      method: "POST",
      url: "/v1/analysis-runs",
      payload: {
        ...input,
        contractVersion: "v2",
        normalizedMetrics: [{ ...input.normalizedMetrics[0], value: 9, normalizedValue: 9 }]
      }
    });
    assert.equal(contractV2.statusCode, 201);
    const contractV2Run = contractV2.json();
    additionalRunIds.push(contractV2Run.id);

    const collectorV2 = await app.inject({
      method: "POST",
      url: "/v1/analysis-runs",
      payload: {
        ...input,
        collectorVersion: "integration-collector-v2",
        normalizedMetrics: [{ ...input.normalizedMetrics[0], value: 11, normalizedValue: 11 }]
      }
    });
    assert.equal(collectorV2.statusCode, 201);
    const collectorV2Run = collectorV2.json();
    additionalRunIds.push(collectorV2Run.id);

    const versionHistory = await app.inject({
      method: "GET",
      url: `/v1/repositories/${createdRun.repositoryId}/commits/${sha}/analysis-runs`
    });
    assert.equal(versionHistory.statusCode, 200);
    assert.equal(versionHistory.json().length, 3);

    const originalAfterVersionChanges = await app.inject({
      method: "GET",
      url: `/v1/analysis-runs/${createdRun.id}`
    });
    assert.equal(originalAfterVersionChanges.statusCode, 200);
    assert.equal(originalAfterVersionChanges.json().normalizedMetrics[0].value, 2);

    const orderedMetrics = [
      { category: "performance", name: "runtime", unit: "ms", value: 12 },
      { category: "build", name: "size", unit: "bytes", value: 10 }
    ];
    const orderedDependencies = [
      { operation: "removed", source: "z.cpp", target: "old.h", edgeType: "include" },
      { operation: "added", source: "a.cpp", target: "new.h", edgeType: "include" }
    ];
    const orderingA = await app.inject({
      method: "POST",
      url: "/v1/analysis-runs",
      payload: {
        ...input,
        collectorVersion: "ordering-collector-a",
        normalizedMetrics: orderedMetrics,
        dependencyChanges: orderedDependencies
      }
    });
    assert.equal(orderingA.statusCode, 201);
    const orderingARun = orderingA.json();
    additionalRunIds.push(orderingARun.id);

    const orderingB = await app.inject({
      method: "POST",
      url: "/v1/analysis-runs",
      payload: {
        ...input,
        collectorVersion: "ordering-collector-b",
        normalizedMetrics: [...orderedMetrics].reverse(),
        dependencyChanges: [...orderedDependencies].reverse()
      }
    });
    assert.equal(orderingB.statusCode, 201);
    const orderingBRun = orderingB.json();
    additionalRunIds.push(orderingBRun.id);
    assert.deepEqual(orderingARun.normalizedMetrics, orderingBRun.normalizedMetrics);
    assert.deepEqual(orderingARun.dependencyChanges, orderingBRun.dependencyChanges);
  } finally {
    await app.close();
  }

  const freshPool = createPool();
  const freshApp = buildServer(freshPool);
  try {
    const freshRead = await new PostgresAnalysisRepository(freshPool).getById(createdRun.id);
    assert.ok(freshRead);
    assert.deepEqual(freshRead.hashes, createdRun.hashes);
    assert.deepEqual(freshRead.dependencyChanges, createdRun.dependencyChanges);

    const additionalReads = await Promise.all(additionalRunIds.map((id) => new PostgresAnalysisRepository(freshPool).getById(id)));
    assert.ok(additionalReads.every((run) => run !== null));
    const failedRead = additionalReads[0]!;
    const skippedRead = additionalReads[1]!;
    assert.equal(failedRead.status, "failed");
    assert.equal(failedRead.reason, "compiler failed");
    assert.equal(failedRead.rawArtifacts[0].uri, "artifacts/failure.log");
    assert.equal(skippedRead.status, "skipped");
    assert.equal(skippedRead.reason, "unsupported build configuration");
    assert.equal(additionalReads[2]!.contractVersion, "v2");
    assert.equal(additionalReads[3]!.collectorVersion, "integration-collector-v2");
    assert.deepEqual(additionalReads[4]!.normalizedMetrics, additionalReads[5]!.normalizedMetrics);
    assert.deepEqual(additionalReads[4]!.dependencyChanges, additionalReads[5]!.dependencyChanges);

    for (const [runId, shaValue, read] of [
      [failedRunId, failedSha, failedRead],
      [skippedRunId, skippedSha, skippedRead]
    ] as const) {
      const expectedPublicRecord = JSON.parse(JSON.stringify(read));
      const byId = await freshApp.inject({ method: "GET", url: `/v1/analysis-runs/${runId}` });
      assert.equal(byId.statusCode, 200);
      assert.deepEqual(byId.json(), expectedPublicRecord);

      const history = await freshApp.inject({
        method: "GET",
        url: `/v1/repositories/${createdRun.repositoryId}/commits/${shaValue}/analysis-runs`
      });
      assert.equal(history.statusCode, 200);
      const historyRuns = history.json();
      assert.equal(historyRuns.length, 1);
      assert.deepEqual(historyRuns[0], expectedPublicRecord);
      assert.equal(historyRuns[0].status, read.status);
      assert.equal(historyRuns[0].reason, read.reason);
      assert.deepEqual(historyRuns[0].rawArtifacts, read.rawArtifacts);
      assert.deepEqual(historyRuns[0].repository, input.repository);
      assert.deepEqual(historyRuns[0].commit, { sha: shaValue, branch: "main" });
      assert.deepEqual(historyRuns[0].toolInputs, input.toolInputs);
      assert.deepEqual(historyRuns[0].scoringInputs, input.scoringInputs);
      assert.equal(historyRuns[0].contractVersion, input.contractVersion);
      assert.equal(historyRuns[0].collectorVersion, input.collectorVersion);
    }
  } finally {
    await freshApp.close();
  }
});
