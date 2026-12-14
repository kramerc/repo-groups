-- Repos as last seen on GitHub. Filled by sync (step 2); fake data locally.
-- Repos that disappear are flagged with gone_at rather than deleted, so a
-- temporary sync gap never wipes out your grouping.
CREATE TABLE repos (
  node_id     TEXT PRIMARY KEY,           -- GitHub's permanent ID; survives renames and transfers
  owner       TEXT NOT NULL,
  name        TEXT NOT NULL,
  private     INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  fork        INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  language    TEXT,
  topics      TEXT NOT NULL DEFAULT '[]', -- JSON array
  stars       INTEGER NOT NULL DEFAULT 0,
  pushed_at   TEXT,
  html_url    TEXT NOT NULL,
  synced_at   TEXT,
  gone_at     TEXT
);

CREATE TABLE groups (
  id          INTEGER PRIMARY KEY,
  parent_id   INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  icon        TEXT,
  position    REAL NOT NULL               -- fractional, so a reorder touches one row
);
-- Slugs are unique among siblings (top-level groups included).
CREATE UNIQUE INDEX groups_sibling_slug ON groups (coalesce(parent_id, 0), slug);
CREATE INDEX groups_parent ON groups (parent_id, position);

-- A repo may belong to any number of groups.
CREATE TABLE memberships (
  group_id     INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  repo_node_id TEXT NOT NULL,
  added_at     TEXT NOT NULL,
  PRIMARY KEY (group_id, repo_node_id)
);
CREATE INDEX memberships_repo ON memberships (repo_node_id);

-- Every change stores the statements that reverse it, for undo and history.
CREATE TABLE changes (
  id     INTEGER PRIMARY KEY,
  at     TEXT NOT NULL,
  label  TEXT NOT NULL,
  undo   TEXT NOT NULL,                   -- JSON: [[sql, params], ...]
  undone INTEGER NOT NULL DEFAULT 0
);
