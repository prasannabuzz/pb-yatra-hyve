import type { NotificationChannel, NotificationChannelStatus } from '@yatrahyve/shared';
import type { IMailer, MailMessage } from './mailer';

/**
 * A short-message provider (SMS, WhatsApp, push). None is connected yet: the provider hasn't been chosen.
 * Implement this interface for the chosen provider and pass it in the app context.
 */
export interface IMessageSender {
  readonly provider: string;
  isConfigured(): boolean;
  /** Returns the provider's message id when it gives one. */
  send(m: { to: string; text: string }): Promise<string | null>;
}

export interface ChannelSenders {
  mailer: IMailer;
  sms?: IMessageSender;
  push?: IMessageSender;
  whatsapp?: IMessageSender;
}

export function channelStatus(s: ChannelSenders): NotificationChannelStatus[] {
  const other = (channel: NotificationChannel, x: IMessageSender | undefined, what: string): NotificationChannelStatus =>
    x?.isConfigured()
      ? { channel, configured: true, provider: x.provider, note: null }
      : { channel, configured: false, provider: x?.provider ?? null, note: `No ${what} provider is connected yet. Messages for this channel are skipped, not sent.` };
  return [
    s.mailer.isConfigured() ? { channel: 'EMAIL', configured: true, provider: 'SMTP', note: null } : { channel: 'EMAIL', configured: false, provider: 'SMTP', note: 'SMTP_HOST is not set, so emails are skipped.' },
    other('SMS', s.sms, 'SMS'),
    other('PUSH', s.push, 'push'),
    other('WHATSAPP', s.whatsapp, 'WhatsApp'),
  ];
}

export type OutgoingMessage = { to: string; subject: string | null; text: string; html: string | null; attachments?: MailMessage['attachments']; headers?: Record<string, string> };

/** Send through the channel. Returns null when the channel has no working provider (caller skips). */
export function senderFor(s: ChannelSenders, channel: NotificationChannel): ((m: OutgoingMessage) => Promise<void>) | null {
  if (channel === 'EMAIL') {
    if (!s.mailer.isConfigured()) return null;
    return (m) => s.mailer.send({ to: m.to, subject: m.subject ?? '', text: m.text, html: m.html ?? m.text, attachments: m.attachments, headers: m.headers });
  }
  const x = channel === 'SMS' ? s.sms : channel === 'PUSH' ? s.push : s.whatsapp;
  if (!x?.isConfigured()) return null;
  return async (m) => {
    await x.send({ to: m.to, text: m.text });
  };
}

/** Captures short messages in memory (tests only; never wired in production). */
export class MemoryMessageSender implements IMessageSender {
  readonly sent: { to: string; text: string }[] = [];
  constructor(readonly provider = 'memory') {}
  isConfigured() {
    return true;
  }
  async send(m: { to: string; text: string }) {
    this.sent.push(m);
    return null;
  }
}
