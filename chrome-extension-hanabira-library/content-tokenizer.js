/* ────────────────────────────────────────────────────────
   Hanabira – Word Tokenization
   Language-aware word segmentation for sentence mining.
   Japanese: MeCab via /d-api/v1/parse-simple
   Korean:   MeCab-ko via /k-api/v1/parse/simple
   Depends on: content-utils.js (apiFetch, HANABIRA_URL, tokenCache, primaryLanguage)
   ──────────────────────────────────────────────────────── */

/** Tokenize a single subtitle line (cached). Routes to correct backend based on primaryLanguage. */
async function tokenizeLine(text) {
  if (tokenCache.has(text)) return tokenCache.get(text);
  try {
    let tokens;
    if (primaryLanguage === 'ko') {
      tokens = await _tokenizeKorean(text);
    } else {
      tokens = await _tokenizeJapanese(text);
    }
    if (Array.isArray(tokens) && tokens.length > 0) {
      tokenCache.set(text, tokens);
      return tokens;
    }
    return null;
  } catch (e) {
    console.warn('[Hanabira tokenizer] Failed for:', text.slice(0, 30), e);
    return null;
  }
}

/** Japanese tokenization via MeCab — returns [{original, dictionary, furigana}] */
async function _tokenizeJapanese(text) {
  const tokens = await apiFetch(`${HANABIRA_URL}/d-api/v1/parse-simple`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!Array.isArray(tokens)) return tokens;
  // Replace MeCab EOS (end-of-sentence) marker with Japanese period 。
  // Filter out BOS and empty/whitespace-only tokens that occasionally leak through
  return tokens
    .filter(t => t && t.original && !/^BOS$/i.test(t.original.trim()) && t.original.trim() !== '')
    .map(t => {
      if (/^EOS$/i.test(t.original.trim())) {
        return { ...t, original: '。', dictionary: '。', furigana: '' };
      }
      return t;
    });
}

/**
 * Korean tokenization via MeCab-ko — calls /k-api/v1/parse/simple
 * and normalizes the response to the same token shape used by the
 * overlay and mining panel: [{original, dictionary, furigana, _koreanMeta}]
 *
 * The Korean parser embeds dictionary definitions directly in each token,
 * so we carry them via _koreanMeta for use in the mining panel.
 */
async function _tokenizeKorean(text) {
  const resp = await apiFetch(`${HANABIRA_URL}/k-api/v1/parse/simple`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!resp || !Array.isArray(resp.tokens)) return null;

  return resp.tokens.map(t => ({
    // Normalized fields (same shape as Japanese tokens)
    original: t.word,
    dictionary: t.base || t.word,
    furigana: t.romaja || '',   // romanization shown as reading
    // Korean-specific metadata carried through for the mining panel
    _koreanMeta: {
      pos: t.pos || '',
      romaja: t.romaja || '',
      dictionaryEntries: t.dictionary || null,  // cc-kedict definitions (already resolved)
      noDictionary: !!t.no_dictionary,
    },
  }));
}

/** Batch pre-tokenize all subtitle lines in background (non-blocking) */
async function preTokenizeLines(lines) {
  if (!lines || lines.length === 0) return;
  const uniqueTexts = [...new Set(lines.map(l => l.text).filter(Boolean))];
  console.log(`[Hanabira tokenizer] Pre-tokenizing ${uniqueTexts.length} unique lines...`);

  for (let i = 0; i < uniqueTexts.length; i += 15) {
    const batch = uniqueTexts.slice(i, i + 15);
    await Promise.all(batch.map(text => tokenizeLine(text)));
    // Small delay between batches to not block UI
    if (i + 15 < uniqueTexts.length) {
      await new Promise(r => setTimeout(r, 50));
    }
  }
  console.log(`[Hanabira tokenizer] Done. Cache size: ${tokenCache.size}`);
}
