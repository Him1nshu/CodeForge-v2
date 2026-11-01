import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, reproducibilityHashes, validateAnalysisInput } from "../src/domain/analysis-contract";
import { AnalysisRepository } from "../src/db/repositories/analysis-repository";

test("repository boundary is typed and deterministic", () => {
  const repository: AnalysisRepository = {
    createOrGet: async () => { throw new Error("not used"); },
    getById: async () => null,
    listByCommit: async () => []
  };
  assert.ok(repository);
  assert.equal(canonicalJson([{ b: 2, a: 1 }]), '[{"a":1,"b":2}]');
  assert.equal(reproducibilityHashes as unknown as Function instanceof Function, true);
});

test("dependency operations and scoring inputs remain in the versioned envelope", () => {
  const parsed = validateAnalysisInput({
    repository: { provider: "github", owner: "o", name: "n" },
    commit: { sha: "0123456789abcdef0123456789abcdef01234567", branch: "main" },
    status: "skipped", reason: "not buildable", contractVersion: "v1", collectorVersion: "c1",
    toolInputs: { compiler: "clang" }, normalizedMetrics: [],
    dependencyChanges: [{ operation: "removed", source: "a", target: "b", edgeType: "link" }],
    scoringInputs: { categories: { dependency: 0 } }, rawArtifacts: []
  });
  assert.equal(parsed.dependencyChanges[0].operation, "removed");
  assert.equal(typeof reproducibilityHashes(parsed).scoringInputHash, "string");
});
