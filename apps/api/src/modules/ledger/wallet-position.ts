import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import { db, schema } from '../../db/client';
import { ensureAccount, walletSpec } from './ledger.service';

/**
 * What an agency can spend, across an agency hierarchy (5.6).
 *
 * Credit is a tree of limits. A sub-agent's limit is set by its parent and is never above the parent's own limit;
 * the credit a sub-agent uses also counts against its parent's limit (and its grandparent's, for deeper
 * hierarchies). So for an agency x:
 *
 *   o(x)    = credit x itself is using             = max(0, −balance)
 *   D(x)    = credit used by everyone below x       = Σ over children c of (o(c) + D(c))
 *   room(x) = credit x can still draw on its limit  = limit(x) − o(x) − D(x)
 *   available(x) = max(0, balance) + min(room(x), the smallest room of x's ancestors, never below 0)
 *
 * For an agency with no parent and no sub-agents this is the familiar balance + credit limit.
 */

export interface WalletPosition {
  agencyId: string;
  parentAgencyId: string | null;
  balance: number;
  creditLimit: number;
  /** Credit this agency itself is using. */
  outstanding: number;
  /** Credit its sub-agents (all levels) are using, counted against this agency's limit. */
  subAgentCredit: number;
  available: number;
}

interface Node {
  id: string;
  parent: string | null;
  balance: number;
  limit: number;
}

const p = (n: number) => Math.round(n * 100);
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;

const rowsOf = <T>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[]));

/** Balances and current credit limits of the given agencies (null: all of them). */
async function nodes(d: Tx | Db, where: ReturnType<typeof sql> | null): Promise<Node[]> {
  const res = await d.execute(sql`
    select a.id, a.parent_agency_id as parent,
      coalesce((select -l.cached_balance from ledger_accounts l where l.code = 'AGENCY_WALLET:' || a.id::text), 0)::float as balance,
      coalesce((select c.amount from credit_limits c where c.agency_id = a.id order by c.created_at desc, c.id desc limit 1), 0)::float as lim
    from agencies a
    ${where ? sql`where ${where}` : sql``}`);
  return rowsOf<{ id: string; parent: string | null; balance: number; lim: number }>(res).map((r) => ({ id: r.id, parent: r.parent, balance: Number(r.balance), limit: Number(r.lim) }));
}

/** Positions of every agency in a set of whole hierarchies. */
export function positionsOf(list: Node[]): Map<string, WalletPosition> {
  const byId = new Map(list.map((n) => [n.id, n]));
  const children = new Map<string, Node[]>();
  for (const n of list) if (n.parent && byId.has(n.parent)) children.set(n.parent, [...(children.get(n.parent) ?? []), n]);
  const own = (n: Node) => Math.max(0, -p(n.balance));
  const below = new Map<string, number>();
  const D = (n: Node, seen = new Set<string>()): number => {
    if (below.has(n.id)) return below.get(n.id)!;
    if (seen.has(n.id)) return 0; // a loop can't be stored (parent ≠ self is checked); be safe anyway
    seen.add(n.id);
    const v = (children.get(n.id) ?? []).reduce((s, c) => s + own(c) + D(c, seen), 0);
    below.set(n.id, v);
    return v;
  };
  const room = (n: Node) => p(n.limit) - own(n) - D(n);
  const out = new Map<string, WalletPosition>();
  for (const n of list) {
    let anc = Infinity;
    const seen = new Set([n.id]);
    for (let up = n.parent ? byId.get(n.parent) : undefined; up && !seen.has(up.id); up = up.parent ? byId.get(up.parent) : undefined) {
      seen.add(up.id);
      anc = Math.min(anc, room(up));
    }
    const credit = Math.min(room(n), Math.max(0, anc));
    out.set(n.id, {
      agencyId: n.id,
      parentAgencyId: n.parent,
      balance: r2(n.balance),
      creditLimit: r2(n.limit),
      outstanding: own(n) / 100,
      subAgentCredit: D(n) / 100,
      available: r2((Math.max(0, p(n.balance)) + credit) / 100),
    });
  }
  return out;
}

/** The whole hierarchy an agency belongs to: from its top-level agency down. */
async function treeOf(agencyId: string, d: Tx | Db): Promise<Node[]> {
  return nodes(
    d,
    sql`a.id in (
      with recursive up as (
        select id, parent_agency_id from agencies where id = ${agencyId}::uuid
        union all select x.id, x.parent_agency_id from agencies x join up on x.id = up.parent_agency_id
      ), down as (
        select id from up where parent_agency_id is null
        union all select x.id from agencies x join down on x.parent_agency_id = down.id
      ) select id from down)`,
  );
}

export async function walletPosition(agencyId: string, d: Tx | Db = db()): Promise<WalletPosition> {
  const pos = positionsOf(await treeOf(agencyId, d)).get(agencyId);
  return pos ?? { agencyId, parentAgencyId: null, balance: 0, creditLimit: 0, outstanding: 0, subAgentCredit: 0, available: 0 };
}

/** Every agency's position, for lists. */
export async function walletPositions(d: Tx | Db = db()): Promise<Map<string, WalletPosition>> {
  return positionsOf(await nodes(d, null));
}

/** An agency and its ancestors, top-level agency first. */
export async function agencyChain(agencyId: string, d: Tx | Db = db()): Promise<{ id: string; parentAgencyId: string | null; status: string }[]> {
  const res = await d.execute(sql`
    with recursive up as (
      select id, parent_agency_id, status, 0 as lvl from agencies where id = ${agencyId}::uuid
      union all select x.id, x.parent_agency_id, x.status, up.lvl + 1 from agencies x join up on x.id = up.parent_agency_id where up.lvl < 10
    ) select id, parent_agency_id, status from up order by lvl desc`);
  return rowsOf<{ id: string; parent_agency_id: string | null; status: string }>(res).map((r) => ({ id: r.id, parentAgencyId: r.parent_agency_id, status: r.status }));
}

/**
 * Lock the wallets of an agency and its ancestors (top-level first, so concurrent posters never deadlock). A
 * booking by one sub-agent and a booking by its sibling both lock the parent's wallet, so they can't both use
 * the parent's last credit.
 */
export async function lockWalletChain(tx: Tx, agencyId: string): Promise<void> {
  for (const a of await agencyChain(agencyId, tx)) {
    const id = await ensureAccount(tx, await walletSpec(tx, a.id));
    await tx.select({ id: schema.ledgerAccounts.id }).from(schema.ledgerAccounts).where(sql`${schema.ledgerAccounts.id} = ${id}`).for('update');
  }
}
