/* ────────────────────────────────────────────────────────
   Hanabira Extension – Auth Content Script
   
   Injected on hanabira.org pages. Two responsibilities:
   
   1) Token relay — listens on /extension-connect for a
      postMessage with the JWT token and stores it.
   
   2) API relay — the background service worker routes prod
      API requests through this content script so they appear
      as regular same-origin browser requests (includes
      cookies, proper TLS fingerprint → passes Cloudflare).
   ──────────────────────────────────────────────────────── */

/* ── 1. Token relay (extension-connect page) ──────────── */

window.addEventListener('message', (event) => {
  // Accept messages from both dev (localhost) and prod (hanabira.org) origins
  if (event.origin !== 'https://localhost' && event.origin !== 'https://hanabira.org') return;

  const data = event.data;
  if (data?.type !== 'HANABIRA_EXTENSION_TOKEN') return;

  const { idToken, userName, userEmail } = data;
  if (!idToken) return;

  chrome.storage.local.set({
    hanabiraToken: idToken,
    hanabiraUser: {
      name: userName || 'User',
      email: userEmail || '',
    },
  }, () => {
    // Confirm receipt back to the page
    window.postMessage({ type: 'HANABIRA_EXTENSION_TOKEN_ACK' }, '*');
  });
});

/* ── 2. API relay for prod Cloudflare bypass ──────────── */

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  // Ping — background checks if the content script is ready
  if (msg.type === 'RELAY_PING') {
    console.log('[Hanabira relay] RELAY_PING received — responding ready');
    sendResponse({ ready: true });
    return false;
  }

  // API relay — make a same-origin fetch on behalf of the service worker.
  // Because this runs inside a hanabira.org page, the browser automatically
  // attaches all cookies (incl. cf_clearance) and uses the real TLS stack.
  if (msg.type === 'API_RELAY') {
    const { url, fetchOptions } = msg;
    console.log(`[Hanabira relay] API_RELAY: ${fetchOptions?.method || 'GET'} ${url}`);
    console.log('[Hanabira relay] fetchOptions:', JSON.stringify({
      method: fetchOptions?.method,
      headers: fetchOptions?.headers ? Object.keys(fetchOptions.headers) : [],
      bodyLen: fetchOptions?.body?.length || 0,
    }));
    console.log('[Hanabira relay] Current page URL:', window.location.href);
    console.log('[Hanabira relay] document.cookie preview:', document.cookie.substring(0, 100) || '(empty)');

    fetch(url, { ...fetchOptions, credentials: 'include' })
      .then(async (resp) => {
        const text = await resp.text();
        console.log(`[Hanabira relay] Response: status=${resp.status}, ok=${resp.ok}, bodyLen=${text.length}`);
        if (!resp.ok) {
          console.warn('[Hanabira relay] Error body preview:', text.substring(0, 200));
        }
        sendResponse({ ok: resp.ok, status: resp.status, body: text });
      })
      .catch((err) => {
        console.error('[Hanabira relay] Fetch error:', err.message);
        sendResponse({ ok: false, status: 0, body: null, error: err.message });
      });

    return true; // keep channel open for async sendResponse
  }

  return false;
});
