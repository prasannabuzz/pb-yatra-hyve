import type { LiveChatConfig } from '@yatrahyve/shared';

/**
 * Live chat (2.4): integration point only.
 *
 * No chat provider is contracted, so this returns null and the web app shows no chat button. Nothing on the
 * site may suggest a live agent until a real provider is connected. To add one:
 * 1. add its settings to `config/env.ts` (or a supplier-style config row for Operations to manage);
 * 2. return `{ provider, hours }` here when it is configured;
 * 3. load the provider's widget in `apps/web/src/components/LiveChat.tsx` (the only place it is mounted),
 *    passing the signed-in customer's name and email if the provider supports identity.
 */
export function liveChatConfig(): LiveChatConfig | null {
  return null;
}
