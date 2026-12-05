import { registerJobHandler } from '../jobs/jobs.service';
import { registerSchedule } from '../jobs/scheduler';
import { ESIM_DELIVER_JOB, markDeliveryFailed, refundUndeliveredEsims, runDelivery, syncEsimCatalogues } from './esim.service';

/** eSIM background work (6.2): delivery with retries, the catalogue sync, and refunds of deliveries that failed. */

registerJobHandler<{ bookingId: string; reference?: string }>(ESIM_DELIVER_JOB, (p, ctx) => runDelivery(ctx, p), {
  // Every attempt used: the booking goes to Operations as a delivery problem.
  onDead: (p, error) => markDeliveryFailed(p.bookingId, error),
  label: (p) => `eSIM delivery for booking ${p.bookingId.slice(0, 8)}`,
});

registerSchedule({
  name: 'esim.sync',
  label: 'eSIM catalogue sync',
  description: 'Refreshes eSIM packages and prices from each eSIM supplier. Packages a supplier stops offering are taken off sale.',
  intervalSeconds: (ctx) => ctx.env.ESIM_SYNC_INTERVAL_HOURS * 3600,
  run: async (ctx) => {
    const results = await syncEsimCatalogues(ctx);
    const failed = results.filter((r) => !r.ok);
    if (failed.length) throw new Error(failed.map((f) => `${f.supplier}: ${f.error}`).join('; '));
    return results;
  },
});

registerSchedule({
  name: 'esim.refund-undelivered',
  label: 'eSIM delivery problems',
  description: 'Asks for a refund on eSIM bookings whose delivery failed and wasn’t fixed within ESIM_AUTO_REFUND_HOURS (after one last check with the supplier).',
  intervalSeconds: () => 3600,
  run: (ctx) => refundUndeliveredEsims(ctx),
});
