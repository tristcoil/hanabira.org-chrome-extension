/* ────────────────────────────────────────────────────────
   Hanabira – Content Script Utilities
   Shared constants, site detection, API helpers, and
   UI notification functions used across all content modules.
   ──────────────────────────────────────────────────────── */

const ENV_URLS = {
  dev:  'https://localhost',
  prod: 'https://hanabira.org',
};

// Default to dev; updated asynchronously from storage on load
let HANABIRA_URL = 'https://localhost';

// Load saved environment on init
chrome.storage.local.get('hanabiraEnv', (result) => {
  const env = result.hanabiraEnv || 'dev';
  HANABIRA_URL = ENV_URLS[env] || ENV_URLS.dev;
  console.log(`[Hanabira content] Environment: ${env} → ${HANABIRA_URL}`);
});

// Update dynamically when env changes (from popup toggle)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.hanabiraEnv) {
    const env = changes.hanabiraEnv.newValue || 'dev';
    HANABIRA_URL = ENV_URLS[env] || ENV_URLS.dev;
    console.log(`[Hanabira content] Environment changed → ${env} (${HANABIRA_URL})`);
  }
});

// ── Site Detection ────────────────────────────────────────

const SITE = (() => {
  const host = location.hostname;
  if (host.includes('youtube.com')) return 'youtube';
  if (host.includes('netflix.com')) return 'netflix';
  return 'unknown';
})();

// Site-specific CSS selectors and configuration
const SITE_CONFIG = {
  youtube: {
    videoSelector: 'video.html5-main-video, #movie_player video',
    playerSelector: '#movie_player',
    captionSelector: '.ytp-caption-window-container',
  },
  netflix: {
    videoSelector: '.watch-video video, .NFPlayer video, video',
    playerSelector: '.NFPlayer, .watch-video--player-view, .watch-video',
    captionSelector: '.player-timedtext',
  },
};

const siteConfig = SITE_CONFIG[SITE] || SITE_CONFIG.youtube;

// ── Primary Language ──────────────────────────────────────
// Set when overlay is enabled from primaryTrack.languageCode.
// 'ja' = Japanese, 'ko' = Korean.  Defaults to 'ja'.
let primaryLanguage = 'ja';

// ── Tokenization Cache ────────────────────────────────────
// Key: subtitle text, Value: array of {original, dictionary, furigana}
const tokenCache = new Map();

// ── API Fetch (via background service worker) ─────────────

/**
 * Proxy fetch through the background service worker.
 * Content scripts in MV3 cannot make cross-origin requests directly.
 */
function apiFetch(url, options = {}) {
  return new Promise((resolve, reject) => {
    // Detect stale content script (extension was reloaded but page wasn't)
    if (!chrome.runtime?.id) {
      showToast('Extension was updated — please reload this page.', 'error');
      return reject(new Error('Extension context invalidated. Reload the page.'));
    }

    console.log(`[Hanabira apiFetch] Sending API_FETCH: ${options.method || 'GET'} ${url}`);

    chrome.runtime.sendMessage(
      { type: 'API_FETCH', url, options },
      (response) => {
        if (chrome.runtime.lastError) {
          const msg = chrome.runtime.lastError.message || '';
          console.error(`[Hanabira apiFetch] runtime.lastError: ${msg}`);
          if (msg.includes('invalidated') || msg.includes('Extension context')) {
            showToast('Extension was updated — please reload this page.', 'error');
          }
          return reject(new Error(msg));
        }
        if (!response) {
          console.error('[Hanabira apiFetch] No response from background');
          return reject(new Error('No response from background'));
        }
        if (!response.ok) {
          const errPreview = typeof response.error === 'string' ? response.error.substring(0, 150) : response.error;
          console.warn(`[Hanabira apiFetch] Error: status=${response.status}, error=${errPreview}`);
          const err = new Error(response.error || `HTTP ${response.status}`);
          err.status = response.status;
          return reject(err);
        }
        console.log(`[Hanabira apiFetch] Success: status=${response.status}, bodyType=${typeof response.body}`);
        resolve(response.body);
      }
    );
  });
}

// ── HTML Utility Functions ────────────────────────────────

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/** Escape a string for safe use in HTML attributes */
function escapeAttr(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function decodeHtmlEntities(str) {
  return (str || '').trim()
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');
}

// ── Toast Notifications ──────────────────────────────────

/** Show a "Saved to Hanabira" toast for the VIDEO_SAVED message */
function showSavedToast(title) {
  const existing = document.getElementById('hanabira-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id = 'hanabira-toast';
  toast.innerHTML = `
    <div class="hanabira-toast-inner">
      <svg width="20" height="20" fill="none" stroke="#059669" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 3 4-6m5 3a9 9 0 11-18 0 9 9 0 0118 0z"/>
      </svg>
      <div>
        <strong>Saved to Hanabira</strong>
        <span>${escapeHtml(title?.substring(0, 50) || 'Video')}</span>
      </div>
    </div>
  `;
  document.body.appendChild(toast);

  requestAnimationFrame(() => { toast.classList.add('show'); });

  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

/** Generic in-page toast notification */
function showToast(message, type = 'success') {
  let toast = document.getElementById('hanabira-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'hanabira-toast';
    document.body.appendChild(toast);
  }

  const color = type === 'success' ? '#a3be8c' : type === 'error' ? '#bf616a' : '#88c0d0';
  const icon = type === 'success'
    ? '<svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>'
    : '<svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>';

  toast.innerHTML = `<div class="hanabira-toast-inner">
    <span style="color:${color}">${icon}</span>
    <span style="color:#f1f5f9">${escapeHtml(message)}</span>
  </div>`;

  toast.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('show'), 3000);
}