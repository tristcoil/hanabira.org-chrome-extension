/* ────────────────────────────────────────────────────────
   Hanabira – Background Service Worker
   Proxies API requests from content scripts, which cannot
   make cross-origin fetches in Manifest V3.

   In DEV mode:  Bypasses nginx and calls backend services
                  directly on their native ports to avoid
                  self-signed SSL issues.
   In PROD mode: Routes requests through a content script
                  on a hanabira.org tab to bypass Cloudflare.
   ──────────────────────────────────────────────────────── */

const DEBUG = true; // flip to false to silence verbose logs
function dbg(...args) { if (DEBUG) console.log('[Hanabira bg]', ...args); }
function dbgWarn(...args) { console.warn('[Hanabira bg]', ...args); }

const ENV_ORIGINS = {
  dev:  'https://localhost',
  prod: 'https://hanabira.org',
};

/** Current environment — 'dev' or 'prod'. Updated from storage on init. */
let currentEnv = 'dev';
let HANABIRA_ORIGIN = ENV_ORIGINS.dev;

// Load saved environment on startup
chrome.storage.local.get('hanabiraEnv', (result) => {
  currentEnv = result.hanabiraEnv || 'dev';
  HANABIRA_ORIGIN = ENV_ORIGINS[currentEnv] || ENV_ORIGINS.dev;
  dbg(`Environment loaded: ${currentEnv} → ${HANABIRA_ORIGIN}`);
});

// Listen for environment changes (from popup toggle)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.hanabiraEnv) {
    currentEnv = changes.hanabiraEnv.newValue || 'dev';
    HANABIRA_ORIGIN = ENV_ORIGINS[currentEnv] || ENV_ORIGINS.dev;
    dbg(`Environment changed → ${currentEnv} (${HANABIRA_ORIGIN})`);
  }
});

/** Map API path prefixes to their native backend ports (DEV only). */
const PORT_MAP = [
  { prefix: '/d-api/', origin: 'http://localhost:5200' },
  { prefix: '/e-api/', origin: 'http://localhost:8000' },
  { prefix: '/f-api/', origin: 'http://localhost:5100' },
  { prefix: '/i-api/', origin: 'http://localhost:5900' },
  { prefix: '/k-api/', origin: 'http://localhost:5600' },
  { prefix: '/llm-api/', origin: 'http://localhost:5400' },
];

/**
 * Rewrite a HANABIRA_ORIGIN URL to the native backend port.
 * Only applies in DEV mode — in PROD, nginx handles routing.
 */
function rewriteUrl(url) {
  // In prod mode, no rewriting needed — nginx routes by path prefix
  if (currentEnv === 'prod') return url;

  if (!url.startsWith(HANABIRA_ORIGIN)) return url;
  const path = url.slice(HANABIRA_ORIGIN.length); // e.g. "/d-api/v1/parse-simple"
  for (const { prefix, origin } of PORT_MAP) {
    if (path.startsWith(prefix)) return origin + path;
  }
  return url; // no match — keep original
}

/* ── Prod API relay via content script ──────────────────────
   In production, Cloudflare blocks fetch() from the service
   worker because:
     1) Chrome's fetch() silently strips the Cookie header
        (it's a "forbidden" header per Fetch spec).
     2) The TLS fingerprint of a service worker differs from
        a real browser tab.

   Instead we relay API requests through auth-content.js
   running on a hanabira.org tab. The content script makes
   same-origin fetches with full cookies and the browser's
   real TLS fingerprint — Cloudflare sees a normal request.
   ──────────────────────────────────────────────────────── */

let _relayTabId = null;
let _relayTabPromise = null; // Mutex: prevents concurrent tab creation

// ── Relay tab lifecycle management ───────────────────────

/** When the relay tab is closed, clear the cache so the next request creates a new one. */
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === _relayTabId) {
    dbg(`Relay tab ${tabId} was closed — will create a new one on next API call`);
    _relayTabId = null;
  }
});

/** If the relay tab navigates away from hanabira.org, invalidate it. */
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === _relayTabId && changeInfo.url && !changeInfo.url.startsWith('https://hanabira.org')) {
    dbg(`Relay tab ${tabId} navigated away to ${changeInfo.url} — invalidating`);
    _relayTabId = null;
  }
});

/**
 * Protect a tab from being discarded by Chrome's memory management.
 */
async function protectRelayTab(tabId) {
  try {
    await chrome.tabs.update(tabId, { autoDiscardable: false });
    dbg(`Tab ${tabId}: set autoDiscardable=false (won't be discarded by Chrome)`);
  } catch (e) {
    dbg(`Tab ${tabId}: could not set autoDiscardable:`, e.message);
  }
}

/**
 * Find an existing hanabira.org tab, or create one.
 * Uses a promise-based mutex so concurrent callers share
 * the same resolution — at most ONE tab is ever created.
 */
async function getRelayTab() {
  // Fast path: cached tab is still valid
  if (_relayTabId != null) {
    try {
      const tab = await chrome.tabs.get(_relayTabId);
      if (tab?.url?.startsWith('https://hanabira.org')) {
        return _relayTabId;
      }
    } catch { /* tab gone */ }
    _relayTabId = null;
  }

  // If another call is already resolving, piggy-back on its result
  if (_relayTabPromise) {
    dbg('getRelayTab() — waiting on existing promise');
    return _relayTabPromise;
  }

  // We are the first caller — acquire the mutex
  _relayTabPromise = _getRelayTabImpl();
  try {
    const tabId = await _relayTabPromise;
    return tabId;
  } finally {
    _relayTabPromise = null;
  }
}

/** Internal implementation — called at most once at a time thanks to the mutex. */
async function _getRelayTabImpl() {
  dbg('_getRelayTabImpl() called. Cached tabId:', _relayTabId);
  // Check cached tab first
  if (_relayTabId != null) {
    try {
      const tab = await chrome.tabs.get(_relayTabId);
      dbg('Cached tab check:', { id: tab.id, url: tab.url?.substring(0, 60), status: tab.status });
      if (tab && tab.url && tab.url.startsWith('https://hanabira.org')) {
        // Verify content script is reachable on this tab
        try {
          const ping = await chrome.tabs.sendMessage(tab.id, { type: 'RELAY_PING' });
          if (ping?.ready) {
            dbg('Cached tab is alive and content script responds');
            await protectRelayTab(_relayTabId);
            return _relayTabId;
          }
          dbg('Cached tab exists but content script did not respond, will re-inject');
        } catch (pingErr) {
          dbg('Cached tab ping failed:', pingErr.message, '— will look for another tab');
        }
      }
    } catch (e) { dbg('Cached tab gone:', e.message); }
    _relayTabId = null;
  }

  // Look for any existing hanabira.org tab
  const tabs = await chrome.tabs.query({ url: 'https://hanabira.org/*' });
  dbg(`Found ${tabs.length} hanabira.org tab(s):`, tabs.map(t => ({ id: t.id, url: t.url?.substring(0, 60), status: t.status })));
  for (const candidate of tabs) {
    try {
      const ping = await chrome.tabs.sendMessage(candidate.id, { type: 'RELAY_PING' });
      if (ping?.ready) {
        dbg('Using existing tab', candidate.id, 'with live content script');
        _relayTabId = candidate.id;
        await protectRelayTab(_relayTabId);
        return _relayTabId;
      }
    } catch (e) {
      dbg('Tab', candidate.id, 'ping failed:', e.message);
    }
  }

  // If tabs exist but content script isn't responding, try injecting it
  if (tabs.length > 0) {
    const targetTab = tabs[0];
    dbg('Attempting to inject auth-content.js into tab', targetTab.id);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: targetTab.id },
        files: ['auth-content.js'],
      });
      await waitForContentScript(targetTab.id, 5000);
      _relayTabId = targetTab.id;
      await protectRelayTab(_relayTabId);
      dbg('Successfully injected and pinged content script on tab', targetTab.id);
      return _relayTabId;
    } catch (injectErr) {
      dbg('Injection failed on tab', targetTab.id, ':', injectErr.message);
    }
  }

  // No usable tab — create a background tab, but re-check first to be safe
  // (another call may have created one while we were trying injections)
  const recheck = await chrome.tabs.query({ url: 'https://hanabira.org/*' });
  if (recheck.length > 0) {
    // A tab appeared (possibly from the login flow or another concurrent caller)
    // Try using it instead of creating yet another one
    const candidate = recheck[0];
    dbg('Re-check found existing tab', candidate.id, '— using it instead of creating a new one');
    _relayTabId = candidate.id;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: candidate.id },
        files: ['auth-content.js'],
      });
    } catch { /* may already have the script */ }
    try {
      await waitForContentScript(candidate.id, 5000);
      await protectRelayTab(_relayTabId);
      return _relayTabId;
    } catch {
      dbg('Re-checked tab', candidate.id, 'still not responding, will create one');
    }
  }

  dbg('No hanabira.org tab found, creating one for API relay');
  const tab = await chrome.tabs.create({
    url: 'https://hanabira.org/',
    active: false,
  });
  _relayTabId = tab.id;
  await protectRelayTab(_relayTabId);
  dbg('Created tab', tab.id, '— waiting for content script...');
  await waitForContentScript(_relayTabId);
  dbg('Content script ready on new tab', _relayTabId);
  return _relayTabId;
}

/** Wait until auth-content.js on the tab responds to a ping. */
async function waitForContentScript(tabId, maxWait = 15000) {
  dbg(`waitForContentScript(tab=${tabId}, maxWait=${maxWait})`);
  const start = Date.now();
  let attempts = 0;
  while (Date.now() - start < maxWait) {
    attempts++;
    try {
      const resp = await chrome.tabs.sendMessage(tabId, { type: 'RELAY_PING' });
      if (resp?.ready) {
        dbg(`Content script ready after ${attempts} attempt(s), ${Date.now() - start}ms`);
        return;
      }
      dbg(`Ping attempt ${attempts}: got response but not ready:`, resp);
    } catch (e) {
      if (attempts <= 3 || attempts % 10 === 0) {
        dbg(`Ping attempt ${attempts}: ${e.message}`);
      }
    }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('Content script on hanabira.org tab not ready after ' + maxWait + 'ms (' + attempts + ' attempts)');
}

/**
 * Relay a fetch request through the hanabira.org content script.
 * Returns { ok, status, body, error? } — body is always a string.
 */
async function relayFetch(url, options = {}) {
  dbg(`relayFetch() START → ${options.method || 'GET'} ${url}`);
  const tabId = await getRelayTab();
  dbg(`relayFetch() using tab ${tabId}`);

  const fetchOptions = {
    method: options.method || 'GET',
    headers: { ...(options.headers || {}) },
  };
  if (options.body) fetchOptions.body = options.body;
  // Remove Cookie — the content script's browser context adds cookies automatically
  delete fetchOptions.headers['Cookie'];

  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, {
      type: 'API_RELAY',
      url,
      fetchOptions,
    }, (response) => {
      if (chrome.runtime.lastError) {
        dbgWarn(`relayFetch() sendMessage error: ${chrome.runtime.lastError.message}`);
        // Only invalidate if the tab is truly gone (not just a transient error)
        chrome.tabs.get(tabId).catch(() => {
          dbg(`relayFetch() tab ${tabId} no longer exists — invalidating cache`);
          if (_relayTabId === tabId) _relayTabId = null;
        });
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      dbg(`relayFetch() response: ok=${response?.ok}, status=${response?.status}, bodyLen=${response?.body?.length || 0}`);
      if (response?.body && !response.ok) {
        dbg('relayFetch() error body preview:', String(response.body).substring(0, 200));
      }
      resolve(response);
    });
  });
}

/** Attempt a fetch, returning a structured result object. */
async function doFetch(url, options) {
  dbg(`doFetch() env=${currentEnv}, url=${url}`);
  // In prod mode, relay through hanabira.org content script to bypass Cloudflare
  if (currentEnv === 'prod') {
    dbg('doFetch() → using relay path (prod mode)');
    try {
      const result = await relayFetch(url, options);
      if (!result || !result.ok) {
        const errorMsg = result?.error || result?.body || 'Relay request failed';
        dbgWarn(`doFetch() relay HTTP ${result?.status} from ${url}: ${typeof errorMsg === 'string' ? errorMsg.substring(0, 200) : errorMsg}`);
        return { ok: false, status: result?.status || 0, body: null, error: errorMsg };
      }
      // Parse JSON if possible
      let body;
      try { body = JSON.parse(result.body); } catch { body = result.body; }
      dbg(`doFetch() relay success: status=${result.status}, bodyType=${typeof body}`);
      return { ok: true, status: result.status, body };
    } catch (relayErr) {
      dbgWarn(`doFetch() relay threw: ${relayErr.message} — falling through to direct fetch`);
      // Fall through to direct fetch as last resort
    }
  }

  const resp = await fetch(url, options);
  const ct = resp.headers.get('content-type') || '';
  const body = ct.includes('application/json')
    ? await resp.json()
    : await resp.text();
  if (!resp.ok) {
    const errorMsg = typeof body === 'object' ? (body?.error || JSON.stringify(body)) : String(body);
    dbgWarn(`doFetch() direct HTTP ${resp.status} from ${url}: ${typeof errorMsg === 'string' ? errorMsg.substring(0, 200) : errorMsg}`);
    return { ok: false, status: resp.status, body: null, error: errorMsg };
  }
  dbg(`doFetch() direct success: status=${resp.status}`);
  return { ok: true, status: resp.status, body };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  // Handle API_FETCH — used by tokenizer, vocabulary lookup, etc.
  if (msg.type === 'API_FETCH') {
    const { url, options } = msg;
    const directUrl = rewriteUrl(url);
    dbg(`API_FETCH: env=${currentEnv}, original=${url}, resolved=${directUrl}`);

    doFetch(directUrl, options)
      .then((result) => sendResponse(result))
      .catch((err) => {
        dbgWarn(`API_FETCH failed: ${directUrl} → ${err.message}`);
        sendResponse({ ok: false, status: 0, body: null, error: err.message });
      });

    return true; // async response
  }

  // Handle FETCH — used by furigana overlay
  if (msg.type === 'FETCH') {
    const path = msg.url || '';
    const fullUrl = path.startsWith('http') ? path : HANABIRA_ORIGIN + path;
    const directUrl = rewriteUrl(fullUrl);
    dbg(`FETCH: env=${currentEnv}, path=${path}, resolved=${directUrl}`);
    const options = {
      method: msg.method || 'GET',
      headers: msg.headers || {},
    };
    if (msg.body) options.body = msg.body;

    // In prod mode, relay through hanabira.org content script
    if (currentEnv === 'prod') {
      relayFetch(directUrl, options)
        .then((result) => {
          dbg(`FETCH relay result: ok=${result?.ok}, status=${result?.status}`);
          sendResponse(result);
        })
        .catch((relayErr) => {
          dbgWarn(`FETCH relay failed: ${relayErr.message} — trying direct fetch`);
          fetch(directUrl, options)
            .then(async (resp) => {
              const text = await resp.text();
              dbg(`FETCH direct fallback: status=${resp.status}`);
              sendResponse({ ok: resp.ok, status: resp.status, body: text });
            })
            .catch((err) => {
              dbgWarn(`FETCH direct fallback also failed: ${err.message}`);
              sendResponse({ ok: false, status: 0, body: null, error: err.message });
            });
        });
      return true;
    }

    fetch(directUrl, options)
      .then(async (resp) => {
        const text = await resp.text();
        sendResponse({ ok: resp.ok, status: resp.status, body: text });
      })
      .catch((err) => {
        dbgWarn(`FETCH failed: ${directUrl} → ${err.message}`);
        sendResponse({ ok: false, status: 0, body: null, error: err.message });
      });

    return true; // async response
  }

  // Handle GET_ENV — content scripts can query current environment
  if (msg.type === 'GET_ENV') {
    sendResponse({ env: currentEnv, origin: HANABIRA_ORIGIN });
    return false;
  }

  return false;
});
