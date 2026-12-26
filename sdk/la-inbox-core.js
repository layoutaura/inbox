/**
 * LayoutAura Inbox Headless Core (ESM) — v2.1.0
 * Works in: Vanilla JS, React, Next.js, Vue, Svelte, Node/Edge
 * Zero dependencies. Uses LayoutAura Managed 7-Day Storage + SSE.
 *
 * Import directly via jsDelivr:
 *   import { createInboxClient } from "https://cdn.jsdelivr.net/gh/layoutaura/inbox@main/sdk/la-inbox-core.js";
 */
export function createInboxClient({
  clientId,
  userId = '',
  platform = 'web',
  userHash = '',
  authToken = '',
  apiBase = 'https://layoutaura.com/api',
} = {}) {
  if (!clientId) {
    throw new Error('[LayoutAura] clientId is required.');
  }

  const base = String(apiBase).replace(/\/$/, '');
  let es = null;
  let lastSignalId = 0;

  function buildParams(extra = {}) {
    const p = new URLSearchParams({ client_id: clientId, platform });
    if (userId) p.set('user_id', userId);
    if (userHash) p.set('user_hash', userHash);
    if (authToken) p.set('auth_token', authToken);
    Object.entries(extra).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
    });
    return p;
  }

  return {
    /** Fetch paginated notifications from LayoutAura 7-Day DB */
    async feed({ tab = 'all', category = '', cursor = '', limit = 20 } = {}) {
      const qs = buildParams({ tab, category, cursor, limit });
      const res = await fetch(`${base}/inbox/feed?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`LayoutAura feed failed: ${res.status}`);
      return res.json();
    },

    /** Persist item action: read | unread | archive | unarchive | delete | snooze */
    async setState(id, action, extra = {}) {
      const res = await fetch(`${base}/inbox/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          user_id: userId,
          id: String(id),
          action,
          ...(userHash ? { user_hash: userHash } : {}),
          ...extra,
        }),
      });
      if (!res.ok) throw new Error(`LayoutAura state failed: ${res.status}`);
      return res.json();
    },

    markRead(id = 'all') { return this.setState(id, 'read'); },
    markUnread(id) { return this.setState(id, 'unread'); },
    archive(id = 'all') { return this.setState(id, 'archive'); },
    snooze(id, hours = 1) { return this.setState(id, 'snooze', { hours }); },
    remove(id) { return this.setState(id, 'delete'); },

    /** Get public saved appearance config from Dashboard */
    async getConfig() {
      const res = await fetch(`${base}/inbox/config?client_id=${encodeURIComponent(clientId)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`LayoutAura config failed: ${res.status}`);
      return res.json();
    },

    /** Subscribe to real-time SSE wake-up signals. Returns unsubscribe(). */
    subscribe(onSignal, { onError } = {}) {
      if (typeof EventSource === 'undefined') {
        throw new Error('[LayoutAura] EventSource is not available in this runtime.');
      }
      this.disconnect();
      const qs = buildParams({
        mode: userId ? 'registered' : 'anonymous',
        last_signal_id: lastSignalId || '',
      });
      es = new EventSource(`${base}/inbox/stream?${qs.toString()}`);
      const handle = (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          if (data.signal_id) lastSignalId = Number(data.signal_id) || lastSignalId;
          if (typeof onSignal === 'function') onSignal(data);
        } catch (_) {}
      };
      es.addEventListener('signal', handle);
      es.addEventListener('message', handle);
      if (onError) es.onerror = onError;
      return () => this.disconnect();
    },

    /** Close active SSE connection */
    disconnect() {
      if (es) {
        es.close();
        es = null;
      }
    },

    /** Build hosted embed URL for iframes / WebViews */
    embedUrl({ theme = 'light', accent = '', bgColor = '', textColor = '' } = {}) {
      const qs = buildParams({ theme, accent, bg_color: bgColor, text_color: textColor });
      return `${base.replace(/\/api$/, '')}/embed/inbox?${qs.toString()}`;
    },
  };
}
