-- One row per GitHub sync, for the "last synced" status and troubleshooting.
CREATE TABLE sync_runs (
  id            INTEGER PRIMARY KEY,
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  trigger       TEXT NOT NULL,             -- 'manual', 'cron' or 'webhook'
  ok            INTEGER NOT NULL DEFAULT 0,
  repo_count    INTEGER NOT NULL DEFAULT 0,
  accounts      TEXT NOT NULL DEFAULT '[]', -- JSON array of account logins synced
  gone_count    INTEGER NOT NULL DEFAULT 0,
  error         TEXT
);
