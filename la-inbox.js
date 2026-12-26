/**
 * LayoutAura Inbox Web Component (<la-inbox>) v2.0.0
 * Zero dependencies • Shadow DOM • LayoutAura Managed 7-Day Storage + SSE Relay
 * Auto-uses LayoutAura DB (/api/inbox/feed, /state & /preferences) out of the box!
 * Phase 1: Pagination, Archive/Snooze/Delete/Unread, Custom Tabs, Pinning, Empty States, Keyboard Nav & ARIA.
 * Phase 2: Async inline action buttons (el.onAction, la:action, action_url) & grouped digest cards (type: "group").
 * Phase 3: Built-in Settings Gear (Preferences View) with per-category In-App/Email/SMS/Push toggles & mute.
 * Security: strict client-id gate, DOM-based <template> HTML sanitizer (zero regex),
 * feedHeaders + credentials on fetch(), HMAC user-hash & auth-token on SSE stream.
 * Phase 1 UX: cursor pagination & infinite scroll, archive/snooze/delete/mark-unread,
 * custom tabs & category filters, pinned announcements, customizable empty states,
 * full keyboard shortcuts (j/k/Enter/e/Shift+A/Esc), focus trap & ARIA accessibility.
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

  // Rich card allowlist sanitizer for full custom notification card layouts (safe inline styles, zero scripts/XSS)
  function sanitizeCardHtml(html) {
    const allowedTags = new Set([
      'DIV', 'SPAN', 'P', 'H3', 'H4', 'H5', 'SMALL', 'HR',
      'B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'CODE', 'PRE',
      'UL', 'OL', 'LI', 'IMG', 'A', 'BUTTON', 'SVG', 'PATH', 'CIRCLE', 'RECT', 'LINE', 'POLYLINE', 'POLYGON', 'G',
    ]);
    const safeUrl = (v) => /^https?:\/\//i.test(v) || v.startsWith('/') || v.startsWith('#') || /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(v);
    const safeStyle = (css) => {
      return String(css || '')
        .split(';')
        .map((part) => part.trim())
        .filter((part) => {
          if (!part || !part.includes(':')) return false;
          const prop = part.split(':')[0].trim().toLowerCase();
          const val = part.slice(part.indexOf(':') + 1).trim().toLowerCase();
          if (['position', 'z-index', 'top', 'left', 'right', 'bottom', 'behavior', 'content'].includes(prop)) return false;
          if (/expression|javascript:|url\s*\(|@import/.test(val)) return false;
          return true;
        })
        .join('; ');
    };
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html == null ? '' : html);

    function walk(node) {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const tag = child.tagName.toUpperCase();
          if (!allowedTags.has(tag)) {
            node.removeChild(child);
            continue;
          }
          for (const attr of Array.from(child.attributes)) {
            const name = attr.name.toLowerCase();
            if (name.startsWith('on')) {
              child.removeAttribute(attr.name);
            } else if (name === 'style') {
              const cleaned = safeStyle(attr.value);
              if (cleaned) child.setAttribute('style', cleaned);
              else child.removeAttribute('style');
            } else if (tag === 'A' && name === 'href') {
              const v = (attr.value || '').trim();
              if (!/^https?:\/\//i.test(v) && !v.startsWith('/') && !v.startsWith('#')) child.removeAttribute('href');
              else { child.setAttribute('rel', 'noopener noreferrer'); child.setAttribute('target', '_blank'); }
            } else if (tag === 'IMG' && name === 'src') {
              if (!safeUrl((attr.value || '').trim())) child.removeAttribute('src');
            } else if (tag === 'BUTTON' && name === 'type') {
              child.setAttribute('type', 'button');
            } else if (!['class', 'alt', 'width', 'height', 'viewbox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'cx', 'cy', 'r', 'x', 'y', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'points', 'rel', 'target', 'data-url'].includes(name)) {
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

  function sanitizeIcon(raw) {
    const allowed = new Set(['SVG', 'PATH', 'CIRCLE', 'ELLIPSE', 'RECT', 'LINE', 'POLYLINE', 'POLYGON', 'G', 'SPAN', 'I', 'IMG']);
    const tpl = document.createElement('template');
    tpl.innerHTML = String(raw == null ? '' : raw);

    function walk(node) {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const tag = child.tagName.toUpperCase();
          if (!allowed.has(tag)) {
            node.removeChild(child);
            continue;
          }
          for (const attr of Array.from(child.attributes)) {
            const name = attr.name.toLowerCase();
            if (name.startsWith('on') || name === 'style' && /expression|javascript/i.test(attr.value || '')) {
              child.removeAttribute(attr.name);
            } else if (tag === 'IMG' && name === 'src') {
              const v = (attr.value || '').trim();
              if (!/^https?:\/\//i.test(v) && !v.startsWith('/') && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(v)) {
                child.removeAttribute(attr.name);
              }
            }
          }
          walk(child);
        } else if (child.nodeType === Node.COMMENT_NODE) {
          node.removeChild(child);
        }
      }
    }
    walk(tpl.content);
    return tpl.innerHTML.trim();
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
        'mode', 'client-id', 'user-id', 'user-hash', 'auth-token', 'platform', 'feed-url',
        'mark-read-url', 'mark-unread-url', 'archive-url', 'delete-url', 'snooze-url',
        'preferences-url', 'show-preferences', 'tabs', 'empty-states', 'inbox-url',
        'see-more-label', 'credentials', 'theme', 'accent', 'bg-color', 'text-color',
        'muted-color', 'radius', 'show-branding', 'allow-html', 'bell-icon', 'title',
        'api-base', 'preview', 'ignore-server-config',
      ];
    }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._items = [];
      this._unread = 0;
      this._unseen = 0;
      this._nextCursor = null;
      this._hasMore = false;
      this._loadingMore = false;
      this._io = null;
      this._tab = 'all';
      this._open = false;
      this._kbIndex = -1;
      this._snoozeMenuId = null;
      this._actionStates = {};
      this._expandedGroups = new Set();
      this._onAction = null;
      this._showPrefs = false;
      this._prefs = {
        muted_all: false,
        categories: {
          general: { label: 'General', in_app: true, email: true, sms: false, push: true },
          billing: { label: 'Billing & Payments', in_app: true, email: true, sms: true, push: true },
          mentions: { label: 'Mentions & Comments', in_app: true, email: false, sms: false, push: true },
          orders: { label: 'Orders & Updates', in_app: true, email: true, sms: false, push: true },
        },
      };
      this._prefsLoaded = false;
      this._liveAnnouncement = '';
      this._es = null;
      this._lastSignalId = 0;
      this._renderItem = null;
      this._feedHeaders = {};
      this._toastText = '';
      this._toastTimer = null;
      this._wasOpen = false;
      this._serverConfig = null;
      this._bc = null;
      this._warnedMissingClientId = false;
      this._onVis = () => {
        if (document.visibilityState === 'visible' && this._clientId) this.sync();
      };
    }

    attributeChangedCallback(name, oldVal, newVal) {
      if (!this.isConnected || oldVal === newVal) return;
      if (['client-id', 'user-id', 'user-hash', 'auth-token', 'platform', 'api-base'].includes(name)) {
        this._lastSignalId = 0;
        this._nextCursor = null;
        this._hasMore = false;
        this._loadingMore = false;
        if (!this._clientId) {
          this._items = [];
          this._unread = 0;
          this._unseen = 0;
          this._serverConfig = null;
          if (this._es) { this._es.close(); this._es = null; }
        } else {
          this.setupBroadcast();
          this.fetchServerConfig();
          this.connectStream();
          this.sync();
        }
      } else if (name === 'feed-url' && this._clientId) {
        this._nextCursor = null;
        this._hasMore = false;
        this._loadingMore = false;
        this._items = [];
        this.sync();
      }
      this.render();
    }

    set renderItem(fn) {
      this._renderItem = typeof fn === 'function' ? fn : null;
      this.render();
    }

    set onAction(fn) {
      this._onAction = typeof fn === 'function' ? fn : null;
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
    get _authToken() { return (this.getAttribute('auth-token') || '').trim(); }
    get _platform() { return (this.getAttribute('platform') || 'web').toLowerCase(); }
    get _feedUrl() { return this.getAttribute('feed-url') || ''; }
    get _markReadUrl() { return this.getAttribute('mark-read-url') || ''; }
    get _markUnreadUrl() { return this.getAttribute('mark-unread-url') || ''; }
    get _archiveUrl() { return this.getAttribute('archive-url') || ''; }
    get _deleteUrl() { return this.getAttribute('delete-url') || ''; }
    get _snoozeUrl() { return this.getAttribute('snooze-url') || ''; }
    get _preferencesUrl() { return this.getAttribute('preferences-url') || ''; }
    get _showPreferences() {
      const v = (this.getAttribute('show-preferences') ?? 'true').toString().trim().toLowerCase();
      return !['false', '0', 'no', 'off'].includes(v);
    }
    get _tabsConfig() {
      const raw = (this.getAttribute('tabs') || '').trim();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length) {
            return parsed.map((t) => ({
              id: String(t.id || t.label || 'all').toLowerCase(),
              label: String(t.label || t.id || 'All'),
              category: t.category ? String(t.category).toLowerCase() : '',
              archived: Boolean(t.archived),
              unreadOnly: Boolean(t.unreadOnly || t.id === 'unread'),
            }));
          }
        } catch (_) {}
      }
      const list = [
        { id: 'all', label: 'All', category: '', archived: false, unreadOnly: false },
        { id: 'unread', label: 'Unread', category: '', archived: false, unreadOnly: true },
      ];
      if (this._archiveUrl || this._items.some((i) => i.archived)) {
        list.push({ id: 'archived', label: 'Archived', category: '', archived: true, unreadOnly: false });
      }
      return list;
    }
    get _emptyStatesConfig() {
      const raw = (this.getAttribute('empty-states') || '').trim();
      if (!raw) return {};
      try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch (_) {
        return {};
      }
    }
    get _inboxUrl() { return this.getAttribute('inbox-url') || ''; }
    get _seeMoreLabel() { return this.getAttribute('see-more-label') || 'See more →'; }
    get _credentials() { return this.getAttribute('credentials') || 'same-origin'; }
    get _ignoreServerConfig() { return (this.getAttribute('ignore-server-config') || 'false').toLowerCase() === 'true'; }
    // Precedence: explicit inline HTML attribute > server config (/api/inbox/config) > default
    get _theme() {
      if (this.hasAttribute('theme') && (this.getAttribute('theme') || '').trim() !== '') {
        return this.getAttribute('theme').trim().toLowerCase();
      }
      if (this._serverConfig && this._serverConfig.theme) return String(this._serverConfig.theme).toLowerCase();
      return 'light';
    }
    get _accent() {
      const attr = this.getAttribute('accent');
      if (attr !== null && attr.trim() !== '') return attr.trim();
      if (this._serverConfig && this._serverConfig.accent) return String(this._serverConfig.accent);
      return '#09090b';
    }
    get _bgColor() {
      const attr = this.getAttribute('bg-color');
      if (attr !== null && attr.trim() !== '') return attr.trim();
      if (this._serverConfig && typeof this._serverConfig.bg_color === 'string') return this._serverConfig.bg_color;
      return '';
    }
    get _textColor() {
      const attr = this.getAttribute('text-color');
      if (attr !== null && attr.trim() !== '') return attr.trim();
      if (this._serverConfig && typeof this._serverConfig.text_color === 'string') return this._serverConfig.text_color;
      return '';
    }
    get _mutedColor() { return this.getAttribute('muted-color') || ''; }
    get _radius() { return this.getAttribute('radius') || '20px'; }
    get _showBranding() {
      if (this.hasAttribute('show-branding')) {
        const v = (this.getAttribute('show-branding') ?? 'true').toString().trim().toLowerCase();
        return !['false', '0', 'no', 'off'].includes(v);
      }
      if (this._serverConfig && typeof this._serverConfig.show_branding === 'boolean') return this._serverConfig.show_branding;
      return true;
    }
    get _allowHtml() {
      if (this.hasAttribute('allow-html')) {
        const v = (this.getAttribute('allow-html') ?? 'false').toString().trim().toLowerCase();
        return ['true', '1', 'yes', 'on'].includes(v);
      }
      if (this._serverConfig && typeof this._serverConfig.allow_html === 'boolean') return this._serverConfig.allow_html;
      return false;
    }
    get _bellIcon() {
      const attr = this.getAttribute('bell-icon');
      if (attr !== null && attr.trim() !== '') return attr.trim();
      if (this._serverConfig && typeof this._serverConfig.bell_icon === 'string' && this._serverConfig.bell_icon.trim() !== '') {
        return this._serverConfig.bell_icon.trim();
      }
      return '';
    }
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
            this._recalcCounts();
            this.render();
          } else if (msg.type === 'unread') {
            this._items = this._items.map((it) =>
              String(it.id) === String(msg.id) ? { ...it, read: false } : it
            );
            this._recalcCounts();
            this.render();
          } else if (msg.type === 'archive') {
            this._items = this._items.map((it) =>
              msg.id === 'all' || String(it.id) === String(msg.id) ? { ...it, archived: true } : it
            );
            this._recalcCounts();
            this.render();
          } else if (msg.type === 'delete') {
            this._items = this._items.filter((it) => String(it.id) !== String(msg.id));
            this._recalcCounts();
            this.render();
          } else if (msg.type === 'snooze') {
            this._items = this._items.map((it) =>
              String(it.id) === String(msg.id) ? { ...it, snoozed_until: msg.until || null } : it
            );
            this._recalcCounts();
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

    async fetchServerConfig() {
      if (!this._clientId || this._preview || this._ignoreServerConfig) return;
      try {
        const res = await fetch(`${this._apiBase}/inbox/config?client_id=${encodeURIComponent(this._clientId)}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.ok && data.configured && data.config) {
          this._serverConfig = data.config;
          this.render();
        }
      } catch (_) {}
    }

    _isSnoozed(item) {
      if (!item || !item.snoozed_until) return false;
      const t = new Date(item.snoozed_until).getTime();
      return Number.isFinite(t) && t > Date.now();
    }

    _recalcCounts() {
      this._unread = this._items.filter((i) => !i.read && !i.archived && !this._isSnoozed(i)).length;
      this._unseen = this._open ? 0 : this._unread;
    }

    _filterForTab(tabObj) {
      const t = tabObj || this._tabsConfig.find((x) => x.id === this._tab) || this._tabsConfig[0];
      let rows = this._items.filter((it) => {
        if (this._isSnoozed(it)) return false;
        if (t.archived) return Boolean(it.archived);
        if (it.archived) return false;
        if (t.unreadOnly && it.read) return false;
        if (t.category && String(it.category || it.type || '').toLowerCase() !== t.category) return false;
        return true;
      });
      // Pinned announcements stick to the top while preserving relative order
      rows.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
      return rows;
    }

    _announce(text) {
      this._liveAnnouncement = text;
      const live = this.shadowRoot && this.shadowRoot.querySelector('.la-sr-live');
      if (live) live.textContent = text;
    }

    _getActiveCard() {
      const list = this._filterForTab();
      if (this._kbIndex < 0 || this._kbIndex >= list.length) return null;
      return list[this._kbIndex];
    }

    _trapFocus(e) {
      if (e.key !== 'Tab' || this._mode !== 'popover' || !this._open) return;
      const panel = this.shadowRoot.querySelector('.la-panel');
      if (!panel) return;
      const focusables = Array.from(panel.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'));
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = this.shadowRoot.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }

    connectedCallback() {
      this._warnUnconfigured();
      this.render();
      if (this._clientId) {
        this.setupBroadcast();
        this.fetchServerConfig();
        this.sync();
        this.connectStream();
      }
      document.addEventListener('visibilitychange', this._onVis);
      this._outsideClick = (e) => {
        if (this._snoozeMenuId && !this.contains(e.target)) {
          this._snoozeMenuId = null;
          this.render();
        }
        if (this._mode === 'popover' && this._open && !this._preview && !this.contains(e.target)) {
          this._open = false;
          this._kbIndex = -1;
          this.render();
        }
      };
      this._onKey = (e) => {
        const isPage = this._mode === 'page';
        if (!isPage && !this._open) return;
        // Ignore shortcuts when typing inside inputs
        const tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) return;

        if (e.key === 'Tab') {
          this._trapFocus(e);
          return;
        }
        if (e.key === 'Escape') {
          if (this._snoozeMenuId) {
            this._snoozeMenuId = null;
            this.render();
          } else if (!isPage && this._open) {
            this._open = false;
            this._kbIndex = -1;
            this.render();
            const bell = this.shadowRoot.querySelector('.la-bell');
            if (bell) bell.focus();
          }
          return;
        }
        const filtered = this._filterForTab();
        if ((e.key === 'j' || e.key === 'ArrowDown') && filtered.length) {
          e.preventDefault();
          this._kbIndex = Math.min(filtered.length - 1, this._kbIndex + 1);
          this.render();
          const active = this.shadowRoot.querySelector('.la-card.kb-focus');
          if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
          return;
        }
        if ((e.key === 'k' || e.key === 'ArrowUp') && filtered.length) {
          e.preventDefault();
          this._kbIndex = Math.max(0, this._kbIndex <= 0 ? 0 : this._kbIndex - 1);
          this.render();
          const active = this.shadowRoot.querySelector('.la-card.kb-focus');
          if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (e.key === 'Enter' && this._kbIndex >= 0 && filtered[this._kbIndex]) {
          const item = filtered[this._kbIndex];
          this.markRead(item.id);
          if (item.url) {
            this.dispatchEvent(new CustomEvent('la:click', { detail: { id: item.id, url: item.url }, bubbles: true, composed: true }));
          }
          return;
        }
        if (e.key === 'e' && this._kbIndex >= 0 && filtered[this._kbIndex]) {
          e.preventDefault();
          this.archiveItem(filtered[this._kbIndex].id);
          return;
        }
        if (e.shiftKey && (e.key === 'A' || e.key === 'a')) {
          e.preventDefault();
          this.markRead('all');
        }
      };
      document.addEventListener('keydown', this._onKey);
      document.addEventListener('click', this._outsideClick);
    }

    disconnectedCallback() {
      if (this._es) { this._es.close(); this._es = null; }
      if (this._io) { try { this._io.disconnect(); } catch (_) {} this._io = null; }
      if (this._bc) { try { this._bc.close(); } catch (_) {} this._bc = null; }
      clearTimeout(this._toastTimer);
      document.removeEventListener('visibilitychange', this._onVis);
      if (this._onKey) document.removeEventListener('keydown', this._onKey);
      if (this._outsideClick) document.removeEventListener('click', this._outsideClick);
    }

    _mergeUniqueItems(head, tail) {
      const seen = new Set();
      const merged = [];
      for (const item of head.concat(tail)) {
        const key = item && item.id != null ? String(item.id) : null;
        if (key !== null) {
          if (seen.has(key)) continue;
          seen.add(key);
        }
        merged.push(item);
      }
      return merged;
    }

    _effectiveFeedUrl() {
      if (this._feedUrl) return { url: this._feedUrl, managed: false };
      if (this._clientId && !this._preview) return { url: `${this._apiBase}/inbox/feed`, managed: true };
      return { url: '', managed: false };
    }

    async sync(notificationId) {
      // Strict client-id gate: do not fetch without client-id
      const { url: feedUrl, managed } = this._effectiveFeedUrl();
      if (!this._clientId || !feedUrl) return;
      try {
        const lastSync = localStorage.getItem(this._storageKey) || '';
        const sep = feedUrl.includes('?') ? '&' : '?';
        const params = new URLSearchParams();
        if (managed) {
          params.set('client_id', this._clientId);
          params.set('mode', this._userId ? 'registered' : 'anonymous');
          if (this._userHash) params.set('user_hash', this._userHash);
        }
        if (this._userId) params.set('user_id', this._userId);
        if (this._platform) params.set('platform', this._platform);
        const activeTab = this._tabsConfig.find((t) => t.id === this._tab);
        if (activeTab && activeTab.id) params.set('tab', activeTab.id);
        if (activeTab && activeTab.category) params.set('category', activeTab.category);
        if (notificationId) params.set('notification_id', notificationId);
        if (!managed && lastSync) params.set('since', lastSync);
        const res = await fetch(`${feedUrl}${sep}${params.toString()}`, {
          headers: { ...this._feedHeaders },
          credentials: managed ? 'omit' : this._credentials,
        });
        if (!res.ok) return;
        const data = await res.json();
        const prevUnread = this._unread;
        const hadOlderPages = this._items.length > 0 && this._nextCursor !== null;
        if (Array.isArray(data.items)) {
          this._items = hadOlderPages
            ? this._mergeUniqueItems(data.items, this._items)
            : data.items;
          this._unread = typeof data.unread === 'number'
            ? data.unread
            : this._items.filter((i) => !i.read).length;
          if (!hadOlderPages && !notificationId) {
            this._nextCursor = data.next_cursor != null && data.next_cursor !== '' ? String(data.next_cursor) : null;
            this._hasMore = Boolean(data.has_more && this._nextCursor);
          } else if (this._nextCursor === null && data.has_more && data.next_cursor != null && data.next_cursor !== '') {
            this._nextCursor = String(data.next_cursor);
            this._hasMore = true;
          }
        } else if (Array.isArray(data)) {
          this._items = hadOlderPages
            ? this._mergeUniqueItems(data, this._items)
            : data;
          this._unread = this._items.filter((i) => !i.read).length;
          if (!hadOlderPages) {
            this._nextCursor = null;
            this._hasMore = false;
          }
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

    async loadMore() {
      const { url: feedUrl, managed } = this._effectiveFeedUrl();
      if (!this._clientId || !feedUrl || !this._hasMore || this._loadingMore || !this._nextCursor) return;
      this._loadingMore = true;
      this.render();
      try {
        const sep = feedUrl.includes('?') ? '&' : '?';
        const params = new URLSearchParams();
        if (managed) {
          params.set('client_id', this._clientId);
          params.set('mode', this._userId ? 'registered' : 'anonymous');
          if (this._userHash) params.set('user_hash', this._userHash);
        }
        if (this._userId) params.set('user_id', this._userId);
        if (this._platform) params.set('platform', this._platform);
        const activeTab = this._tabsConfig.find((t) => t.id === this._tab);
        if (activeTab && activeTab.id) params.set('tab', activeTab.id);
        if (activeTab && activeTab.category) params.set('category', activeTab.category);
        params.set('cursor', this._nextCursor);
        const res = await fetch(`${feedUrl}${sep}${params.toString()}`, {
          headers: { ...this._feedHeaders },
          credentials: managed ? 'omit' : this._credentials,
        });
        if (!res.ok) return;
        const data = await res.json();
        const incoming = Array.isArray(data.items) ? data.items : (Array.isArray(data) ? data : []);
        this._items = this._mergeUniqueItems(this._items, incoming);
        if (typeof data.unread === 'number') {
          this._unread = data.unread;
        } else {
          this._unread = this._items.filter((i) => !i.read).length;
        }
        this._unseen = this._open ? 0 : this._unread;
        const nextCur = data.next_cursor != null && data.next_cursor !== '' ? String(data.next_cursor) : null;
        this._nextCursor = nextCur;
        this._hasMore = Boolean(data.has_more && nextCur && incoming.length > 0);
        this.dispatchEvent(new CustomEvent('la:load-more', {
          detail: { count: incoming.length, has_more: this._hasMore, next_cursor: this._nextCursor },
          bubbles: true,
          composed: true,
        }));
      } catch (_) {
        // Keep existing items & scroll position intact on error
      } finally {
        this._loadingMore = false;
        this.render();
      }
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
      if (this._authToken) params.set('token', this._authToken);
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

    async _persistState(action, id, extra = {}, customUrl = '') {
      const targetUrl = customUrl || ((!this._feedUrl && this._clientId && !this._preview) ? `${this._apiBase}/inbox/state` : '');
      if (!targetUrl) return true;
      const isManaged = !customUrl;
      const payload = isManaged
        ? {
            client_id: this._clientId,
            user_id: this._userId,
            ...(this._userHash ? { user_hash: this._userHash } : {}),
            action,
            id,
            ...extra,
          }
        : { id, user_id: this._userId, ...extra };
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this._feedHeaders },
        credentials: isManaged ? 'omit' : this._credentials,
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`${action} failed`);
      return true;
    }

    async markRead(id) {
      const prevItems = this._items;
      const prevUnread = this._unread;
      this._items = this._items.map((it) =>
        id === 'all' || String(it.id) === String(id) ? { ...it, read: true } : it
      );
      this._recalcCounts();
      this.render();
      this.dispatchEvent(new CustomEvent('la:read', { detail: { id }, bubbles: true, composed: true }));
      try {
        await this._persistState('read', id, {}, this._markReadUrl);
        if (this._bc) this._bc.postMessage({ type: 'read', id });
        this._announce(id === 'all' ? 'All notifications marked as read' : 'Marked as read');
      } catch (_) {
        this._items = prevItems;
        this._unread = prevUnread;
        this._unseen = this._open ? 0 : this._unread;
        this.render();
      }
    }

    async markUnread(id) {
      const prevItems = this._items;
      const prevUnread = this._unread;
      this._items = this._items.map((it) => String(it.id) === String(id) ? { ...it, read: false } : it);
      this._recalcCounts();
      this.render();
      this.dispatchEvent(new CustomEvent('la:unread', { detail: { id }, bubbles: true, composed: true }));
      try {
        await this._persistState('unread', id, {}, this._markUnreadUrl);
        if (this._bc) this._bc.postMessage({ type: 'unread', id });
        this._announce('Marked as unread');
      } catch (_) {
        this._items = prevItems;
        this._unread = prevUnread;
        this._unseen = this._open ? 0 : this._unread;
        this.render();
      }
    }

    async archiveItem(id) {
      const prevItems = this._items;
      const prevUnread = this._unread;
      this._snoozeMenuId = null;
      this._items = this._items.map((it) =>
        id === 'all' || String(it.id) === String(id) ? { ...it, archived: true } : it
      );
      this._recalcCounts();
      this.render();
      this.dispatchEvent(new CustomEvent('la:archive', { detail: { id }, bubbles: true, composed: true }));
      try {
        await this._persistState('archive', id, {}, this._archiveUrl);
        if (this._bc) this._bc.postMessage({ type: 'archive', id });
        this._announce(id === 'all' ? 'All notifications archived' : 'Notification archived');
      } catch (_) {
        this._items = prevItems;
        this._unread = prevUnread;
        this._unseen = this._open ? 0 : this._unread;
        this.render();
      }
    }

    async deleteItem(id) {
      const prevItems = this._items;
      const prevUnread = this._unread;
      this._snoozeMenuId = null;
      this._items = this._items.filter((it) => String(it.id) !== String(id));
      this._recalcCounts();
      this.render();
      this.dispatchEvent(new CustomEvent('la:delete', { detail: { id }, bubbles: true, composed: true }));
      try {
        await this._persistState('delete', id, {}, this._deleteUrl);
        if (this._bc) this._bc.postMessage({ type: 'delete', id });
        this._announce('Notification deleted');
      } catch (_) {
        this._items = prevItems;
        this._unread = prevUnread;
        this._unseen = this._open ? 0 : this._unread;
        this.render();
      }
    }

    async snoozeItem(id, hours) {
      const prevItems = this._items;
      const prevUnread = this._unread;
      const until = new Date(Date.now() + hours * 3600 * 1000).toISOString();
      this._snoozeMenuId = null;
      this._items = this._items.map((it) => String(it.id) === String(id) ? { ...it, snoozed_until: until } : it);
      this._recalcCounts();
      this.render();
      this.dispatchEvent(new CustomEvent('la:snooze', { detail: { id, until, hours }, bubbles: true, composed: true }));
      try {
        await this._persistState('snooze', id, { until, hours }, this._snoozeUrl);
        if (this._bc) this._bc.postMessage({ type: 'snooze', id, until });
        this._announce(`Notification snoozed for ${hours}h`);
      } catch (_) {
        this._items = prevItems;
        this._unread = prevUnread;
        this._unseen = this._open ? 0 : this._unread;
        this.render();
      }
    }

    async loadPreferences() {
      if (!this._clientId || this._preview) return;
      const customUrl = this._preferencesUrl;
      const base = customUrl || `${this._apiBase}/inbox/preferences`;
      try {
        const sep = base.includes('?') ? '&' : '?';
        const params = new URLSearchParams();
        if (!customUrl) params.set('client_id', this._clientId);
        if (this._userId) params.set('user_id', this._userId);
        if (this._userHash) params.set('user_hash', this._userHash);
        const res = await fetch(`${base}${sep}${params.toString()}`, {
          headers: { ...this._feedHeaders },
          credentials: customUrl ? this._credentials : 'omit',
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = await res.json();
        const p = data && (data.preferences || data);
        if (p && typeof p === 'object' && p.categories) {
          this._prefs = p;
          this._prefsLoaded = true;
          this.render();
        }
      } catch (_) {}
    }

    async savePreferences(nextPrefs) {
      const prev = JSON.parse(JSON.stringify(this._prefs));
      this._prefs = nextPrefs;
      this.render();
      this.dispatchEvent(new CustomEvent('la:preferences', { detail: { preferences: nextPrefs }, bubbles: true, composed: true }));
      if (!this._clientId || this._preview) return;
      const customUrl = this._preferencesUrl;
      const target = customUrl || `${this._apiBase}/inbox/preferences`;
      try {
        const payload = customUrl
          ? { user_id: this._userId, preferences: nextPrefs }
          : {
              client_id: this._clientId,
              user_id: this._userId,
              ...(this._userHash ? { user_hash: this._userHash } : {}),
              preferences: nextPrefs,
            };
        const res = await fetch(target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...this._feedHeaders },
          credentials: customUrl ? this._credentials : 'omit',
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error('prefs save failed');
        this._announce('Preferences saved');
      } catch (_) {
        this._prefs = prev;
        this._announce('Failed to save preferences');
        this.render();
      }
    }

    _renderPrefsView() {
      const p = this._prefs || { muted_all: false, categories: {} };
      const cats = Object.entries(p.categories || {});
      const rows = cats.map(([key, c]) => `
        <div class="la-pref-card">
          <div class="la-pref-title">${esc(c.label || key)}</div>
          <div class="la-pref-chans">
            ${[['in_app', 'In-App'], ['email', 'Email'], ['sms', 'SMS'], ['push', 'Push']].map(([ch, lbl]) => `
              <button type="button" class="la-pref-pill ${c[ch] ? 'on' : ''}" data-pref-cat="${esc(key)}" data-pref-ch="${ch}" aria-pressed="${c[ch] ? 'true' : 'false'}">${lbl}</button>
            `).join('')}
          </div>
        </div>
      `).join('');
      return `
        <div class="la-prefs">
          <label class="la-pref-mute">
            <div>
              <div class="la-pref-title">Mute all notifications</div>
              <div class="la-pref-sub">Pause alerts across all categories</div>
            </div>
            <input type="checkbox" class="la-mute-toggle" ${p.muted_all ? 'checked' : ''} />
          </label>
          ${rows}
        </div>`;
    }

    _fmtBody(val) {
      return this._allowHtml ? sanitizeHtml(val) : esc(val);
    }

    _renderQuickActions(item) {
      const id = esc(item.id);
      const isSnoozeOpen = String(this._snoozeMenuId) === String(item.id);
      const snoozeMenu = isSnoozeOpen
        ? `<div class="la-snooze-menu" role="menu">
             <button type="button" class="la-snooze-opt" data-snooze-id="${id}" data-hours="1">1 hour</button>
             <button type="button" class="la-snooze-opt" data-snooze-id="${id}" data-hours="24">Tomorrow</button>
             <button type="button" class="la-snooze-opt" data-snooze-id="${id}" data-hours="168">Next week</button>
           </div>`
        : '';
      return `
        <div class="la-quick" data-stop="1">
          <button type="button" class="la-qbtn" data-qact="${item.read ? 'unread' : 'read'}" data-id="${id}" title="${item.read ? 'Mark as unread' : 'Mark as read'}" aria-label="${item.read ? 'Mark as unread' : 'Mark as read'}">${item.read ? '●' : '✓'}</button>
          <div class="la-snooze-wrap">
            <button type="button" class="la-qbtn" data-qact="snooze-toggle" data-id="${id}" title="Snooze" aria-label="Snooze">⏰</button>
            ${snoozeMenu}
          </div>
          ${!item.archived ? `<button type="button" class="la-qbtn" data-qact="archive" data-id="${id}" title="Archive (e)" aria-label="Archive">📥</button>` : ''}
          <button type="button" class="la-qbtn danger" data-qact="delete" data-id="${id}" title="Delete" aria-label="Delete">×</button>
        </div>`;
    }

    async _runCardAction(item, actionObj, actionIdx) {
      const key = `${item.id}_${actionIdx}`;
      const label = actionObj.label || 'Open';
      const doneLabel = actionObj.done_label || `${label} ✓`;
      const actionName = actionObj.action || '';
      const payload = actionObj.payload || {};
      const actionUrl = (actionObj.action_url || '').trim();

      this.dispatchEvent(new CustomEvent('la:action', {
        detail: { id: item.id, action: actionName || label, payload, item },
        bubbles: true,
        composed: true,
      }));

      // If neither onAction nor action_url is set, fallback to normal url click behavior
      if (!this._onAction && !actionUrl) {
        this.markRead(item.id);
        if (actionObj.url) {
          this.dispatchEvent(new CustomEvent('la:click', { detail: { id: item.id, url: actionObj.url }, bubbles: true, composed: true }));
          try { window.parent?.postMessage({ type: 'la:click', id: item.id, url: actionObj.url }, '*'); } catch (_) {}
        }
        return;
      }

      this._actionStates[key] = { status: 'loading', label: 'Working…' };
      this.render();
      try {
        if (this._onAction) {
          const out = await this._onAction(actionName || label, payload, item);
          if (out === false) throw new Error('Action rejected');
          const customDone = out && typeof out === 'object' && out.label ? out.label : doneLabel;
          this._actionStates[key] = { status: 'done', label: customDone };
        } else if (actionUrl) {
          if (!/^https?:\/\//i.test(actionUrl) && !actionUrl.startsWith('/')) {
            throw new Error('Invalid action_url');
          }
          const method = String(actionObj.method || 'POST').toUpperCase();
          const res = await fetch(actionUrl, {
            method,
            headers: { 'Content-Type': 'application/json', ...this._feedHeaders },
            credentials: this._credentials,
            ...(method !== 'GET' && method !== 'HEAD' ? { body: JSON.stringify(actionObj.body || { id: item.id, user_id: this._userId, ...payload }) } : {}),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          this._actionStates[key] = { status: 'done', label: doneLabel };
        }
        this.markRead(item.id);
        this._announce(this._actionStates[key].label);
      } catch (_) {
        this._actionStates[key] = { status: 'error', label: 'Retry' };
        this._announce('Action failed — click Retry');
      }
      this.render();
    }

    _renderActions(item) {
      const actions = Array.isArray(item.actions) ? item.actions : [];
      if (!actions.length) return '';
      return `<div class="la-actions">${actions.map((a, ai) => {
        const key = `${item.id}_${ai}`;
        const st = this._actionStates[key];
        const styleCls = a.style === 'primary' ? 'primary' : a.style === 'danger' ? 'danger' : '';
        const stCls = st ? st.status : '';
        const text = st ? st.label : (a.label || 'Open');
        const disabled = st && (st.status === 'loading' || st.status === 'done') ? 'disabled' : '';
        return `<button type="button" class="la-act ${styleCls} ${stCls}" data-act-idx="${ai}" data-url="${esc(a.url || '')}" data-action="${esc(a.action || a.label || '')}" ${disabled}>${st && st.status === 'loading' ? '<span class="la-spin"></span>' : ''}${esc(text)}</button>`;
      }).join('')}</div>`;
    }

    _renderCard(item, idx = -1) {
      const isKb = idx >= 0 && idx === this._kbIndex;
      const cls = `la-card ${item.read ? '' : 'unread'} ${item.pinned ? 'pinned' : ''} ${isKb ? 'kb-focus' : ''}`;
      if (this._renderItem) {
        return `<div class="${cls}" data-id="${esc(item.id)}" data-idx="${idx}">${this._renderItem(item)}${this._renderQuickActions(item)}</div>`;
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
      const pinHtml = item.pinned ? `<span class="la-pin">📌 Pinned</span>` : '';
      const actionsHtml = this._renderActions(item);
      const quickHtml = this._renderQuickActions(item);

      if (type === 'group' || type === 'digest') {
        const actors = Array.isArray(item.actors) ? item.actors : [];
        const total = Number(item.count || actors.length || 0);
        const stack = actors.slice(0, 3).map((ac) =>
          ac.avatar
            ? `<img class="la-stack-av" src="${esc(ac.avatar)}" alt="${esc(ac.name || '')}" />`
            : `<span class="la-stack-av fallback">${esc((ac.name || 'U').slice(0, 1).toUpperCase())}</span>`
        ).join('');
        const extra = total > 3 ? `<span class="la-stack-more">+${total - 3}</span>` : '';
        const names = actors.slice(0, 2).map((ac) => `<strong>${esc(ac.name || 'Someone')}</strong>`).join(', ');
        const others = Math.max(0, total - Math.min(2, actors.length));
        const summary = names
          ? `${names}${others > 0 ? ` and <strong>${others} others</strong>` : ''} ${this._fmtBody(item.body || 'interacted with your post')}`
          : this._fmtBody(item.body || item.title || `${total} updates`);
        const expanded = this._expandedGroups.has(String(item.id));
        const groupList = Array.isArray(item.group_items) && item.group_items.length
          ? item.group_items.map((g) => `<div class="la-group-row">${esc(typeof g === 'string' ? g : (g.title || g.body || g.name || ''))}</div>`).join('')
          : actors.map((ac) => `<div class="la-group-row">• ${esc(ac.name || 'Someone')}</div>`).join('');
        return `
          <div class="${cls} la-group" data-id="${esc(item.id)}" data-idx="${idx}" data-url="${esc(item.url || '')}">
            <div class="la-row">
              <div class="la-avatar-stack">${stack}${extra}</div>
              <div class="la-body">
                <div class="la-head">
                  <div class="la-text">${summary}</div>
                  ${pinHtml}
                </div>
                <div class="la-meta">${esc(timeAgo(item.created_at))} ${actors.length || (item.group_items && item.group_items.length) ? `<button type="button" class="la-group-toggle" data-group-id="${esc(item.id)}">${expanded ? 'Hide details ▲' : 'Show details ▼'}</button>` : ''}</div>
                ${expanded ? `<div class="la-group-list">${groupList}</div>` : ''}
                ${actionsHtml}
              </div>
              ${thumbHtml}
              ${!item.read ? '<span class="la-dot"></span>' : ''}
            </div>
            ${quickHtml}
          </div>`;
      }

      if (type === 'html' || type === 'custom') {
        const rawCard = item.html || item.body || '';
        const cardInner = this._allowHtml ? sanitizeCardHtml(rawCard) : esc(rawCard);
        return `
          <div class="${cls} la-custom-card" data-id="${esc(item.id)}" data-idx="${idx}" data-url="${esc(item.url || '')}">
            <div class="la-custom-box">${cardInner}</div>
            <div class="la-custom-foot">
              ${pinHtml}
              <span class="la-meta">${esc(timeAgo(item.created_at))}</span>
              ${!item.read ? '<span class="la-dot"></span>' : ''}
            </div>
            ${quickHtml}
          </div>`;
      }

      if (type === 'like' || type === 'comment' || type === 'follow') {
        return `
          <div class="${cls}" data-id="${esc(item.id)}" data-idx="${idx}" data-url="${esc(item.url || '')}">
            <div class="la-row">
              ${avatarHtml}
              <div class="la-body">
                <div class="la-head">
                  <div class="la-text"><strong>${esc(actor.name || item.title || 'Someone')}</strong> ${this._fmtBody(item.body || (type === 'like' ? 'liked your post' : type === 'follow' ? 'started following you' : 'commented'))}</div>
                  ${pinHtml}
                </div>
                <div class="la-meta">${esc(timeAgo(item.created_at))}</div>
                ${actionsHtml}
              </div>
              ${thumbHtml}
              ${!item.read ? '<span class="la-dot"></span>' : ''}
            </div>
            ${quickHtml}
          </div>`;
      }

      if (type === 'story' || type === 'media') {
        return `
          <div class="${cls} la-story" data-id="${esc(item.id)}" data-idx="${idx}" data-url="${esc(item.url || '')}">
            ${item.thumbnail ? `<img class="la-banner" src="${esc(item.thumbnail)}" alt="" />` : ''}
            <div class="la-body">
              <div class="la-head">
                <div class="la-title">${esc(item.title || 'Update')}</div>
                ${pinHtml}
              </div>
              ${item.body ? `<div class="la-text">${this._fmtBody(item.body)}</div>` : ''}
              <div class="la-meta">${esc(timeAgo(item.created_at))}</div>
              ${actionsHtml}
            </div>
            ${quickHtml}
          </div>`;
      }

      return `
        <div class="${cls}" data-id="${esc(item.id)}" data-idx="${idx}" data-url="${esc(item.url || '')}">
          <div class="la-row">
            <div class="la-icon">${type === 'order' ? '📦' : '🔔'}</div>
            <div class="la-body">
              <div class="la-head">
                <span class="la-title">${esc(item.title || 'Notification')}</span>
                ${badge ? `<span class="la-pill">${esc(badge)}</span>` : ''}
                ${pinHtml}
              </div>
              ${item.body ? `<div class="la-text">${this._fmtBody(item.body)}</div>` : ''}
              <div class="la-meta">${esc(timeAgo(item.created_at))}</div>
              ${actionsHtml}
            </div>
            ${!item.read ? '<span class="la-dot"></span>' : ''}
          </div>
          ${quickHtml}
        </div>`;
    }

    render() {
      if (this._io) { try { this._io.disconnect(); } catch (_) {} this._io = null; }
      // Preserve scroll position so live pings & Load more never jump the list
      const prevList = this.shadowRoot.querySelector('.la-list');
      const prevScroll = prevList ? prevList.scrollTop : 0;

      const dark = this._theme === 'dark';
      const isPage = this._mode === 'page';
      const tabs = this._tabsConfig;
      const activeTabObj = tabs.find((t) => t.id === this._tab) || tabs[0];
      if (activeTabObj && activeTabObj.id !== this._tab) this._tab = activeTabObj.id;
      const filtered = this._filterForTab(activeTabObj);
      const isUnconfigured = !this._clientId && !this._preview;
      if (isUnconfigured) this._warnUnconfigured();
      const emptyCfg = this._emptyStatesConfig[this._tab] || {};
      const defaultEmptyMap = {
        all: { icon: '🔔', title: 'All caught up', subtitle: 'No notifications yet.' },
        unread: { icon: '✓', title: 'Zero unread', subtitle: 'You have read every notification.' },
        archived: { icon: '📥', title: 'Archive is empty', subtitle: 'Archived notifications will appear here.' },
      };
      const defEmpty = defaultEmptyMap[this._tab] || { icon: '✨', title: `No ${activeTabObj.label.toLowerCase()} yet`, subtitle: 'New updates in this category will appear here.' };
      const emptyIcon = emptyCfg.icon || defEmpty.icon;
      const emptyTitle = emptyCfg.title || defEmpty.title;
      const emptySub = emptyCfg.subtitle || defEmpty.subtitle;
      const loadMoreHtml = (!isUnconfigured && filtered.length && (this._hasMore || this._loadingMore))
        ? `<div class="la-load-more-wrap">
             <button type="button" class="la-load-more" ${this._loadingMore ? 'disabled' : ''}>${this._loadingMore ? 'Loading older notifications…' : 'Load more'}</button>
           </div>
           <div class="la-sentinel" aria-hidden="true"></div>`
        : '';
      const listHtml = isUnconfigured
        ? (this._isDevEnv()
            ? `<div class="la-unconfigured">
                 <div class="la-unconfigured-badge">LayoutAura • API not configured</div>
                 <div class="la-unconfigured-msg">Add a valid <code>client-id</code> attribute to connect live notifications.</div>
                 <div class="la-unconfigured-hint">Dev-only banner (hidden on production domains).</div>
               </div>`
            : `<div class="la-empty">Notifications unavailable.</div>`)
        : filtered.length
          ? filtered.map((it, idx) => this._renderCard(it, idx)).join('') + loadMoreHtml
          : `<div class="la-empty">
               <div class="la-empty-icon">${esc(emptyIcon)}</div>
               <div class="la-empty-title">${esc(emptyTitle)}</div>
               <div class="la-empty-sub">${esc(emptySub)}</div>
             </div>`;

      const bgVal = this._bgColor || (dark ? '#09090b' : '#ffffff');
      const fgVal = this._textColor || (dark ? '#fafafa' : '#09090b');
      const mutedVal = this._mutedColor || (this._textColor ? this._textColor : (dark ? '#a1a1aa' : '#64748b'));
      const mutedOpacity = this._textColor && !this._mutedColor ? '0.72' : '1';
      const accentVal = this._accent;
      const inPreview = this._preview;
      const shouldAnim = !isPage && this._open && !this._wasOpen;
      this._wasOpen = this._open;

      const viewAllHtml = !isPage && this._inboxUrl
        ? `<a class="la-view-all" href="${esc(this._inboxUrl)}">${esc(this._seeMoreLabel)}</a>`
        : '';

      const defaultBellSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;
      const bellIconHtml = this._bellIcon ? (sanitizeIcon(this._bellIcon) || esc(this._bellIcon)) : defaultBellSvg;

      const footerHtml = this._showBranding
        ? `<div class="la-footer">Powered by <a href="https://layoutaura.com" target="_blank" rel="noopener noreferrer">LayoutAura</a></div>`
        : '';

      const toastHtml = !isPage && this._toastText
        ? `<div class="la-toast">🔔 ${esc(this._toastText)}</div>`
        : '';

      const tabsHtml = tabs.map((t) => {
        const count = this._filterForTab(t).length;
        return `<button type="button" class="la-tab ${this._tab === t.id ? 'active' : ''}" role="tab" aria-selected="${this._tab === t.id ? 'true' : 'false'}" data-tab="${esc(t.id)}">${esc(t.label)} (${count})</button>`;
      }).join('');

      const prefsViewHtml = this._showPrefs ? this._renderPrefsView() : '';
      const panelHtml = `
        <div class="la-panel ${isPage ? 'page' : 'popover'}" role="${isPage ? 'region' : 'dialog'}" aria-modal="${!isPage ? 'true' : 'false'}" aria-label="${esc(this._title)}">
          <div class="la-sr-live" aria-live="polite" aria-atomic="true">${esc(this._liveAnnouncement)}</div>
          <div class="la-header">
            <div class="la-header-title">${this._showPrefs ? 'Preferences' : `${esc(this._title)} ${this._unread > 0 ? `<span class="la-count">${this._unread}</span>` : ''}`}</div>
            <div class="la-header-actions">
              ${this._showPrefs
                ? `<button type="button" class="la-pref-back">← Back</button>`
                : `${!activeTabObj.archived && filtered.length > 0 && (this._archiveUrl || this._items.some((i) => !i.archived))
                    ? `<button type="button" class="la-archive-all" title="Archive all">Archive all</button>`
                    : ''}
                   <button type="button" class="la-mark-all" title="Mark all read (Shift+A)">Mark all read</button>
                   ${this._showPreferences ? `<button type="button" class="la-gear-btn" title="Notification preferences" aria-label="Notification preferences">⚙️</button>` : ''}`}
            </div>
          </div>
          ${this._showPrefs
            ? prefsViewHtml
            : `<div class="la-tabs" role="tablist">${tabsHtml}</div>
               <div class="la-list">${listHtml}</div>
               ${viewAllHtml}`}
          ${footerHtml}
        </div>`;

      this.shadowRoot.innerHTML = `
        <style>
          *, *::before, *::after { box-sizing: border-box; }
          :host {
            --bg: ${esc(bgVal)};
            --surface: ${dark ? 'rgba(255,255,255,0.07)' : 'rgba(9,9,11,0.04)'};
            --surface-hover: ${dark ? 'rgba(255,255,255,0.10)' : 'rgba(9,9,11,0.055)'};
            --border: ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(9,9,11,0.09)'};
            --fg: ${esc(fgVal)};
            --muted: ${esc(mutedVal)};
            --muted-op: ${mutedOpacity};
            --accent: ${esc(accentVal)};
            --radius: ${esc(this._radius)};
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            display: ${isPage ? 'block' : 'inline-block'};
            position: relative;
            width: ${isPage ? '100%' : 'auto'};
            max-width: 100%;
            color: var(--fg);
          }
          .la-bell svg, .la-bell img { width: 18px; height: 18px; display: block; object-fit: contain; }
          .la-bell {
            position: relative; width: 42px; height: 42px; border-radius: 13px;
            border: 1px solid var(--border); background: var(--bg); color: var(--fg);
            display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
            box-shadow: 0 2px 10px rgba(0,0,0,${dark ? '0.35' : '0.06'});
            transition: transform 0.15s ease, box-shadow 0.15s ease;
          }
          .la-bell:hover { transform: translateY(-1px); box-shadow: 0 6px 18px rgba(0,0,0,${dark ? '0.45' : '0.10'}); }
          .la-bell:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
          .la-badge {
            position: absolute; top: -5px; right: -5px; min-width: 19px; height: 19px;
            border-radius: 999px; background: #ef4444; color: #fff; font-size: 10px; font-weight: 800;
            display: flex; align-items: center; justify-content: center; padding: 0 5px;
            border: 2px solid var(--bg);
            box-shadow: 0 2px 6px rgba(239,68,68,0.4);
          }
          .la-toast {
            position: absolute; right: 0; top: 50px; background: #09090b; color: #fff;
            padding: 9px 14px; border-radius: 13px; font-size: 12px; font-weight: 600;
            white-space: nowrap; max-width: min(300px, 88vw); overflow: hidden; text-overflow: ellipsis;
            box-shadow: 0 14px 34px rgba(0,0,0,0.28); z-index: 9999;
          }
          .la-backdrop {
            display: none;
          }
          .la-panel {
            background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: var(--radius);
            overflow: hidden; display: flex; flex-direction: column;
            box-shadow: 0 22px 54px rgba(0,0,0,${dark ? '0.55' : '0.14'}), 0 2px 8px rgba(0,0,0,0.05);
            ${shouldAnim ? 'animation: laFadeIn 0.16s ease-out;' : ''}
          }
          @keyframes laFadeIn {
            from { opacity: 0; transform: translateY(-4px) scale(0.99); }
            to { opacity: 1; transform: translateY(0) scale(1); }
          }
          .la-panel.popover {
            position: absolute; right: 0; top: 50px;
            width: min(390px, calc(100vw - 24px));
            max-height: min(540px, 78vh);
            z-index: 9999;
          }
          .la-panel.page {
            width: 100%; max-width: 700px; margin: 0 auto;
            box-shadow: 0 10px 34px rgba(0,0,0,${dark ? '0.35' : '0.06'});
          }
          .la-header {
            display: flex; align-items: center; justify-content: space-between; gap: 10px;
            padding: 14px 16px; border-bottom: 1px solid var(--border); flex-shrink: 0;
          }
          .la-header-title {
            font-size: 14.5px; font-weight: 800; letter-spacing: -0.01em;
            display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--fg);
          }
          .la-count {
            background: var(--accent); color: #fff; font-size: 10.5px; font-weight: 700;
            padding: 2px 8px; border-radius: 999px; flex-shrink: 0;
          }
          .la-header-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
          .la-mark-all, .la-archive-all {
            background: var(--surface); border: 1px solid var(--border); color: var(--fg);
            border-radius: 999px; padding: 4px 10px; font-size: 11px; font-weight: 600;
            cursor: pointer; white-space: nowrap; transition: background 0.15s;
          }
          .la-mark-all:hover, .la-archive-all:hover { background: var(--surface-hover); }
          .la-sr-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; }
          .la-tabs {
            display: flex; align-items: center; gap: 6px; padding: 10px 16px;
            border-bottom: 1px solid var(--border); flex-shrink: 0;
            overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
          }
          .la-tabs::-webkit-scrollbar { display: none; }
          .la-tab {
            border: 1px solid var(--border); background: transparent; color: var(--muted);
            opacity: var(--muted-op); border-radius: 999px; padding: 5px 13px;
            font-size: 11.5px; font-weight: 600; cursor: pointer; white-space: nowrap;
            transition: all 0.15s ease;
          }
          .la-tab:hover { background: var(--surface); opacity: 1; }
          .la-tab.active {
            background: var(--accent); color: #fff; border-color: transparent; opacity: 1;
            box-shadow: 0 3px 10px rgba(0,0,0,0.14);
          }
          .la-list {
            overflow-y: auto; flex: 1 1 auto; min-height: 120px;
            max-height: ${isPage ? 'none' : 'min(390px, 56vh)'};
            -webkit-overflow-scrolling: touch;
          }
          .la-card {
            position: relative; padding: 13px 16px; border-bottom: 1px solid var(--border);
            cursor: pointer; transition: background 0.14s ease;
          }
          .la-card:last-child { border-bottom: 0; }
          .la-card:hover { background: var(--surface-hover); }
          .la-card.unread { background: ${dark ? 'rgba(255,255,255,0.045)' : 'rgba(9,9,11,0.024)'}; }
          .la-card.pinned { border-left: 3px solid var(--accent); padding-left: 13px; }
          .la-card.kb-focus { outline: 2px solid var(--accent); outline-offset: -2px; background: var(--surface-hover); }
          .la-pin { font-size: 9.5px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: var(--surface); border: 1px solid var(--border); color: var(--fg); }
          .la-custom-box { max-width: 100%; max-height: 280px; overflow: hidden; overflow-wrap: anywhere; word-break: break-word; border-radius: 12px; }
          .la-custom-box img { max-width: 100%; height: auto; border-radius: 10px; }
          .la-custom-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; }
          .la-quick {
            position: absolute; top: 8px; right: 10px; display: flex; align-items: center; gap: 3px;
            opacity: 0; pointer-events: none; transition: opacity 0.14s ease;
            background: var(--bg); border: 1px solid var(--border); border-radius: 9px; padding: 2px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.08);
          }
          .la-card:hover .la-quick, .la-card.kb-focus .la-quick, .la-card:focus-within .la-quick { opacity: 1; pointer-events: auto; }
          .la-qbtn {
            border: 0; background: transparent; color: var(--fg); width: 22px; height: 22px;
            border-radius: 6px; font-size: 11px; line-height: 1; cursor: pointer;
            display: inline-flex; align-items: center; justify-content: center;
          }
          .la-qbtn:hover { background: var(--surface-hover); }
          .la-qbtn.danger:hover { background: rgba(220,38,38,0.12); color: #dc2626; }
          .la-snooze-wrap { position: relative; }
          .la-snooze-menu {
            position: absolute; right: 0; top: 26px; min-width: 108px; z-index: 20;
            background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 4px;
            box-shadow: 0 10px 26px rgba(0,0,0,0.18); display: flex; flex-direction: column; gap: 2px;
          }
          .la-snooze-opt {
            border: 0; background: transparent; color: var(--fg); text-align: left;
            padding: 6px 8px; border-radius: 7px; font-size: 11px; font-weight: 600; cursor: pointer;
          }
          .la-snooze-opt:hover { background: var(--surface-hover); }
          .la-empty-icon { font-size: 26px; margin-bottom: 6px; }
          .la-empty-title { font-size: 13px; font-weight: 700; color: var(--fg); }
          .la-empty-sub { font-size: 11.5px; color: var(--muted); opacity: var(--muted-op); margin-top: 2px; }
          @media (hover: none) {
            .la-quick { opacity: 0.92; pointer-events: auto; position: static; margin-top: 8px; width: fit-content; }
          }
          .la-row { display: flex; gap: 12px; align-items: flex-start; }
          .la-avatar, .la-avatar-fallback, .la-icon {
            width: 38px; height: 38px; border-radius: 999px; flex-shrink: 0; object-fit: cover;
            display: flex; align-items: center; justify-content: center;
            background: var(--surface); color: var(--fg); font-size: 14px; font-weight: 800;
            border: 1px solid var(--border);
          }
          .la-thumb { width: 44px; height: 44px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
          .la-banner { width: 100%; height: 150px; object-fit: cover; border-radius: 12px; margin-bottom: 10px; }
          .la-body { flex: 1; min-width: 0; word-break: break-word; }
          .la-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
          .la-title { font-size: 12.8px; font-weight: 700; color: var(--fg); line-height: 1.35; }
          .la-pill {
            font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 999px;
            background: var(--surface); color: var(--fg); border: 1px solid var(--border);
          }
          .la-text { font-size: 12px; color: var(--muted); opacity: var(--muted-op); margin-top: 2px; line-height: 1.48; }
          .la-text strong { color: var(--fg); opacity: 1; }
          .la-text a { color: var(--fg); opacity: 1; text-decoration: underline; }
          .la-meta { font-size: 10.5px; color: var(--muted); opacity: var(--muted-op); margin-top: 5px; }
          .la-dot {
            width: 8px; height: 8px; border-radius: 999px; background: var(--accent);
            margin-top: 7px; flex-shrink: 0;
          }
          .la-actions { display: flex; gap: 6px; margin-top: 9px; flex-wrap: wrap; }
          .la-act {
            border: 1px solid var(--border); background: var(--bg); color: var(--fg);
            border-radius: 9px; padding: 5px 11px; font-size: 11px; font-weight: 600;
            cursor: pointer; transition: background 0.14s, transform 0.12s;
          }
          .la-act:hover:not(:disabled) { background: var(--surface); transform: translateY(-0.5px); }
          .la-act.primary { background: var(--accent); color: #fff; border-color: transparent; }
          .la-act.danger { color: #dc2626; border-color: rgba(220,38,38,0.35); background: rgba(220,38,38,0.06); }
          .la-act.done { background: rgba(16,185,129,0.12); color: #059669; border-color: rgba(16,185,129,0.35); cursor: default; }
          .la-act.error { background: rgba(220,38,38,0.1); color: #dc2626; border-color: rgba(220,38,38,0.4); }
          .la-act:disabled { opacity: 0.78; cursor: wait; }
          .la-spin { display: inline-block; width: 10px; height: 10px; border: 1.5px solid currentColor; border-right-color: transparent; border-radius: 999px; margin-right: 5px; vertical-align: -1px; animation: laSpin 0.6s linear infinite; }
          @keyframes laSpin { to { transform: rotate(360deg); } }
          .la-avatar-stack { display: flex; align-items: center; flex-shrink: 0; padding-right: 4px; }
          .la-stack-av { width: 26px; height: 26px; border-radius: 999px; object-fit: cover; border: 2px solid var(--bg); margin-left: -9px; background: var(--surface); }
          .la-stack-av:first-child { margin-left: 0; }
          .la-stack-av.fallback { display: inline-flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 800; color: var(--fg); }
          .la-stack-more { margin-left: -7px; padding: 0 5px; height: 22px; border-radius: 999px; background: var(--accent); color: #fff; font-size: 9px; font-weight: 800; display: inline-flex; align-items: center; border: 2px solid var(--bg); }
          .la-group-toggle { border: 0; background: transparent; color: var(--fg); opacity: 0.78; font-size: 10px; font-weight: 700; cursor: pointer; margin-left: 6px; padding: 0; }
          .la-group-toggle:hover { opacity: 1; text-decoration: underline; }
          .la-group-list { margin-top: 6px; padding: 6px 8px; border-radius: 9px; background: var(--surface); border: 1px solid var(--border); font-size: 11px; color: var(--fg); display: flex; flex-direction: column; gap: 3px; }
          .la-group-row { line-height: 1.35; }
          .la-gear-btn, .la-pref-back { background: var(--surface); border: 1px solid var(--border); color: var(--fg); border-radius: 999px; padding: 4px 9px; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap; }
          .la-gear-btn:hover, .la-pref-back:hover { background: var(--surface-hover); }
          .la-prefs { padding: 12px 14px; overflow-y: auto; max-height: ${isPage ? 'none' : 'min(420px, 60vh)'}; display: flex; flex-direction: column; gap: 8px; }
          .la-pref-mute { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface); cursor: pointer; }
          .la-pref-card { padding: 10px 12px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg); }
          .la-pref-title { font-size: 12px; font-weight: 700; color: var(--fg); }
          .la-pref-sub { font-size: 10.5px; color: var(--muted); opacity: var(--muted-op); }
          .la-pref-chans { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
          .la-pref-pill { border: 1px solid var(--border); background: transparent; color: var(--muted); opacity: var(--muted-op); border-radius: 999px; padding: 4px 10px; font-size: 10.5px; font-weight: 700; cursor: pointer; }
          .la-pref-pill.on { background: var(--accent); color: #fff; border-color: transparent; opacity: 1; }
          .la-empty { padding: 40px 20px; text-align: center; font-size: 12.5px; color: var(--muted); opacity: var(--muted-op); }
          .la-load-more-wrap { padding: 10px 16px; text-align: center; border-top: 1px solid var(--border); }
          .la-load-more {
            width: 100%; border: 1px solid var(--border); background: var(--surface); color: var(--fg);
            border-radius: 10px; padding: 8px 14px; font-size: 11.5px; font-weight: 700; cursor: pointer;
            transition: background 0.15s ease, opacity 0.15s ease;
          }
          .la-load-more:hover:not(:disabled) { background: var(--surface-hover); }
          .la-load-more:disabled { opacity: 0.6; cursor: wait; }
          .la-sentinel { width: 100%; height: 1px; }
          .la-unconfigured { padding: 30px 20px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; }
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
          .la-unconfigured-hint { font-size: 10.5px; color: var(--muted); opacity: var(--muted-op); }
          .la-view-all {
            display: block; padding: 11px 14px; text-align: center; font-size: 12px; font-weight: 700;
            color: var(--fg); text-decoration: none; border-top: 1px solid var(--border);
            background: var(--surface); transition: background 0.15s; flex-shrink: 0;
          }
          .la-view-all:hover { background: var(--surface-hover); }
          .la-footer {
            padding: 9px 14px; text-align: center; font-size: 10.5px; flex-shrink: 0;
            color: var(--muted); opacity: var(--muted-op); border-top: 1px solid var(--border);
            background: var(--bg);
          }
          .la-footer a { color: var(--fg); opacity: 1; font-weight: 700; text-decoration: none; }
          .la-footer a:hover { text-decoration: underline; }
          @media (max-width: 640px) {
            .la-panel.popover {
              position: ${inPreview ? 'absolute' : 'fixed'};
              left: ${inPreview ? 'auto' : '12px'};
              right: ${inPreview ? '0' : '12px'};
              bottom: ${inPreview ? 'auto' : '12px'};
              top: ${inPreview ? '50px' : 'auto'};
              width: ${inPreview ? 'min(320px, 84vw)' : 'auto'};
              max-height: ${inPreview ? '460px' : '78vh'};
              border-radius: ${inPreview ? 'var(--radius)' : '20px'};
            }
            .la-backdrop.open {
              display: ${inPreview ? 'none' : 'block'};
              position: fixed; inset: 0; background: rgba(9,9,11,0.42);
              backdrop-filter: blur(2px); z-index: 9998;
            }
            .la-panel.page { border-radius: 16px; }
            .la-header { padding: 12px 14px; }
            .la-tabs { padding: 8px 14px; }
            .la-card { padding: 12px 14px; }
            .la-banner { height: 130px; }
            .la-list { max-height: ${isPage ? 'none' : '58vh'}; }
          }
        </style>
        ${isPage
          ? panelHtml
          : `<button type="button" class="la-bell" aria-label="Notifications" aria-expanded="${this._open ? 'true' : 'false'}">
               <slot name="icon">${bellIconHtml}</slot>
               ${this._unseen > 0 ? `<span class="la-badge">${this._unseen > 99 ? '99+' : this._unseen}</span>` : ''}
             </button>
             ${toastHtml}
             ${this._open ? `<div class="la-backdrop open"></div>${panelHtml}` : ''}`
        }`;

      const backdrop = this.shadowRoot.querySelector('.la-backdrop');
      if (backdrop) backdrop.addEventListener('click', (e) => {
        e.stopPropagation();
        this._open = false;
        this.render();
      });

      const nextList = this.shadowRoot.querySelector('.la-list');
      if (nextList && prevScroll > 0) nextList.scrollTop = prevScroll;

      const loadMoreBtn = this.shadowRoot.querySelector('.la-load-more');
      if (loadMoreBtn) loadMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.loadMore();
      });

      const sentinel = this.shadowRoot.querySelector('.la-sentinel');
      if (sentinel && this._hasMore && !this._loadingMore && (isPage || this._open) && typeof IntersectionObserver !== 'undefined') {
        this._io = new IntersectionObserver((entries) => {
          if (entries.some((ent) => ent.isIntersecting)) {
            this.loadMore();
          }
        }, { root: isPage ? null : nextList, rootMargin: '120px' });
        this._io.observe(sentinel);
      }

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

      const archAll = this.shadowRoot.querySelector('.la-archive-all');
      if (archAll) archAll.addEventListener('click', () => this.archiveItem('all'));

      const gearBtn = this.shadowRoot.querySelector('.la-gear-btn');
      if (gearBtn) gearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._showPrefs = true;
        this.render();
        if (!this._prefsLoaded) this.loadPreferences();
      });

      const prefBack = this.shadowRoot.querySelector('.la-pref-back');
      if (prefBack) prefBack.addEventListener('click', (e) => {
        e.stopPropagation();
        this._showPrefs = false;
        this.render();
      });

      const muteToggle = this.shadowRoot.querySelector('.la-mute-toggle');
      if (muteToggle) muteToggle.addEventListener('change', (e) => {
        const next = JSON.parse(JSON.stringify(this._prefs));
        next.muted_all = Boolean(e.target.checked);
        this.savePreferences(next);
      });

      this.shadowRoot.querySelectorAll('.la-pref-pill').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cat = btn.dataset.prefCat;
          const ch = btn.dataset.prefCh;
          const next = JSON.parse(JSON.stringify(this._prefs));
          if (next.categories && next.categories[cat]) {
            next.categories[cat][ch] = !next.categories[cat][ch];
            this.savePreferences(next);
          }
        });
      });

      this.shadowRoot.querySelectorAll('.la-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._tab = btn.dataset.tab;
          this._kbIndex = -1;
          this._snoozeMenuId = null;
          this.render();
          if (this._clientId) this.sync();
        });
      });

      this.shadowRoot.querySelectorAll('.la-qbtn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = btn.dataset.qact;
          const id = btn.dataset.id;
          if (act === 'read') this.markRead(id);
          else if (act === 'unread') this.markUnread(id);
          else if (act === 'archive') this.archiveItem(id);
          else if (act === 'delete') this.deleteItem(id);
          else if (act === 'snooze-toggle') {
            this._snoozeMenuId = String(this._snoozeMenuId) === String(id) ? null : id;
            this.render();
          }
        });
      });

      this.shadowRoot.querySelectorAll('.la-snooze-opt').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.dataset.snoozeId;
          const hours = Number(btn.dataset.hours || 1);
          this.snoozeItem(id, hours);
        });
      });

      this.shadowRoot.querySelectorAll('.la-group-toggle').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const gid = String(btn.dataset.groupId || '');
          if (this._expandedGroups.has(gid)) this._expandedGroups.delete(gid);
          else this._expandedGroups.add(gid);
          this.render();
        });
      });

      this.shadowRoot.querySelectorAll('.la-card').forEach((card) => {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.la-quick') || e.target.closest('.la-snooze-menu') || e.target.closest('.la-group-toggle')) return;
          const id = card.dataset.id;
          const item = this._items.find((it) => String(it.id) === String(id));
          const actBtn = e.target.closest('.la-act');
          if (actBtn && item) {
            e.stopPropagation();
            const ai = Number(actBtn.dataset.actIdx || 0);
            const actionObj = Array.isArray(item.actions) ? item.actions[ai] : null;
            if (actionObj) {
              this._runCardAction(item, actionObj, ai);
              return;
            }
          }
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
