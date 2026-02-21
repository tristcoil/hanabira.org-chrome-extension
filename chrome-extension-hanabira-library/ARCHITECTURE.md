# Chrome Extension Architecture Notes

## MV3 Service Worker & Self-Signed SSL Certificates

### The Problem

Chrome Manifest V3 extensions use a **background service worker** (not a background page) to handle privileged operations like cross-origin API calls.

Service workers enforce **strict SSL certificate validation** with **no override mechanism**:

- In a regular browser tab, when you visit `https://localhost` with a self-signed cert, Chrome shows a warning and you can click "Proceed anyway" — the exception is remembered for that session.
- **Service workers do not inherit this exception.** They run in a separate context and will always reject self-signed certificates with a `TypeError: Failed to fetch` error.
- There is no `rejectUnauthorized: false` equivalent, no flag, and no way to bypass this in a service worker.

### Why Content Scripts Can't Fetch Cross-Origin Either

In MV3, content scripts run in the **web page's origin** (e.g. `youtube.com`). Even though `host_permissions` in `manifest.json` lists `https://localhost/*`, that permission only applies to the **service worker context**, not to content scripts.

So content scripts cannot `fetch("https://localhost/...")` — it's a cross-origin request that gets blocked by CORS / the browser's security model.

### Our Solution: Background Proxy + Direct Backend Ports

We solve both problems with a two-layer approach:

1. **Content script → Service worker proxy**: Content scripts send an `API_FETCH` message via `chrome.runtime.sendMessage()`. The service worker receives it and performs the actual `fetch()`, since it has `host_permissions`.

2. **URL rewriting to bypass SSL**: The service worker rewrites `https://localhost/d-api/...` to `http://localhost:5200/d-api/...` (the backend's native HTTP port), completely avoiding the SSL handshake.

```
Content Script (youtube.com)
    │
    │  chrome.runtime.sendMessage({ type: 'API_FETCH', url, options })
    ▼
Background Service Worker
    │
    │  Rewrites: https://localhost/d-api/... → http://localhost:5200/d-api/...
    │  Performs: fetch(rewrittenUrl, options)
    ▼
Backend Service (no SSL, native port)
```

### Port Mapping

| API Prefix | Native Port | Service             |
|------------|-------------|---------------------|
| `/d-api/`  | 5200        | Dictionary (MeCab, JMDict) |
| `/e-api/`  | 8000        | Express (JLPT lookup)      |
| `/f-api/`  | 5100        | Flask (user data, JWT)     |
| `/i-api/`  | 5900        | Ichiran              |
| `/k-api/`  | 5600        | Korean parser        |

These are defined in `background.js` as `PORT_MAP` and in the nginx config at `configs/hanabira.org`.

### Manifest Requirements

All native backend origins must be listed in `host_permissions`:

```json
"host_permissions": [
  "https://www.youtube.com/*",
  "https://localhost/*",
  "http://localhost:5200/*",
  "http://localhost:8000/*",
  "http://localhost:5100/*",
  "http://localhost:5900/*",
  "http://localhost:5600/*"
]
```

### Production Considerations

On production (`hanabira.org`), the server has a real SSL certificate (Let's Encrypt), so the service worker can fetch `https://hanabira.org/...` directly without any issues. The URL rewriting only activates for `https://localhost` origins, so it's a dev-only workaround.

### Key Files

- `background.js` — Service worker with URL rewriting and fetch proxy
- `content.js` — `apiFetch()` helper that routes requests through the service worker
- `manifest.json` — `host_permissions` and service worker registration

### References

- [Chrome MV3 migration guide](https://developer.chrome.com/docs/extensions/develop/migrate/to-service-workers)
- [Content script cross-origin limitations](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts#capabilities)
- Service worker SSL behavior is undocumented but confirmed through testing — self-signed certs always fail with `TypeError: Failed to fetch`
