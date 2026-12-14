export interface Repo {
  id: string; // GitHub node ID
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
  archived: boolean;
  fork: boolean;
  description: string | null;
  language: string | null;
  topics: string[];
  stars: number;
  pushedAt: string | null;
  url: string;
}

export interface Group {
  id: number;
  parentId: number | null;
  slug: string;
  name: string;
  description: string | null;
  icon: string | null;
  position: number;
  /** Hidden from the public page by its own switch (always false in the public view). */
  hidden: boolean;
}

export interface Membership {
  groupId: number;
  repoId: string;
}

export interface ChangeSummary {
  id: number;
  at: string;
  label: string;
  undone: boolean;
}

export interface SyncStatus {
  /** Whether the GitHub App credentials are set. */
  configured: boolean;
  last: {
    at: string;
    ok: boolean;
    repoCount: number;
    accounts: string[];
    goneCount: number;
    error: string | null;
  } | null;
}

export interface State {
  /** 'public': read-only view of public repos. 'admin': everything, editable. */
  mode: 'public' | 'admin';
  /** GitHub accounts the repos come from, for the public page's profile link. */
  owners: string[];
  sync: SyncStatus;
  repos: Repo[];
  groups: Group[];
  memberships: Membership[];
  /** The change that "Undo" would reverse, if any. */
  undoable: ChangeSummary | null;
}

export type RepoAction =
  | { action: 'add'; repoIds: string[]; groupId: number }
  | { action: 'remove'; repoIds: string[]; fromGroupId: number }
  | { action: 'move'; repoIds: string[]; fromGroupId: number; groupId: number };
