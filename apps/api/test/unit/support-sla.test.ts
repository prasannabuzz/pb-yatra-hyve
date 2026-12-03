import { describe, expect, it } from 'vitest';
import { slaTimers, type SlaFacts } from '@yatrahyve/shared';
import { dueTimes, firstResponse, statusChange } from '../../src/modules/support/sla.service';
import type { schema } from '../../src/db/client';

type Ticket = typeof schema.supportTickets.$inferSelect;
const MIN = 60_000;
const T0 = new Date('2026-12-01T00:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * MIN);
const targets = { firstResponseMinutes: 60, resolutionMinutes: 240 };

function ticket(p: Partial<Ticket> = {}): Ticket {
  return {
    status: 'OPEN',
    createdAt: T0,
    firstResponseAt: null,
    resolvedAt: null,
    pausedSeconds: 0,
    pausedSince: null,
    firstResponseBreached: false,
    resolutionBreached: false,
    reopenCount: 0,
    openedBy: null,
    ...dueTimes(T0, targets),
    ...p,
  } as Ticket;
}
const facts = (t: Ticket): SlaFacts => ({ ...t, status: t.status as SlaFacts['status'] });

describe('support SLA clock rules', () => {
  it('due times come from the targets; staff-opened requests have no first-response target', () => {
    expect(dueTimes(T0, targets)).toEqual({ firstResponseDueAt: at(60), resolutionDueAt: at(240) });
    expect(dueTimes(T0, targets, true).firstResponseDueAt).toBeNull();
  });

  it('timers: on track, due soon in the last quarter, overdue', () => {
    const t = ticket();
    expect(slaTimers(facts(t), targets, at(10).getTime()).firstResponse).toEqual({ state: 'ON_TRACK', dueAt: at(60).toISOString(), minutesLeft: 50 });
    expect(slaTimers(facts(t), targets, at(46).getTime()).firstResponse.state).toBe('AT_RISK');
    expect(slaTimers(facts(t), targets, at(61).getTime()).firstResponse).toMatchObject({ state: 'BREACHED', minutesLeft: -1 });
  });

  it('first response: met on time, missed when late', () => {
    expect(firstResponse(ticket(), at(30))).toEqual({ firstResponseAt: at(30), firstResponseBreached: false });
    expect(firstResponse(ticket(), at(90))).toEqual({ firstResponseAt: at(90), firstResponseBreached: true });
    expect(firstResponse(ticket({ firstResponseAt: at(5) }), at(90))).toEqual({});
  });

  it('waiting for the customer pauses resolution; their reply adds the paused time', () => {
    const pending = { ...ticket(), ...statusChange(ticket(), 'PENDING_CUSTOMER', at(30)) } as Ticket;
    expect(pending.pausedSince).toEqual(at(30));
    expect(slaTimers(facts(pending), targets, at(500).getTime()).resolution.state).toBe('PAUSED');
    const reopened = { ...pending, ...statusChange(pending, 'OPEN', at(150)) } as Ticket;
    expect(reopened).toMatchObject({ pausedSince: null, pausedSeconds: 120 * 60, reopenCount: 0 });
    // Due at 240 + 120 paused = 360 minutes.
    expect(slaTimers(facts(reopened), targets, at(300).getTime()).resolution).toMatchObject({ state: 'AT_RISK', dueAt: at(360).toISOString(), minutesLeft: 60 });
  });

  it('resolving late is a breach, judged by when the clock last stopped', () => {
    expect(statusChange(ticket(), 'RESOLVED', at(200)).resolutionBreached).toBeUndefined();
    expect(statusChange(ticket(), 'RESOLVED', at(241)).resolutionBreached).toBe(true);
    // We replied at 200 (clock stopped), the customer went quiet, we resolve at 500: still on time.
    const pending = { ...ticket(), ...statusChange(ticket(), 'PENDING_CUSTOMER', at(200)) } as Ticket;
    expect(statusChange(pending, 'RESOLVED', at(500)).resolutionBreached).toBeUndefined();
    const lateReply = { ...ticket(), ...statusChange(ticket(), 'PENDING_CUSTOMER', at(300)) } as Ticket;
    expect(statusChange(lateReply, 'CLOSED', at(310)).resolutionBreached).toBe(true);
  });

  it('a customer reopening a resolved request counts a reopen; closing keeps the resolved time', () => {
    const resolved = { ...ticket(), ...statusChange(ticket(), 'RESOLVED', at(100)) } as Ticket;
    expect(resolved.resolvedAt).toEqual(at(100));
    expect(statusChange(resolved, 'OPEN', at(200))).toMatchObject({ reopenCount: 1, resolvedAt: null, pausedSeconds: 6000 });
    expect(statusChange(resolved, 'CLOSED', at(300))).toMatchObject({ resolvedAt: at(100), closedAt: at(300) });
    expect(statusChange(resolved, 'RESOLVED', at(300))).toEqual({});
  });

  it('resolved and closed requests show met or missed', () => {
    const done = { ...ticket({ firstResponseAt: at(10) }), ...statusChange(ticket(), 'RESOLVED', at(100)) } as Ticket;
    expect(slaTimers(facts(done), targets, at(1000).getTime())).toMatchObject({ firstResponse: { state: 'MET' }, resolution: { state: 'MET' } });
    const late = { ...done, resolutionBreached: true, firstResponseBreached: true };
    expect(slaTimers(facts(late), targets, at(1000).getTime())).toMatchObject({ firstResponse: { state: 'MISSED' }, resolution: { state: 'MISSED' } });
  });
});
