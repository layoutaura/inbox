/**
 * LayoutAura Inbox SDK for React Native / Expo — v2.1.0
 * Drop this single file into your project (`src/LayoutAuraInbox.tsx`).
 * Direct download:
 *   https://cdn.jsdelivr.net/gh/layoutaura/inbox@main/sdk/react-native/LayoutAuraInbox.tsx
 */
import React, { useCallback, useEffect, useState } from 'react';
import { WebView } from 'react-native-webview';

export interface LayoutAuraNotification {
  id: string;
  type?: string;
  title?: string;
  body?: string;
  badge?: string;
  url?: string;
  read?: boolean;
  pinned?: boolean;
  archived?: boolean;
  created_at?: string;
}

export interface LayoutAuraInboxOptions {
  clientId: string;
  userId?: string;
  platform?: 'android' | 'ios' | 'web';
  userHash?: string;
  apiBase?: string;
}

export function buildInboxEmbedUrl(
  opts: LayoutAuraInboxOptions & { theme?: 'light' | 'dark'; accent?: string }
): string {
  const origin = (opts.apiBase || 'https://layoutaura.com/api').replace(/\/api\/?$/, '');
  const p = new URLSearchParams({
    client_id: opts.clientId,
    platform: opts.platform || 'android',
    theme: opts.theme || 'light',
  });
  if (opts.userId) p.set('user_id', opts.userId);
  if (opts.userHash) p.set('user_hash', opts.userHash);
  if (opts.accent) p.set('accent', opts.accent);
  return `${origin}/embed/inbox?${p.toString()}`;
}

/** Headless React Native hook for native FlatList UIs */
export function useLayoutAuraInbox(opts: LayoutAuraInboxOptions) {
  const base = (opts.apiBase || 'https://layoutaura.com/api').replace(/\/$/, '');
  const [items, setItems] = useState<LayoutAuraNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async (tab = 'all', limit = 20) => {
    setLoading(true);
    try {
      const p = new URLSearchParams({
        client_id: opts.clientId,
        platform: opts.platform || 'android',
        tab,
        limit: String(limit),
      });
      if (opts.userId) p.set('user_id', opts.userId);
      if (opts.userHash) p.set('user_hash', opts.userHash);
      const res = await fetch(`${base}/inbox/feed?${p.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : []);
      setUnread(Number(data.unread || 0));
    } finally {
      setLoading(false);
    }
  }, [base, opts.clientId, opts.platform, opts.userHash, opts.userId]);

  const setState = useCallback(async (id: string, action: string, hours?: number) => {
    await fetch(`${base}/inbox/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: opts.clientId,
        user_id: opts.userId || '',
        id,
        action,
        ...(opts.userHash ? { user_hash: opts.userHash } : {}),
        ...(hours ? { hours } : {}),
      }),
    });
    await refresh();
  }, [base, opts.clientId, opts.userHash, opts.userId, refresh]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return {
    items,
    unread,
    loading,
    refresh,
    markRead: (id = 'all') => setState(id, 'read'),
    markUnread: (id: string) => setState(id, 'unread'),
    archive: (id = 'all') => setState(id, 'archive'),
    snooze: (id: string, hours = 1) => setState(id, 'snooze', hours),
    remove: (id: string) => setState(id, 'delete'),
  };
}

/** Drop-in WebView component displaying the live SSE inbox */
export function LayoutAuraInboxWebView(
  props: LayoutAuraInboxOptions & { theme?: 'light' | 'dark'; accent?: string; style?: object }
) {
  const uri = buildInboxEmbedUrl(props);
  return (
    <WebView
      source={{ uri }}
      javaScriptEnabled
      domStorageEnabled
      style={props.style || { flex: 1 }}
    />
  );
}
