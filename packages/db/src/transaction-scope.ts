import {
  BetterSQLiteSession,
  BetterSQLiteTransaction,
} from "drizzle-orm/better-sqlite3/session";
import {
  createTableRelationsHelpers,
  extractTablesRelationalConfig,
  type ExtractTablesWithRelations,
} from "drizzle-orm/relations";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import type { PreparedQueryConfig } from "drizzle-orm/sqlite-core/session";
import type { DbConnection, DbTransaction } from "./connection.js";
import * as schema from "./schema.js";

type Tables = ExtractTablesWithRelations<typeof schema>;
type Session = BetterSQLiteSession<typeof schema, Tables>;
const dialect = new SQLiteSyncDialect();
const tables = extractTablesRelationalConfig<Tables>(
  schema,
  createTableRelationsHelpers,
);
const relationalSchema = {
  fullSchema: schema,
  schema: tables.tables,
  tableNamesMap: tables.tableNamesMap,
};

class ExpiringSession extends BetterSQLiteSession<typeof schema, Tables> {
  constructor(
    client: DbConnection["$client"],
    private readonly assertActive: () => void,
  ) {
    super(client, dialect, relationalSchema, {
      logger: { logQuery: assertActive },
    });
  }
  override prepareQuery<
    T extends Omit<PreparedQueryConfig, "statement" | "run">,
  >(...args: Parameters<Session["prepareQuery"]>) {
    this.assertActive();
    return super.prepareQuery<T>(...args);
  }
}

class ExpiringTransaction extends BetterSQLiteTransaction<
  typeof schema,
  Tables
> {
  constructor(
    client: DbConnection["$client"],
    private readonly assertActive: () => void,
  ) {
    super(
      "sync",
      dialect,
      new ExpiringSession(client, assertActive),
      relationalSchema,
      1,
    );
  }
  override transaction<T>(_work: (tx: DbTransaction) => T): T {
    this.assertActive();
    throw new Error("queued_transaction_nested_not_supported");
  }
}

export function withExpiringTransactionView<T>(
  db: DbConnection,
  work: (tx: DbTransaction) => T,
): T {
  let active = true;
  const assertActive = () => {
    if (!active || !db.$client.inTransaction)
      throw new Error("queued_transaction_scope_closed");
  };
  const view = new ExpiringTransaction(db.$client, assertActive);
  try {
    assertActive();
    return work(view);
  } finally {
    active = false;
  }
}
