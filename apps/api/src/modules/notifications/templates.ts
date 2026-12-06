import { templateProblem, type NotificationChannel, type NotificationEvent } from '@yatrahyve/shared';
import { AppError } from '../../core/errors';

/** Templates, defaults and rendering live in @yatrahyve/shared (the Operations demo renders with them too). */
export { DEFAULT_TEMPLATES, emailHtml, fill, nepaliTemplate, render, usedVariables, type TemplateSeed } from '@yatrahyve/shared';

/** Throws VALIDATION_ERROR when a template uses a variable its event doesn't provide. */
export function validateTemplate(event: NotificationEvent, channel: NotificationChannel, subject: string | null, body: string) {
  const problem = templateProblem(event, channel, subject, body);
  if (problem) throw new AppError('VALIDATION_ERROR', problem);
}
