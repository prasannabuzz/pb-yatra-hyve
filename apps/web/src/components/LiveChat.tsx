import { useApp } from '../lib/app-context';

/**
 * Live chat (2.4): integration point only. `/api/meta` reports `liveChat: null` because no chat provider is
 * connected, so this renders nothing, and the site never suggests a live agent. When a provider is added
 * (see apps/api/src/modules/support/live-chat.ts), load its widget here, once, for the configured provider.
 */
export function LiveChat() {
  const { meta } = useApp();
  if (!meta?.liveChat) return null;
  // No provider adapters exist yet: a configured-but-unknown provider still shows nothing.
  return null;
}
