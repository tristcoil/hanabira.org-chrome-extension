/* ────────────────────────────────────────────────────────
   Hanabira – Save to My Library  ·  Popup Logic
   ────────────────────────────────────────────────────────
   Sections:
     1. DOM refs & state
     2. Init & storage helpers
     3. Login via hanabira.org
     4. Site detection & video info
     5. Event listeners & save flow
     6. Subtitle panel (collapsible list)
     7. Overlay controls (enable/disable, styles)
     8. Sentence Mining & Furigana toggles
     9. Overlay style controls (font, outline, etc.)
   ──────────────────────────────────────────────────────── */

const HANABIRA_URL_MAP = {
  dev:  'https://localhost',
  prod: 'https://hanabira.org',
};

let HANABIRA_URL = 'https://localhost';  // updated from storage on init

// ── DOM refs ──────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const authSection   = $('authSection');
const mainSection   = $('mainSection');
const loginBtn      = $('loginBtn');
const loginStatus   = $('loginStatus');
const videoThumb    = $('videoThumb');
const videoTitle    = $('videoTitle');
const videoChannel  = $('videoChannel');
const saveBtn       = $('saveBtn');
const saveBtnText   = $('saveBtnText');
const saveBtnSpinner= $('saveBtnSpinner');
const statusMsg     = $('statusMsg');
const logoutBtn     = $('logoutBtn');
const langGroup     = $('langGroup');
const categoryTags  = $('categoryTags');
const userAvatar    = $('userAvatar');
const userName      = $('userName');

// Subtitle DOM refs
const subtitlesToggle     = $('subtitlesToggle');
const subtitlesChevron    = $('subtitlesChevron');
const subtitleCount       = $('subtitleCount');
const subtitlesList       = $('subtitlesList');
const subtitlesLoading    = $('subtitlesLoading');
const subtitlesEmpty      = $('subtitlesEmpty');
const subtitleTracks      = $('subtitleTracks');
const subtitleViewer      = $('subtitleViewer');
const subtitleBack        = $('subtitleBack');
const subtitleViewerTitle = $('subtitleViewerTitle');
const subtitleViewerLoading = $('subtitleViewerLoading');
const subtitleContent     = $('subtitleContent');

// Overlay DOM refs
const overlayControls   = $('overlayControls');
const overlayPrimary    = $('overlayPrimary');
const overlaySecondary  = $('overlaySecondary');
const overlayEnableBtn  = $('overlayEnableBtn');
const overlayBtnText    = $('overlayBtnText');
const overlayBtnSpinner = $('overlayBtnSpinner');
const overlayBtnIcon    = $('overlayBtnIcon');
const overlayStatus     = $('overlayStatus');

// Save section DOM refs
const saveToggle     = $('saveToggle');
const saveChevron    = $('saveChevron');
const saveControls   = $('saveControls');

// Appearance panel DOM refs
const appearanceToggle  = $('appearanceToggle');
const appearanceChevron = $('appearanceChevron');
const appearancePanel   = $('appearancePanel');

// Mining DOM refs
const miningToggleBtn = $('miningToggleBtn');
const furiganaToggleBtn = $('furiganaToggleBtn');

// Style control DOM refs
const primarySizeDec      = $('primarySizeDec');
const primarySizeInc      = $('primarySizeInc');
const primarySizeValue    = $('primarySizeValue');
const secondarySizeDec    = $('secondarySizeDec');
const secondarySizeInc    = $('secondarySizeInc');
const secondarySizeValue  = $('secondarySizeValue');
const vOffsetDec          = $('vOffsetDec');
const vOffsetInc          = $('vOffsetInc');
const vOffsetValue        = $('vOffsetValue');
const secVOffsetDec       = $('secVOffsetDec');
const secVOffsetInc       = $('secVOffsetInc');
const secVOffsetValue     = $('secVOffsetValue');
const primaryColorGroup   = $('primaryColorGroup');
const secondaryColorGroup = $('secondaryColorGroup');
const bgOpacitySlider     = $('bgOpacity');
const bgOpacityValue      = $('bgOpacityValue');
const outlineGroup        = $('outlineGroup');

// ── State ─────────────────────────────────────────────────
let selectedLang = 'ja';

/** Returns a Netflix-branded SVG data-URL placeholder (or '' for non-Netflix). */
function netflixPlaceholder(site) {
  if (site !== 'netflix') return '';
  return "data:image/svg+xml," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">' +
    '<rect width="320" height="180" rx="6" fill="#141414"/>' +
    '<text x="160" y="100" text-anchor="middle" font-family="Arial,sans-serif" font-weight="bold" font-size="48" fill="#e50914">N</text>' +
    '</svg>'
  );
}
let selectedCats = [];
let currentVideo = null; // { url, title, channel, thumbnail, videoId }
let loginPollInterval = null;
let subtitlesExpanded = false;
let cachedTracks = null; // cached subtitle tracks
let overlayExpanded = true;   // overlay is expanded by default now
let overlayActive = false;
let miningActive = false;
let furiganaActive = true;
let saveExpanded = false;
let appearanceExpanded = false;

// Overlay style defaults (persisted in chrome.storage.local)
let overlayStyles = {
  primarySize: 24,
  secondarySize: 18,
  primaryColor: '#ffffff',
  secondaryColor: '#ffffff',
  bgOpacity: 78,
  outline: 'light',
  verticalOffset: 0,
  secondaryVerticalOffset: 0,
};

// ── Environment Toggle ────────────────────────────────────
async function initEnvToggle() {
  const result = await chrome.storage.local.get('hanabiraEnv');
  const env = result.hanabiraEnv || 'dev';
  HANABIRA_URL = HANABIRA_URL_MAP[env] || HANABIRA_URL_MAP.dev;
  updateEnvToggleUI(env);

  // Wire up toggle buttons
  const devBtn  = $('envDevBtn');
  const prodBtn = $('envProdBtn');
  if (devBtn)  devBtn.addEventListener('click', () => switchEnv('dev'));
  if (prodBtn) prodBtn.addEventListener('click', () => switchEnv('prod'));
}

function updateEnvToggleUI(env) {
  const devBtn  = $('envDevBtn');
  const prodBtn = $('envProdBtn');
  if (devBtn)  devBtn.classList.toggle('active', env === 'dev');
  if (prodBtn) prodBtn.classList.toggle('active', env === 'prod');
  // Show/hide the prod hint
  const hint = $('prodHint');
  if (hint) hint.style.display = env === 'prod' ? 'block' : 'none';
}

async function switchEnv(env) {
  if (HANABIRA_URL === HANABIRA_URL_MAP[env]) return; // already on this env

  HANABIRA_URL = HANABIRA_URL_MAP[env] || HANABIRA_URL_MAP.dev;
  await chrome.storage.local.set({ hanabiraEnv: env });
  updateEnvToggleUI(env);

  // Clear auth since tokens are per-server
  await clearAuth();
  showAuth();
  console.log(`[Hanabira popup] Switched to ${env} → ${HANABIRA_URL}`);
}

// ── Init ──────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // ── Load environment toggle ────────────────────────────
  await initEnvToggle();

  // Check if we're on a supported site first
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const currentSite = detectSite(tab?.url);

  if (!currentSite) {
    // Not on YouTube or Netflix — show unsupported message
    document.getElementById('unsupportedSection').style.display = 'block';
    return;
  }

  const auth = await getAuth();
  if (auth?.token) {
    showMain(auth);
  } else {
    showAuth();
  }
  await loadVideoInfo();
  setupListeners();

  // Auto-load subtitle tracks if logged in and on a supported site
  if (auth?.token) {
    await autoLoadSubtitleTracks();
    // Also auto-load overlay track selectors (overlay is visible by default)
    await autoLoadOverlayTracks();
  }
});

// ── Storage helpers ───────────────────────────────────────
function getAuth() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['hanabiraToken', 'hanabiraUser'], (res) => {
      if (res.hanabiraToken) {
        resolve({
          token: res.hanabiraToken,
          name: res.hanabiraUser?.name || 'User',
          email: res.hanabiraUser?.email || '',
        });
      } else {
        resolve(null);
      }
    });
  });
}

function clearAuth() {
  return new Promise((resolve) => {
    chrome.storage.local.remove(['hanabiraToken', 'hanabiraUser'], resolve);
  });
}

// ── UI state toggles ──────────────────────────────────────
function showAuth() {
  authSection.style.display = 'block';
  mainSection.style.display = 'none';
}

function showMain(auth) {
  authSection.style.display = 'none';
  mainSection.style.display = 'block';
  if (auth) {
    const initial = (auth.name || auth.email || 'U').charAt(0).toUpperCase();
    userAvatar.textContent = initial;
    userName.textContent = auth.name || auth.email || 'Connected';
  }
}

function setStatus(msg, type = 'info') {
  statusMsg.textContent = msg;
  statusMsg.className = 'status-msg ' + type;
}

// ── Login via hanabira.org ────────────────────────────────
function openLoginPage() {
  // Open hanabira.org/extension-connect in a new tab (reuse existing if any)
  // That page handles Auth0 login, then sends the JWT token
  // via postMessage → our auth-content.js stores it in chrome.storage.local
  const loginUrl = `${HANABIRA_URL}/extension-connect`;
  chrome.tabs.query({ url: `${HANABIRA_URL}/*` }, (existingTabs) => {
    if (existingTabs && existingTabs.length > 0) {
      // Reuse the first existing hanabira tab — navigate it to the login page
      chrome.tabs.update(existingTabs[0].id, { url: loginUrl, active: true });
    } else {
      chrome.tabs.create({ url: loginUrl });
    }
  });

  // Poll storage until the token appears
  loginStatus.textContent = 'Waiting for login…';
  loginStatus.className = 'status-msg info';

  if (loginPollInterval) clearInterval(loginPollInterval);
  loginPollInterval = setInterval(async () => {
    const auth = await getAuth();
    if (auth?.token) {
      clearInterval(loginPollInterval);
      loginPollInterval = null;
      showMain(auth);
      setStatus('');
      await loadVideoInfo();
      // Auto-load subtitles after login completes
      await autoLoadSubtitleTracks();
      // Auto-load overlay track selectors
      await autoLoadOverlayTracks();
    }
  }, 1000);

  // Stop polling after 5 minutes
  setTimeout(() => {
    if (loginPollInterval) {
      clearInterval(loginPollInterval);
      loginPollInterval = null;
      loginStatus.textContent = 'Login timed out. Please try again.';
      loginStatus.className = 'status-msg error';
    }
  }, 300000);
}

// ── Detect current site ───────────────────────────────────
function detectSite(url) {
  if (url?.includes('youtube.com/watch')) return 'youtube';
  if (url?.includes('netflix.com/watch')) return 'netflix';
  return null;
}

/**
 * Ensure the content script is injected and responding on the given tab.
 * Sends a ping, and if it fails, programmatically injects the scripts,
 * then retries up to `maxRetries` times with increasing delay.
 */
async function ensureContentScript(tabId, site) {
  const maxRetries = 3;
  const baseDelay = 600; // ms

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await chrome.tabs.sendMessage(tabId, { type: 'GET_OVERLAY_STATUS' });
      if (resp?.success) return true; // content script is alive
    } catch (_) { /* not ready */ }

    // On first failure, try programmatic injection
    if (attempt === 0) {
      try {
        const cssFiles = ['content.css'];
        const jsFiles = [
          'content-utils.js', 'content-parsers.js', 'content-tokenizer.js',
          'content-youtube.js', 'content-netflix.js',
          'content-overlay.js', 'content-mining.js', 'content-main.js',
        ];
        const worldMainJs = site === 'netflix'
          ? ['netflix-page-context.js']
          : ['page-context.js'];

        await chrome.scripting.insertCSS({ target: { tabId }, files: cssFiles }).catch(() => {});
        await chrome.scripting.executeScript({ target: { tabId }, files: jsFiles }).catch(() => {});
        await chrome.scripting.executeScript({ target: { tabId }, files: worldMainJs, world: 'MAIN' }).catch(() => {});
      } catch (injectErr) {
        console.warn('[Hanabira popup] Script injection failed:', injectErr.message);
      }
    }

    // Wait with exponential backoff before retrying
    await new Promise(r => setTimeout(r, baseDelay * (attempt + 1)));
  }
  return false; // gave up
}

// ── Load current video info (YouTube or Netflix) ──────────
async function loadVideoInfo() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const site = detectSite(tab?.url);

    if (!site) {
      setStatus('Navigate to a YouTube or Netflix video first.', 'info');
      saveBtn.disabled = true;
      return;
    }

    // Ensure content script is alive (inject if needed)
    await ensureContentScript(tab.id, site);

    // Extract video info from the active tab via content script
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_VIDEO_INFO' });
      if (response?.success) {
        currentVideo = response.data;
        videoThumb.src = currentVideo.thumbnail || netflixPlaceholder(site);
        videoTitle.textContent = currentVideo.title;
        videoChannel.textContent = currentVideo.channel || 'Unknown channel';
        return;
      }
    } catch (_) { /* content script may not be ready */ }

    // Fallback: extract from URL + tab title
    const url = new URL(tab.url);
    if (site === 'netflix') {
      const movieMatch = url.pathname.match(/\/watch\/(\d+)/);
      currentVideo = {
        url: tab.url,
        title: tab.title?.replace(/ - Netflix$/i, '').replace(/ \| Netflix$/i, '').trim() || 'Netflix Video',
        channel: 'Netflix',
        thumbnail: '',
        videoId: movieMatch ? movieMatch[1] : '',
      };
    } else {
      const videoId = url.searchParams.get('v');
      currentVideo = {
        url: tab.url,
        title: tab.title?.replace(' - YouTube', '').trim() || 'Untitled',
        channel: '',
        thumbnail: videoId ? `https://img.youtube.com/vi/${videoId}/mqdefault.jpg` : '',
        videoId: videoId,
      };
    }
    videoThumb.src = currentVideo.thumbnail || netflixPlaceholder(site);
    videoTitle.textContent = currentVideo.title;
    videoChannel.textContent = 'Unknown channel';

  } catch (err) {
    console.warn('Could not load video info:', err);
    setStatus('Could not detect video.', 'error');
    saveBtn.disabled = true;
  }
}

// ── Event listeners ───────────────────────────────────────
function setupListeners() {
  // Login button
  loginBtn.addEventListener('click', openLoginPage);

  // Logout
  logoutBtn.addEventListener('click', async () => {
    await clearAuth();
    showAuth();
    setStatus('');
  });

  // Language toggle
  langGroup.querySelectorAll('.btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      langGroup.querySelectorAll('.btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      selectedLang = btn.dataset.lang;
    });
  });

  // Category tags
  categoryTags.querySelectorAll('.tag').forEach((tag) => {
    tag.addEventListener('click', () => {
      tag.classList.toggle('active');
      const cat = tag.dataset.cat;
      if (selectedCats.includes(cat)) {
        selectedCats = selectedCats.filter((c) => c !== cat);
      } else {
        selectedCats.push(cat);
      }
    });
  });

  // Save video
  saveBtn.addEventListener('click', handleSave);

  // Subtitles toggle
  subtitlesToggle.addEventListener('click', toggleSubtitles);

  // Subtitle viewer back button
  subtitleBack.addEventListener('click', () => {
    subtitleViewer.style.display = 'none';
    subtitlesList.style.display = 'block';
    subtitleContent.innerHTML = '';
  });

  // Overlay enable/disable button
  overlayEnableBtn.addEventListener('click', handleOverlayToggle);

  // Save section toggle
  saveToggle.addEventListener('click', toggleSaveSection);

  // Appearance panel toggle
  appearanceToggle.addEventListener('click', toggleAppearancePanel);

  // Re-enable button when selections change
  overlayPrimary.addEventListener('change', updateOverlayBtnState);
  overlaySecondary.addEventListener('change', updateOverlayBtnState);

  // Style controls
  setupStyleListeners();

  // Load persisted style preferences
  loadOverlayStyles();

  // Mining toggle
  miningToggleBtn.addEventListener('click', handleMiningToggle);

  // Furigana toggle
  furiganaToggleBtn.addEventListener('click', handleFuriganaToggle);
}

// ── Save video to Hanabira ────────────────────────────────
async function handleSave() {
  if (!currentVideo) {
    setStatus('No video detected.', 'error');
    return;
  }

  const auth = await getAuth();
  if (!auth?.token) {
    showAuth();
    return;
  }

  // Show loading state
  saveBtn.disabled = true;
  saveBtnText.textContent = 'Saving…';
  saveBtnSpinner.style.display = 'inline-block';
  setStatus('');

  // Determine which site we're on for proper tagging
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const currentSite = detectSite(activeTab?.url) || 'youtube';

  const payload = {
    url: currentVideo.url,
    customTitle: currentVideo.title,
    customDescription: currentVideo.channel || '',
    p_tag: currentSite === 'netflix' ? 'netflix_library' : 'youtube_library',
    s_tag: 'from_extension',
    lang: selectedLang,
    categoryTags: selectedCats,
    progressTag: 'unknown',
  };

  try {
    const result = await apiFetchFromPopup(`${HANABIRA_URL}/f-api/v1/custom-videos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${auth.token}`,
      },
      body: JSON.stringify(payload),
    });

    setStatus('Saved to your library!', 'success');

    // Also notify the content script to show in-page confirmation
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'VIDEO_SAVED', title: currentVideo.title });
      }
    } catch (_) { /* content script may not be available */ }

    // Upload subtitles to backend cache (fire-and-forget, non-blocking)
    uploadSubtitlesToBackend(auth.token, currentVideo.url).catch((e) => {
      console.warn('Subtitle upload failed (non-critical):', e);
    });

  } catch (err) {
    console.error('Save error:', err, 'status:', err.status);
    if (err.status === 401 || err.status === 403) {
      setStatus(`Auth error (${err.status}): ${err.message || 'Token rejected'}. Please log in again.`, 'error');
      await clearAuth();
      setTimeout(() => showAuth(), 2000);
      return;
    }
    setStatus(err.message || 'Failed to save video.', 'error');
  } finally {
    saveBtn.disabled = false;
    saveBtnText.textContent = 'Save to My Library';
    saveBtnSpinner.style.display = 'none';
  }
}

/**
 * Ask the content script to fetch all available subtitle tracks (ja, en, ko),
 * convert them to SRT, and upload each to the backend cache.
 * Runs fire-and-forget so it doesn't block the save UI.
 */
async function uploadSubtitlesToBackend(jwt, videoUrl) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  // Ask content script to fetch + convert subtitles
  const response = await chrome.tabs.sendMessage(tab.id, {
    type: 'FETCH_SUBTITLES_AS_SRT',
    languages: ['ja', 'en', 'ko'],
  });

  if (!response?.success || !response.data?.length) {
    console.log('[Hanabira] No subtitles to upload (', response?.error || 'none found', ')');
    return;
  }

  console.log(`[Hanabira] Uploading ${response.data.length} subtitle track(s) to backend cache...`);

  for (const { lang, srt, lineCount } of response.data) {
    try {
      await apiFetchFromPopup(`${HANABIRA_URL}/f-api/v1/upload-subtitles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${jwt}`,
        },
        body: JSON.stringify({
          videoUrl,
          lang,
          srtContent: srt,
        }),
      });
      console.log(`[Hanabira] ✓ Uploaded ${lang} subtitles (${lineCount} lines)`);
    } catch (e) {
      console.warn(`[Hanabira] Failed to upload ${lang} subtitles:`, e.message);
    }
  }
}

/**
 * Route a fetch through the background service worker (same as apiFetch in content.js).
 * Popup can fetch cross-origin directly in some cases, but routing through
 * background ensures consistent port-rewriting for dev (self-signed SSL).
 */
function apiFetchFromPopup(url, options = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { type: 'API_FETCH', url, options },
      (response) => {
        if (chrome.runtime.lastError) {
          return reject(new Error(chrome.runtime.lastError.message));
        }
        if (!response) {
          return reject(new Error('No response from background'));
        }
        if (!response.ok) {
          const err = new Error(response.error || `HTTP ${response.status}`);
          err.status = response.status;
          return reject(err);
        }
        resolve(response.body);
      }
    );
  });
}

// ── Auto-load subtitles after login ──────────────────────

/**
 * Automatically load subtitle tracks (without expanding the section)
 * when on a supported site (YouTube / Netflix).
 * Called after login completes or on popup open when already logged in.
 */
async function autoLoadSubtitleTracks() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const site = detectSite(tab?.url);
    if (!site) return; // Not on a supported site, nothing to do

    // Always load fresh tracks (user may have switched tabs/videos)
    await loadSubtitleTracks();
  } catch (err) {
    console.warn('[Hanabira popup] Auto-load subtitles failed:', err.message);
  }
}

// ── Subtitle Functions ────────────────────────────────────

// Language name map for common codes
const LANG_NAMES = {
  ja: 'Japanese', en: 'English', ko: 'Korean', zh: 'Chinese',
  'zh-Hans': 'Chinese (Simplified)', 'zh-Hant': 'Chinese (Traditional)',
  es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese',
  ru: 'Russian', ar: 'Arabic', hi: 'Hindi', it: 'Italian',
  th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay',
  'en-US': 'English (US)', 'en-GB': 'English (UK)',
  'pt-BR': 'Portuguese (BR)', 'es-419': 'Spanish (Latin America)',
};

function getLangDisplayName(code, trackName) {
  const base = code.split('-')[0];
  const englishName = LANG_NAMES[code] || LANG_NAMES[base] || null;

  // If track name is in non-Latin script (e.g. 英語 for English on Japanese Netflix),
  // show both to help users identify the language
  if (trackName && trackName !== code && trackName.length > 1) {
    // Check if trackName is non-Latin (contains CJK, etc.) and we have an English name
    const hasNonLatin = /[^\u0000-\u024F\u1E00-\u1EFF]/.test(trackName);
    if (hasNonLatin && englishName && trackName !== englishName) {
      return `${trackName} (${englishName})`;
    }
    return trackName;
  }
  return englishName || code;
}

// Heroicon-style SVG flags / language badges for subtitle tracks
function getLangFlag(code) {
  const base = code.split('-')[0];
  // Use a small globe icon for all languages – unified heroicon style
  return `<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9"/></svg>`;
}

// Toggle the subtitles section open/closed
async function toggleSubtitles() {
  subtitlesExpanded = !subtitlesExpanded;
  subtitlesChevron.classList.toggle('open', subtitlesExpanded);

  if (subtitlesExpanded) {
    subtitlesList.style.display = 'block';
    subtitleViewer.style.display = 'none';
    if (!cachedTracks) {
      await loadSubtitleTracks();
    }
  } else {
    subtitlesList.style.display = 'none';
    subtitleViewer.style.display = 'none';
  }
}

// Load available subtitle tracks from the content script
async function loadSubtitleTracks() {
  subtitlesLoading.style.display = 'flex';
  subtitlesEmpty.style.display = 'none';
  subtitleTracks.innerHTML = '';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const site = detectSite(tab?.url);
    if (!site) {
      subtitlesLoading.style.display = 'none';
      subtitlesEmpty.style.display = 'block';
      subtitlesEmpty.textContent = 'Navigate to a YouTube or Netflix video first.';
      return;
    }

    // Add timeout to prevent infinite spinner if content script doesn't respond
    const responsePromise = chrome.tabs.sendMessage(tab.id, { type: 'GET_SUBTITLE_TRACKS' });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Content script not responding. Reload the page and try again.')), 12000)
    );
    const response = await Promise.race([responsePromise, timeoutPromise]);

    subtitlesLoading.style.display = 'none';

    if (!response?.success || !response.data?.length) {
      subtitlesEmpty.style.display = 'block';
      subtitlesEmpty.textContent = response?.error || 'No subtitles available for this video.';
      subtitleCount.style.display = 'none';
      return;
    }

    cachedTracks = response.data;
    subtitleCount.textContent = cachedTracks.length;
    subtitleCount.style.display = 'inline-flex';

    renderSubtitleTracks(cachedTracks);

  } catch (err) {
    console.warn('Could not load subtitle tracks:', err);
    subtitlesLoading.style.display = 'none';
    subtitlesEmpty.style.display = 'block';
    subtitlesEmpty.textContent = err.message?.includes('not responding')
      ? 'Content script not responding. Please reload the video page and try again.'
      : 'Could not detect subtitles. Try reloading the page.';
  }
}

// Render the list of available subtitle tracks
function renderSubtitleTracks(tracks) {
  subtitleTracks.innerHTML = '';

  // Sort: prioritize ja, ko, en, then alphabetical
  const priority = { ja: 0, ko: 1, en: 2 };
  const sorted = [...tracks].sort((a, b) => {
    const pa = priority[a.languageCode.split('-')[0]] ?? 99;
    const pb = priority[b.languageCode.split('-')[0]] ?? 99;
    if (pa !== pb) return pa - pb;
    return a.languageCode.localeCompare(b.languageCode);
  });

  for (const track of sorted) {
    const btn = document.createElement('button');
    btn.className = 'subtitle-track-btn';
    btn.innerHTML = `
      <span class="track-flag">${getLangFlag(track.languageCode)}</span>
      <span class="track-name">${escapeHtml(getLangDisplayName(track.languageCode, track.name))}</span>
      ${track.isAutoGenerated ? '<span class="track-badge">auto</span>' : ''}
      <svg class="track-arrow" width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
      </svg>
    `;

    btn.addEventListener('click', () => openSubtitleViewer(track));
    subtitleTracks.appendChild(btn);
  }
}

// Open the subtitle viewer for a specific track
async function openSubtitleViewer(track) {
  subtitlesList.style.display = 'none';
  subtitleViewer.style.display = 'block';

  const displayName = getLangDisplayName(track.languageCode, track.name);
  subtitleViewerTitle.textContent = `${getLangFlag(track.languageCode)} ${displayName}`;
  subtitleViewerLoading.style.display = 'flex';
  subtitleContent.innerHTML = '';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: 'FETCH_SUBTITLE',
      baseUrl: track.baseUrl,
      languageCode: track.languageCode,
      trackId: track.trackId,
    });

    subtitleViewerLoading.style.display = 'none';

    if (!response?.success) {
      const errMsg = escapeHtml(response?.error || 'Unknown error fetching subtitles.');
      subtitleContent.innerHTML = `<p class="subtitles-empty">${errMsg}</p>`;
      return;
    }

    if (!response.data?.length) {
      subtitleContent.innerHTML = '<p class="subtitles-empty">No subtitle content found.</p>';
      return;
    }

    renderSubtitleLines(response.data);

  } catch (err) {
    console.error('Failed to fetch subtitle content:', err);
    subtitleViewerLoading.style.display = 'none';
    subtitleContent.innerHTML = '<p class="subtitles-empty">Failed to load subtitles.</p>';
  }
}

// Render subtitle lines with timestamps
function renderSubtitleLines(lines) {
  subtitleContent.innerHTML = '';

  for (const line of lines) {
    const row = document.createElement('div');
    row.className = 'subtitle-line';

    const ts = document.createElement('span');
    ts.className = 'subtitle-ts';
    ts.textContent = formatTimestamp(line.start);

    const txt = document.createElement('span');
    txt.className = 'subtitle-text';
    txt.textContent = line.text;

    row.appendChild(ts);
    row.appendChild(txt);
    subtitleContent.appendChild(row);
  }
}

// Format seconds to mm:ss
function formatTimestamp(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

// ═══════════════════════════════════════════════════════════
//  Overlay Functions
// ═══════════════════════════════════════════════════════════

/** Toggle the "Save to Library" section open/closed */
function toggleSaveSection() {
  saveExpanded = !saveExpanded;
  saveChevron.classList.toggle('open', saveExpanded);
  saveControls.style.display = saveExpanded ? 'block' : 'none';
}

/** Toggle appearance settings panel */
function toggleAppearancePanel() {
  appearanceExpanded = !appearanceExpanded;
  appearanceChevron.classList.toggle('open', appearanceExpanded);
  appearanceToggle.classList.toggle('open', appearanceExpanded);
  appearancePanel.style.display = appearanceExpanded ? 'block' : 'none';
}

/** Auto-load overlay tracks when popup opens (overlay is visible by default) */
async function autoLoadOverlayTracks() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const site = detectSite(tab?.url);
    if (!site) return;

    // Always reload tracks fresh (user may have switched tabs/videos)
    await loadOverlayTracks();
    checkOverlayStatus();
  } catch (err) {
    console.warn('[Hanabira popup] Auto-load overlay tracks failed:', err.message);
  }
}

/** Load subtitle tracks and populate overlay selectors */
async function loadOverlayTracks() {
  overlayPrimary.disabled = true;
  overlaySecondary.disabled = true;
  overlayPrimary.innerHTML = '<option value="">Loading tracks…</option>';
  overlaySecondary.innerHTML = '<option value="">Loading tracks…</option>';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const site = detectSite(tab?.url);
    if (!site) {
      overlayPrimary.innerHTML = '<option value="">Navigate to a video</option>';
      overlaySecondary.innerHTML = '<option value="">Navigate to a video</option>';
      return;
    }

    // Ensure content script is alive before requesting tracks
    const alive = await ensureContentScript(tab.id, site);
    if (!alive) {
      overlayPrimary.innerHTML = '<option value="">Content script not ready</option>';
      overlaySecondary.innerHTML = '<option value="">Click Retry below</option>';
      addRetryButton();
      return;
    }

    const responsePromise = chrome.tabs.sendMessage(tab.id, { type: 'GET_SUBTITLE_TRACKS' });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Content script not responding')), 12000)
    );
    const response = await Promise.race([responsePromise, timeoutPromise]);

    if (!response?.success || !response.data?.length) {
      overlayPrimary.innerHTML = '<option value="">No subtitles available</option>';
      overlaySecondary.innerHTML = '<option value="">No subtitles available</option>';
      return;
    }

    cachedTracks = response.data;

    // Also update the subtitle count badge if it wasn't set
    subtitleCount.textContent = cachedTracks.length;
    subtitleCount.style.display = 'inline-flex';

    populateOverlaySelectors(cachedTracks);

  } catch (err) {
    console.warn('Could not load tracks for overlay:', err);
    overlayPrimary.innerHTML = '<option value="">Error loading tracks</option>';
    overlaySecondary.innerHTML = '<option value="">Error loading tracks</option>';
    addRetryButton();
  }
}

/** Add a retry button below the overlay selectors */
function addRetryButton() {
  // Avoid duplicates
  const existing = document.getElementById('overlayRetryBtn');
  if (existing) return;

  const btn = document.createElement('button');
  btn.id = 'overlayRetryBtn';
  btn.textContent = 'Retry loading tracks';
  btn.style.cssText = 'margin-top:8px;padding:6px 14px;font-size:12px;border:1px solid #d1d5db;border-radius:8px;background:#f9fafb;color:#374151;cursor:pointer;width:100%;font-weight:500;';
  btn.addEventListener('click', async () => {
    btn.remove();
    await loadOverlayTracks();
  });

  overlaySecondary.parentElement.appendChild(btn);
}

/** Populate the primary/secondary select elements with available tracks */
function populateOverlaySelectors(tracks) {
  // Sort: ja, ko, en first, then alphabetical.
  // Within the same language, prefer manual (non-ASR) tracks over auto-generated.
  const priority = { ja: 0, ko: 1, en: 2 };
  const sorted = [...tracks].sort((a, b) => {
    const pa = priority[a.languageCode.split('-')[0]] ?? 99;
    const pb = priority[b.languageCode.split('-')[0]] ?? 99;
    if (pa !== pb) return pa - pb;
    // Manual tracks first within same language
    if (a.isAutoGenerated !== b.isAutoGenerated) return a.isAutoGenerated ? 1 : -1;
    return a.languageCode.localeCompare(b.languageCode);
  });

  // Primary selector — default to first Japanese (or Korean) track found;
  // prefer manual over auto-generated (sort guarantees manual comes first)
  overlayPrimary.innerHTML = '';
  let primaryDefaultSet = false;
  for (let i = 0; i < sorted.length; i++) {
    const track = sorted[i];
    const opt = document.createElement('option');
    opt.value = i.toString();
    const name = getLangDisplayName(track.languageCode, track.name);
    const auto = track.isAutoGenerated ? ' (auto)' : '';
    opt.textContent = `${name}${auto}`;
    // Default primary to first Japanese or Korean track (manual preferred via sort)
    if (!primaryDefaultSet && (track.languageCode.startsWith('ja') || track.languageCode.startsWith('ko'))) {
      opt.selected = true;
      primaryDefaultSet = true;
    }
    overlayPrimary.appendChild(opt);
  }
  overlayPrimary.disabled = false;

  // Secondary selector (with "None" option) — default to first English track
  overlaySecondary.innerHTML = '<option value="">None</option>';
  let secondaryDefaultSet = false;
  for (let i = 0; i < sorted.length; i++) {
    const track = sorted[i];
    const opt = document.createElement('option');
    opt.value = i.toString();
    const name = getLangDisplayName(track.languageCode, track.name);
    const auto = track.isAutoGenerated ? ' (auto)' : '';
    opt.textContent = `${name}${auto}`;
    // Default secondary to first English track (manual preferred via sort)
    if (!secondaryDefaultSet && track.languageCode.startsWith('en')) {
      opt.selected = true;
      secondaryDefaultSet = true;
    }
    overlaySecondary.appendChild(opt);
  }
  overlaySecondary.disabled = false;

  // Store sorted tracks for index lookup
  overlayPrimary._sortedTracks = sorted;
  overlaySecondary._sortedTracks = sorted;

  updateOverlayBtnState();
}

/** Update enable button's disabled state based on selections */
function updateOverlayBtnState() {
  const hasPrimary = overlayPrimary.value !== '';
  overlayEnableBtn.disabled = !hasPrimary && !overlayActive;
  updateFuriganaLabel();
}

/** Update the Furigana/Romaja label & hint based on selected primary track language */
function updateFuriganaLabel() {
  const labelEl = document.getElementById('furiganaLabel');
  const hintEl = document.getElementById('furiganaHint');
  if (!labelEl || !hintEl) return;
  const isKorean = isSelectedTrackKorean();
  labelEl.textContent = isKorean ? 'Romaja' : 'Furigana';
  hintEl.textContent = isKorean ? 'Show romanization above words' : 'Show readings above kanji';
}

/** Check if the currently selected primary overlay track is Korean */
function isSelectedTrackKorean() {
  if (!overlayPrimary || overlayPrimary.value === '') return false;
  const sorted = overlayPrimary._sortedTracks;
  if (!sorted) return false;
  const idx = parseInt(overlayPrimary.value, 10);
  const track = sorted[idx];
  if (!track) return false;
  return track.languageCode.startsWith('ko');
}

/** Check if the overlay is already active on the content script */
async function checkOverlayStatus() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_OVERLAY_STATUS' });
    if (response?.success && response.data?.enabled) {
      setOverlayActiveUI(true);
    } else {
      // Overlay is NOT active on this tab — make sure UI reflects that
      setOverlayActiveUI(false);
    }
    // Also check mining status
    const miningResponse = await chrome.tabs.sendMessage(tab.id, { type: 'GET_MINING_STATUS' });
    if (miningResponse?.success && miningResponse.data?.enabled) {
      miningActive = true;
      setMiningActiveUI(true);
    } else {
      miningActive = false;
      setMiningActiveUI(false);
    }
  } catch (_) {
    // Content script not ready — reset to clean state
    overlayActive = false;
    miningActive = false;
    setOverlayActiveUI(false);
    setMiningActiveUI(false);
  }
}

/** Handle the enable/disable overlay button click */
async function handleOverlayToggle() {
  if (overlayActive) {
    // Disable overlay
    await disableOverlay();
  } else {
    // Enable overlay
    await enableOverlay();
  }
}

/** Enable overlay on the active tab */
async function enableOverlay() {
  const sorted = overlayPrimary._sortedTracks;
  if (!sorted) return;

  const primaryIdx = overlayPrimary.value;
  const secondaryIdx = overlaySecondary.value;

  const primaryTrack = primaryIdx !== '' ? sorted[parseInt(primaryIdx)] : null;
  const secondaryTrack = secondaryIdx !== '' ? sorted[parseInt(secondaryIdx)] : null;

  if (!primaryTrack && !secondaryTrack) {
    setOverlayStatus('Select at least one track.', 'error');
    return;
  }

  // Show loading state
  overlayEnableBtn.disabled = true;
  overlayBtnText.textContent = 'Loading…';
  overlayBtnSpinner.style.display = 'inline-block';
  overlayBtnIcon.style.display = 'none';
  setOverlayStatus('');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab');

    const response = await chrome.tabs.sendMessage(tab.id, {
      type: 'ENABLE_OVERLAY',
      primaryTrack: primaryTrack ? {
        baseUrl: primaryTrack.baseUrl,
        languageCode: primaryTrack.languageCode,
        name: primaryTrack.name,
        trackId: primaryTrack.trackId,
      } : null,
      secondaryTrack: secondaryTrack ? {
        baseUrl: secondaryTrack.baseUrl,
        languageCode: secondaryTrack.languageCode,
        name: secondaryTrack.name,
        trackId: secondaryTrack.trackId,
      } : null,
      styles: {
        primarySize: overlayStyles.primarySize + 'px',
        secondarySize: overlayStyles.secondarySize + 'px',
        primaryColor: overlayStyles.primaryColor,
        secondaryColor: overlayStyles.secondaryColor,
        bgOpacity: overlayStyles.bgOpacity / 100,
        outline: OUTLINE_MAP[overlayStyles.outline] || OUTLINE_MAP.light,
        verticalOffset: overlayStyles.verticalOffset,
        secondaryVerticalOffset: overlayStyles.secondaryVerticalOffset,
      },
    });

    if (!response?.success) {
      throw new Error(response?.error || 'Failed to enable overlay');
    }

    overlayActive = true;
    setOverlayActiveUI(true);

    // Show detailed status about what loaded
    const result = response.data;
    if (result && secondaryTrack && !result.secondaryLoaded) {
      setOverlayStatus(`Overlay active — secondary track failed to load (try switching subs on Netflix player first)`, 'warning');
    } else if (result && secondaryTrack && result.secondaryLoaded) {
      setOverlayStatus(`Overlay active — ${result.primaryCount} + ${result.secondaryCount} lines`, 'success');
    } else {
      setOverlayStatus('Overlay active on video', 'success');
    }

    // Auto-enable mining if user is logged in
    try {
      const { hanabiraToken } = await chrome.storage.local.get('hanabiraToken');
      if (hanabiraToken && tab?.id) {
        await chrome.tabs.sendMessage(tab.id, {
          type: 'ENABLE_MINING',
          jwt: hanabiraToken,
        });
        miningActive = true;
        setMiningActiveUI(true);
      }
    } catch (miningErr) {
      console.warn('Auto-enable mining failed:', miningErr);
    }

    // Auto-enable furigana if toggled on (default: on)
    if (furiganaActive && tab?.id) {
      try {
        await chrome.tabs.sendMessage(tab.id, {
          type: 'TOGGLE_FURIGANA',
          enabled: true,
        });
      } catch (furiErr) {
        console.warn('Auto-enable furigana failed:', furiErr);
      }
    }

  } catch (err) {
    console.error('Failed to enable overlay:', err);
    setOverlayStatus(err.message || 'Failed to enable overlay.', 'error');
  } finally {
    overlayBtnSpinner.style.display = 'none';
    overlayBtnIcon.style.display = '';
    overlayEnableBtn.disabled = false;
  }
}

/** Disable overlay on the active tab */
async function disableOverlay() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      await chrome.tabs.sendMessage(tab.id, { type: 'DISABLE_MINING' }).catch(() => {});
      await chrome.tabs.sendMessage(tab.id, { type: 'DISABLE_OVERLAY' });
    }
  } catch (_) { /* ok */ }

  overlayActive = false;
  miningActive = false;
  furiganaActive = false;
  setMiningActiveUI(false);
  setFuriganaActiveUI(false);
  setOverlayActiveUI(false);
  setOverlayStatus('');
}

// ═══════════════════════════════════════════════════════════
//  Sentence Mining Toggle
// ═══════════════════════════════════════════════════════════

/** Handle the mining toggle button click */
async function handleMiningToggle() {
  if (!overlayActive) {
    setOverlayStatus('Enable overlay first', 'error');
    return;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    if (miningActive) {
      // Disable mining
      await chrome.tabs.sendMessage(tab.id, { type: 'DISABLE_MINING' });
      miningActive = false;
      setMiningActiveUI(false);
    } else {
      // Enable mining – need JWT
      const { hanabiraToken } = await chrome.storage.local.get('hanabiraToken');
      await chrome.tabs.sendMessage(tab.id, {
        type: 'ENABLE_MINING',
        jwt: hanabiraToken || '',
      });
      miningActive = true;
      setMiningActiveUI(true);
    }
  } catch (err) {
    console.error('Mining toggle error:', err);
  }
}

/** Update the mining toggle button appearance */
function setMiningActiveUI(active) {
  if (!miningToggleBtn) return;
  miningToggleBtn.textContent = active ? 'On' : 'Off';
  miningToggleBtn.dataset.active = active ? 'true' : 'false';
}

// ═══════════════════════════════════════════════════════════
//  Furigana Toggle
// ═══════════════════════════════════════════════════════════

/** Handle the furigana toggle button click */
async function handleFuriganaToggle() {
  if (!overlayActive) {
    setOverlayStatus('Enable overlay first', 'error');
    return;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    furiganaActive = !furiganaActive;
    await chrome.tabs.sendMessage(tab.id, {
      type: 'TOGGLE_FURIGANA',
      enabled: furiganaActive,
    });
    setFuriganaActiveUI(furiganaActive);
  } catch (err) {
    console.error('Furigana toggle error:', err);
  }
}

/** Update the furigana toggle button appearance */
function setFuriganaActiveUI(active) {
  if (!furiganaToggleBtn) return;
  furiganaToggleBtn.textContent = active ? 'On' : 'Off';
  furiganaToggleBtn.dataset.active = active ? 'true' : 'false';
}

/** Update the button appearance based on active/inactive state */
function setOverlayActiveUI(active) {
  overlayActive = active;
  if (active) {
    overlayEnableBtn.classList.add('active');
    overlayBtnText.textContent = 'Disable Overlay';
    overlayBtnIcon.innerHTML = `
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
    `;
    // Disable track selectors while overlay is active
    overlayPrimary.disabled = true;
    overlaySecondary.disabled = true;
  } else {
    overlayEnableBtn.classList.remove('active');
    overlayBtnText.textContent = 'Enable Overlay';
    overlayBtnIcon.innerHTML = `
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    `;
    overlayPrimary.disabled = false;
    overlaySecondary.disabled = false;
  }
  overlayEnableBtn.disabled = false;
}

function setOverlayStatus(msg, type = 'info') {
  overlayStatus.textContent = msg;
  overlayStatus.className = 'status-msg ' + type;
}

// ═══════════════════════════════════════════════════════════
//  Overlay Style Controls
// ═══════════════════════════════════════════════════════════

const OUTLINE_MAP = {
  none: 'none',
  light: '1px 1px 3px rgba(0,0,0,0.9), -1px -1px 3px rgba(0,0,0,0.9)',
  heavy: '0 0 4px #000, 0 0 4px #000, 0 0 8px #000, 1px 1px 2px #000, -1px -1px 2px #000',
};

/** Load saved style preferences from chrome.storage */
function loadOverlayStyles() {
  chrome.storage.local.get(['overlayStyles'], (res) => {
    if (res.overlayStyles) {
      overlayStyles = { ...overlayStyles, ...res.overlayStyles };
    }
    applyStyleToUI();
  });
}

/** Save current styles to chrome.storage */
function saveOverlayStyles() {
  chrome.storage.local.set({ overlayStyles });
}

/** Reflect current overlayStyles state onto the popup UI controls */
function applyStyleToUI() {
  // Size stepper values
  if (primarySizeValue) primarySizeValue.textContent = overlayStyles.primarySize + 'px';
  if (secondarySizeValue) secondarySizeValue.textContent = overlayStyles.secondarySize + 'px';
  if (vOffsetValue) vOffsetValue.textContent = overlayStyles.verticalOffset + 'px';
  if (secVOffsetValue) secVOffsetValue.textContent = overlayStyles.secondaryVerticalOffset + 'px';

  // Color swatches
  setActiveInGroup(primaryColorGroup, '.swatch', (btn) =>
    btn.dataset.color === overlayStyles.primaryColor);
  setActiveInGroup(secondaryColorGroup, '.swatch', (btn) =>
    btn.dataset.color === overlayStyles.secondaryColor);

  // Opacity
  bgOpacitySlider.value = overlayStyles.bgOpacity;
  bgOpacityValue.textContent = overlayStyles.bgOpacity + '%';

  // Outline
  setActiveInGroup(outlineGroup, '[data-outline]', (btn) =>
    btn.dataset.outline === overlayStyles.outline);
}

/** Utility: set .active on the button matching predicate within a group */
function setActiveInGroup(container, selector, predicate) {
  if (!container) return;
  container.querySelectorAll(selector).forEach((btn) => {
    btn.classList.toggle('active', predicate(btn));
  });
}

const SIZE_STEP = 2;
const SIZE_MIN = 10;
const SIZE_MAX = 48;
const OFFSET_STEP = 10;
const OFFSET_MIN = -200;
const OFFSET_MAX = 200;

/** Wire up all style control event listeners */
function setupStyleListeners() {
  // Primary size stepper
  primarySizeDec?.addEventListener('click', () => {
    overlayStyles.primarySize = Math.max(SIZE_MIN, overlayStyles.primarySize - SIZE_STEP);
    applyStyleToUI();
    onStyleChange();
  });
  primarySizeInc?.addEventListener('click', () => {
    overlayStyles.primarySize = Math.min(SIZE_MAX, overlayStyles.primarySize + SIZE_STEP);
    applyStyleToUI();
    onStyleChange();
  });

  // Secondary size stepper
  secondarySizeDec?.addEventListener('click', () => {
    overlayStyles.secondarySize = Math.max(SIZE_MIN, overlayStyles.secondarySize - SIZE_STEP);
    applyStyleToUI();
    onStyleChange();
  });
  secondarySizeInc?.addEventListener('click', () => {
    overlayStyles.secondarySize = Math.min(SIZE_MAX, overlayStyles.secondarySize + SIZE_STEP);
    applyStyleToUI();
    onStyleChange();
  });

  // Vertical offset stepper
  vOffsetDec?.addEventListener('click', () => {
    overlayStyles.verticalOffset = Math.max(OFFSET_MIN, overlayStyles.verticalOffset - OFFSET_STEP);
    applyStyleToUI();
    onStyleChange();
  });
  vOffsetInc?.addEventListener('click', () => {
    overlayStyles.verticalOffset = Math.min(OFFSET_MAX, overlayStyles.verticalOffset + OFFSET_STEP);
    applyStyleToUI();
    onStyleChange();
  });

  // Secondary vertical offset stepper
  secVOffsetDec?.addEventListener('click', () => {
    overlayStyles.secondaryVerticalOffset = Math.max(OFFSET_MIN, overlayStyles.secondaryVerticalOffset - OFFSET_STEP);
    applyStyleToUI();
    onStyleChange();
  });
  secVOffsetInc?.addEventListener('click', () => {
    overlayStyles.secondaryVerticalOffset = Math.min(OFFSET_MAX, overlayStyles.secondaryVerticalOffset + OFFSET_STEP);
    applyStyleToUI();
    onStyleChange();
  });

  // Primary color swatches
  primaryColorGroup?.querySelectorAll('.swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlayStyles.primaryColor = btn.dataset.color;
      setActiveInGroup(primaryColorGroup, '.swatch', (b) =>
        b.dataset.color === overlayStyles.primaryColor);
      onStyleChange();
    });
  });

  // Secondary color swatches
  secondaryColorGroup?.querySelectorAll('.swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlayStyles.secondaryColor = btn.dataset.color;
      setActiveInGroup(secondaryColorGroup, '.swatch', (b) =>
        b.dataset.color === overlayStyles.secondaryColor);
      onStyleChange();
    });
  });

  // Background opacity slider
  bgOpacitySlider?.addEventListener('input', () => {
    overlayStyles.bgOpacity = parseInt(bgOpacitySlider.value);
    bgOpacityValue.textContent = overlayStyles.bgOpacity + '%';
    onStyleChange();
  });

  // Outline buttons
  outlineGroup?.querySelectorAll('.option-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlayStyles.outline = btn.dataset.outline;
      setActiveInGroup(outlineGroup, '.option-btn', (b) =>
        b.dataset.outline === overlayStyles.outline);
      onStyleChange();
    });
  });
}

/** Called on any style change – save and push to content script live */
function onStyleChange() {
  saveOverlayStyles();

  // If overlay is currently active, push styles live
  if (overlayActive) {
    pushStylesToContentScript();
  }
}

/** Send updated styles to the content script for live update */
async function pushStylesToContentScript() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    await chrome.tabs.sendMessage(tab.id, {
      type: 'UPDATE_OVERLAY_STYLES',
      styles: {
        primarySize: overlayStyles.primarySize + 'px',
        secondarySize: overlayStyles.secondarySize + 'px',
        primaryColor: overlayStyles.primaryColor,
        secondaryColor: overlayStyles.secondaryColor,
        bgOpacity: overlayStyles.bgOpacity / 100,
        outline: OUTLINE_MAP[overlayStyles.outline] || OUTLINE_MAP.light,
        verticalOffset: overlayStyles.verticalOffset,
        secondaryVerticalOffset: overlayStyles.secondaryVerticalOffset,
      },
    });
  } catch (_) { /* content script may not be ready */ }
}
