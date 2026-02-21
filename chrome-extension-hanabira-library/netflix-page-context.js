/* ══════════════════════════════════════════════════════════════
   Hanabira – Netflix Page-Context Script  (MAIN world)
   
   Runs in the MAIN world on www.netflix.com/watch* pages.
   Accesses Netflix's internal player API and monkey-patches
   JSON.stringify / JSON.parse to intercept subtitle (timed text)
   track data including WebVTT download URLs.
   
   Communication with the content script (ISOLATED world) is
   via window.postMessage, mirroring the YouTube page-context.js
   pattern used elsewhere in this extension.
   ══════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  // ── Subtitle URL storage ─────────────────────────────────
  // Map<movieId, Map<trackId, url>>
  const storedTracks = new Map();
  // Map<movieId, Array<trackMetadata>>
  const storedTrackMeta = new Map();
  // Track IDs currently being lazy-loaded (used by fetch interceptor)
  let _pendingLazyLoadTrackIds = new Set();

  // ── Netflix Internal API Access ──────────────────────────

  /**
   * Get the Netflix video player API from the global `netflix` object.
   * Netflix exposes its internal React app state on window.netflix.
   */
  function getAPI() {
    try {
      const api = window.netflix?.appContext?.state?.playerApp?.getAPI?.();
      if (!api) {
        // Try alternative paths that Netflix may use in newer versions
        const alt = window.netflix?.appContext?.getPlayerApp?.()?.getAPI?.();
        if (alt) {
          console.log('[Hanabira Netflix] Using alternative API path');
          return alt;
        }
      }
      return api || null;
    } catch (e) {
      console.warn('[Hanabira Netflix] getAPI() failed:', e);
      return null;
    }
  }

  function getVideoPlayer() {
    try {
      return getAPI()?.videoPlayer;
    } catch {
      return null;
    }
  }

  /**
   * Get the active player instance.
   * Netflix can have multiple player sessions; we get the first active one.
   */
  function player() {
    try {
      const vp = getVideoPlayer();
      if (!vp) return null;
      const sessionIds = vp.getAllPlayerSessionIds?.();
      if (!sessionIds?.length) return null;
      return vp.getVideoPlayerBySessionId?.(sessionIds[sessionIds.length - 1]) || null;
    } catch {
      return null;
    }
  }

  /**
   * Get the current movie/episode ID from the URL.
   */
  function getMovieIdFromUrl() {
    const match = location.pathname.match(/\/watch\/(\d+)/);
    return match ? match[1] : null;
  }

  // ── JSON Monkey-Patching ─────────────────────────────────
  // We patch JSON.stringify to inject the 'webvtt-lssdh-ios8' profile
  // into Netflix manifest requests, ensuring WebVTT subtitle URLs
  // are included in the response.
  //
  // We patch JSON.parse to intercept the response and extract
  // subtitle track data + download URLs.

  const _origStringify = JSON.stringify;
  const _origParse = JSON.parse;
  const _origFetch = window.fetch;
  const _manifestPattern = /manifest|licensedManifest/;

  // ── Fetch Interception for Subtitle URLs ─────────────────
  // Netflix may download subtitle files via fetch() without going through
  // JSON.parse. We intercept fetch to capture WebVTT URLs during lazy-loading.
  window.fetch = function (...args) {
    const result = _origFetch.apply(this, args);

    // Only inspect responses when we're actively lazy-loading a track
    if (_pendingLazyLoadTrackIds.size > 0) {
      const url = typeof args[0] === 'string'
        ? args[0]
        : (args[0] instanceof Request ? args[0].url : null);

      if (url && _isLikelySubtitleUrl(url)) {
        result.then(response => {
          try {
            const clone = response.clone();
            clone.text().then(text => {
              if (text && (text.trimStart().startsWith('WEBVTT') || (text.includes('-->') && text.length < 5000000))) {
                const movieId = getMovieIdFromUrl();
                if (movieId) {
                  const urlMap = storedTracks.get(movieId);
                  if (urlMap) {
                    for (const id of _pendingLazyLoadTrackIds) {
                      urlMap.set(id, url);
                    }
                    console.log('[Hanabira Netflix] Captured subtitle URL via fetch intercept:',
                      url.substring(0, 80), 'for tracks:', [..._pendingLazyLoadTrackIds]);
                  }
                }
              }
            }).catch(() => {});
          } catch { /* ignore */ }
        }).catch(() => {});
      }
    }

    return result;
  };

  function _isLikelySubtitleUrl(url) {
    // Netflix subtitle CDN patterns; exclude obvious video/audio segments
    return (url.includes('nflxvideo.net') ||
            url.includes('nflxso.net') ||
            url.includes('assets.nflxext.com')) &&
           !url.includes('.mp4') &&
           !url.includes('.m4s') &&
           !url.includes('.m4a') &&
           !url.includes('.m3u8');
  }

  JSON.stringify = function (value, replacer, space) {
    if (value && typeof value === 'object') {
      try {
        // Make Netflix include all subtitle/dub tracks
        if ('showAllSubDubTracks' in value) {
          value['showAllSubDubTracks'] = true;
        }
        // Inject WebVTT profile so Netflix includes downloadable URLs.
        // Netflix sends manifest requests with a URL field matching 'manifest' or 'licensedManifest'.
        // The profiles array can be nested inside sub-objects of the request payload.
        if (typeof value.url === 'string' && _manifestPattern.test(value.url)) {
          // Inject into all nested objects that have a profiles array
          for (const objectValue of Object.values(value)) {
            if (objectValue && typeof objectValue === 'object' && Array.isArray(objectValue.profiles)) {
              if (!objectValue.profiles.includes('webvtt-lssdh-ios8')) {
                objectValue.profiles.unshift('webvtt-lssdh-ios8');
              }
            }
          }
        }
        // Also check top-level profiles (fallback for different request shapes)
        if (Array.isArray(value.profiles)) {
          if (!value.profiles.includes('webvtt-lssdh-ios8')) {
            value.profiles.push('webvtt-lssdh-ios8');
          }
        }
      } catch {
        // Ignore errors in monkey-patch logic
      }
    }
    return _origStringify.call(this, value, replacer, space);
  };

  JSON.parse = function (text, reviver) {
    const result = _origParse.call(this, text, reviver);
    if (result && typeof result === 'object') {
      try {
        // Direct result with movieId (don't require timedtexttracks — storeSubTrack handles missing data)
        if (result.movieId) {
          storeSubTrack(result);
        }
        // Nested result.result (most common Netflix response shape, same check as asbplayer)
        if (result.result && result.result.movieId) {
          storeSubTrack(result.result);
        }
        // Search one level deeper for new/wrapped API shapes
        if (result.result && typeof result.result === 'object' && !result.result.movieId) {
          for (const val of Object.values(result.result)) {
            if (val && typeof val === 'object' && val.movieId) {
              storeSubTrack(val);
            }
          }
        }
        // Also check result.video (some Netflix API variations)
        if (result.video && result.video.movieId) {
          storeSubTrack(result.video);
        }
      } catch {
        // Ignore errors in interception
      }
    }
    return result;
  };

  /**
   * Extract and store subtitle track data from an intercepted Netflix response.
   * @param {Object} video — Object with movieId and (usually) timedtexttracks array
   */
  function storeSubTrack(video) {
    const movieId = String(video.movieId);
    const tracks = video.timedtexttracks || video.timedTextTracks || [];

    if (tracks.length === 0) {
      // movieId found but no timed text tracks in this response — skip silently
      return;
    }

    if (!storedTracks.has(movieId)) {
      storedTracks.set(movieId, new Map());
    }
    const urlMap = storedTracks.get(movieId);
    const metaList = [];

    for (const track of tracks) {
      if (!track || track.isNoneTrack) continue;

      // Use new_track_id as primary key (matches asbplayer's storage key)
      const trackId = track.new_track_id || track.trackId ||
        `${track.language}_${track.rawTrackType || 'unknown'}`;

      // Try legacy URL extraction first, then current format (same order as asbplayer)
      const url = extractUrlLegacy(track) || extractUrl(track);
      if (url) {
        urlMap.set(trackId, url);
        console.log(`[Hanabira Netflix] URL found for track ${trackId} (${track.language})`);
      } else {
        // Store 'lazy' sentinel — URL can be fetched later by switching active track
        if (!urlMap.has(trackId)) {
          urlMap.set(trackId, 'lazy');
        }
        console.log(`[Hanabira Netflix] No URL for track ${trackId} (${track.language}) — marked lazy`);
      }

      metaList.push({
        trackId,
        language: track.language || '',
        bcp47: track.bcp47 || track.language || '',
        displayName: track.languageDescription || track.language || '',
        isForced: !!track.isForcedNarrative,
        rawTrackType: track.rawTrackType || '',
        url: url || null,
      });
    }

    storedTrackMeta.set(movieId, metaList);
    console.log(`[Hanabira Netflix] Stored ${metaList.length} tracks for movie ${movieId}`,
      `(${Array.from(urlMap.entries()).filter(([,v]) => v !== 'lazy').length} with URLs)`);
  }

  /**
   * Extract the WebVTT download URL from a track's ttDownloadables (legacy format).
   * Legacy Netflix responses use downloadUrls keyed by CDN ID.
   * This is tried FIRST (same order as asbplayer) for backward compatibility.
   */
  function extractUrlLegacy(track) {
    if (track.isForcedNarrative || track.isNoneTrack || !track.cdnlist?.length || !track.ttDownloadables) {
      return null;
    }

    const webvttDL = track.ttDownloadables['webvtt-lssdh-ios8'];
    if (!webvttDL?.downloadUrls) return null;

    // Find the first CDN that has a download URL
    const cdn = track.cdnlist.find(c => webvttDL.downloadUrls[c.id]);
    return cdn ? webvttDL.downloadUrls[cdn.id] : null;
  }

  /**
   * Extract the WebVTT download URL from a track's ttDownloadables (current format).
   * Netflix has multiple URL formats across different API versions:
   *   - Current: ttDownloadables['webvtt-lssdh-ios8'].urls[].url (array of URL objects)
   * We try the primary key, then fallback to any webvtt-like format.
   */
  function extractUrl(track) {
    if (!track.ttDownloadables) return null;

    // Primary format key
    const primary = track.ttDownloadables['webvtt-lssdh-ios8'];
    if (primary) {
      // Newer format: urls array
      if (primary.urls && primary.urls.length > 0) {
        return primary.urls[0].url;
      }
      // Legacy format: downloadUrls keyed by CDN id
      if (primary.downloadUrls) {
        // If there is a cdnlist, use the first matching CDN
        if (track.cdnlist?.length) {
          for (const cdn of track.cdnlist) {
            if (primary.downloadUrls[cdn.id]) {
              return primary.downloadUrls[cdn.id];
            }
          }
        }
        // Otherwise just take the first available URL
        for (const key of Object.keys(primary.downloadUrls)) {
          return primary.downloadUrls[key];
        }
      }
    }

    // Fallback: any webvtt variant
    for (const [formatKey, formatData] of Object.entries(track.ttDownloadables)) {
      if (formatKey.includes('webvtt') && formatData) {
        if (formatData.urls && formatData.urls.length > 0) {
          return formatData.urls[0].url;
        }
        if (formatData.downloadUrls) {
          for (const key of Object.keys(formatData.downloadUrls)) {
            return formatData.downloadUrls[key];
          }
        }
      }
    }

    // Last resort: try ANY downloadable format (DFXP, simplesdh, etc.)
    // The content script will detect and parse the format accordingly.
    for (const [formatKey, formatData] of Object.entries(track.ttDownloadables)) {
      if (!formatData || formatKey.includes('webvtt')) continue; // already tried
      if (formatData.urls && formatData.urls.length > 0) {
        console.log(`[Hanabira Netflix] Using fallback format '${formatKey}' for track`);
        return formatData.urls[0].url;
      }
      if (formatData.downloadUrls) {
        for (const key of Object.keys(formatData.downloadUrls)) {
          console.log(`[Hanabira Netflix] Using fallback format '${formatKey}' (legacy) for track`);
          return formatData.downloadUrls[key];
        }
      }
    }

    return null;
  }

  // ── Build Track List for Content Script ──────────────────

  /**
   * Build the list of available subtitle tracks for the current video.
   * Combines data from the Netflix player API with stored download URLs.
   */
  function buildTrackList() {
    const movieId = getMovieIdFromUrl();
    if (!movieId) {
      console.warn('[Hanabira Netflix] buildTrackList: No movieId from URL');
      return { tracks: [], movieId: null, title: '' };
    }

    const p = player();
    const title = determineTitle(p, movieId);

    // First try: use stored metadata from intercepted JSON
    const meta = storedTrackMeta.get(movieId);
    const urlMap = storedTracks.get(movieId) || new Map();

    console.log(`[Hanabira Netflix] buildTrackList: movieId=${movieId}, storedMeta=${meta?.length || 0}, storedUrls=${urlMap.size}, playerAvailable=${!!p}`);

    if (meta && meta.length > 0) {
      const tracks = meta
        .filter(t => !t.isForced) // Skip forced narrative tracks
        .map(t => {
          // Get URL from metadata or stored map, but filter out 'lazy' sentinel
          let url = t.url || urlMap.get(t.trackId) || null;
          if (url === 'lazy') url = null;
          return {
            trackId: t.trackId,
            languageCode: t.bcp47 || t.language,
            name: t.displayName,
            url,
            isAutoGenerated: false,
            source: 'netflix',
          };
        });
      return { tracks, movieId, title };
    }

    // Fallback: try the player API's getTimedTextTrackList
    if (p) {
      try {
        const apiTracks = p.getTimedTextTrackList?.() || [];
        console.log(`[Hanabira Netflix] Player API returned ${apiTracks.length} tracks (fallback path)`);
        const tracks = apiTracks
          .filter(t => !t.isNoneTrack && !t.isForcedNarrative)
          .map(t => {
            // Look up URL by trackId first, then by new_track_id (stored key)
            const trackId = t.trackId || t.new_track_id || `${t.bcp47}_${t.type || 'subtitles'}`;
            let url = urlMap.get(trackId) || urlMap.get(t.new_track_id) || urlMap.get(t.trackId) || null;
            if (url === 'lazy') url = null;
            return {
              trackId,
              languageCode: t.bcp47 || t.language || '',
              name: t.displayName || t.language || '',
              url,
              isAutoGenerated: false,
              source: 'netflix',
            };
          });
        return { tracks, movieId, title };
      } catch (e) {
        console.warn('[Hanabira Netflix] Player API fallback failed:', e);
      }
    }

    return { tracks: [], movieId, title };
  }

  /**
   * Attempt to lazy-load the subtitle URL for a specific track
   * by temporarily switching the active timed text track.
   */
  async function fetchUrlForTrack(trackId) {
    const movieId = getMovieIdFromUrl();
    if (!movieId) return null;

    const urlMap = storedTracks.get(movieId);
    const existingUrl = urlMap?.get(trackId);
    // Return if we already have a real URL (not the 'lazy' sentinel)
    if (existingUrl && existingUrl !== 'lazy') return existingUrl;

    // Try switching the active subtitle track to trigger a download
    const p = player();
    if (!p) {
      console.warn('[Hanabira Netflix] No player available for lazy-loading track:', trackId);
      return null;
    }

    try {
      const currentTrack = p.getTimedTextTrack?.();
      const allTracks = p.getTimedTextTrackList?.() || [];
      const target = allTracks.find(t =>
        (t.trackId === trackId || t.new_track_id === trackId ||
         t.bcp47 === trackId || t.language === trackId));

      if (!target) {
        console.warn('[Hanabira Netflix] Could not find track in player list:', trackId,
          'Available:', allTracks.map(t => `${t.trackId}/${t.new_track_id}/${t.bcp47}`).join(', '));
        return null;
      }
      console.log('[Hanabira Netflix] Lazy-loading track:', trackId, '→ switching to', target.trackId || target.new_track_id);

      // Check both by the requested trackId AND by the target's actual IDs
      const idsToCheck = new Set([trackId]);
      if (target.trackId) idsToCheck.add(target.trackId);
      if (target.new_track_id) idsToCheck.add(target.new_track_id);
      if (target.bcp47) idsToCheck.add(target.bcp47);

      // Set pending lazy-load IDs so the fetch() interceptor can capture URLs
      _pendingLazyLoadTrackIds = new Set(idsToCheck);

      // Switch to the target track temporarily
      p.setTimedTextTrack?.(target);

      // Poll for the URL to appear (up to 8 seconds)
      for (let i = 0; i < 80; i++) {
        await new Promise(r => setTimeout(r, 100));
        const map = storedTracks.get(movieId);
        if (map) {
          for (const id of idsToCheck) {
            const url = map.get(id);
            if (url && url !== 'lazy') {
              console.log('[Hanabira Netflix] Lazy-load succeeded for', trackId, '→', url.substring(0, 80) + '...');
              _pendingLazyLoadTrackIds.clear();
              // Revert to original track
              if (currentTrack) p.setTimedTextTrack?.(currentTrack);
              return url;
            }
          }
        }
      }

      _pendingLazyLoadTrackIds.clear();
      // Revert even if we didn't find the URL
      if (currentTrack) p.setTimedTextTrack?.(currentTrack);
    } catch (e) {
      console.warn('[Hanabira Netflix] Failed to lazy-load track URL:', e);
    }

    return null;
  }

  /**
   * Determine the video title (including episode info for series).
   */
  function determineTitle(p, movieId) {
    try {
      if (!p) return '';
      const api = getAPI();
      if (!api) return '';

      const metadata = api.getVideoMetadataByVideoId?.(movieId);
      if (!metadata) return '';

      const currentVideo = metadata.getCurrentVideo?.();
      if (!currentVideo) return '';

      const title = currentVideo.getTitle?.() || '';
      // For episodes, include season/episode info
      if (currentVideo.isEpisodic?.() || metadata.isEpisodic?.()) {
        const season = currentVideo.getSeason?.()?.seq || '';
        const episode = currentVideo.getEpisodeNumber?.() || currentVideo.seq || '';
        const seriesTitle = metadata.getTitle?.() || '';
        if (seriesTitle && season && episode) {
          return `${seriesTitle} S${season}E${episode} - ${title}`;
        }
        if (seriesTitle) {
          return `${seriesTitle} - ${title}`;
        }
      }
      return title;
    } catch {
      return '';
    }
  }

  // ── Player Control ───────────────────────────────────────
  // Netflix doesn't respond well to direct video.currentTime manipulation.
  // We use the internal API for seek, play, and pause.

  function netflixSeek(timeMs) {
    try {
      player()?.seek?.(timeMs);
    } catch (e) {
      console.warn('[Hanabira Netflix] Seek failed:', e);
    }
  }

  function netflixPlay() {
    try {
      player()?.play?.();
    } catch (e) {
      console.warn('[Hanabira Netflix] Play failed:', e);
    }
  }

  function netflixPause() {
    try {
      player()?.pause?.();
    } catch (e) {
      console.warn('[Hanabira Netflix] Pause failed:', e);
    }
  }

  // ── Communication with Content Script (ISOLATED world) ──
  // Follows the same postMessage pattern as page-context.js for YouTube.

  function sendResponse(type, data) {
    window.postMessage({
      direction: 'hanabira-from-page',
      source: 'netflix',
      type,
      ...data,
    }, '*');
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.direction !== 'hanabira-to-page') return;
    if (msg.target && msg.target !== 'netflix') return;

    switch (msg.type) {
      case 'hanabira-netflix-get-tracks': {
        console.log('[Hanabira Netflix] Track request received from content script');
        const result = buildTrackList();
        console.log(`[Hanabira Netflix] Responding with ${result.tracks.length} tracks, movieId=${result.movieId}`);
        sendResponse('hanabira-netflix-tracks', {
          tracks: result.tracks,
          movieId: result.movieId,
          title: result.title,
        });
        break;
      }

      case 'hanabira-netflix-get-url': {
        const url = await fetchUrlForTrack(msg.trackId);
        sendResponse('hanabira-netflix-url', {
          trackId: msg.trackId,
          url,
        });
        break;
      }

      case 'hanabira-netflix-get-video-info': {
        const movieId = getMovieIdFromUrl();
        const p = player();
        const title = determineTitle(p, movieId);
        sendResponse('hanabira-netflix-video-info', {
          movieId,
          title,
          url: location.href,
        });
        break;
      }

      case 'hanabira-netflix-seek': {
        netflixSeek(msg.timeMs);
        break;
      }

      case 'hanabira-netflix-play': {
        netflixPlay();
        break;
      }

      case 'hanabira-netflix-pause': {
        netflixPause();
        break;
      }
    }
  });

  // ── Precise Seeking Override ─────────────────────────────
  // Netflix normally doesn't allow precise seeking. We use a Proxy
  // on Function.prototype.apply to intercept preciseSeeking checks
  // and return true. This is the same Proxy-based approach used by
  // asbplayer — much safer than replacing .apply outright, since
  // calling .toString() on every .apply() invocation can throw for
  // Proxied functions and crash the page.

  try {
    Function.prototype.apply = new Proxy(Function.prototype.apply, {
      apply: function (target, originalThis, args) {
        try {
          if (args && args[1] && typeof args[1][0] === 'string') {
            const property = args[1][0];
            if (
              property === 'preciseSeeking' ||
              property === 'preciseseeking' ||
              property === 'preciseseekingontwocoredevice'
            ) {
              return true;
            }
          }
        } catch {
          // Ignore errors in the check — fall through to original behavior
        }
        return Reflect.apply(target, originalThis, args);
      },
    });
  } catch (e) {
    console.warn('[Hanabira Netflix] Could not override preciseSeeking:', e);
  }

  console.log('[Hanabira Netflix] Page context script loaded (MAIN world)');
})();
