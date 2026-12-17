// A small stand-in for Cloudflare D1, backed by Node's built-in SQLite, so the
// Worker's real SQL runs against the real migrations without workerd.
//
// It covers the parts of the D1 API the Worker uses: prepare().bind(), first(),
// all(), run() and batch(), which runs its statements in one transaction like D1.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

const root = join(import.meta.dirname, '..', '..');

type Row = Record<string, unknown>;

interface Result {
  results: Row[];
  success: true;
  meta: { changes: number; last_row_id: number };
}

/** Converts a bound value the way D1 does, which rejects undefined and stores booleans as 1 and 0. */
function d1Value(value: unknown): SQLInputValue {
  if (value === undefined) throw new Error(`D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'`);
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value as SQLInputValue;
}

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    /** Exposed so tests can see what the Worker sends to the database. */
    readonly sql: string,
    readonly params: SQLInputValue[] = [],
  ) {}

  bind(...params: unknown[]): Statement {
    return new Statement(this.db, this.sql, params.map(d1Value));
  }

  /** Runs the statement now; used directly and from batch(). */
  exec(): Result {
    const stmt = this.db.prepare(this.sql);
    if (stmt.columns().length) {
      // Reads, and writes with RETURNING. Count what this statement changed, as D1
      // does: zero for a plain SELECT, the affected rows for INSERT … RETURNING.
      const before = this.totalChanges();
      const results = stmt.all(...this.params).map((r) => ({ ...r }));
      const changes = this.totalChanges() - before;
      const lastRowId = changes ? Number(this.db.prepare('SELECT last_insert_rowid() AS id').get()!.id) : 0;
      return { results, success: true, meta: { changes, last_row_id: lastRowId } };
    }
    const info = stmt.run(...this.params);
    return { results: [], success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }

  private totalChanges(): number {
    return Number(this.db.prepare('SELECT total_changes() AS n').get()!.n);
  }

  async first<T = Row>(column?: string): Promise<T | null> {
    const row = this.exec().results[0];
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }

  async all<T = Row>(): Promise<Result & { results: T[] }> {
    return this.exec() as Result & { results: T[] };
  }

  async run(): Promise<Result> {
    return this.exec();
  }
}

export class TestD1 {
  readonly sqlite = new DatabaseSync(':memory:');

  constructor() {
    // D1 enforces foreign keys, and the Worker relies on ON DELETE CASCADE.
    this.sqlite.exec('PRAGMA foreign_keys = ON');
  }

  prepare(sql: string): Statement {
    return new Statement(this.sqlite, sql);
  }

  async batch(stmts: Statement[]): Promise<Result[]> {
    this.sqlite.exec('BEGIN');
    try {
      const out = stmts.map((s) => s.exec());
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      this.sqlite.exec('ROLLBACK');
      throw e;
    }
  }

  /** Runs raw SQL in the test itself, outside the D1 API. */
  query<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.sqlite.prepare(sql).all(...params).map((r) => ({ ...r }) as T);
  }

  exec(sql: string): void {
    this.sqlite.exec(sql);
  }
}

/** A fresh in-memory database with every migration applied, optionally seeded. */
export function createDb({ seed = false } = {}): TestD1 {
  const db = new TestD1();
  const dir = join(root, 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(dir, file), 'utf8'));
  }
  if (seed) db.exec(readFileSync(join(root, 'seed', 'seed.sql'), 'utf8'));
  return db;
}

/** The TestD1 typed as the Worker sees it. */
export const asD1 = (db: TestD1) => db as unknown as D1Database;
