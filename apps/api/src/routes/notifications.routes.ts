import { Router } from 'express';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { JOB_STATUSES, NOTIFICATION_CHANNELS, NOTIFICATION_EVENT_INFO, NOTIFICATION_EVENTS, OUTBOX_STATUSES, type NotificationChannel, type NotificationEvent } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { AppError } from '../core/errors';
import { db, schema } from '../db/client';
import { requirePermission } from '../modules/identity/staff-auth';
import { channelStatus } from '../integrations/notifications/channels';
import { render, validateTemplate } from '../modules/notifications/templates';
import { resendOutbox, retryOutbox } from '../modules/notifications/notification.service';
import { listOutbox, outboxCounts, templateViews } from '../modules/notifications/notification-views';
import { cancelJob, listJobs, retryJob } from '../modules/jobs/jobs.service';
import { runScheduleNow, scheduleViews, setScheduleEnabled } from '../modules/jobs/scheduler';

const uuid = z.string().uuid();
const page = { page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) };

/** Templates that must stay on: without them a customer can't get back into their account. */
/** Emails customers can't do without: switching them off would lock people out. */
const REQUIRED: Record<string, string> = {
  'PASSWORD_RESET_CODE:EMAIL': 'customers need it to reset their password',
  'EMAIL_VERIFICATION_CODE:EMAIL': 'customers need it to verify their email',
};

/** Operations → Notifications (mounted under /api/admin/notifications). */
export function notificationRoutes(): Router {
  const r = Router();
  const view = requirePermission('notification.view', 'notification.manage');
  const manage = requirePermission('notification.manage');

  r.get(
    '/',
    view,
    asyncHandler(async (req, res) => {
      res.json({
        events: NOTIFICATION_EVENTS.map((e) => ({ event: e, ...NOTIFICATION_EVENT_INFO[e] })),
        templates: await templateViews(),
        channels: channelStatus(req.ctx),
        counts24h: await outboxCounts(),
      });
    }),
  );

  r.put(
    '/templates/:id',
    manage,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(
        z.object({
          subject: z.string().trim().max(200).nullable().optional(),
          body: z.string().trim().min(1).max(5000),
          enabled: z.boolean(),
          /** The version the editor started from; a different one means someone else saved meanwhile. */
          version: z.number().int().min(1),
        }),
        req.body,
      );
      const [t] = await db().select().from(schema.notificationTemplates).where(eq(schema.notificationTemplates.id, id));
      if (!t) throw new AppError('NOT_FOUND', 'Template not found');
      const subject = t.channel === 'EMAIL' ? (body.subject ?? null) : null;
      validateTemplate(t.event as NotificationEvent, t.channel as NotificationChannel, subject, body.body);
      // A translation may be switched off: its message then goes out in English (7.1).
      if (!body.enabled && t.locale === 'en' && REQUIRED[`${t.event}:${t.channel}`]) throw new AppError('VALIDATION_ERROR', `This email can’t be switched off: ${REQUIRED[`${t.event}:${t.channel}`]}`);
      const [saved] = await db()
        .update(schema.notificationTemplates)
        .set({ subject, body: body.body, enabled: body.enabled, version: t.version + 1, updatedBy: req.staff!.id, updatedAt: new Date() })
        .where(and(eq(schema.notificationTemplates.id, id), eq(schema.notificationTemplates.version, body.version)))
        .returning();
      if (!saved) throw new AppError('CONFLICT', 'Someone else changed this template while you were editing. Reload to see their version.');
      await audit(req, 'notification.template.update', { type: 'notification_template', id }, {
        event: t.event,
        channel: t.channel,
        locale: t.locale,
        version: saved.version,
        enabled: saved.enabled,
        changed: [t.subject !== subject && 'subject', t.body !== body.body && 'body', t.enabled !== body.enabled && 'enabled'].filter(Boolean),
      });
      res.json({ template: (await templateViews()).find((x) => x.id === id) });
    }),
  );

  r.post(
    '/templates/:id/preview',
    view,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const [t] = await db().select().from(schema.notificationTemplates).where(eq(schema.notificationTemplates.id, id));
      if (!t) throw new AppError('NOT_FOUND', 'Template not found');
      const draft = parse(z.object({ subject: z.string().max(200).nullable().optional(), body: z.string().max(5000).optional() }), req.body ?? {});
      const subject = t.channel === 'EMAIL' ? (draft.subject !== undefined ? draft.subject : t.subject) : null;
      const text = draft.body ?? t.body;
      validateTemplate(t.event as NotificationEvent, t.channel as NotificationChannel, subject, text);
      res.json(render({ channel: t.channel, subject, body: text, event: t.event }, NOTIFICATION_EVENT_INFO[t.event as NotificationEvent].variables, t.locale));
    }),
  );

  r.get(
    '/outbox',
    view,
    asyncHandler(async (req, res) => {
      const f = parse(
        z.object({
          status: z.enum(OUTBOX_STATUSES).optional(),
          event: z.enum(NOTIFICATION_EVENTS).optional(),
          channel: z.enum(NOTIFICATION_CHANNELS).optional(),
          q: z.string().trim().min(1).max(254).optional(),
          ...page,
        }),
        req.query,
      );
      res.json({ ...(await listOutbox(f, { showRecipients: req.staff!.permissions.has('customer.view') })), page: f.page, pageSize: f.pageSize });
    }),
  );

  r.post(
    '/outbox/:id/retry',
    manage,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      await retryOutbox(id);
      await audit(req, 'notification.retry', { type: 'notification_outbox', id });
      res.json({ ok: true });
    }),
  );

  r.post(
    '/outbox/:id/resend',
    manage,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const newId = await resendOutbox(id);
      await audit(req, 'notification.resend', { type: 'notification_outbox', id }, { newId });
      res.json({ id: newId });
    }),
  );

  return r;
}

/** Operations → Background jobs (mounted under /api/admin/jobs). */
export function jobRoutes(): Router {
  const r = Router();
  const view = requirePermission('system.view', 'system.operate');
  const operate = requirePermission('system.operate');

  r.get(
    '/',
    view,
    asyncHandler(async (req, res) => {
      const f = parse(z.object({ status: z.enum(JOB_STATUSES).optional(), kind: z.string().max(60).optional(), ...page }), req.query);
      res.json({
        workerEnabled: req.ctx.env.JOBS_ENABLED,
        pollSeconds: req.ctx.env.JOB_POLL_SECONDS,
        schedules: await scheduleViews(req.ctx),
        ...(await listJobs(f)),
        page: f.page,
        pageSize: f.pageSize,
      });
    }),
  );

  r.post(
    '/schedules/:name/run',
    operate,
    asyncHandler(async (req, res) => {
      const name = parse(z.string().max(60), req.params.name);
      const out = await runScheduleNow(req.ctx, name);
      await audit(req, 'jobs.schedule.run', { type: 'job_schedule', id: name }, { ok: out.ok });
      res.json(out);
    }),
  );

  r.patch(
    '/schedules/:name',
    operate,
    asyncHandler(async (req, res) => {
      const name = parse(z.string().max(60), req.params.name);
      const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
      await setScheduleEnabled(name, enabled, req.staff!.id);
      await audit(req, enabled ? 'jobs.schedule.resume' : 'jobs.schedule.pause', { type: 'job_schedule', id: name });
      res.json({ schedule: (await scheduleViews(req.ctx)).find((s) => s.name === name) });
    }),
  );

  r.post(
    '/:id/retry',
    operate,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const j = await retryJob(id);
      await audit(req, 'jobs.retry', { type: 'job', id }, { kind: j.kind });
      res.json({ ok: true });
    }),
  );

  r.post(
    '/:id/cancel',
    operate,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const j = await cancelJob(id);
      await audit(req, 'jobs.cancel', { type: 'job', id }, { kind: j.kind });
      res.json({ ok: true });
    }),
  );

  return r;
}
