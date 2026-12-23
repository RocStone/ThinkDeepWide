import type Database from "better-sqlite3";

export const FIRST_ACCEPTED_CHANNEL = "first-user-turn-accepted";

export function registerTreeFirstAccepted(
  db: Database.Database,
  rootThreadId: string,
  eligible: boolean,
): void {
  db.prepare(
    `INSERT INTO tree_first_accepted(root_thread_id, eligible)
     VALUES (?, ?) ON CONFLICT DO NOTHING`,
  ).run(rootThreadId, eligible ? 1 : 0);
}

export function handleTreeFirstAccepted(
  db: Database.Database,
  rootThreadId: string,
  owningThreadId: string,
  turnId: string,
): boolean {
  if (rootThreadId !== owningThreadId) return false;
  const row: unknown = db
    .prepare(
      `UPDATE tree_first_accepted SET first_turn_id = ?, handled_at = ?
     WHERE root_thread_id = ? AND first_turn_id IS NULL RETURNING eligible`,
    )
    .get(turnId, Date.now(), rootThreadId);
  return (
    typeof row === "object" &&
    row !== null &&
    "eligible" in row &&
    row.eligible === 1
  );
}
