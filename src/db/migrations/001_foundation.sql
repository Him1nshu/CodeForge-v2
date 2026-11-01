CREATE TABLE IF NOT EXISTS repositories (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  external_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, owner, name)
);
CREATE TABLE IF NOT EXISTS commits (
  id BIGSERIAL PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id),
  sha CHAR(40) NOT NULL CHECK (sha ~ '^[0-9a-fA-F]{40}$'),
  branch TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repository_id, sha)
);
CREATE TABLE IF NOT EXISTS analysis_runs (
  id UUID PRIMARY KEY,
  commit_id BIGINT NOT NULL REFERENCES commits(id),
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','skipped')),
  reason TEXT,
  contract_version TEXT NOT NULL,
  collector_version TEXT NOT NULL,
  tool_inputs JSONB NOT NULL,
  input_hash CHAR(64) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  scoring_inputs JSONB NOT NULL,
  scoring_input_hash CHAR(64) NOT NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (commit_id, collector_version, input_hash, scoring_input_hash),
  CHECK (status NOT IN ('failed','skipped') OR reason IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS metric_values (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  value JSONB NOT NULL,
  normalized_value DOUBLE PRECISION,
  UNIQUE (run_id, category, name)
);
CREATE TABLE IF NOT EXISTS dependency_changes (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  operation TEXT NOT NULL CHECK (operation IN ('added','removed')),
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  edge_type TEXT NOT NULL,
  UNIQUE (run_id, operation, source, target, edge_type)
);
CREATE TABLE IF NOT EXISTS raw_artifacts (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  uri TEXT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  UNIQUE (run_id, kind, uri, sha256)
);
