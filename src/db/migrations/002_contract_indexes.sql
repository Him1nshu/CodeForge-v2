CREATE INDEX IF NOT EXISTS commits_repository_sha_idx ON commits(repository_id, sha);
CREATE INDEX IF NOT EXISTS analysis_runs_commit_status_idx ON analysis_runs(commit_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS analysis_runs_collector_contract_idx ON analysis_runs(collector_version, contract_version);
CREATE INDEX IF NOT EXISTS dependency_changes_edge_idx ON dependency_changes(source, target, edge_type);
