/**
 * Low-balance and credit alerts for agency wallets (5.5).
 *
 * An agency chooses a low-balance level (available funds, NPR) and a credit-use level (share of its credit
 * limit in use). Each alert is emailed once when the wallet crosses into it, and armed again once the wallet is
 * back out of it, so a run of bookings doesn't send one email each. Checked in the same transaction as every
 * journal that touches the wallet, and when the credit limit or the agency's settings change.
 */
import { eq } from 'drizzle-orm';
import { DEFAULT_WALLET_ALERTS, type WalletAlert, type WalletAlertSettings } from '@yatrahyve/shared';
import { env } from '../../config/env';
import { db, schema, type Db, type Tx } from '../../db/client';
import { notify, translatable } from '../notifications/notification.service';
import { currentLocale } from '../../core/locale';
import { st } from '../../core/i18n';
import { walletPosition } from './wallet-position';

const A = schema.agencyWalletAlerts;
const r2 = (n: number) => Math.round(n * 100) / 100;
const npr = (n: number) => `NPR ${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export async function alertSettings(agencyId: string, d: Tx | Db = db()): Promise<WalletAlertSettings & { lowBalanceArmed: boolean; creditUseArmed: boolean }> {
  const [row] = await d.select().from(A).where(eq(A.agencyId, agencyId));
  if (!row) return { ...DEFAULT_WALLET_ALERTS, lowBalanceArmed: true, creditUseArmed: true };
  return { lowBalanceBelow: row.lowBalanceBelow, creditUsePercent: row.creditUsePercent, lowBalanceArmed: row.lowBalanceArmed, creditUseArmed: row.creditUseArmed };
}

interface WalletFigures {
  balance: number;
  creditLimit: number;
  available: number;
  outstanding: number;
  /** Share of the credit limit in use, 0–100, or null with no limit. */
  creditUsedPercent: number | null;
}

export async function walletFigures(agencyId: string, d: Tx | Db = db()): Promise<WalletFigures> {
  const w = await walletPosition(agencyId, d);
  // Credit the agency's sub-agents use counts against its limit too (5.6).
  const used = r2(w.outstanding + w.subAgentCredit);
  return {
    balance: w.balance,
    creditLimit: w.creditLimit,
    available: w.available,
    outstanding: w.outstanding,
    creditUsedPercent: w.creditLimit > 0 ? Math.min(100, Math.round((used / w.creditLimit) * 1000) / 10) : null,
  };
}

/** An alert's text, translatable (7.1): the portal shows it in the user's language, the email in the email's. */
function alertText(kind: WalletAlert['kind'], f: WalletFigures, s: WalletAlertSettings): [string, ...(string | number)[]] {
  return kind === 'LOW_BALANCE' ? ['Available funds are below {0}', npr(s.lowBalanceBelow ?? 0)] : ['{0}% of your credit limit is in use', f.creditUsedPercent ?? 0];
}

/** Which alerts the wallet is in now (shown in the portal whether or not the email has gone). */
export function alertsFor(f: WalletFigures, s: WalletAlertSettings): WalletAlert[] {
  const kinds: WalletAlert['kind'][] = [];
  if (s.lowBalanceBelow != null && f.available < s.lowBalanceBelow) kinds.push('LOW_BALANCE');
  if (s.creditUsePercent != null && f.creditUsedPercent != null && f.creditUsedPercent >= s.creditUsePercent) kinds.push('CREDIT_USE');
  return kinds.map((kind) => ({ kind, message: st(currentLocale(), ...alertText(kind, f, s)) }));
}

/** Email any alert the wallet has just crossed into; re-arm the ones it has left. Idempotent. */
export async function checkWalletAlerts(tx: Tx, agencyId: string): Promise<WalletAlert[]> {
  const s = await alertSettings(agencyId, tx);
  if (s.lowBalanceBelow == null && s.creditUsePercent == null) return [];
  const f = await walletFigures(agencyId, tx);
  const now = alertsFor(f, s);
  const low = now.some((a) => a.kind === 'LOW_BALANCE');
  const credit = now.some((a) => a.kind === 'CREDIT_USE');
  const fire = now.filter((a) => (a.kind === 'LOW_BALANCE' ? s.lowBalanceArmed : s.creditUseArmed));
  const lowArmed = !low;
  const creditArmed = !credit;
  if (lowArmed !== s.lowBalanceArmed || creditArmed !== s.creditUseArmed) {
    await tx
      .insert(A)
      .values({ agencyId, lowBalanceBelow: s.lowBalanceBelow, creditUsePercent: s.creditUsePercent, lowBalanceArmed: lowArmed, creditUseArmed: creditArmed })
      .onConflictDoUpdate({ target: A.agencyId, set: { lowBalanceArmed: lowArmed, creditUseArmed: creditArmed } });
  }
  if (!fire.length) return [];
  const [a] = await tx.select().from(schema.agencies).where(eq(schema.agencies.id, agencyId));
  if (!a) return [];
  // One email per crossing: the key changes each time the alert is re-armed and crossed again.
  const crossing = Date.now();
  for (const alert of fire) {
    await notify(tx, {
      event: 'WALLET_ALERT',
      to: { email: a.email, phone: a.phone },
      vars: {
        agencyName: a.tradeName ?? a.legalName,
        agencyCode: a.code,
        alert: translatable(...alertText(alert.kind, f, s)),
        available: npr(f.available),
        balance: npr(f.balance),
        creditLimit: npr(f.creditLimit),
        outstanding: npr(f.outstanding),
        portalUrl: `${env().PUBLIC_BUSINESS_URL.replace(/\/$/, '')}/wallet`,
      },
      dedupeKey: `wallet-alert:${agencyId}:${alert.kind}:${crossing}`,
      agencyId,
    });
  }
  return fire;
}

/** The agency changes its alert levels. Both are re-armed, then checked against the wallet as it is now. */
export async function setAlertSettings(agencyId: string, s: WalletAlertSettings, agencyUserId: string) {
  return db().transaction(async (tx) => {
    await tx
      .insert(A)
      .values({ agencyId, ...s, lowBalanceArmed: true, creditUseArmed: true, updatedBy: agencyUserId })
      .onConflictDoUpdate({ target: A.agencyId, set: { ...s, lowBalanceArmed: true, creditUseArmed: true, updatedBy: agencyUserId, updatedAt: new Date() } });
    await checkWalletAlerts(tx, agencyId);
    return alertSettings(agencyId, tx);
  });
}
