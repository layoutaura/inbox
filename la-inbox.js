/**
 * LayoutAura Inbox Web Component (<la-inbox>) v1.3.2
 * Zero dependencies • Shadow DOM • SSE-only signal relay (Customer DB is source of truth)
 * Hardened: strict client-id gate, DOM-based HTML sanitizer, feedHeaders/credentials,
 * user-hash passthrough, scroll preservation, optimistic rollback, BroadcastChannel sync,
 * seen-vs-read badge clearing, toast popup, and customizable see-more-label / show-branding.
 */
(function () {
  if (customElements.get('la-inbox')) return;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Real DOM-based allowlist sanitizer (safe against malformed tag & SVG/math bypasses)
  function sanitizeHtml(html) {
    const allowedTags = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'BR', 'SPAN', 'CODE', 'A']);
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html == null ? '' : html);

    function walk(node) {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          if (!allowedTags.has(child.tagName)) {
            const text = document.createTextNode(child.textContent || '');
            node.replaceChild(text, child);
            continue;
          }
          for (const attr of Array.from(child.attributes)) {
            const name = attr.name.toLowerCase();
            if (child.tagName === 'A' && name === 'href') {
              const val = (attr.value || '').trim();
              if (!/^https?:\/\//i.test(val) && !val.startsWith('/') && !val.startsWith('#')) {
                child.removeAttribute(attr.name);
              } else {
                child.setAttribute('rel', 'noopener noreferrer');
                child.setAttribute('target', '_blank');
              }
            } else if (name !== 'rel' && name !== 'target') {
              child.removeAttribute(attr.name);
            }
          }
          walk(child);
        } else if (child.nodeType === Node.COMMENT_NODE) {
          node.removeChild(child);
        }
      }
    }
    walk(tpl.content);
    return tpl.innerHTML;
  }

  function timeAgo(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const diff = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    return Math.floor(diff / 86400) + 'd ago';
  }

  class LayoutAuraInbox extends HTMLElement {
    static get observedAttributes() {
      return [
        'mode', 'client-id', 'user-id', 'user-hash', 'platform', 'feed-url', 'mark-read-url',
        'inbox-url', 'see-more-label', 'credentials', 'theme', 'accent', 'bg-color',
        'text-color', 'muted-color', 'radius', 'show-branding', 'allow-html', 'title', 'api-base', 'preview',
      ];
    }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._items = [];
      this._unread = 0;
      this._unseen = 0;
      this._tab = 'all';
      this._open = false;
      this._es = null;
      this._lastSignalId = 0;
      this._renderItem = null;
      this._feedHeaders = {};
      this._toastText = '';
      this._toastTimer = null;
      this._bc = null;
      this._warnedMissingClientId = false;
      this._onVis = () => {
        if (document.visibilityState === 'visible' && this._clientId) this.sync();
      };
    }

    attributeChangedCallback(name, oldVal, newVal) {
      if (!this.isConnected || oldVal === newVal) return;
      if (['client-id', 'user-id', 'user-hash', 'platform', 'api-base'].includes(name)) {
        this._lastSignalId = 0;
        if (!this._clientId) {
          this._items = [];
          this._unread = 0;
          this._unseen = 0;
          if (this._es) { this._es.close(); this._es = null; }
        } else {
          this.setupBroadcast();
          this.connectStream();
          this.sync();
        }
      } else if (name === 'feed-url' && this._clientId) {
        this.sync();
      }
      this.render();
    }

    set renderItem(fn) {
      this._renderItem = typeof fn === 'function' ? fn : null;
      this.render();
    }

    set feedHeaders(hdrs) {
      this._feedHeaders = hdrs && typeof hdrs === 'object' ? { ...hdrs } : {};
    }

    set items(list) {
      this._items = Array.isArray(list) ? list : [];
      this._unread = this._items.filter((i) => !i.read).length;
      this._unseen = this._open ? 0 : this._unread;
      this.render();
    }

    get _mode() { return (this.getAttribute('mode') || 'popover').toLowerCase(); }
    get _clientId() { return (this.getAttribute('client-id') || '').trim(); }
    get _userId() { return (this.getAttribute('user-id') || '').trim(); }
    get _userHash() { return (this.getAttribute('user-hash') || '').trim(); }
    get _platform() { return (this.getAttribute('platform') || 'web').toLowerCase(); }
    get _feedUrl() { return this.getAttribute('feed-url') || ''; }
    get _markReadUrl() { return this.getAttribute('mark-read-url') || ''; }
    get _inboxUrl() { return this.getAttribute('inbox-url') || ''; }
    get _seeMoreLabel() { return this.getAttribute('see-more-label') || 'See more →'; }
    get _credentials() { return this.getAttribute('credentials') || 'same-origin'; }
    get _theme() { return (this.getAttribute('theme') || 'light').toLowerCase(); }
    get _accent() { return this.getAttribute('accent') || '#09090b'; }
    get _bgColor() { return this.getAttribute('bg-color') || ''; }
    get _textColor() { return this.getAttribute('text-color') || ''; }
    get _mutedColor() { return this.getAttribute('muted-color') || ''; }
    get _radius() { return this.getAttribute('radius') || '20px'; }
    get _showBranding() { return (this.getAttribute('show-branding') || 'true').toLowerCase() !== 'false'; }
    get _allowHtml() { return (this.getAttribute('allow-html') || 'false').toLowerCase() === 'true'; }
    get _title() { return this.getAttribute('title') || 'Notifications'; }
    get _apiBase() { return (this.getAttribute('api-base') || 'https://layoutaura.com/api').replace(/\/+$/, ''); }
    get _preview() { return (this.getAttribute('preview') || 'false').toLowerCase() === 'true'; }
    get _storageKey() { return `la_inbox_sync_${this._clientId}_${this._userId || 'anon'}`; }

    setupBroadcast() {
      if (this._bc) { try { this._bc.close(); } catch (_) {} this._bc = null; }
      if (typeof BroadcastChannel === 'undefined' || !this._clientId) return;
      try {
        this._bc = new BroadcastChannel(`la_inbox_${this._clientId}_${this._userId || 'anon'}`);
        this._bc.onmessage = (ev) => {
          const msg = ev.data || {};
          if (msg.type === 'read') {
            this._items = this._items.map((it) =>
              msg.id === 'all' || String(it.id) === String(msg.id) ? { ...it, read: true } : it
            );
            this._unread = this._items.filter((i) => !i.read).length;
            this._unseen = this._open ? 0 : this._unread;
            this.render();
          } else if (msg.type === 'seen') {
            this._unseen = 0;
            this.render();
          }
        };
      } catch (_) {}
    }

    showToast(text) {
      if (this._open || this._mode === 'page') return;
      this._toastText = text;
      clearTimeout(this._toastTimer);
      this.render();
      this._toastTimer = setTimeout(() => {
        this._toastText = '';
        this.render();
      }, 3500);
    }

    _isDevEnv() {
      const h = ((typeof window !== 'undefined' && window.location && window.location.hostname) || '').toLowerCase();
      return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '0.0.0.0' || h.endsWith('.local') || h === '';
    }

    _warnUnconfigured() {
      if (this._warnedMissingClientId || this._clientId || this._preview) return;
      this._warnedMissingClientId = true;
      console.error('[LayoutAura] Missing client-id attribute on <la-inbox>. Add client-id="YOUR_CLIENT_ID" to connect live notifications.');
    }

    connectedCallback() {
      this._warnUnconfigured();
      this.render();
      if (this._clientId) {
        this.setupBroadcast();
        this.sync();
        this.connectStream();
      }
      document.addEventListener('visibilitychange', this._onVis);
      this._outsideClick = (e) => {
        if (this._mode === 'popover' && this._open && !this.contains(e.target)) {
          this._open = false;
          this.render();
        }
      };
      document.addEventListener('click', this._outsideClick);
    }

    disconnectedCallback() {
      if (this._es) { this._es.close(); this._es = null; }
      if (this._bc) { try { this._bc.close(); } catch (_) {} this._bc = null; }
      clearTimeout(this._toastTimer);
      document.removeEventListener('visibilitychange', this._onVis);
      if (this._outsideClick) document.removeEventListener('click', this._outsideClick);
    }

    async sync(notificationId) {
      // Strict client-id gate: do not fetch without client-id
      if (!this._clientId || !this._feedUrl) return;
      try {
        const lastSync = localStorage.getItem(this._storageKey) || '';
        const sep = this._feedUrl.includes('?') ? '&' : '?';
        const params = new URLSearchParams();
        if (this._userId) params.set('user_id', this._userId);
        if (this._platform) params.set('platform', this._platform);
        if (notificationId) params.set('notification_id', notificationId);
        if (lastSync) params.set('since', lastSync);
        const res = await fetch(`${this._feedUrl}${sep}${params.toString()}`, {
          headers: { ...this._feedHeaders },
          credentials: this._credentials,
        });
        if (!res.ok) return;
        const data = await res.json();
        const prevUnread = this._unread;
        if (Array.isArray(data.items)) {
          this._items = data.items;
          this._unread = typeof data.unread === 'number'
            ? data.unread
            : data.items.filter((i) => !i.read).length;
        } else if (Array.isArray(data)) {
          this._items = data;
          this._unread = data.filter((i) => !i.read).length;
        }
        this._unseen = this._open ? 0 : this._unread;
        if (notificationId && this._unread > prevUnread) {
          const newest = this._items.find((i) => String(i.id) === String(notificationId)) || this._items[0];
          this.showToast(newest?.title || 'New notification received');
        }
        try { localStorage.setItem(this._storageKey, new Date().toISOString()); } catch (_) {}
        this.render();
      } catch (_) {}
    }

    connectStream() {
      if (!this._clientId || typeof EventSource === 'undefined') return;
      if (this._es) this._es.close();
      const params = new URLSearchParams({
        client_id: this._clientId,
        platform: this._platform,
        mode: this._userId ? 'registered' : 'anonymous',
      });
      if (this._userId) params.set('user_id', this._userId);
      if (this._userHash) params.set('user_hash', this._userHash);
      if (this._lastSignalId > 0) params.set('last_signal_id', String(this._lastSignalId));

      const es = new EventSource(`${this._apiBase}/inbox/stream?${params.toString()}`);
      es.addEventListener('connected', (e) => {
        try {
          const d = JSON.parse(e.data || '{}');
          if (d.last_signal_id) this._lastSignalId = Number(d.last_signal_id);
        } catch (_) {}
      });
      es.addEventListener('inbox_signal', (e) => {
        try {
          const d = JSON.parse(e.data || '{}');
          if (d.signal_id) this._lastSignalId = Math.max(this._lastSignalId, Number(d.signal_id));
          this.dispatchEvent(new CustomEvent('la:signal', { detail: d, bubbles: true, composed: true }));
          try { window.parent?.postMessage({ type: 'la:signal', detail: d }, '*'); } catch (_) {}
          this.sync(d.notification_id);
        } catch (_) {}
      });
      es.addEventListener('heartbeat', (e) => {
        try {
          const d = JSON.parse(e.data || '{}');
          if (d.last_signal_id) this._lastSignalId = Math.max(this._lastSignalId, Number(d.last_signal_id));
        } catch (_) {}
      });
      es.onopen = () => this.sync();
      this._es = es;
    }

    async markRead(id) {
      // Snapshot for optimistic rollback
      const prevItems = this._items;
      const prevUnread = this._unread;

      this._items = this._items.map((it) =>
        id === 'all' || String(it.id) === String(id) ? { ...it, read: true } : it
      );
      this._unread = this._items.filter((i) => !i.read).length;
      this._unseen = this._open ? 0 : this._unread;
      this.render();
      this.dispatchEvent(new CustomEvent('la:read', { detail: { id }, bubbles: true, composed: true }));

      if (!this._markReadUrl) {
        if (this._bc) this._bc.postMessage({ type: 'read', id });
        return;
      }

      try {
        const res = await fetch(this._markReadUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...this._feedHeaders },
          credentials: this._credentials,
          body: JSON.stringify({ id, user_id: this._userId }),
        });
        if (!res.ok) throw new Error('mark-read failed');
        if (this._bc) this._bc.postMessage({ type: 'read', id });
      } catch (_) {
        // Rollback UI cleanly on failure
        this._items = prevItems;
        this._unread = prevUnread;
        this._unseen = this._open ? 0 : this._unread;
        this.render();
      }
    }

    _fmtBody(val) {
      return this._allowHtml ? sanitizeHtml(val) : esc(val);
    }

    _renderCard(item) {
      if (this._renderItem) {
        return `<div class="la-card ${item.read ? '' : 'unread'}" data-id="${esc(item.id)}">${this._renderItem(item)}</div>`;
      }
      const type = String(item.type || 'alert').toLowerCase();
      const actor = item.actor || {};
      const initials = esc((actor.name || item.title || 'L').slice(0, 1).toUpperCase());
      const avatarHtml = actor.avatar
        ? `<img class="la-avatar" src="${esc(actor.avatar)}" alt="${esc(actor.name || '')}" />`
        : `<div class="la-avatar-fallback">${initials}</div>`;
      const thumbHtml = item.thumbnail
        ? `<img class="la-thumb" src="${esc(item.thumbnail)}" alt="" />`
        : '';
      const badge = item.badge || (type === 'order' ? 'Order' : '');
      const actions = Array.isArray(item.actions) ? item.actions : [];
      const actionsHtml = actions.length
        ? `<div class="la-actions">${actions.map((a) => `<button type="button" class="la-act" data-url="${esc(a.url || '')}" data-action="${esc(a.label || '')}">${esc(a.label || 'Open')}</button>`).join('')}</div>`
        : '';

      if (type === 'like' || type === 'comment' || type === 'follow') {
        return `
          <div class="la-card ${item.read ? '' : 'unread'}" data-id="${esc(item.id)}" data-url="${esc(item.url || '')}">
            <div class="la-row">
              ${avatarHtml}
              <div class="la-body">
                <div class="la-text"><strong>${esc(actor.name || item.title || 'Someone')}</strong> ${this._fmtBody(item.body || (type === 'like' ? 'liked your post' : type === 'follow' ? 'started following you' : 'commented'))}</div>
                <div class="la-meta">${esc(timeAgo(item.created_at))}</div>
                ${actionsHtml}
              </div>
              ${thumbHtml}
              ${!item.read ? '<span class="la-dot"></span>' : ''}
            </div>
          </div>`;
      }

      if (type === 'story' || type === 'media') {
        return `
          <div class="la-card la-story ${item.read ? '' : 'unread'}" data-id="${esc(item.id)}" data-url="${esc(item.url || '')}">
            ${item.thumbnail ? `<img class="la-banner" src="${esc(item.thumbnail)}" alt="" />` : ''}
            <div class="la-body">
              <div class="la-title">${esc(item.title || 'Update')}</div>
              ${item.body ? `<div class="la-text">${this._fmtBody(item.body)}</div>` : ''}
              <div class="la-meta">${esc(timeAgo(item.created_at))}</div>
              ${actionsHtml}
            </div>
          </div>`;
      }

      return `
        <div class="la-card ${item.read ? '' : 'unread'}" data-id="${esc(item.id)}" data-url="${esc(item.url || '')}">
          <div class="la-row">
            <div class="la-icon">${type === 'order' ? '📦' : '🔔'}</div>
            <div class="la-body">
              <div class="la-head">
                <span class="la-title">${esc(item.title || 'Notification')}</span>
                ${badge ? `<span class="la-pill">${esc(badge)}</span>` : ''}
              </div>
              ${item.body ? `<div class="la-text">${this._fmtBody(item.body)}</div>` : ''}
              <div class="la-meta">${esc(timeAgo(item.created_at))}</div>
              ${actionsHtml}
            </div>
            ${!item.read ? '<span class="la-dot"></span>' : ''}
          </div>
        </div>`;
    }

    render() {
      // Preserve scroll position so live pings never jump the list
      const prevList = this.shadowRoot.querySelector('.la-list');
      const prevScroll = prevList ? prevList.scrollTop : 0;

      const dark = this._theme === 'dark';
      const isPage = this._mode === 'page';
      const filtered = this._tab === 'unread' ? this._items.filter((i) => !i.read) : this._items;
      const isUnconfigured = !this._clientId && !this._preview;
      if (isUnconfigured) this._warnUnconfigured();
      const listHtml = isUnconfigured
        ? (this._isDevEnv()
            ? `<div class="la-unconfigured">
                 <div class="la-unconfigured-badge">LayoutAura • API not configured</div>
                 <div class="la-unconfigured-msg">Add a valid <code>client-id</code> attribute to connect live notifications.</div>
                 <div class="la-unconfigured-hint">Dev-only banner (hidden on production domains).</div>
               </div>`
            : `<div class="la-empty">Notifications unavailable.</div>`)
        : filtered.length
          ? filtered.map((it) => this._renderCard(it)).join('')
          : `<div class="la-empty">No ${this._tab === 'unread' ? 'unread ' : ''}notifications yet.</div>`;

      const bgVal = this._bgColor || (dark ? '#09090b' : '#ffffff');
      const fgVal = this._textColor || (dark ? '#fafafa' : '#09090b');
      const mutedVal = this._mutedColor || (dark ? '#a1a1aa' : '#71717a');
      const accentVal = this._accent;

      const viewAllHtml = !isPage && this._inboxUrl
        ? `<a class="la-view-all" href="${esc(this._inboxUrl)}">${esc(this._seeMoreLabel)}</a>`
        : '';

      const footerHtml = this._showBranding
        ? `<div class="la-footer">Powered by <a href="https://layoutaura.com" target="_blank" rel="noopener noreferrer">LayoutAura</a></div>`
        : '';

      const toastHtml = !isPage && this._toastText
        ? `<div class="la-toast">🔔 ${esc(this._toastText)}</div>`
        : '';

      const panelHtml = `
        <div class="la-panel ${isPage ? 'page' : 'popover'}">
          <div class="la-header">
            <div class="la-header-title">${esc(this._title)} ${this._unread > 0 ? `<span class="la-count">${this._unread}</span>` : ''}</div>
            <button type="button" class="la-mark-all">Mark all read</button>
          </div>
          <div class="la-tabs">
            <button type="button" class="la-tab ${this._tab === 'all' ? 'active' : ''}" data-tab="all">All (${this._items.length})</button>
            <button type="button" class="la-tab ${this._tab === 'unread' ? 'active' : ''}" data-tab="unread">Unread (${this._unread})</button>
          </div>
          <div class="la-list">${listHtml}</div>
          ${viewAllHtml}
          ${footerHtml}
        </div>`;

      this.shadowRoot.innerHTML = `
        <style>
          :host {
            --bg: ${esc(bgVal)};
            --surface: ${dark ? 'rgba(255,255,255,0.06)' : 'rgba(9,9,11,0.04)'};
            --border: ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(9,9,11,0.10)'};
            --fg: ${esc(fgVal)};
            --muted: ${esc(mutedVal)};
            --accent: ${esc(accentVal)};
            --radius: ${esc(this._radius)};
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            display: ${isPage ? 'block' : 'inline-block'};
            position: relative;
            color: var(--fg);
          }
          .la-bell {
            position: relative; width: 40px; height: 40px; border-radius: 12px;
            border: 1px solid var(--border); background: var(--bg); color: var(--fg);
            display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
          }
          .la-badge {
            position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px;
            border-radius: 999px; background: #ef4444; color: #fff; font-size: 10px; font-weight: 700;
            display: flex; align-items: center; justify-content: center; padding: 0 5px;
          }
          .la-toast {
            position: absolute; right: 0; top: 48px; background: #09090b; color: #fff;
            padding: 8px 12px; border-radius: 12px; font-size: 11.5px; font-weight: 600;
            white-space: nowrap; box-shadow: 0 12px 30px rgba(0,0,0,0.22); z-index: 9999;
          }
          .la-panel {
            background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius);
            overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,${dark ? '0.5' : '0.12'});
          }
          .la-panel.popover { position: absolute; right: 0; top: 48px; width: min(380px, 92vw); max-height: 520px; display: flex; flex-direction: column; z-index: 9999; }
          .la-panel.page { width: 100%; max-width: 680px; margin: 0 auto; box-shadow: 0 8px 30px rgba(0,0,0,0.06); }
          .la-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px; border-bottom: 1px solid var(--border); }
          .la-header-title { font-size: 14px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
          .la-count { background: var(--accent); color: #fff; font-size: 10px; padding: 2px 7px; border-radius: 999px; }
          .la-mark-all { background: none; border: 0; color: var(--muted); font-size: 11px; font-weight: 600; cursor: pointer; }
          .la-mark-all:hover { color: var(--fg); }
          .la-tabs { display: flex; gap: 6px; padding: 10px 16px; border-bottom: 1px solid var(--border); }
          .la-tab { border: 1px solid var(--border); background: transparent; color: var(--muted); border-radius: 999px; padding: 4px 12px; font-size: 11px; font-weight: 600; cursor: pointer; }
          .la-tab.active { background: var(--accent); color: #fff; border-color: transparent; }
          .la-list { overflow-y: auto; max-height: ${isPage ? 'none' : '400px'}; }
          .la-card { padding: 12px 16px; border-bottom: 1px solid var(--border); cursor: pointer; transition: background 0.15s; }
          .la-card:hover { background: var(--surface); }
          .la-card.unread { background: ${dark ? 'rgba(255,255,255,0.04)' : 'rgba(9,9,11,0.025)'}; }
          .la-row { display: flex; gap: 12px; align-items: flex-start; }
          .la-avatar, .la-avatar-fallback, .la-icon { width: 38px; height: 38px; border-radius: 999px; flex-shrink: 0; object-fit: cover; display: flex; align-items: center; justify-content: center; background: var(--surface); font-size: 15px; font-weight: 700; }
          .la-thumb { width: 44px; height: 44px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
          .la-banner { width: 100%; height: 140px; object-fit: cover; border-radius: 12px; margin-bottom: 10px; }
          .la-body { flex: 1; min-width: 0; }
          .la-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
          .la-title { font-size: 12.5px; font-weight: 700; }
          .la-pill { font-size: 10px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: var(--surface); color: var(--fg); }
          .la-text { font-size: 12px; color: var(--muted); margin-top: 2px; line-height: 1.45; }
          .la-text strong { color: var(--fg); }
          .la-text a { color: var(--fg); text-decoration: underline; }
          .la-meta { font-size: 10.5px; color: var(--muted); margin-top: 4px; }
          .la-dot { width: 8px; height: 8px; border-radius: 999px; background: var(--accent); margin-top: 6px; flex-shrink: 0; }
          .la-actions { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
          .la-act { border: 1px solid var(--border); background: var(--bg); color: var(--fg); border-radius: 8px; padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer; }
          .la-empty { padding: 36px 20px; text-align: center; font-size: 12px; color: var(--muted); }
          .la-unconfigured { padding: 28px 20px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; }
          .la-unconfigured-badge {
            display: inline-flex; align-items: center; gap: 6px;
            padding: 5px 12px; border-radius: 999px;
            border: 1px solid rgba(220, 38, 38, 0.35);
            background: rgba(220, 38, 38, 0.08);
            color: ${dark ? '#fca5a5' : '#dc2626'};
            font-size: 11px; font-weight: 700; letter-spacing: 0.02em;
          }
          .la-unconfigured-msg { font-size: 12px; color: var(--fg); max-width: 280px; line-height: 1.45; }
          .la-unconfigured-msg code { background: var(--surface); padding: 1px 5px; border-radius: 5px; font-weight: 700; font-size: 11px; }
          .la-unconfigured-hint { font-size: 10.5px; color: var(--muted); }
          .la-view-all { display: block; padding: 10px 14px; text-align: center; font-size: 11.5px; font-weight: 700; color: var(--fg); text-decoration: none; border-top: 1px solid var(--border); background: var(--surface); }
          .la-view-all:hover { opacity: 0.85; }
          .la-footer { padding: 8px 14px; text-align: center; font-size: 10.5px; color: var(--muted); border-top: 1px solid var(--border); }
          .la-footer a { color: var(--fg); font-weight: 700; text-decoration: none; }
          .la-footer a:hover { text-decoration: underline; }
        </style>
        ${isPage
          ? panelHtml
          : `<button type="button" class="la-bell" aria-label="Notifications">
               <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
               ${this._unseen > 0 ? `<span class="la-badge">${this._unseen > 99 ? '99+' : this._unseen}</span>` : ''}
             </button>
             ${toastHtml}
             ${this._open ? panelHtml : ''}`
        }`;

      const nextList = this.shadowRoot.querySelector('.la-list');
      if (nextList && prevScroll > 0) nextList.scrollTop = prevScroll;

      const bell = this.shadowRoot.querySelector('.la-bell');
      if (bell) bell.addEventListener('click', (e) => {
        e.stopPropagation();
        this._open = !this._open;
        if (this._open) {
          this._unseen = 0; // Seen clears badge while keeping unread highlight
          if (this._bc) this._bc.postMessage({ type: 'seen' });
        }
        this.render();
      });

      const markAll = this.shadowRoot.querySelector('.la-mark-all');
      if (markAll) markAll.addEventListener('click', () => this.markRead('all'));

      this.shadowRoot.querySelectorAll('.la-tab').forEach((btn) => {
        btn.addEventListener('click', () => { this._tab = btn.dataset.tab; this.render(); });
      });

      this.shadowRoot.querySelectorAll('.la-card').forEach((card) => {
        card.addEventListener('click', (e) => {
          const id = card.dataset.id;
          const actBtn = e.target.closest('.la-act');
          const url = actBtn ? actBtn.dataset.url : card.dataset.url;
          this.markRead(id);
          if (url) {
            this.dispatchEvent(new CustomEvent('la:click', { detail: { id, url }, bubbles: true, composed: true }));
            try { window.parent?.postMessage({ type: 'la:click', id, url }, '*'); } catch (_) {}
          }
        });
      });
    }
  }

  customElements.define('la-inbox', LayoutAuraInbox);
})();
