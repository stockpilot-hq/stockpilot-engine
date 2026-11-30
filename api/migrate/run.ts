// The migration runner: timestamp-named SQL, plain and forward-only. Pending steps run in name order, each once, and a
// step may do anything its SQL says (add, drop, rename). Owner data and records are protected by the data rule test
// (data-rule.test.ts), not by the runner. The bookkeeping table is wrangler's own, so `wrangler d1 migrations apply`
// (previews) and this runner (production, Node, and the Worker's first request) agree on what has run.

export type Migration = { name: string; sql: string };
type Db = {
  prepare(sql: string): { bind(...v: unknown[]): unknown; all(): Promise<{ results: unknown[] }> };
  exec(sql: string): Promise<unknown>;
  batch(statements: never[]): Promise<unknown>;
};

async function appliedNames(db: Db): Promise<Set<string>> {
  await db.exec(
    "create table if not exists d1_migrations (id integer primary key autoincrement, name text unique, applied_at timestamp not null default current_timestamp)",
  );
  const rows = (await db.prepare("select name from d1_migrations").all()).results as {
    name: string;
  }[];
  return new Set(rows.map((r) => r.name));
}

/** Runs the pending steps in name order and returns their names. A step that fails stops the run; the steps before it stay applied. */
export async function applyPending(db: Db, migrations: Migration[]): Promise<string[]> {
  const done = await appliedNames(db);
  const pending = [...migrations]
    .sort((a, b) => a.name.localeCompare(b.name))
    .filter((m) => !done.has(m.name));
  const ran: string[] = [];
  for (const m of pending) {
    // D1 refuses BEGIN/COMMIT; a batch is its atomic unit. The bookkeeping row rides in the same batch.
    const statements = splitStatements(m.sql).map((q) => db.prepare(q));
    statements.push(
      db.prepare("insert into d1_migrations (name) values (?)").bind(m.name) as never,
    );
    await db.batch(statements as never[]);
    ran.push(m.name);
  }
  return ran;
}

/** One statement per entry. Migrations here are plain DDL, so a semicolon always ends a statement. */
export function splitStatements(sql: string): string[] {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .split(";")
    .map((q) => q.trim())
    .filter(Boolean);
}
