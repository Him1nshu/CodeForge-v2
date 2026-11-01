import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AnalysisInput, canonicalJson, DependencyChange, Metric, reproducibilityHashes, RunStatus } from "../../domain/analysis-contract";
import { inTransaction } from "../pool";

export type PersistedRun = AnalysisInput & { id: string; repositoryId: number; commitId: number; hashes: ReturnType<typeof reproducibilityHashes> };
export interface AnalysisRepository {
  createOrGet(input: AnalysisInput): Promise<{ created: boolean; run: PersistedRun }>;
  getById(id: string): Promise<PersistedRun | null>;
  listByCommit(repositoryId: number, sha: string): Promise<PersistedRun[]>;
}

export class PostgresAnalysisRepository implements AnalysisRepository {
  constructor(private readonly pool: Pool) {}
  async createOrGet(input: AnalysisInput) {
    return inTransaction(this.pool, async (client) => this.createOrGetWithClient(client, input));
  }
  private async createOrGetWithClient(client: PoolClient, input: AnalysisInput) {
    const hashes = reproducibilityHashes(input);
    const repository = await client.query<{ id: number }>(
      `INSERT INTO repositories (provider, owner, name, external_id) VALUES ($1,$2,$3,$4)
       ON CONFLICT (provider, owner, name) DO UPDATE SET external_id=COALESCE(EXCLUDED.external_id,repositories.external_id)
       RETURNING id`, [input.repository.provider, input.repository.owner, input.repository.name, input.repository.externalId ?? null]);
    const repoId = repository.rows[0].id;
    const commit = await client.query<{ id: number }>(
      `INSERT INTO commits (repository_id, sha, branch) VALUES ($1,$2,$3)
       ON CONFLICT (repository_id, sha) DO UPDATE SET branch=EXCLUDED.branch RETURNING id`, [repoId, input.commit.sha.toLowerCase(), input.commit.branch]);
    const commitId = commit.rows[0].id;
    const existing = await client.query<any>(
      `SELECT id, payload_hash, input_hash, scoring_input_hash FROM analysis_runs
       WHERE commit_id=$1 AND collector_version=$2 AND input_hash=$3 AND scoring_input_hash=$4`,
      [commitId, input.collectorVersion, hashes.inputHash, hashes.scoringInputHash]);
    if (existing.rowCount) {
      if (existing.rows[0].payload_hash !== hashes.payloadHash) {
        const error: any = new Error("idempotency conflict"); error.code = "IDEMPOTENCY_CONFLICT"; throw error;
      }
      return { created: false, run: await this.getByIdWithClient(client, existing.rows[0].id) as PersistedRun };
    }
    const id = randomUUID();
    await client.query(
      `INSERT INTO analysis_runs (id,commit_id,status,reason,contract_version,collector_version,tool_inputs,input_hash,payload_hash,scoring_inputs,scoring_input_hash,started_at,finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb,$11,$12,$13)`,
      [id, commitId, input.status, input.reason ?? null, input.contractVersion, input.collectorVersion, canonicalJson(input.toolInputs), hashes.inputHash, hashes.payloadHash, canonicalJson(input.scoringInputs), hashes.scoringInputHash, input.startedAt ?? null, input.finishedAt ?? null]);
    for (const metric of input.normalizedMetrics) await client.query(
      `INSERT INTO metric_values (run_id,category,name,unit,value,normalized_value) VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
      [id, metric.category, metric.name, metric.unit, canonicalJson(metric.value), metric.normalizedValue ?? null]);
    for (const change of input.dependencyChanges) await client.query(
      `INSERT INTO dependency_changes (run_id,operation,source,target,edge_type) VALUES ($1,$2,$3,$4,$5)`,
      [id, change.operation, change.source, change.target, change.edgeType]);
    for (const artifact of input.rawArtifacts) await client.query(
      `INSERT INTO raw_artifacts (run_id,kind,uri,sha256) VALUES ($1,$2,$3,$4)`,
      [id, artifact.kind, artifact.uri, artifact.sha256]);
    return { created: true, run: await this.getByIdWithClient(client, id) as PersistedRun };
  }
  async getById(id: string) { return inTransaction(this.pool, async (client) => this.getByIdWithClient(client, id)); }
  private async getByIdWithClient(client: PoolClient, id: string): Promise<PersistedRun | null> {
    const run = await client.query<any>(
      `SELECT ar.*, r.id repository_id, r.provider, r.owner, r.name, r.external_id, c.id commit_id, c.sha, c.branch
       FROM analysis_runs ar JOIN commits c ON c.id=ar.commit_id JOIN repositories r ON r.id=c.repository_id WHERE ar.id=$1`, [id]);
    if (!run.rowCount) return null;
    const row = run.rows[0];
    const metrics = await client.query<any>("SELECT category,name,unit,value,normalized_value FROM metric_values WHERE run_id=$1 ORDER BY category,name", [id]);
    const dependencies = await client.query<any>("SELECT operation,source,target,edge_type FROM dependency_changes WHERE run_id=$1 ORDER BY operation,source,target,edge_type", [id]);
    const artifacts = await client.query<any>("SELECT kind,uri,sha256 FROM raw_artifacts WHERE run_id=$1 ORDER BY kind,uri", [id]);
    return {
      repository: { provider: row.provider, owner: row.owner, name: row.name, externalId: row.external_id ?? undefined },
      commit: { sha: row.sha.trim(), branch: row.branch }, status: row.status, reason: row.reason ?? undefined,
      contractVersion: row.contract_version, collectorVersion: row.collector_version, toolInputs: row.tool_inputs,
      normalizedMetrics: metrics.rows.map((m) => ({ category: m.category, name: m.name, unit: m.unit, value: m.value, normalizedValue: m.normalized_value ?? undefined })),
      dependencyChanges: dependencies.rows.map((d) => ({ operation: d.operation, source: d.source, target: d.target, edgeType: d.edge_type })),
      scoringInputs: row.scoring_inputs, rawArtifacts: artifacts.rows, startedAt: row.started_at?.toISOString(), finishedAt: row.finished_at?.toISOString(),
      id: row.id, repositoryId: row.repository_id, commitId: row.commit_id,
      hashes: { inputHash: row.input_hash, payloadHash: row.payload_hash, scoringInputHash: row.scoring_input_hash }
    };
  }
  async listByCommit(repositoryId: number, sha: string) {
    return inTransaction(this.pool, async (client) => {
      const ids = await client.query<{ id: string }>("SELECT ar.id FROM analysis_runs ar JOIN commits c ON c.id=ar.commit_id WHERE c.repository_id=$1 AND c.sha=$2 ORDER BY ar.created_at DESC LIMIT 100", [repositoryId, sha.toLowerCase()]);
      return Promise.all(ids.rows.map((row) => this.getByIdWithClient(client, row.id))).then((rows) => rows.filter((row): row is PersistedRun => row !== null));
    });
  }
}
