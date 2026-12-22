-- The personal account (not an org) among the synced installations, so the
-- site is titled after you even when the app is also installed on orgs.
ALTER TABLE sync_runs ADD COLUMN user TEXT;

-- Accounts the GitHub App is installed on, other than its owner (who is always
-- synced). The app can be installed by anyone who finds it, so another
-- account's repos are only synced once you include it in admin.
CREATE TABLE accounts (
  login      TEXT PRIMARY KEY,
  type       TEXT,                         -- 'User' or 'Organization'
  status     TEXT NOT NULL DEFAULT 'pending', -- 'pending', 'included' or 'ignored'
  seen_at    TEXT NOT NULL                 -- when a sync last found it installed
);
