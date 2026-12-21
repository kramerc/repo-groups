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

/** An account, other than the app's owner, that the GitHub App is installed on. */
export interface Account {
  login: string;
  type: 'User' | 'Organization' | null;
  /** Only 'included' accounts are synced. */
  status: 'pending' | 'included' | 'ignored';
}

export interface State {
  /** 'public': read-only view of public repos. 'admin': everything, editable. */
  mode: 'public' | 'admin';
  /**
   * The personal account the site is named after ("kramerc’s repos"): the user
   * the GitHub App is installed on, or before a sync, the owner of the most repos.
   */
  user: string | null;
  /** GitHub accounts the repos come from (your user, then orgs), for the profile links. */
  owners: string[];
  sync: SyncStatus;
  repos: Repo[];
  groups: Group[];
  memberships: Membership[];
  /** The change that "Undo" would reverse, if any. */
  undoable: ChangeSummary | null;
  /** Installations waiting for a decision, and past decisions. Admin only; empty on the public page. */
  accounts: Account[];
}

export type RepoAction =
  | { action: 'add'; repoIds: string[]; groupId: number }
  | { action: 'remove'; repoIds: string[]; fromGroupId: number }
  | { action: 'move'; repoIds: string[]; fromGroupId: number; groupId: number };
