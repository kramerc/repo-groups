-- Groups show on the public page automatically once they contain a public repo.
-- This flag hides a group (and everything under it) from the public page anyway.
ALTER TABLE groups ADD COLUMN public_hidden INTEGER NOT NULL DEFAULT 0;
