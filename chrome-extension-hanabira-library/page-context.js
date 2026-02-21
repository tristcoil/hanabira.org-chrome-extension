/* ────────────────────────────────────────────────────────
   Hanabira – Page Context Script (runs in MAIN world)
   Has access to YouTube's JS variables & player API.
   Communicates with content.js via window.postMessage
   (CustomEvent.detail does NOT cross world boundaries).

   Approach inspired by asbplayer:
   1. Android InnerTube API (primary) – POST to /youtubei/v1/player
      with Android client context to get fresh caption tracks.
   2. Fresh page re-fetch (fallback) – fetch(location.href) and parse
      ytInitialPlayerResponse from the fresh HTML.
   ──────────────────────────────────────────────────────── */

// ── Video ID detection ────────────────────────────────────
function inferVideoId() {
  const pathname = window.location.pathname;
  if (pathname) {
    const match = /\/(shorts|embed)\/([^/?#]+)/.exec(pathname);
    if (match) return match[2];
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('v') || undefined;
}

// ── Method 1: Android InnerTube API ───────────────────────
// POSTs to YouTube's internal player API spoofing an Android client.
// Returns fresh caption tracks with valid (non-expired) baseUrls.
async function androidInnerTubeTracks(videoId) {
  try {
    const apiKey = window.ytcfg?.get?.('INNERTUBE_API_KEY');
    if (!apiKey) {
      console.warn('[Hanabira page] No INNERTUBE_API_KEY found, ytcfg:', typeof window.ytcfg);
      return undefined;
    }

    const host = window.location.host;
    const hl = window.ytcfg?.get?.('HL') || 'en';
    console.log('[Hanabira page] Calling InnerTube API for video:', videoId, 'key:', apiKey.substring(0, 8) + '...');

    const resp = await fetch(`https://${host}/youtubei/v1/player?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            hl: hl,
          },
        },
        videoId: videoId,
      }),
    });

    if (!resp.ok) {
      console.warn('[Hanabira page] InnerTube API HTTP', resp.status);
      return undefined;
    }

    const payload = await resp.json();
    const basename = payload?.videoDetails?.title || document.title;

    // Check for playability issues
    if (payload?.playabilityStatus?.status !== 'OK') {
      console.warn('[Hanabira page] InnerTube playability:', payload?.playabilityStatus?.status, payload?.playabilityStatus?.reason);
    }

    if (typeof payload?.captions?.playerCaptionsTracklistRenderer?.captionTracks !== 'object') {
      console.log('[Hanabira page] InnerTube response has no captionTracks');
      return { basename, tracks: undefined };
    }

    const tracks = payload.captions.playerCaptionsTracklistRenderer.captionTracks;
    console.log('[Hanabira page] InnerTube returned', tracks.length, 'tracks');
    return { basename, tracks };
  } catch (e) {
    console.error('[Hanabira page] InnerTube error:', e.message);
    return undefined;
  }
}

// ── Method 2: Fresh page re-fetch ─────────────────────────
// Re-fetches the current page URL to get fresh HTML, then extracts
// ytInitialPlayerResponse from <script> tags using Function constructor.
// Handles YouTube's TrustedTypes CSP policy (needed for new Function()).
async function fetchFreshPlayerContext() {
  try {
    // Handle TrustedTypes CSP (YouTube uses TrustedTypes)
    var trustedPolicy = undefined;
    if (typeof window.trustedTypes !== 'undefined' && window.trustedTypes) {
      try {
        if (window.trustedTypes.defaultPolicy === null) {
          window.trustedTypes.createPolicy('default', {
            createHTML: function(s) { return s; },
            createScript: function(s) { return s; },
            createScriptURL: function(s) { return s; },
          });
        }
        trustedPolicy = window.trustedTypes.createPolicy('hanabiraPassThrough', {
          createHTML: function(s) { return s; },
          createScript: function(s) { return s; },
        });
      } catch (tpErr) {
        console.warn('[Hanabira page] TrustedTypes policy creation failed:', tpErr.message);
      }
    }

    const webResponse = await fetch(window.location.href);
    if (!webResponse.ok) {
      console.warn('[Hanabira page] Page re-fetch HTTP', webResponse.status);
      return undefined;
    }

    var pageString = await webResponse.text();
    if (trustedPolicy) {
      pageString = trustedPolicy.createHTML(pageString);
    }

    const page = new DOMParser().parseFromString(pageString, 'text/html');
    const scriptElements = page.body.querySelectorAll('script');

    for (var i = 0; i < scriptElements.length; i++) {
      var elm = scriptElements[i];
      if (elm.textContent && elm.textContent.includes('ytInitialPlayerResponse')) {
        try {
          var scriptString = elm.textContent + '; return ytInitialPlayerResponse;';
          if (trustedPolicy) {
            scriptString = trustedPolicy.createScript(scriptString);
          }
          var context = new Function(scriptString)();
          if (context) {
            console.log('[Hanabira page] Fresh page re-fetch got player context');
            return context;
          }
        } catch (fnErr) {
          console.warn('[Hanabira page] Function constructor failed:', fnErr.message);
        }
      }
    }

    // Alternative: try regex extraction (no eval needed, CSP-safe)
    console.log('[Hanabira page] Trying regex extraction from fresh HTML...');
    var rawText = typeof pageString === 'string' ? pageString : await fetch(window.location.href).then(r => r.text());
    var match = rawText.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*(?:var|let|const|<\/script>)/s);
    if (match) {
      try {
        var parsed = JSON.parse(match[1]);
        console.log('[Hanabira page] Regex extraction succeeded');
        return parsed;
      } catch (_) { /* ignore */ }
    }

    console.warn('[Hanabira page] No ytInitialPlayerResponse in fresh HTML');
    return undefined;
  } catch (e) {
    console.error('[Hanabira page] Page re-fetch error:', e.message);
    return undefined;
  }
}

async function freshPageTracks(videoId) {
  const playerContext = await fetchFreshPlayerContext();
  if (!playerContext) return undefined;

  const basename = playerContext?.videoDetails?.title || document.title;
  const captionTracks = playerContext?.captions?.playerCaptionsTracklistRenderer?.captionTracks;

  if (!captionTracks || captionTracks.length === 0) {
    return { basename, tracks: undefined };
  }

  // Ensure baseUrls have the full host
  const tracks = captionTracks.map(function(track) {
    var baseUrl = track.baseUrl;
    if (baseUrl && baseUrl.startsWith('/')) {
      track.baseUrl = 'https://' + window.location.host + baseUrl;
    }
    return track;
  });

  console.log('[Hanabira page] Fresh page returned', tracks.length, 'tracks');
  return { basename, tracks };
}

// ── Method 3 (bonus): Live player API ─────────────────────
// Try the YouTube player's getPlayerResponse() as a last resort.
function livePlayerTracks() {
  try {
    var player = document.getElementById('movie_player');
    if (player && typeof player.getPlayerResponse === 'function') {
      var pr = player.getPlayerResponse();
      if (pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer) {
        var tracks = pr.captions.playerCaptionsTracklistRenderer.captionTracks;
        if (tracks && tracks.length > 0) {
          console.log('[Hanabira page] Live player API returned', tracks.length, 'tracks');
          return { basename: pr?.videoDetails?.title || document.title, tracks: tracks };
        }
      }
    }
  } catch (e) {
    console.warn('[Hanabira page] Live player API error:', e.message);
  }
  return undefined;
}

// ── Orchestrator: try methods in order ────────────────────
async function publishCurrentTracks() {
  var response = { error: '', basename: '', tracks: [] };
  var videoId;

  try {
    videoId = inferVideoId();
    if (!videoId) {
      response.error = 'Could not determine video ID';
      sendResponse(response);
      return;
    }

    var basename = '';
    var tracks;

    // Primary: Android InnerTube API
    var innerTubeInfo = await androidInnerTubeTracks(videoId);
    if (innerTubeInfo) {
      basename = innerTubeInfo.basename || '';
      tracks = innerTubeInfo.tracks;
    }

    // Fallback 1: Fresh page re-fetch
    if (!tracks) {
      console.log('[Hanabira page] InnerTube had no tracks, trying fresh page re-fetch...');
      var freshInfo = await freshPageTracks(videoId);
      if (freshInfo) {
        basename = basename || freshInfo.basename || '';
        tracks = freshInfo.tracks;
      }
    }

    // Fallback 2: Live player API
    if (!tracks) {
      console.log('[Hanabira page] Fresh page had no tracks, trying live player API...');
      var liveInfo = livePlayerTracks();
      if (liveInfo) {
        basename = basename || liveInfo.basename || '';
        tracks = liveInfo.tracks;
      }
    }

    response.basename = basename || document.title;
    response.tracks = tracks ? JSON.parse(JSON.stringify(tracks)) : [];
    console.log('[Hanabira page] Final response:', response.tracks.length, 'tracks, error:', response.error || 'none');

  } catch (e) {
    console.error('[Hanabira page] publishCurrentTracks error:', e.message);
    response.error = e.message;
  }

  sendResponse(response);
  return videoId;
}

// ── Send response to content.js via postMessage ───────────
// postMessage uses structured cloning which crosses MAIN↔ISOLATED world boundary.
// CustomEvent.detail does NOT cross this boundary (will be null in content script).
function sendResponse(response) {
  window.postMessage({
    direction: 'hanabira-from-page',
    type: 'SUBTITLE_TRACKS_RESPONSE',
    data: response,
  }, '*');
}

// ── Listen for requests from content.js ───────────────────
// CustomEvent signaling works cross-world (event fires), just detail is null.
document.addEventListener('hanabira-get-synced-data', async function() {
  console.log('[Hanabira page] Received hanabira-get-synced-data CustomEvent');
  await publishCurrentTracks();
});

// Also listen via postMessage (belt-and-suspenders)
window.addEventListener('message', function(event) {
  if (event.source !== window) return;
  if (!event.data || event.data.direction !== 'hanabira-to-page') return;
  if (event.data.action === 'GET_CAPTION_TRACKS') {
    console.log('[Hanabira page] Received GET_CAPTION_TRACKS via postMessage');
    publishCurrentTracks();
  }
});

console.log('[Hanabira page-context] Loaded (InnerTube + fresh re-fetch + live player)');
