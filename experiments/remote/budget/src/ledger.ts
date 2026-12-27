import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

import {
  costCeil,
  costFloor,
  type Interval,
  MINUTE,
  monthOf,
  SECOND,
  splitByMonth,
  union,
} from './money.ts';

/**
 * The ledger decides whether a session may go on spending. It has one rule: money is reserved before
 * the compute it pays for runs, in the same transaction that checks every cap. Usage is only ever
 * charged out of a reservation, so a charge cannot exceed a cap however late, often or wrongly the
 * usage is reported.
 *
 * It does no I/O but its database, and never calls the provider: `supervisor.ts` does.
 */

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    max_concurrent INTEGER NOT NULL,
    topup_threshold INTEGER, topup_amount INTEGER, topup_monthly_max INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS credits (
    id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts, amount INTEGER NOT NULL CHECK (amount > 0)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS topups (
    id INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts, month TEXT NOT NULL,
    amount INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('pending', 'paid', 'failed'))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS limits (
    account TEXT NOT NULL REFERENCES accounts, scope TEXT NOT NULL, scope_id TEXT NOT NULL,
    amount INTEGER NOT NULL, PRIMARY KEY (account, scope, scope_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts,
    project TEXT NOT NULL, agent TEXT NOT NULL,
    rate INTEGER NOT NULL, retention INTEGER NOT NULL, max_spend INTEGER, idle_timeout INTEGER NOT NULL,
    opened_at INTEGER NOT NULL, lease_ends_at INTEGER NOT NULL, hard_deadline INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'stopping', 'settling', 'closed')),
    checkpoint TEXT, usage_final INTEGER NOT NULL DEFAULT 0, end_reason TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_by_account ON sessions (account, state);
  CREATE TABLE IF NOT EXISTS holds (
    session TEXT NOT NULL REFERENCES sessions, month TEXT NOT NULL,
    reserved INTEGER NOT NULL, captured INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session, month),
    -- The guarantee, held by the database as well as by the code above it.
    CHECK (captured >= 0 AND captured <= reserved)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS usage (
    session TEXT NOT NULL REFERENCES sessions, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
    PRIMARY KEY (session, start_at, end_at), CHECK (end_at >= start_at)
  ) STRICT;
`;

export interface Policy {
  /** How long a session may run on one approval. */
  leaseMs: number;
  /** Reserved past the lease's end, for a machine to be stopped in. */
  graceMs: number;
  /** A session is not started for less than this: it would be stopped before it was useful. */
  minLeaseMs: number;
}

export const DEFAULT_POLICY: Policy = {
  leaseMs: 5 * MINUTE,
  // Compute Engine may end a VM up to 30 seconds after its own deadline.
  graceMs: MINUTE,
  minLeaseMs: 2 * MINUTE + 30 * SECOND,
};

/** A monthly limit on the whole account, one of its projects or one of its agents. */
export type LimitScope = 'account' | 'project' | 'agent';
/** What stopped a request that money stopped. */
export type Cap = 'prepaid balance' | `${LimitScope} limit` | 'session maximum';

export interface SessionRequest {
  /** Chosen by the caller, so that a request sent again is the same request. */
  id: string;
  account: string;
  project: string;
  agent: string;
  /** The most the session can cost for an hour: machine, disk, address and capped traffic. */
  ratePerHour: number;
  /** What keeping its saved state costs, for all of the time it is kept. */
  retention: number;
  maxDurationMs: number;
  maxSpend?: number;
  idleTimeoutMs: number;
}

export interface Granted {
  granted: true;
  /**
   * A duration and not a time of day: the worker counts it on its own clock from before it asked, so
   * the two clocks need not agree.
   */
  leaseMs: number;
  /** Set when the lease is shorter than usual because of a cap: a warning that the end is near. */
  limitedBy?: Cap | 'maximum duration';
}

export interface Refused {
  granted: false;
  reason: 'budget' | 'concurrency' | 'idle' | 'maximum duration' | 'lease expired' | 'closed';
  limitedBy?: Cap;
  /** What the caller may still use of an earlier lease. */
  leaseMs: number;
}

export type Decision = Granted | Refused;

export interface Estimate {
  ratePerHour: number;
  /** Set aside when the session starts: its first lease, the time to stop it, and its saved state. */
  upFront: number;
  /** How long it could run if nothing else spent from the same caps. Zero if it would be refused. */
  runnableMs: number;
  limitedBy: Cap | 'maximum duration';
}

interface SessionRow {
  id: string;
  account: string;
  project: string;
  agent: string;
  rate: number;
  retention: number;
  max_spend: number | null;
  idle_timeout: number;
  opened_at: number;
  lease_ends_at: number;
  hard_deadline: number;
  state: 'open' | 'stopping' | 'settling' | 'closed';
  checkpoint: string | null;
  usage_final: number;
  end_reason: string | null;
}

export interface SessionView {
  id: string;
  state: SessionRow['state'];
  leaseEndsAt: number;
  hardDeadline: number;
  checkpoint: string | null;
  endReason: string | null;
  reserved: number;
  captured: number;
}

interface CapRoom {
  cap: Cap;
  /** The month the cap is for, or nothing for one that covers all time. */
  month?: string;
  room: number;
}

export class Ledger {
  readonly policy: Policy;
  readonly #db: DatabaseSync;
  readonly #statements = new Map<string, StatementSync>();

  constructor(file: string, policy: Policy = DEFAULT_POLICY) {
    this.policy = policy;
    this.#db = new DatabaseSync(file, { timeout: 10_000 });
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    this.#db.exec(SCHEMA);
  }

  close(): void {
    this.#db.close();
  }

  // ---- What the account's owner sets -------------------------------------------------------------

  createAccount(id: string, maxConcurrent: number): void {
    this.#run('INSERT INTO accounts (id, max_concurrent) VALUES (?, ?)', id, maxConcurrent);
  }

  /** Adds prepaid balance. The same payment told twice is one payment. */
  addCredit(paymentId: string, account: string, amount: number): void {
    this.#run('INSERT OR IGNORE INTO credits VALUES (?, ?, ?)', paymentId, account, amount);
  }

  /**
   * A monthly limit. One set below what is already reserved takes nothing back: sessions keep the
   * lease they hold and get no other.
   */
  setLimit(account: string, scope: LimitScope, scopeId: string, amount: number): void {
    this.#run(
      'INSERT INTO limits VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount',
      account,
      scope,
      scopeId,
      amount,
    );
  }

  /** Automatic top-up is off until this is called, and has a monthly maximum of its own. */
  enableTopUp(account: string, threshold: number, amount: number, monthlyMax: number): void {
    this.#run(
      'UPDATE accounts SET topup_threshold = ?, topup_amount = ?, topup_monthly_max = ? WHERE id = ?',
      threshold,
      amount,
      monthlyMax,
      account,
    );
  }

  // ---- Sessions ----------------------------------------------------------------------------------

  estimate(request: SessionRequest, now: number): Estimate {
    return this.#transaction(() => {
      const session = rowOf(request, now);
      const first = this.#firstLease(session, now);
      const furthest = this.#furthestEnd(session, now, session.hard_deadline);
      return {
        ratePerHour: request.ratePerHour,
        upFront: first.fits ? sum(this.#required(session, first.end)) : 0,
        runnableMs: first.fits ? furthest.end - now : 0,
        limitedBy: furthest.limitedBy ?? 'maximum duration',
      };
    });
  }

  /** Reserves a session's first lease. Nothing may be started for it until this has said yes. */
  open(request: SessionRequest, now: number): Decision {
    return this.#transaction(() => {
      const existing = this.#session(request.id);
      if (existing !== undefined) {
        // The caller never heard the first answer, and is asking again.
        const leaseMs = Math.max(0, existing.lease_ends_at - now);
        return existing.state === 'open' && leaseMs > 0
          ? { granted: true, leaseMs }
          : { granted: false, reason: 'closed', leaseMs: 0 };
      }
      const account = this.#get<{ max_concurrent: number; running: number }>(
        `SELECT max_concurrent, (SELECT count(*) FROM sessions
           WHERE account = accounts.id AND state IN ('open', 'stopping')) AS running
         FROM accounts WHERE id = ?`,
        request.account,
      );
      if (account === undefined) {
        throw new Error(`There is no account "${request.account}".`);
      }
      if (account.running >= account.max_concurrent) {
        return { granted: false, reason: 'concurrency', leaseMs: 0 };
      }

      const session = rowOf(request, now);
      const { end, limitedBy, fits } = this.#firstLease(session, now);
      if (!fits) {
        return {
          granted: false,
          reason: 'budget',
          leaseMs: 0,
          ...(limitedBy !== undefined && { limitedBy }),
        };
      }
      this.#insertSession(session);
      this.#extendTo(session, end);
      return { granted: true, leaseMs: end - now, ...(limitedBy !== undefined && { limitedBy }) };
    });
  }

  /**
   * Reserves the next stretch of a session. The lease is set to a time and not lengthened by one, so
   * a renewal delivered twice reserves nothing twice.
   */
  renew(id: string, idleMs: number, now: number): Decision {
    return this.#transaction(() => {
      const session = this.#session(id);
      if (session?.state !== 'open') {
        return { granted: false, reason: 'closed', leaseMs: 0 };
      }
      const left = session.lease_ends_at - now;
      if (left <= 0) {
        // The supervisor may be stopping the machine already, so an expired lease does not come back.
        return { granted: false, reason: 'lease expired', leaseMs: 0 };
      }
      if (idleMs >= session.idle_timeout) {
        this.#run("UPDATE sessions SET end_reason = 'idle' WHERE id = ?", id);
        return { granted: false, reason: 'idle', leaseMs: left };
      }
      const wanted = Math.min(now + this.policy.leaseMs, session.hard_deadline);
      const atDeadline = wanted === session.hard_deadline;
      if (wanted <= session.lease_ends_at) {
        return atDeadline
          ? { granted: false, reason: 'maximum duration', leaseMs: left }
          : { granted: true, leaseMs: left };
      }
      const { end, limitedBy } = this.#furthestEnd(session, session.lease_ends_at, wanted);
      if (end <= session.lease_ends_at) {
        this.#run("UPDATE sessions SET end_reason = 'budget' WHERE id = ?", id);
        return {
          granted: false,
          reason: 'budget',
          leaseMs: left,
          ...(limitedBy !== undefined && { limitedBy }),
        };
      }
      this.#extendTo(session, end);
      const why = limitedBy ?? (atDeadline ? 'maximum duration' : undefined);
      return { granted: true, leaseMs: end - now, ...(why !== undefined && { limitedBy: why }) };
    });
  }

  /**
   * Ends a session whose lease is over, and answers whether its machine is to be stopped. There are
   * no renewals after it. The reservation stays until the provider says the machine has stopped.
   */
  stopIfExpired(id: string, now: number): boolean {
    return this.#transaction(() => {
      this.#run(
        `UPDATE sessions SET state = 'stopping', end_reason = coalesce(end_reason, 'lease expired')
         WHERE id = ? AND state = 'open' AND lease_ends_at <= ?`,
        id,
        now,
      );
      return this.#session(id)?.state === 'stopping';
    });
  }

  /** The provider says the machine has stopped, or that there never was one (`ran: false`). */
  confirmStopped(id: string, outcome: { ran: boolean; checkpoint: string | null }): void {
    this.#transaction(() => {
      this.#run(
        `UPDATE sessions SET state = 'settling', checkpoint = ?, usage_final = max(usage_final, ?)
         WHERE id = ? AND state IN ('open', 'stopping')`,
        outcome.checkpoint,
        outcome.ran ? 0 : 1,
        id,
      );
      this.#settle(id);
    });
  }

  /**
   * Usage as the provider metered it, never as the machine reports it: its user has root there.
   * It is a stretch of time and not an amount, and stretches are merged, so that one told twice, out
   * of order or under another name charges once. `final` says the stretch is the machine's whole run.
   */
  recordUsage(id: string, records: readonly (Interval & { final: boolean })[]): void {
    this.#transaction(() => {
      if (this.#session(id) === undefined) {
        throw new Error(`Usage for a session that does not exist: "${id}".`);
      }
      for (const { start, end, final } of records) {
        this.#run('INSERT OR IGNORE INTO usage VALUES (?, ?, ?)', id, start, end);
        if (final) {
          this.#run('UPDATE sessions SET usage_final = 1 WHERE id = ?', id);
        }
      }
      this.#capture(id);
      this.#settle(id);
    });
  }

  // ---- Top-ups -----------------------------------------------------------------------------------

  /**
   * The top-up to charge for, if the owner opted in and one is due. It is written down before it is
   * charged, and the same one is answered until its outcome is known, so its id is the payment's
   * idempotency key.
   */
  topUpDue(account: string, now: number): { id: string; amount: number } | undefined {
    return this.#transaction(() => {
      const pending = this.#get<{ id: number; amount: number }>(
        "SELECT id, amount FROM topups WHERE account = ? AND state = 'pending'",
        account,
      );
      if (pending !== undefined) {
        return { id: topUpId(pending.id), amount: pending.amount };
      }
      const settings = this.#get<{
        topup_threshold: number | null;
        topup_amount: number;
        topup_monthly_max: number;
      }>('SELECT * FROM accounts WHERE id = ?', account);
      if (settings === undefined || settings.topup_threshold === null) {
        return;
      }
      const month = monthOf(now);
      const already = this.#sum(
        "SELECT sum(amount) AS n FROM topups WHERE account = ? AND month = ? AND state = 'paid'",
        account,
        month,
      );
      const amount = settings.topup_amount;
      if (
        this.balance(account) >= settings.topup_threshold ||
        already + amount > settings.topup_monthly_max
      ) {
        return;
      }
      const { lastInsertRowid } = this.#run(
        "INSERT INTO topups (account, month, amount, state) VALUES (?, ?, ?, 'pending')",
        account,
        month,
        amount,
      );
      return { id: topUpId(Number(lastInsertRowid)), amount };
    });
  }

  /** A payment that was declined turns top-up off, rather than being tried again every sweep. */
  finishTopUp(id: string, outcome: 'paid' | 'failed'): void {
    this.#transaction(() => {
      const row = this.#get<{ account: string; amount: number }>(
        "UPDATE topups SET state = ? WHERE id = ? AND state = 'pending' RETURNING account, amount",
        outcome,
        Number(id.slice(TOP_UP_PREFIX.length)),
      );
      if (row !== undefined && outcome === 'paid') {
        this.addCredit(id, row.account, row.amount);
      } else if (row !== undefined) {
        this.#run('UPDATE accounts SET topup_threshold = NULL WHERE id = ?', row.account);
      }
    });
  }

  // ---- What it holds -----------------------------------------------------------------------------

  /** Prepaid balance that nothing has reserved. */
  balance(account: string): number {
    return (
      this.#sum('SELECT sum(amount) AS n FROM credits WHERE account = ?', account) -
      this.#sum(
        'SELECT sum(reserved) AS n FROM holds JOIN sessions ON session = id WHERE account = ?',
        account,
      )
    );
  }

  /** What an account has been charged, and what is set aside beside that. */
  totals(account: string): { captured: number; held: number } {
    const row = this.#get<{ captured: number | null; reserved: number | null }>(
      `SELECT sum(captured) AS captured, sum(reserved) AS reserved
       FROM holds JOIN sessions ON session = id WHERE account = ?`,
      account,
    );
    const captured = row?.captured ?? 0;
    return { captured, held: (row?.reserved ?? 0) - captured };
  }

  session(id: string): SessionView | undefined {
    const row = this.#session(id);
    if (row === undefined) {
      return;
    }
    const holds = this.#holds(id);
    return {
      id,
      state: row.state,
      leaseEndsAt: row.lease_ends_at,
      hardDeadline: row.hard_deadline,
      checkpoint: row.checkpoint,
      endReason: row.end_reason,
      reserved: holds.reduce((n, hold) => n + hold.reserved, 0),
      captured: holds.reduce((n, hold) => n + hold.captured, 0),
    };
  }

  /** Every session that still holds money, for the supervisor to look after. */
  unsettled(): SessionView[] {
    return this.#all<{ id: string }>("SELECT id FROM sessions WHERE state <> 'closed'").flatMap(
      ({ id }) => this.session(id) ?? [],
    );
  }

  // ---- Inside a transaction ----------------------------------------------------------------------

  /** What a session must have reserved, by month, to run until `end` and then be stopped. */
  #required(session: SessionRow, end: number): Map<string, number> {
    const paid = { start: session.opened_at, end: end + this.policy.graceMs };
    const required = new Map<string, number>();
    for (const [month, ms] of splitByMonth(paid)) {
      required.set(month, costCeil(session.rate, ms));
    }
    const first = monthOf(session.opened_at);
    required.set(first, (required.get(first) ?? 0) + session.retention);
    return required;
  }

  /** The lease a session would start with, and whether it is long enough to be worth starting. */
  #firstLease(session: SessionRow, now: number): { end: number; limitedBy?: Cap; fits: boolean } {
    const wanted = Math.min(now + this.policy.leaseMs, session.hard_deadline);
    const lease = this.#furthestEnd(session, now, wanted);
    const fits = lease.limitedBy === undefined || lease.end >= now + this.policy.minLeaseMs;
    return { ...lease, fits };
  }

  /** The latest lease end in `from..to` that every cap has room for, and the cap in the way. */
  #furthestEnd(session: SessionRow, from: number, to: number): { end: number; limitedBy?: Cap } {
    const held = new Map(this.#holds(session.id).map((hold) => [hold.month, hold.reserved]));
    const months = [...this.#required(session, to).keys()];
    const caps = this.#caps(session, months);
    const blocking = (end: number): Cap | undefined => {
      const extra = new Map<string, number>();
      for (const [month, amount] of this.#required(session, end)) {
        extra.set(month, amount - (held.get(month) ?? 0));
      }
      const all = sum(extra);
      return caps.find(
        ({ month, room }) => (month === undefined ? all : (extra.get(month) ?? 0)) > room,
      )?.cap;
    };

    let limitedBy = blocking(to);
    if (limitedBy === undefined) {
      return { end: to };
    }
    const atOnce = blocking(from);
    if (atOnce !== undefined) {
      return { end: from, limitedBy: atOnce };
    }
    // A later end never costs less, so the last one that fits can be searched for.
    let fits = from;
    let fails = to;
    while (fails - fits > 1) {
      const middle = Math.floor((fits + fails) / 2);
      const cap = blocking(middle);
      if (cap === undefined) {
        fits = middle;
      } else {
        // The cap that is met first is the one in the way: others may only be met by a later end.
        fails = middle;
        limitedBy = cap;
      }
    }
    return { end: fits, limitedBy };
  }

  #caps(session: SessionRow, months: string[]): CapRoom[] {
    const caps: CapRoom[] = [{ cap: 'prepaid balance', room: this.balance(session.account) }];
    if (session.max_spend !== null) {
      const reserved = this.#holds(session.id).reduce((n, hold) => n + hold.reserved, 0);
      caps.push({ cap: 'session maximum', room: session.max_spend - reserved });
    }
    const limits = this.#all<{ scope: LimitScope; amount: number }>(
      `SELECT scope, amount FROM limits WHERE account = ? AND (
         scope = 'account' OR (scope = 'project' AND scope_id = ?) OR (scope = 'agent' AND scope_id = ?))`,
      session.account,
      session.project,
      session.agent,
    );
    for (const { scope, amount } of limits) {
      for (const month of months) {
        const reserved = this.#sum(
          `SELECT sum(reserved) AS n FROM holds JOIN sessions ON session = id
           WHERE account = ? AND month = ?
             AND (? <> 'project' OR project = ?) AND (? <> 'agent' OR agent = ?)`,
          session.account,
          month,
          scope,
          session.project,
          scope,
          session.agent,
        );
        caps.push({ cap: `${scope} limit`, month, room: amount - reserved });
      }
    }
    return caps;
  }

  #extendTo(session: SessionRow, end: number): void {
    for (const [month, reserved] of this.#required(session, end)) {
      this.#run(
        `INSERT INTO holds (session, month, reserved) VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET reserved = excluded.reserved`,
        session.id,
        month,
        reserved,
      );
    }
    this.#run(
      'UPDATE sessions SET lease_ends_at = ?, end_reason = NULL WHERE id = ?',
      end,
      session.id,
    );
  }

  /** Charges the metered time that was paid for. What a machine ran past that is the operator's. */
  #capture(id: string): void {
    const session = this.#session(id);
    if (session === undefined || session.state === 'closed') {
      // What was left of the reservation has been given back, and may be spent: too late to charge.
      return;
    }
    const paidThrough = session.lease_ends_at + this.policy.graceMs;
    const metered = this.#all<{ start_at: number; end_at: number }>(
      'SELECT start_at, end_at FROM usage WHERE session = ?',
      id,
    ).flatMap(({ start_at, end_at }) => {
      const start = Math.max(start_at, session.opened_at);
      const end = Math.min(end_at, paidThrough);
      return start < end ? [{ start, end }] : [];
    });
    const used = new Map<string, number>();
    for (const interval of union(metered)) {
      for (const [month, ms] of splitByMonth(interval)) {
        used.set(month, (used.get(month) ?? 0) + ms);
      }
    }
    for (const [month, ms] of used) {
      this.#run(
        'UPDATE holds SET captured = ? WHERE session = ? AND month = ?',
        costFloor(session.rate, ms),
        id,
        month,
      );
    }
  }

  /** Gives back what was not used, once the machine has stopped and all of its usage is in. */
  #settle(id: string): void {
    const session = this.#session(id);
    if (session?.state !== 'settling' || session.usage_final === 0) {
      return;
    }
    if (session.checkpoint !== null) {
      this.#run(
        'UPDATE holds SET captured = captured + ? WHERE session = ? AND month = ?',
        session.retention,
        id,
        monthOf(session.opened_at),
      );
    }
    this.#run('UPDATE holds SET reserved = captured WHERE session = ?', id);
    this.#run("UPDATE sessions SET state = 'closed' WHERE id = ?", id);
  }

  #insertSession(row: SessionRow): void {
    const columns = Object.keys(row);
    this.#run(
      `INSERT INTO sessions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      ...(Object.values(row) as SQLInputValue[]),
    );
  }

  #session(id: string): SessionRow | undefined {
    return this.#get<SessionRow>('SELECT * FROM sessions WHERE id = ?', id);
  }

  #holds(session: string): { month: string; reserved: number; captured: number }[] {
    return this.#all('SELECT month, reserved, captured FROM holds WHERE session = ?', session);
  }

  // ---- SQLite ------------------------------------------------------------------------------------

  #transaction<T>(body: () => T): T {
    // IMMEDIATE takes the write lock before the first read. With the default, two processes could
    // both read the same remaining balance.
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = body();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #prepared(sql: string): StatementSync {
    let statement = this.#statements.get(sql);
    if (statement === undefined) {
      statement = this.#db.prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement;
  }

  #run(sql: string, ...values: SQLInputValue[]) {
    return this.#prepared(sql).run(...values);
  }

  #get<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.#prepared(sql).get(...values) as T | undefined;
  }

  #all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.#prepared(sql).all(...values) as T[];
  }

  #sum(sql: string, ...values: SQLInputValue[]): number {
    return this.#get<{ n: number | null }>(sql, ...values)?.n ?? 0;
  }
}

const TOP_UP_PREFIX = 'topup-';

function topUpId(row: number): string {
  return `${TOP_UP_PREFIX}${String(row)}`;
}

function rowOf(request: SessionRequest, now: number): SessionRow {
  return {
    id: request.id,
    account: request.account,
    project: request.project,
    agent: request.agent,
    rate: request.ratePerHour,
    retention: request.retention,
    max_spend: request.maxSpend ?? null,
    idle_timeout: request.idleTimeoutMs,
    opened_at: now,
    lease_ends_at: now,
    hard_deadline: now + request.maxDurationMs,
    state: 'open',
    checkpoint: null,
    usage_final: 0,
    end_reason: null,
  };
}

function sum(amounts: Map<string, number>): number {
  return [...amounts.values()].reduce((total, amount) => total + amount, 0);
}
