/* ────────────────────────────────────────────────────────
   Hanabira – Subtitle Overlay Manager
   Injects dual subtitle containers onto the video player
   and syncs them with video.currentTime at 100ms intervals.
   Depends on: content-utils.js, content-parsers.js,
               content-tokenizer.js, content-youtube.js,
               content-netflix.js
   ──────────────────────────────────────────────────────── */

const subtitleOverlay = {
  enabled: false,
  bottomContainer: null,
  topContainer: null,
  primaryLines: null,   // [{start, end, text}, ...]
  secondaryLines: null,
  displayInterval: null,
  _lastBottomText: '',
  _lastTopText: '',
  _bottomTextEl: null,  // text wrapper inside bottomContainer
  _topTextEl: null,     // text wrapper inside topContainer
  _currentPrimaryLine: null,  // current active primary subtitle line for mining
  _furiganaEnabled: false,
  _furiganaCache: new Map(),  // cache: plain text → HTML with <ruby> tags
  styles: null, // { primarySize, secondarySize, primaryColor, secondaryColor, bgOpacity, outline }

  // ── Enable / Disable ───────────────────────────────────

  /**
   * Enable the overlay with primary (bottom) and optional secondary (top) tracks.
   * @param {Object|null} primaryTrack   – { baseUrl, languageCode, name }
   * @param {Object|null} secondaryTrack – { baseUrl, languageCode, name }
   * @param {Object|null} styles         – CSS variable overrides
   */
  async enable(primaryTrack, secondaryTrack, styles) {
    this.disable();

    if (styles) this.styles = styles;

    if (!primaryTrack && !secondaryTrack) {
      throw new Error('At least one subtitle track must be selected.');
    }

    console.log('[Hanabira overlay] Enabling...',
      'primary:', primaryTrack?.languageCode || 'none',
      'secondary:', secondaryTrack?.languageCode || 'none');

    // Detect language from primary track (e.g. 'ja', 'ko', 'ja-JP', 'ko-KR')
    if (primaryTrack?.languageCode) {
      const langPrefix = primaryTrack.languageCode.split('-')[0].toLowerCase();
      primaryLanguage = langPrefix === 'ko' ? 'ko' : 'ja';
    } else {
      primaryLanguage = 'ja';
    }
    console.log('[Hanabira overlay] Primary language set to:', primaryLanguage);

    // Fetch subtitle content for both tracks in parallel
    const subtitleFetcher = SITE === 'netflix' ? fetchNetflixSubtitleContent : fetchSubtitleContent;

    const [primaryResult, secondaryResult] = await Promise.allSettled([
      primaryTrack ? subtitleFetcher(primaryTrack.baseUrl, primaryTrack.languageCode, primaryTrack.trackId) : Promise.resolve(null),
      secondaryTrack ? subtitleFetcher(secondaryTrack.baseUrl, secondaryTrack.languageCode, secondaryTrack.trackId) : Promise.resolve(null),
    ]);

    const primaryLines = primaryResult.status === 'fulfilled' ? primaryResult.value : null;
    const secondaryLines = secondaryResult.status === 'fulfilled' ? secondaryResult.value : null;

    if (primaryResult.status === 'rejected') {
      console.error('[Hanabira overlay] Primary track fetch failed:', primaryResult.reason);
    }
    if (secondaryResult.status === 'rejected') {
      console.warn('[Hanabira overlay] Secondary track fetch failed:', secondaryResult.reason);
    }

    if (!primaryLines && !secondaryLines) {
      throw new Error('Failed to load any subtitle tracks. Try switching subtitle languages on the player first.');
    }

    this.primaryLines = primaryLines;
    this.secondaryLines = secondaryLines;

    console.log('[Hanabira overlay] Loaded:',
      'primary lines:', primaryLines?.length || 0,
      'secondary lines:', secondaryLines?.length || 0);

    this._createContainers();

    if (this.styles) this._applyStyleVars();

    // Start the display loop (check currentTime every 100ms)
    this.displayInterval = setInterval(() => this._updateDisplay(), 100);

    this._hideNativeCaptions();
    this.enabled = true;

    // Pre-tokenize primary lines in background for sentence mining
    if (primaryLines && miningManager.enabled) {
      preTokenizeLines(primaryLines).catch(e =>
        console.warn('[Hanabira overlay] Pre-tokenization error:', e));
    }

    return {
      primaryLoaded: !!primaryLines,
      secondaryLoaded: !!secondaryLines,
      primaryCount: primaryLines?.length || 0,
      secondaryCount: secondaryLines?.length || 0,
    };
  },

  /** Remove overlay and clean up all resources */
  disable() {
    this.enabled = false;

    if (this.displayInterval) {
      clearInterval(this.displayInterval);
      this.displayInterval = null;
    }

    if (this.bottomContainer) {
      this.bottomContainer.remove();
      this.bottomContainer = null;
    }
    if (this.topContainer) {
      this.topContainer.remove();
      this.topContainer = null;
    }

    this.primaryLines = null;
    this.secondaryLines = null;
    this._lastBottomText = '';
    this._lastTopText = '';
    this._currentPrimaryLine = null;
    this._bottomTextEl = null;
    this._topTextEl = null;
    this._furiganaEnabled = false;
    this._furiganaCache.clear();
    tokenCache.clear();
    primaryLanguage = 'ja';  // Reset to default

    // Close mining panel if open
    miningManager.close();

    // Clean CSS custom properties from player
    const player = document.querySelector(siteConfig.playerSelector);
    if (player) {
      ['--hanabira-primary-size', '--hanabira-secondary-size',
       '--hanabira-primary-color', '--hanabira-secondary-color',
       '--hanabira-bg-opacity', '--hanabira-outline',
       '--hanabira-vertical-offset', '--hanabira-secondary-vertical-offset'
      ].forEach((prop) => player.style.removeProperty(prop));
    }

    // Clean CSS custom properties from body (Netflix uses body for top container)
    if (SITE === 'netflix') {
      ['--hanabira-secondary-size', '--hanabira-secondary-color',
       '--hanabira-bg-opacity', '--hanabira-outline'
      ].forEach((prop) => document.body.style.removeProperty(prop));
    }

    this._showNativeCaptions();
    console.log('[Hanabira overlay] Disabled');
  },

  // ── Furigana ───────────────────────────────────────────

  /** Enable or disable furigana display above kanji */
  setFurigana(enabled) {
    this._furiganaEnabled = !!enabled;
    this._lastBottomText = '';  // Force re-render
    console.log('[Hanabira overlay] Furigana', this._furiganaEnabled ? 'enabled' : 'disabled');
  },

  /**
   * Fetch furigana HTML from /d-api/v1/convert/furigana.
   * Results are cached in _furiganaCache.
   */
  async _fetchFurigana(text) {
    if (this._furiganaCache.has(text)) return this._furiganaCache.get(text);

    try {
      const resp = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { type: 'FETCH', url: '/d-api/v1/convert/furigana', method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }) },
          (r) => r && r.ok ? resolve(r) : reject(r)
        );
      });
      const data = JSON.parse(resp.body);
      const html = data.furigana || escapeHtml(text);
      this._furiganaCache.set(text, html);
      return html;
    } catch (e) {
      console.warn('[Hanabira overlay] Furigana API error:', e);
      return escapeHtml(text);
    }
  },

  // ── Container Management ───────────────────────────────

  /** Create the two overlay containers and attach them to the player element */
  _createContainers() {
    // Remove stale containers if they somehow survived
    document.getElementById('hanabira-overlay-bottom')?.remove();
    document.getElementById('hanabira-overlay-top')?.remove();

    const player = document.querySelector(siteConfig.playerSelector);
    if (!player) {
      console.warn('[Hanabira overlay] Player container not found');
      return;
    }

    // Bottom container (primary language — e.g. Japanese)
    if (this.primaryLines) {
      this.bottomContainer = document.createElement('div');
      this.bottomContainer.className = 'hanabira-overlay-container hanabira-overlay-bottom';
      this.bottomContainer.id = 'hanabira-overlay-bottom';
      this._bottomTextEl = document.createElement('div');
      this._bottomTextEl.className = 'hanabira-overlay-text-wrap';
      this.bottomContainer.appendChild(this._bottomTextEl);
      player.appendChild(this.bottomContainer);

      // Click delegation for mining tokens
      this.bottomContainer.addEventListener('click', (e) => {
        const tokenEl = e.target.closest('.hanabira-token');
        if (!tokenEl || !miningManager.enabled) return;

        e.stopPropagation();
        e.preventDefault();

        const idx = parseInt(tokenEl.dataset.idx);
        const text = this._lastBottomText;
        const tokens = tokenCache.get(text);
        const line = this._currentPrimaryLine;

        if (!tokens || !line) return;

        // Clear previous active token
        this.bottomContainer.querySelectorAll('.hanabira-token.active')
          .forEach(el => el.classList.remove('active'));
        tokenEl.classList.add('active');

        // Open mining panel for this token
        miningManager.openForToken(tokens[idx], tokens, line, text);
      });
    }

    // Top container (secondary language — e.g. English)
    if (this.secondaryLines) {
      this.topContainer = document.createElement('div');
      this.topContainer.id = 'hanabira-overlay-top';
      this._topTextEl = document.createElement('div');

      // On Netflix, use fixed positioning to bypass overflow:hidden ancestors
      if (SITE === 'netflix') {
        this.topContainer.setAttribute('style', [
          'position: fixed !important',
          'top: 40px !important',
          'left: 50% !important',
          'transform: translateX(-50%) !important',
          'z-index: 2147483647 !important',
          'text-align: center !important',
          'pointer-events: none !important',
          'width: 90% !important',
          'max-width: 900px !important',
          'display: flex !important',
          'justify-content: center !important',
        ].join('; '));
        this._topTextEl.className = 'hanabira-overlay-text-wrap';
        this.topContainer.appendChild(this._topTextEl);
        document.body.appendChild(this.topContainer);
      } else {
        this.topContainer.className = 'hanabira-overlay-container hanabira-overlay-top';
        this._topTextEl.className = 'hanabira-overlay-text-wrap';
        this.topContainer.appendChild(this._topTextEl);
        player.appendChild(this.topContainer);
      }
      console.log('[Hanabira overlay] Top container created.',
        'SITE:', SITE, 'parent:', this.topContainer.parentElement?.tagName,
        'secondary lines:', this.secondaryLines.length);
    }
  },

  // ── Display Loop ───────────────────────────────────────

  /** Called every 100ms — syncs subtitle text with video currentTime */
  _updateDisplay() {
    const video = document.querySelector(siteConfig.videoSelector);
    if (!video) return;

    const currentTime = video.currentTime;

    // Update bottom (primary)
    if (this.primaryLines && this._bottomTextEl) {
      const line = this._findCurrentLine(this.primaryLines, currentTime);
      const text = line ? line.text : '';
      if (text !== this._lastBottomText) {
        this._lastBottomText = text;
        this._currentPrimaryLine = line;
        if (text) {
          this._renderBottomSubtitle(text);
        } else {
          this._bottomTextEl.innerHTML = '';
          this._currentPrimaryLine = null;
        }
      }
    }

    // Update top (secondary)
    if (this.secondaryLines && this._topTextEl) {
      const line = this._findCurrentLine(this.secondaryLines, currentTime);
      const text = line ? line.text : '';
      if (text !== this._lastTopText) {
        this._lastTopText = text;
        this._topTextEl.innerHTML = text
          ? `<span class="hanabira-overlay-text secondary">${escapeHtml(text)}</span>`
          : '';
      }
    }
  },

  /** Render bottom subtitle with optional mining tokens and furigana */
  _renderBottomSubtitle(text) {
    const tokens = tokenCache.get(text);

    if (tokens && tokens.length > 0 && miningManager.enabled) {
      // Render clickable tokens (optionally with furigana)
      const furiClass = this._furiganaEnabled ? ' hanabira-furigana-text' : '';
      this._bottomTextEl.innerHTML = `<span class="hanabira-overlay-text${furiClass}">${
        tokens.map((t, i) => {
          const span = `<span class="hanabira-token" data-idx="${i}" data-dict="${escapeAttr(t.dictionary)}" data-furigana="${escapeAttr(t.furigana)}">${escapeHtml(t.original)}</span>`;
          if (this._furiganaEnabled) {
            const hasFuri = t.furigana && t.furigana !== t.original;
            const rt = hasFuri ? escapeHtml(t.furigana) : '';
            return `<ruby>${span}<rp>(</rp><rt>${rt}</rt><rp>)</rp></ruby>`;
          }
          return span;
        }).join(primaryLanguage === 'ko' ? ' ' : '')
      }</span>`;
    } else if (this._furiganaEnabled && tokens && tokens.length > 0) {
      // Mining off but tokens cached — render furigana (non-clickable)
      this._bottomTextEl.innerHTML = `<span class="hanabira-overlay-text hanabira-furigana-text">${
        tokens.map(t => {
          const safe = escapeHtml(t.original);
          const hasFuri = t.furigana && t.furigana !== t.original;
          const rt = hasFuri ? escapeHtml(t.furigana) : '';
          return `<ruby>${safe}<rp>(</rp><rt>${rt}</rt><rp>)</rp></ruby>`;
        }).join(primaryLanguage === 'ko' ? ' ' : '')
      }</span>`;
    } else if (this._furiganaEnabled) {
      // Furigana on, no tokens → fetch from API (Japanese only; Korean uses tokenizer for romaja)
      if (primaryLanguage === 'ko') {
        // For Korean, just show plain text — romaja is only available via tokenizer
        this._bottomTextEl.innerHTML =
          `<span class="hanabira-overlay-text">${escapeHtml(text)}</span>`;
      } else {
        this._fetchFurigana(text).then(html => {
          if (this._lastBottomText === text) {
            this._bottomTextEl.innerHTML =
              `<span class="hanabira-overlay-text hanabira-furigana-text">${html}</span>`;
          }
        });
        // Show plain text while API loads
        this._bottomTextEl.innerHTML =
          `<span class="hanabira-overlay-text">${escapeHtml(text)}</span>`;
      }
    } else {
      // Plain text (mining off, furigana off)
      this._bottomTextEl.innerHTML =
        `<span class="hanabira-overlay-text">${escapeHtml(text)}</span>`;
    }
  },

  /**
   * Binary search for the subtitle line active at the given time.
   * Lines are sorted by start time.
   */
  _findCurrentLine(lines, time) {
    let lo = 0;
    let hi = lines.length - 1;

    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const line = lines[mid];

      if (time >= line.start && time < line.end) {
        return line;
      } else if (time < line.start) {
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return null;
  },

  // ── Style Management ───────────────────────────────────

  /** Apply CSS custom properties to the player element for live style updates */
  _applyStyleVars() {
    const player = document.querySelector(siteConfig.playerSelector);
    if (!player || !this.styles) return;

    const s = this.styles;
    player.style.setProperty('--hanabira-primary-size', s.primarySize);
    player.style.setProperty('--hanabira-secondary-size', s.secondarySize);
    player.style.setProperty('--hanabira-primary-color', s.primaryColor);
    player.style.setProperty('--hanabira-secondary-color', s.secondaryColor);
    player.style.setProperty('--hanabira-bg-opacity', s.bgOpacity);
    player.style.setProperty('--hanabira-outline', s.outline);
    if (s.verticalOffset != null) {
      player.style.setProperty('--hanabira-vertical-offset', s.verticalOffset + 'px');
    }
    if (s.secondaryVerticalOffset != null) {
      player.style.setProperty('--hanabira-secondary-vertical-offset', s.secondaryVerticalOffset + 'px');
    }

    // On Netflix, the top container is on document.body (not inside player),
    // so CSS custom properties must also be set there for inheritance.
    if (SITE === 'netflix') {
      document.body.style.setProperty('--hanabira-secondary-size', s.secondarySize);
      document.body.style.setProperty('--hanabira-secondary-color', s.secondaryColor);
      document.body.style.setProperty('--hanabira-bg-opacity', s.bgOpacity);
      document.body.style.setProperty('--hanabira-outline', s.outline);

      // Update inline top position on the fixed container
      if (this.topContainer) {
        const baseTop = 40;
        const offset = s.secondaryVerticalOffset != null ? s.secondaryVerticalOffset : 0;
        this.topContainer.style.setProperty('top', (baseTop + offset) + 'px', 'important');
      }
    }
  },

  /** Receive and apply new styles while overlay is active */
  applyStyles(styles) {
    if (styles) {
      this.styles = styles;
      this._applyStyleVars();
    }
  },

  // ── Native Caption Toggle ──────────────────────────────

  /** Hide the site's own caption overlay so it doesn't clash */
  _hideNativeCaptions() {
    const container = document.querySelector(siteConfig.captionSelector);
    if (container) container.style.display = 'none';
  },

  /** Restore the site's caption overlay */
  _showNativeCaptions() {
    const container = document.querySelector(siteConfig.captionSelector);
    if (container) container.style.display = '';
  },
};
