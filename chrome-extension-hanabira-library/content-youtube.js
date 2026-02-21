/* ────────────────────────────────────────────────────────
   Hanabira – YouTube Subtitle Functions
   Video info extraction, subtitle track detection, and
   subtitle content fetching for YouTube.
   Depends on: content-utils.js (escapeHtml, decodeHtmlEntities)
   ──────────────────────────────────────────────────────── */

// ── Video Metadata Extraction ────────────────────────────

function extractVideoInfo() {
  const url = window.location.href;
  const urlObj = new URL(url);
  const videoId = urlObj.searchParams.get('v');

  // Title: try multiple selectors for robustness
  const titleEl =
    document.querySelector('h1.ytd-watch-metadata yt-formatted-string') ||
    document.querySelector('#title h1 yt-formatted-string') ||
    document.querySelector('h1.title') ||
    document.querySelector('meta[name="title"]');

  let title = '';
  if (titleEl) {
    title = titleEl.textContent?.trim() || titleEl.getAttribute('content') || '';
  }
  if (!title) {
    title = document.title?.replace(' - YouTube', '').trim() || 'Untitled';
  }

  // Channel name — try multiple robust selectors for current YouTube layout
  let channel = '';

  // Method 1: yt-formatted-string inside ytd-channel-name (most reliable)
  const channelNameEl = document.querySelector('ytd-channel-name yt-formatted-string');
  if (channelNameEl) {
    channel = channelNameEl.textContent?.trim() || '';
  }

  // Method 2: Direct link selector with channel/@ patterns
  if (!channel) {
    const channelLink = document.querySelector('a[href*="/channel/"], a[href*="/@"]');
    if (channelLink && channelLink !== document.body) {
      channel = channelLink.textContent?.trim() || '';
    }
  }

  // Method 3: Fallback to old selectors
  if (!channel) {
    const fallbackEl =
      document.querySelector('#channel-name a') ||
      document.querySelector('#owner-name a') ||
      document.querySelector('[id*="owner-name"] a');
    if (fallbackEl) {
      channel = fallbackEl.textContent?.trim() || '';
    }
  }

  // Thumbnail
  const thumbnail = videoId
    ? `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`
    : '';

  return { url, title, channel, thumbnail, videoId };
}

// ── Subtitle Track Detection ─────────────────────────────
// Uses MAIN-world page-context.js (InnerTube API / fresh page re-fetch)
// with HTML scraping as a last-resort fallback.

async function extractSubtitleTracks() {
  // Method 1 (preferred): Ask the MAIN-world page-context.js via CustomEvent.
  let mainWorldError = null;
  try {
    const tracks = await getTracksViaMainWorld();
    console.log('[Hanabira content] MAIN world returned', tracks ? tracks.length : 0, 'tracks');
    if (tracks && tracks.length > 0) return tracks;
  } catch (e) {
    mainWorldError = e.message;
    console.warn('[Hanabira content] MAIN world failed:', e.message, '- trying HTML fallback');
  }

  // Method 2 (fallback): Scrape current DOM HTML for ytInitialPlayerResponse.
  console.warn('[Hanabira content] Using HTML scraping fallback (baseUrls may be stale!)');
  const html = document.documentElement.innerHTML;
  let playerResponse = null;

  const patterns = [
    /ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*(?:var|let|const|<\/script>)/s,
    /ytInitialPlayerResponse\s*=\s*(\{.+?\});/s,
  ];

  for (const pat of patterns) {
    if (playerResponse) break;
    const m = html.match(pat);
    if (m) {
      try { playerResponse = JSON.parse(m[1]); } catch (_) { /* next */ }
    }
  }

  if (!playerResponse) {
    throw new Error(
      mainWorldError
        ? `Page context failed (${mainWorldError}) and HTML fallback found no player data. Try reloading.`
        : 'Could not find YouTube player data. Try reloading the page.'
    );
  }

  const captions = playerResponse?.captions?.playerCaptionsTracklistRenderer;
  if (!captions?.captionTracks?.length) {
    throw new Error('No subtitles available for this video.');
  }

  return formatTracks(captions.captionTracks);
}

/**
 * Communicate with the MAIN-world page-context.js script.
 * Uses BOTH CustomEvent (signal) AND postMessage (data) because
 * CustomEvent.detail does NOT cross the MAIN↔ISOLATED world boundary.
 */
function getTracksViaMainWorld() {
  return new Promise((resolve, reject) => {
    console.log('[Hanabira content] Requesting tracks from MAIN world');

    let settled = false;

    function handleResponse(data) {
      if (settled) return;
      settled = true;
      cleanup();

      console.log('[Hanabira content] Got MAIN world response:',
        'tracks:', data?.tracks?.length || 0,
        'error:', data?.error || 'none');

      if (data?.error) {
        reject(new Error(data.error));
      } else if (data?.tracks && data.tracks.length > 0) {
        resolve(formatTracks(data.tracks));
      } else {
        reject(new Error('No caption tracks returned from page context.'));
      }
    }

    // Listen for postMessage response (primary — reliable cross-world data)
    function messageHandler(event) {
      if (event.source !== window) return;
      if (!event.data || event.data.direction !== 'hanabira-from-page') return;
      if (event.data.type !== 'SUBTITLE_TRACKS_RESPONSE') return;
      handleResponse(event.data.data);
    }
    window.addEventListener('message', messageHandler);

    function cleanup() {
      window.removeEventListener('message', messageHandler);
    }

    // Send request via BOTH CustomEvent AND postMessage (belt-and-suspenders)
    document.dispatchEvent(new CustomEvent('hanabira-get-synced-data'));
    window.postMessage({
      direction: 'hanabira-to-page',
      action: 'GET_CAPTION_TRACKS',
    }, '*');

    // Timeout after 10 seconds (InnerTube API + fallbacks may take time)
    setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        console.warn('[Hanabira content] MAIN world timeout after 10s');
        reject(new Error('Timeout reading player data from page context'));
      }
    }, 10000);
  });
}

/** Normalize raw caption tracks into a standard format with srv3 URLs */
function formatTracks(rawTracks) {
  if (!rawTracks || rawTracks.length === 0) {
    throw new Error('No subtitles available for this video.');
  }
  return rawTracks.map((track) => {
    // Use srv3 format for best compatibility (same as asbplayer)
    let url = track.baseUrl;
    try {
      const urlObj = new URL(url);
      urlObj.searchParams.set('fmt', 'srv3');
      url = urlObj.toString();
    } catch (_) { /* keep original url if parsing fails */ }

    return {
      languageCode: track.languageCode,
      name: track.name?.simpleText || track.name?.text || (track.name?.runs ? track.name.runs.map(r => r.text).join('') : '') || track.languageCode,
      kind: track.kind || '',
      baseUrl: url,
      isAutoGenerated: track.kind === 'asr',
    };
  });
}

// ── Subtitle Content Fetchers ────────────────────────────
// Tries srv3 → json3 → plain XML, in order.

async function fetchSubtitleContent(baseUrl, languageCode) {
  let lines = null;
  let lastError = null;

  // Attempt 1: srv3 format (preferred — most reliable)
  try {
    lines = await fetchSubtitleSrv3(baseUrl);
    if (lines && lines.length > 0) return lines;
  } catch (e) {
    lastError = e;
    console.warn('[Hanabira content] srv3 fetch failed:', e.message);
  }

  // Attempt 2: JSON3 format
  try {
    lines = await fetchSubtitleJson3(baseUrl);
    if (lines && lines.length > 0) return lines;
  } catch (e) {
    lastError = e;
    console.warn('[Hanabira content] json3 fetch failed:', e.message);
  }

  // Attempt 3: Default XML (timedtext) format
  try {
    const url = new URL(baseUrl);
    url.searchParams.delete('fmt');
    lines = await fetchSubtitleXml(url.toString());
    if (lines && lines.length > 0) return lines;
  } catch (e) {
    lastError = e;
    console.warn('[Hanabira content] xml fetch failed:', e.message);
  }

  throw lastError || new Error('Could not parse subtitle content.');
}

/** Fetch subtitles in YouTube's srv3 XML format */
async function fetchSubtitleSrv3(baseUrl) {
  const url = new URL(baseUrl);
  url.searchParams.set('fmt', 'srv3');

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`srv3 HTTP ${response.status}`);
  }

  const text = await response.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'text/xml');

  // Check for HTML error pages (expired/invalid URLs return HTML)
  const rootTag = doc.documentElement?.tagName?.toLowerCase();
  if (rootTag === 'html') {
    throw new Error('Got HTML error page instead of subtitle XML (URL may be expired)');
  }

  const pNodes = doc.querySelectorAll('body > p');
  if (!pNodes || pNodes.length === 0) {
    const altNodes = doc.querySelectorAll('p[t]');
    if (altNodes && altNodes.length > 0) {
      return parseSrv3Nodes(altNodes);
    }
    throw new Error(`No <p> nodes in srv3 response. Root: <${rootTag}>`);
  }

  return parseSrv3Nodes(pNodes);
}

/** Parse srv3 <p t="ms" d="ms"> nodes into subtitle lines */
function parseSrv3Nodes(pNodes) {
  const lines = [];
  for (const p of pNodes) {
    const startMs = parseInt(p.getAttribute('t') || '0', 10);
    const durMs = parseInt(p.getAttribute('d') || '0', 10);

    const segs = p.querySelectorAll('s');
    let txt;
    if (segs && segs.length > 0) {
      txt = Array.from(segs).map(s => s.textContent || '').join('').trim();
    } else {
      txt = (p.textContent || '').trim();
    }

    txt = decodeHtmlEntities(txt);
    if (!txt) continue;
    lines.push({ start: startMs / 1000, end: (startMs + durMs) / 1000, text: txt });
  }
  if (lines.length === 0) {
    throw new Error('srv3 had <p> nodes but 0 usable lines');
  }
  return lines;
}

/** Fetch subtitles in YouTube's JSON3 format */
async function fetchSubtitleJson3(baseUrl) {
  const url = new URL(baseUrl);
  url.searchParams.set('fmt', 'json3');

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`JSON3 HTTP ${response.status}`);
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error('Response was not valid JSON: ' + text.substring(0, 100));
  }

  if (!data.events || !Array.isArray(data.events)) {
    throw new Error('No events in JSON3 response. Keys: ' + Object.keys(data).join(','));
  }

  const lines = [];
  for (const event of data.events) {
    if (!event.segs) continue;
    const txt = event.segs.map((s) => s.utf8 || '').join('').trim();
    if (!txt || txt === '\n') continue;

    lines.push({
      start: (event.tStartMs || 0) / 1000,
      end: ((event.tStartMs || 0) + (event.dDurationMs || 0)) / 1000,
      text: txt,
    });
  }
  if (lines.length === 0) {
    throw new Error(`JSON3 had ${data.events.length} events but 0 usable lines.`);
  }
  return lines;
}

/** Fetch subtitles in default XML format (fallback) */
async function fetchSubtitleXml(baseUrl) {
  const response = await fetch(baseUrl);
  if (!response.ok) {
    throw new Error(`XML HTTP ${response.status}`);
  }

  const text = await response.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'text/xml');

  // Format 1: Classic <transcript><text start="" dur="">...</text></transcript>
  let textNodes = doc.querySelectorAll('text');

  if (textNodes && textNodes.length > 0) {
    const lines = [];
    for (const node of textNodes) {
      const start = parseFloat(node.getAttribute('start') || '0');
      const dur = parseFloat(node.getAttribute('dur') || '0');
      const txt = decodeHtmlEntities(node.textContent || '');
      if (!txt) continue;
      lines.push({ start, end: start + dur, text: txt });
    }
    return lines;
  }

  // Format 2: Auto-generated <timedtext><body><p t="" d="">...</p></body></timedtext>
  const pNodes = doc.querySelectorAll('body > p');
  if (pNodes && pNodes.length > 0) {
    const lines = [];
    for (const p of pNodes) {
      const startMs = parseInt(p.getAttribute('t') || '0', 10);
      const durMs = parseInt(p.getAttribute('d') || '0', 10);
      const segs = p.querySelectorAll('s');
      let txt;
      if (segs && segs.length > 0) {
        txt = Array.from(segs).map(s => s.textContent || '').join('').trim();
      } else {
        txt = (p.textContent || '').trim();
      }
      txt = decodeHtmlEntities(txt);
      if (!txt) continue;
      lines.push({ start: startMs / 1000, end: (startMs + durMs) / 1000, text: txt });
    }
    return lines;
  }

  throw new Error('No subtitle nodes in XML. Root: <' + (doc.documentElement?.tagName || '?') + '>');
}
