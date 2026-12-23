# @layoutaura/inbox (`<la-inbox>`)

Zero-dependency Web Component for the [LayoutAura](https://layoutaura.com) real-time **Inbox UI** (SSE-only signal relay, zero message storage — your own database is the source of truth).

## Fast jsDelivr CDN
```html
<script src="https://cdn.jsdelivr.net/gh/layoutaura/inbox@v1.0.0/la-inbox.js" defer></script>
```

## Quick Usage
```html
<la-inbox
  mode="popover"
  client-id="YOUR_CLIENT_ID"
  user-id="user_123"
  platform="web"
  theme="light"
  accent="linear-gradient(135deg,#6366f1,#ec4899)"
  show-branding="true"
  allow-html="false"
  feed-url="https://yourapp.com/api/notifications"
  mark-read-url="https://yourapp.com/api/notifications/read">
</la-inbox>
```

## Documentation
Full docs, JSON formats, backend examples, and customization guide: https://layoutaura.com/docs/inbox

## License
MIT
