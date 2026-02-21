/* ────────────────────────────────────────────────────────
   Hanabira – Sentence Mining Manager
   Floating panel for word lookup, translation, and
   save-to-SRS from the subtitle overlay.
   Depends on: content-utils.js, content-overlay.js,
               content-youtube.js, content-netflix.js
   ──────────────────────────────────────────────────────── */

const miningManager = {
  enabled: false,
  panel: null,
  currentToken: null,
  currentLine: null,
  currentSentence: null,
  jmdictData: null,
  jlptLevel: null,
  savedWords: new Set(),
  jwt: null,
  _translationText: '',  // filled by DeepL/GPT buttons

  // ── Enable / Disable ───────────────────────────────────

  /** Enable mining mode */
  enable(jwt) {
    this.enabled = true;
    if (jwt) this.jwt = jwt;
    // If overlay is already active, start pre-tokenization
    if (subtitleOverlay.enabled && subtitleOverlay.primaryLines) {
      preTokenizeLines(subtitleOverlay.primaryLines).catch(() => {});
    }
    console.log('[Hanabira mining] Enabled');
  },

  /** Disable mining mode */
  disable() {
    this.enabled = false;
    this.close();
    console.log('[Hanabira mining] Disabled');
  },

  // ── Panel Lifecycle ────────────────────────────────────

  /** Open the mining panel for a clicked token */
  async openForToken(token, allTokens, line, sentenceText) {
    this.currentToken = token;
    this.currentLine = line;
    this.currentSentence = sentenceText;
    this.jmdictData = null;
    this.jlptLevel = null;

    this._ensurePanel();
    this._showLoading(token);

    // Find matching English translation from secondary track
    const englishLine = this._findMatchingSecondaryLine(line);

    let jmdict, jlpt;

    if (primaryLanguage === 'ko') {
      // Korean: dictionary definitions are already embedded in the token by the parser
      jmdict = this._extractKoreanDictData(token);
      jlpt = null; // No JLPT for Korean (TOPIK could be added later)
    } else {
      // Japanese: fetch from JMDict + JLPT endpoints in parallel
      [jmdict, jlpt] = await Promise.all([
        this._lookupJMDict(token.dictionary),
        this._lookupJLPT(token.dictionary),
      ]);
    }

    this.jmdictData = jmdict;
    this.jlptLevel = jlpt;

    this._render(token, jmdict, jlpt, sentenceText, englishLine);
  },

  /** Close the mining panel */
  close() {
    if (this.panel) {
      this.panel.classList.remove('visible');
    }
    const bottom = document.getElementById('hanabira-overlay-bottom');
    if (bottom) {
      bottom.querySelectorAll('.hanabira-token.active')
        .forEach(el => el.classList.remove('active'));
    }
  },

  // ── Panel Setup ────────────────────────────────────────

  _ensurePanel() {
    if (this.panel) {
      this.panel.classList.add('visible');
      return;
    }

    const player = document.querySelector(siteConfig.playerSelector);
    if (!player) return;

    this.panel = document.createElement('div');
    this.panel.id = 'hanabira-mining-panel';
    this.panel.className = 'hanabira-mining-panel';
    player.appendChild(this.panel);

    // Close on Escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.panel?.classList.contains('visible')) {
        this.close();
      }
    });

    // Close on click outside
    document.addEventListener('click', (e) => {
      if (this.panel?.classList.contains('visible') &&
          !this.panel.contains(e.target) &&
          !e.target.closest('.hanabira-token')) {
        this.close();
      }
    });

    this.panel.classList.add('visible');
  },

  _showLoading(token) {
    this.panel.innerHTML = `
      <div class="mining-panel-content">
        <div class="mining-header">
          <div class="mining-word-group">
            <span class="mining-word">${escapeHtml(token.original)}</span>
            ${token.furigana ? `<span class="mining-reading">${escapeHtml(token.furigana)}</span>` : ''}
          </div>
          <button class="mining-close" aria-label="Close"><svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg></button>
        </div>
        <div class="mining-body">
          <div class="mining-loading">
            <span class="mining-spinner"></span> Looking up…
          </div>
        </div>
      </div>
    `;
    this.panel.querySelector('.mining-close').addEventListener('click', () => this.close());
  },

  // ── Panel Rendering ────────────────────────────────────

  _render(token, jmdict, jlpt, sentence, englishLine) {
    const meanings = jmdict?.englishTranslations?.join('; ') || 'No definition found';
    const reading = primaryLanguage === 'ko'
      ? (jmdict?.romaja || token._koreanMeta?.romaja || '')
      : (jmdict?.hiragana || token.furigana || '');
    const jlptBadge = jlpt ? `<span class="mining-jlpt mining-jlpt-${jlpt.toLowerCase()}">${jlpt.replace('JLPT_', '')}</span>` : '';
    const posBadge = primaryLanguage === 'ko' && token._koreanMeta?.pos
      ? `<span class="mining-pos-badge">${escapeHtml(token._koreanMeta.pos)}</span>`
      : '';
    const alreadySaved = this.savedWords.has(token.dictionary);

    const videoUrl = window.location.href.split('&list=')[0];
    const startTime = this.currentLine?.start || 0;

    this._translationText = '';

    const videoMeta = this._getVideoMeta();

    this.panel.innerHTML = `
      <div class="mining-panel-content">
        <div class="mining-header">
          <div class="mining-word-group">
            <span class="mining-word">${escapeHtml(token.original)}</span>
            ${reading ? `<span class="mining-reading">${escapeHtml(reading)}</span>` : ''}
            ${token.dictionary !== token.original ? `<span class="mining-dict-form">(${escapeHtml(token.dictionary)})</span>` : ''}
            ${jlptBadge}
            ${posBadge}
          </div>
          <button class="mining-close" aria-label="Close"><svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg></button>
        </div>
        <div class="mining-body">
          <div class="mining-meaning">${escapeHtml(meanings)}</div>
          <div class="mining-sentence-group">
            <div class="mining-sentence mining-sentence-ja">
              <span class="mining-sentence-icon"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z"/></svg></span>
              <span>${escapeHtml(sentence)}</span>
            </div>
            ${englishLine ? `
              <div class="mining-sentence mining-sentence-en">
                <span class="mining-sentence-icon"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9"/></svg></span>
                <span>${escapeHtml(englishLine.text)}</span>
              </div>
            ` : ''}
          </div>
          <!-- Translation section -->
          <div class="mining-translate-section">
            <div class="mining-translate-row">
              <span class="mining-translate-label">Translate:</span>
              <button class="mining-translate-btn mining-btn-deepl" title="Translate with DeepL">
                <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129"/></svg>
                DeepL
              </button>
              <button class="mining-translate-btn mining-btn-gpt" title="Translate with GPT">
                <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/></svg>
                GPT
              </button>
            </div>
            <div class="mining-translate-result" style="display:none;"></div>
          </div>
        </div>
        <div class="mining-footer">
          <div class="mining-status-group">
            <span class="mining-status-label">Status:</span>
            <button class="mining-status-btn" data-status="unknown" title="Unknown">
              <svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01"/></svg>
              Unknown
            </button>
            <button class="mining-status-btn" data-status="seen" title="Seen">
              <svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
              Seen
            </button>
            <button class="mining-status-btn" data-status="known" title="Known">
              <svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              Known
            </button>
          </div>
          <div class="mining-footer-actions">
            <select class="mining-difficulty" aria-label="Difficulty">
            <option value="unknown">Difficulty…</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
          <button class="mining-save-btn ${alreadySaved ? 'saved' : ''}" ${alreadySaved ? 'disabled' : ''}>
            ${alreadySaved
              ? '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="vertical-align:-2px"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg> Saved'
              : '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="vertical-align:-2px"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4"/></svg> Save Card'}
          </button>
          </div>
        </div>
      </div>
    `;

    // Wire up event listeners
    this.panel.querySelector('.mining-close').addEventListener('click', () => this.close());

    // Status button group
    this.panel.querySelectorAll('.mining-status-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.panel.querySelectorAll('.mining-status-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    // Translation buttons
    this.panel.querySelector('.mining-btn-deepl').addEventListener('click', () => {
      this._translate('deepl', sentence);
    });
    this.panel.querySelector('.mining-btn-gpt').addEventListener('click', () => {
      this._translate('gpt', sentence);
    });

    if (!alreadySaved) {
      this.panel.querySelector('.mining-save-btn').addEventListener('click', () => {
        this._saveCard(token, jmdict, jlpt, sentence, englishLine, videoUrl, startTime, videoMeta);
      });
    }
  },

  // ── Data Lookups ───────────────────────────────────────

  _findMatchingSecondaryLine(primaryLine) {
    if (!subtitleOverlay.secondaryLines || !primaryLine) return null;
    const midpoint = (primaryLine.start + primaryLine.end) / 2;
    return subtitleOverlay._findCurrentLine(subtitleOverlay.secondaryLines, midpoint);
  },

  async _lookupJMDict(word) {
    try {
      return await apiFetch(`${HANABIRA_URL}/d-api/v1/simple-vocabulary/${encodeURIComponent(word)}`);
    } catch (e) {
      console.warn('[Hanabira mining] JMDict lookup failed:', e);
      return null;
    }
  },

  async _lookupJLPT(word) {
    try {
      const data = await apiFetch(`${HANABIRA_URL}/e-api/v1/jlpt-lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ words: [word] }),
      });
      const result = data?.results?.[0];
      return result?.found ? result.jlpt_level : null;
    } catch (e) {
      console.warn('[Hanabira mining] JLPT lookup failed:', e);
      return null;
    }
  },

  /**
   * Extract dictionary data from a Korean token's embedded _koreanMeta.
   * The Korean parser already resolves cc-kedict definitions during tokenization,
   * so we just reshape the data to match the JMDict-like interface the panel expects:
   * { englishTranslations: string[], hiragana: string, romaja: string, partOfSpeech: string[] }
   *
   * For tokens without dictionary entries (proper nouns, loanwords, etc.),
   * returns a helpful POS-based description instead of null.
   */
  _extractKoreanDictData(token) {
    const meta = token._koreanMeta;
    if (!meta) return null;

    // If we have dictionary entries, extract them normally
    if (!meta.noDictionary && meta.dictionaryEntries) {
      const entries = meta.dictionaryEntries;
      const allDefs = [];
      const allPos = [];
      for (const entry of entries) {
        if (entry.pos) allPos.push(entry.pos);
        if (entry.definitions) {
          for (const d of entry.definitions) {
            if (d.definition) allDefs.push(d.definition);
          }
        }
      }

      if (allDefs.length > 0) {
        return {
          englishTranslations: allDefs,
          hiragana: '',
          romaja: meta.romaja || '',
          partOfSpeech: allPos,
          _koreanEntries: entries,
        };
      }
    }

    // No dictionary entry — provide a helpful POS-based fallback description
    const pos = meta.pos || '';
    const romaja = meta.romaja || '';
    const fallbackDesc = this._koreanPosFallback(token.original, pos, romaja);

    return {
      englishTranslations: [fallbackDesc],
      hiragana: '',
      romaja: romaja,
      partOfSpeech: [pos],
      _noDictionary: true,    // Flag so save-card can skip or tag differently
    };
  },

  /**
   * Generate a human-friendly fallback description for Korean tokens
   * that have no dictionary entry, based on POS tag and romanization.
   */
  _koreanPosFallback(word, pos, romaja) {
    // Proper noun — most common case for missing dict entries (names, places, brands)
    if (pos === 'proper noun' || pos === 'NNP') {
      // Many "proper nouns" in subtitles are actually loanwords used as titles/brands
      // Check if the romaja looks like it could be an English loanword
      const loanGuess = this._guessLoanword(romaja);
      if (loanGuess) {
        return `Likely loanword from English: "${loanGuess}" (tagged as proper noun)`;
      }
      return `Proper noun (name/title) — romanized: "${romaja || word}"`;
    }
    // Foreign/loanword — romanized foreign word
    if (pos === 'foreign word' || pos === 'SL' || pos === 'foreign') {
      const loanGuess = this._guessLoanword(romaja);
      if (loanGuess) {
        return `Loanword from English: "${loanGuess}"`;
      }
      return `Foreign word — "${romaja || word}"`;
    }
    // Number
    if (pos === 'number' || pos === 'SN') {
      return `Number — ${word}`;
    }
    // Punctuation / symbols
    if (['SF', 'SP', 'SSC', 'SSO', 'SY', 'punctuation', 'symbol'].includes(pos)) {
      return `Punctuation / symbol`;
    }
    // Generic fallback with POS context
    if (pos) {
      return `No dictionary entry (${pos})`;
    }
    return 'No dictionary entry available';
  },

  /**
   * Try to guess the English loanword from Korean romanization.
   * Common Korean loanwords have predictable romaja patterns.
   * Returns the likely English word or null.
   */
  _guessLoanword(romaja) {
    if (!romaja || romaja.length < 2) return null;
    const r = romaja.toLowerCase().replace(/[^a-z]/g, '');
    // Map of common Korean romanizations → English words
    const loanMap = {
      'seulrou': 'slow', 'seuro': 'slow',
      'paskaeseuteu': 'podcast', 'patkaeseudeu': 'podcast',
      'nyuseu': 'news', 'nyujeu': 'news',
      'konseoteu': 'concert',
      'keompyuteo': 'computer',
      'inteonet': 'internet', 'inteones': 'internet',
      'tisyeocheu': 't-shirt',
      'kamera': 'camera',
      'teuksi': 'taxi', 'taeksi': 'taxi',
      'beoseu': 'bus', 'boseu': 'bus',
      'hoteru': 'hotel', 'hotel': 'hotel',
      'syoping': 'shopping',
      'pati': 'party',
      'dijain': 'design', 'dijaein': 'design',
      'kontencheu': 'content', 'kontenseu': 'content',
      'peurogeurae': 'program', 'peulogeulaem': 'program',
      'geim': 'game', 'keim': 'game',
      'seupocheu': 'sports',
      'eneoJi': 'energy', 'eneoji': 'energy',
      'mesiji': 'message', 'mesejeu': 'message',
      'taim': 'time',
      'teurendeu': 'trend',
      'seutail': 'style', 'seutayil': 'style',
      'midieo': 'media',
      'derama': 'drama',
      'teim': 'team', 'tim': 'team',
      'peurojekteu': 'project',
      'siseutem': 'system',
      'seobisheu': 'service', 'seobiseu': 'service',
      'peullaetopm': 'platform', 'peullaespom': 'platform',
      'aidieo': 'idea',
      'komyunikeiSeon': 'communication',
      'beulaendeu': 'brand',
      'peullaeN': 'plan',
      'maketI ng': 'marketing', 'maketing': 'marketing',
      'kolraep': 'collab',
      'raibeu': 'live', 'laibeu': 'live',
      'seuteuriming': 'streaming', 'seuteuliming': 'streaming',
      'episodeu': 'episode',
      'channeol': 'channel', 'chaeneol': 'channel',
      'beulogeu': 'blog',
      'beulrogeu': 'vlog',
      'apeu': 'app', 'aep': 'app',
    };
    if (loanMap[r]) return loanMap[r];
    // No match
    return null;
  },

  // ── Auth & Context ─────────────────────────────────────

  async _getJWT() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['hanabiraToken'], (res) => {
        const token = res.hanabiraToken || null;
        if (token && token.split('.').length !== 3) {
          console.warn('[Hanabira mining] Stored token is not a valid JWT format, ignoring');
          this.jwt = null;
          resolve(null);
          return;
        }
        this.jwt = token;
        resolve(this.jwt);
      });
    });
  },

  /** Collect video metadata from the page for enriched save payloads */
  _getVideoMeta() {
    try {
      const info = SITE === 'netflix' ? extractNetflixVideoInfo() : extractVideoInfo();
      return {
        title: info.title || '',
        channel: info.channel || '',
        videoId: info.videoId || '',
      };
    } catch {
      return { title: '', channel: '', videoId: '' };
    }
  },

  // ── Translation ────────────────────────────────────────

  async _translate(provider, sentence) {
    const resultEl = this.panel.querySelector('.mining-translate-result');
    const btn = this.panel.querySelector(provider === 'deepl' ? '.mining-btn-deepl' : '.mining-btn-gpt');
    if (!resultEl || !btn) return;

    // Show loading state
    btn.disabled = true;
    btn.classList.add('loading');
    resultEl.style.display = 'block';
    resultEl.className = 'mining-translate-result loading';
    resultEl.innerHTML = `<span class="mining-translate-spinner"></span> Translating with ${provider === 'deepl' ? 'DeepL' : 'GPT'}…`;

    const jwt = await this._getJWT();
    if (!jwt) {
      resultEl.className = 'mining-translate-result error';
      resultEl.textContent = 'Login required — re-open extension to refresh.';
      btn.disabled = false;
      btn.classList.remove('loading');
      return;
    }

    try {
      let translatedText = '';

      if (provider === 'deepl') {
        const deeplPayload = { japaneseText: sentence };
        if (primaryLanguage === 'ko') {
          deeplPayload.sourceLang = 'ko';
        }
        const data = await apiFetch(`${HANABIRA_URL}/llm-api/v1/deepl-translate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${jwt}`,
          },
          body: JSON.stringify(deeplPayload),
        });
        translatedText = data?.translatedText || 'No translation returned';
      } else {
        const data = await apiFetch(`${HANABIRA_URL}/llm-api/v1/translate-to-english`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${jwt}`,
          },
          body: JSON.stringify({ userPrompt: sentence }),
        });
        translatedText = data?.choices?.[0]?.message?.content
          || data?.translatedText
          || data?.translation
          || (typeof data === 'string' ? data : 'No translation returned');
      }

      this._translationText = translatedText;
      resultEl.className = 'mining-translate-result success';
      resultEl.innerHTML = `
        <span class="mining-translate-provider">${provider === 'deepl' ? 'DeepL' : 'GPT'}:</span>
        <span class="mining-translate-text">${escapeHtml(translatedText)}</span>
      `;

    } catch (err) {
      console.error(`[Hanabira mining] ${provider} translation failed:`, err);

      if (err.status === 401 || err.status === 403) {
        this.jwt = null;
        resultEl.className = 'mining-translate-result error';
        resultEl.textContent = `Auth error: ${err.message || 'Token expired'}. Re-open extension popup to reconnect.`;
      } else {
        resultEl.className = 'mining-translate-result error';
        resultEl.textContent = `Translation failed. ${err.message || 'Try again.'}`;
      }
    } finally {
      btn.disabled = false;
      btn.classList.remove('loading');
    }
  },

  // ── Save Card ──────────────────────────────────────────

  async _saveCard(token, jmdict, jlpt, sentence, englishLine, videoUrl, startTime, videoMeta) {
    const saveBtn = this.panel.querySelector('.mining-save-btn');
    if (!saveBtn || saveBtn.disabled) return;

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    const jwt = await this._getJWT();
    if (!jwt) {
      console.warn('[Hanabira mining] No JWT available for save');
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="vertical-align:-2px"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4"/></svg> Save Card';
      showToast('Login required — open the extension popup and connect your account.', 'error');
      return;
    }
    console.log('[Hanabira mining] Saving card for:', token.dictionary, 'JWT length:', jwt.length);

    const difficulty = this.panel.querySelector('.mining-difficulty')?.value || 'unknown';
    const statusBtn = this.panel.querySelector('.mining-status-btn.active');
    const status = statusBtn ? statusBtn.dataset.status : 'unknown';
    const meta = videoMeta || this._getVideoMeta();

    // Prefer user-generated translation over subtitle track English
    const sentenceEnglish = this._translationText || englishLine?.text || '';

    // Build detailed notes with video metadata
    const sourceName = SITE === 'netflix' ? 'Netflix' : 'YouTube';
    const noteParts = [`Mined from ${sourceName}`];
    if (meta.title) noteParts.push(`Video: ${meta.title}`);
    if (meta.channel) noteParts.push(`Channel: ${meta.channel}`);
    if (jlpt) noteParts.push(`JLPT: ${jlpt.replace('JLPT_', '')}`);
    const notes = noteParts.join(' | ');

    const payload = {
      collectionName: 'vocabulary',
      vocabulary_original: token.dictionary,
      vocabulary_simplified: primaryLanguage === 'ko'
        ? (jmdict?.romaja || token._koreanMeta?.romaja || '')
        : (jmdict?.hiragana || token.furigana || ''),
      vocabulary_english: jmdict?.englishTranslations?.join('; ') || '',
      vocabulary_audio: '',
      word_type: jmdict?.partOfSpeech?.join(', ') || '',
      notes: notes,
      difficulty: difficulty,
      status: status,
      p_tag: 'sentence_mining',
      s_tag: SITE === 'netflix' ? 'netflix' : 'youtube',
      lang: primaryLanguage === 'ko' ? 'ko' : 'jp',
      sentences: [
        {
          sentence_original: sentence,
          sentence_simplified: '',
          sentence_romaji: '',
          sentence_english: sentenceEnglish,
          sentence_audio: '',
          sentence_picture: '',
          videoUrl: videoUrl,
          startTime: startTime,
        }
      ],
    };

    try {
      await apiFetch(`${HANABIRA_URL}/f-api/v1/text-parser-words`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${jwt}`,
        },
        body: JSON.stringify(payload),
      });

      this.savedWords.add(token.dictionary);
      saveBtn.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="vertical-align:-2px"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg> Saved';
      saveBtn.classList.add('saved');
      showToast(`Saved "${token.dictionary}" to your deck`, 'success');

    } catch (err) {
      console.error('[Hanabira mining] Save failed:', err, 'status:', err.status);
      if (err.status === 401 || err.status === 403) {
        this.jwt = null;
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="vertical-align:-2px"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4"/></svg> Save Card';
        showToast(`Auth error: ${err.message || 'Token expired'}. Re-open extension popup to reconnect.`, 'error');
        return;
      }
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="vertical-align:-2px"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg> Retry';
      showToast('Failed to save card. Try again.', 'error');
    }
  },
};
