import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { RepoAction } from '../shared/types';
import type { PublicStatus } from '../shared/visibility';
import type { Model } from './model';

export type Route = { kind: 'all' } | { kind: 'ungrouped' } | { kind: 'group'; slugs: string[] };

export type DragPayload =
  | { type: 'repos'; ids: string[]; fromGroupId: number | null }
  | { type: 'group'; id: number };

export type DropTarget = { kind: 'group'; id: number } | { kind: 'root' } | { kind: 'ungrouped' };
export type DropPos = 'before' | 'into' | 'after';

export type PaletteMode = 'go' | 'move' | 'add';

export interface Actions {
  createGroup(name: string, parentId: number | null): Promise<number | undefined>;
  updateGroup(id: number, patch: { name?: string; description?: string | null; icon?: string | null; hidden?: boolean }): Promise<void>;
  moveGroup(id: number, parentId: number | null, beforeId: number | null): Promise<void>;
  deleteGroup(id: number): Promise<void>;
  repos(action: RepoAction): Promise<void>;
  undo(): Promise<void>;
  openPalette(mode: PaletteMode): void;
  sync(): Promise<void>;
  /** Include (and sync) or ignore an account the GitHub App was installed on. */
  setAccount(login: string, status: 'included' | 'ignored'): Promise<void>;
}

export interface DropProps {
  onDragOver(e: DragEvent): void;
  onDragLeave(e: DragEvent): void;
  onDrop(e: DragEvent): void;
}

export interface AppContext {
  model: Model;
  route: Route;
  currentGroupId: number | null;
  collapsed: Set<number>;
  toggleCollapsed(id: number): void;
  dragging: DragPayload | null;
  beginDrag(e: DragEvent, payload: DragPayload): void;
  endDrag(): void;
  dropHint: { key: string; pos: DropPos } | null;
  dropProps(target: DropTarget, allowReorder?: boolean): DropProps;
  actions: Actions;
  syncing: boolean;
  /** The public page: browse only, no editing. */
  readOnly: boolean;
  /** Admin only: whether each group shows on the public page, and why not. */
  publicStatus: Map<number, PublicStatus>;
}

export const AppCtx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('useApp outside AppCtx');
  return ctx;
}

export const dropKey = (t: DropTarget) => (t.kind === 'group' ? `g${t.id}` : t.kind);
