import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, reproducibilityHashes, validateAnalysisInput } from "../src/domain/analysis-contract";

const input = {
  repository: { provider: "github" as const, owner: "example", name: "project" },
  commit: { sha: "0123456789abcdef0123456789abcdef01234567", branch: "main" },
  status: "completed" as const, contractVersion: "v1", collectorVersion: "collector-1",
  toolInputs: { compiler: "clang", flags: ["-O2"] }, normalizedMetrics: [{ category: "dependency", name: "edges", unit: "count", value: 1 }],
  dependencyChanges: [{ operation: "added" as const, source: "a", target: "b", edgeType: "include" }],
  scoringInputs: { weight: 1 }, rawArtifacts: []
};
test("canonical hashing ignores object key order", () => {
  assert.equal(canonicalJson({ b: 2, a: { d: 4, c: 3 } }), canonicalJson({ a: { c: 3, d: 4 }, b: 2 }));
  assert.deepEqual(reproducibilityHashes(input), reproducibilityHashes({ ...input, toolInputs: { flags: ["-O2"], compiler: "clang" } }));
});
test("contract validates required reproducibility fields and status reasons", () => {
  assert.throws(() => validateAnalysisInput({ ...input, contractVersion: "" }));
  assert.throws(() => validateAnalysisInput({ ...input, status: "failed", reason: undefined }));
  assert.doesNotThrow(() => validateAnalysisInput({ ...input, status: "skipped", reason: "build failed" }));
});
