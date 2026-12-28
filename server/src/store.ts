import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {
  Action,
  ActionKind,
  ActionStatus,
  Order,
  RefundPayload,
  Ticket,
  TicketStatus,
  TraceEvent,
} from "./types.js";

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY, customerId TEXT NOT NULL, customerName TEXT NOT NULL,
    subject TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, customerId TEXT NOT NULL, item TEXT NOT NULL,
    totalCents INTEGER NOT NULL, refundedCents INTEGER NOT NULL DEFAULT 0, deliveredAt TEXT,
    CHECK (refundedCents BETWEEN 0 AND totalCents)
  );
  CREATE TABLE IF NOT EXISTS actions (
    id TEXT PRIMARY KEY, ticketId TEXT NOT NULL REFERENCES tickets (id), kind TEXT NOT NULL,
    payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reviewer TEXT, decidedAt TEXT
  );
  CREATE INDEX IF NOT EXISTS actions_ticket ON actions (ticketId);
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ticketId TEXT NOT NULL REFERENCES tickets (id),
    type TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, createdAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS events_ticket ON events (ticketId);
`;

type Row = Record<string, unknown>;
const toAction = (row: Row): Action =>
  ({ ...row, payload: JSON.parse(row.payload as string) }) as unknown as Action;

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  insertTicket(ticket: Ticket): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO tickets
         VALUES (:id, :customerId, :customerName, :subject, :body, :status, :createdAt)`,
      )
      .run({ ...ticket });
  }

  insertOrder(order: Order): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO orders
         VALUES (:id, :customerId, :item, :totalCents, :refundedCents, :deliveredAt)`,
      )
      .run({ ...order });
  }

  tickets(): Ticket[] {
    return this.db
      .prepare("SELECT * FROM tickets ORDER BY createdAt DESC, id")
      .all() as unknown as Ticket[];
  }

  ticket(id: string): Ticket | undefined {
    return this.db.prepare("SELECT * FROM tickets WHERE id = ?").get(id) as unknown as
      | Ticket
      | undefined;
  }

  setStatus(id: string, status: TicketStatus): void {
    this.db.prepare("UPDATE tickets SET status = ? WHERE id = ?").run(status, id);
  }

  /** Claims a ticket so that two requests cannot run the agent on it at once. */
  startRun(id: string): boolean {
    const result = this.db
      .prepare("UPDATE tickets SET status = 'running' WHERE id = ? AND status IN ('new', 'failed')")
      .run(id);
    return result.changes === 1;
  }

  /** Runs interrupted by a restart become retryable. */
  releaseInterruptedRuns(): void {
    this.db.exec("UPDATE tickets SET status = 'failed' WHERE status = 'running'");
  }

  discardPending(ticketId: string): void {
    this.db.prepare("DELETE FROM actions WHERE ticketId = ? AND status = 'pending'").run(ticketId);
  }

  ordersOf(customerId: string): Order[] {
    return this.db
      .prepare("SELECT * FROM orders WHERE customerId = ? ORDER BY id")
      .all(customerId) as unknown as Order[];
  }

  recordRefund(refund: RefundPayload): void {
    this.db
      .prepare("UPDATE orders SET refundedCents = refundedCents + ? WHERE id = ?")
      .run(refund.amountCents, refund.orderId);
  }

  addAction(ticketId: string, kind: ActionKind, payload: Action["payload"]): Action {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO actions (id, ticketId, kind, payload) VALUES (?, ?, ?, ?)")
      .run(id, ticketId, kind, JSON.stringify(payload));
    return this.action(id) as Action;
  }

  action(id: string): Action | undefined {
    const row = this.db.prepare("SELECT * FROM actions WHERE id = ?").get(id) as Row | undefined;
    return row && toAction(row);
  }

  actions(ticketId: string): Action[] {
    const rows = this.db
      .prepare("SELECT * FROM actions WHERE ticketId = ? ORDER BY rowid")
      .all(ticketId) as Row[];
    return rows.map(toAction);
  }

  /** Returns false when someone has already decided this action. */
  decide(id: string, status: Exclude<ActionStatus, "pending">, reviewer: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE actions SET status = ?, reviewer = ?, decidedAt = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(status, reviewer, new Date().toISOString(), id);
    return result.changes === 1;
  }

  addEvent(ticketId: string, type: TraceEvent["type"], title: string, detail = ""): void {
    this.db
      .prepare(
        "INSERT INTO events (ticketId, type, title, detail, createdAt) VALUES (?, ?, ?, ?, ?)",
      )
      .run(ticketId, type, title, detail, new Date().toISOString());
  }

  events(ticketId: string): TraceEvent[] {
    return this.db
      .prepare("SELECT * FROM events WHERE ticketId = ? ORDER BY id")
      .all(ticketId) as unknown as TraceEvent[];
  }
}
