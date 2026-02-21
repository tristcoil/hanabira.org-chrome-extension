/* ────────────────────────────────────────────────────────
   Hanabira – Subtitle Format Parsers
   WebVTT, TTML/DFXP parsing and SRT conversion.
   Used by both YouTube and Netflix subtitle pipelines.
   ──────────────────────────────────────────────────────── */

// ── WebVTT Parser ─────────────────────────────────────────

/**
 * Parse a WebVTT string into an array of subtitle line objects.
 * @param {string} vttText — Raw WebVTT content
 * @returns {Array<{start: number, end: number, text: string}>}
 */
function parseWebVTT(vttText) {
  const lines = [];
  // Split on double newlines to get cue blocks
  const blocks = vttText.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    const parts = block.trim().split(/\r?\n/);
    if (parts.length < 2) continue;

    // Find the timestamp line (contains "-->")
    let timeLineIdx = -1;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }
    if (timeLineIdx < 0) continue;

    const timeLine = parts[timeLineIdx];
    const timeMatch = timeLine.match(
      /(\d{1,2}:?\d{2}:\d{2}[.,]\d{3})\s*-->\s*(\d{1,2}:?\d{2}:\d{2}[.,]\d{3})/
    );
    if (!timeMatch) continue;

    const start = parseVTTTimestamp(timeMatch[1]);
    const end = parseVTTTimestamp(timeMatch[2]);

    // Text is everything after the time line
    const text = parts
      .slice(timeLineIdx + 1)
      .join('\n')
      .trim();

    if (!text) continue;

    // Strip VTT formatting tags and Netflix-specific tags
    const cleanText = stripVTTTags(text);
    if (cleanText) {
      lines.push({ start, end, text: cleanText });
    }
  }

  return lines;
}

/**
 * Parse a WebVTT timestamp string to seconds.
 * Handles both HH:MM:SS.mmm and MM:SS.mmm formats.
 */
function parseVTTTimestamp(str) {
  // Replace comma with dot (SRT-style timestamps use comma)
  str = str.replace(',', '.');
  const parts = str.split(':');
  if (parts.length === 3) {
    return parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseFloat(parts[2]);
  } else if (parts.length === 2) {
    return parseInt(parts[0]) * 60 + parseFloat(parts[1]);
  }
  return parseFloat(str) || 0;
}

/**
 * Strip WebVTT formatting tags (<b>, <i>, <c.color>, position cues, etc.)
 * Also handles Netflix-specific ruby/furigana markup in VTT.
 */
function stripVTTTags(text) {
  return text
    // Remove VTT voice tags (<v Name>)
    .replace(/<v\s[^>]*>/gi, '')
    // Remove positioning and style tags
    .replace(/<\/?[cibuv][^>]*>/gi, '')
    // Remove color/class tags (<c.white>, </c>)
    .replace(/<\/?c[^>]*>/gi, '')
    // Remove any remaining HTML-like tags
    .replace(/<[^>]+>/g, '')
    // Remove VTT positioning cues (line:, position:, align:, etc.)
    .replace(/\{[^}]+\}/g, '')
    // Decode HTML entities (&amp; &lt; etc.)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    // Remove directional marks (LRM, RLM) — both entity and Unicode forms
    .replace(/&lrm;|&rlm;/gi, '')
    .replace(/[\u200E\u200F\u200B\u200C\u200D\uFEFF]/g, '')
    .trim();
}

// ── TTML / DFXP Parser ──────────────────────────────────────
// Netflix sometimes serves subtitles in TTML (Timed Text Markup Language)
// format instead of WebVTT. This parser extracts {start, end, text}.

/**
 * Parse a TTML/DFXP XML string into an array of subtitle line objects.
 * @param {string} xmlText — Raw TTML/DFXP content
 * @returns {Array<{start: number, end: number, text: string}>}
 */
function parseTTML(xmlText) {
  const lines = [];
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');

    // Get the tick rate for timestamp conversion (Netflix often uses ticks)
    const ttEl = doc.querySelector('tt');
    const tickRate = parseInt(ttEl?.getAttribute('ttp:tickRate') || '10000000');
    const frameRate = parseInt(ttEl?.getAttribute('ttp:frameRate') || '24');

    // Find all <p> elements (subtitle cues) — they may be namespaced
    const paragraphs = doc.querySelectorAll('p') ||
      doc.getElementsByTagNameNS('http://www.w3.org/ns/ttml', 'p');

    for (const p of paragraphs) {
      const beginAttr = p.getAttribute('begin');
      const endAttr = p.getAttribute('end') || p.getAttribute('dur');
      if (!beginAttr || !endAttr) continue;

      const start = parseTTMLTimestamp(beginAttr, tickRate, frameRate);
      let end;
      if (p.getAttribute('end')) {
        end = parseTTMLTimestamp(endAttr, tickRate, frameRate);
      } else {
        // 'dur' means duration, not end time
        end = start + parseTTMLTimestamp(endAttr, tickRate, frameRate);
      }

      // Extract text content, handling <br/> as newlines
      let text = '';
      for (const node of p.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          text += node.textContent;
        } else if (node.nodeName.toLowerCase() === 'br') {
          text += '\n';
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          text += node.textContent || '';
        }
      }
      text = text.trim();
      if (text) {
        lines.push({ start, end, text: stripVTTTags(text) });
      }
    }
  } catch (e) {
    console.error('[Hanabira] TTML parse error:', e);
  }

  console.log('[Hanabira] Parsed', lines.length, 'lines from TTML/DFXP');
  return lines;
}

/**
 * Parse a TTML timestamp to seconds.
 * Handles: HH:MM:SS.mmm, HH:MM:SS:FF (frames), tick-based (12345t), ms-based (12345ms)
 */
function parseTTMLTimestamp(str, tickRate = 10000000, frameRate = 24) {
  if (!str) return 0;

  // Tick-based: "12345678t"
  const tickMatch = str.match(/^(\d+)t$/);
  if (tickMatch) {
    return parseInt(tickMatch[1]) / tickRate;
  }

  // Millisecond-based: "12345ms"
  const msMatch = str.match(/^([\d.]+)ms$/);
  if (msMatch) {
    return parseFloat(msMatch[1]) / 1000;
  }

  // Second-based: "12.345s"
  const sMatch = str.match(/^([\d.]+)s$/);
  if (sMatch) {
    return parseFloat(sMatch[1]);
  }

  // Time-clock: HH:MM:SS.mmm or HH:MM:SS:FF
  const parts = str.replace(',', '.').split(':');
  if (parts.length >= 3) {
    const hours = parseInt(parts[0]);
    const minutes = parseInt(parts[1]);
    const secParts = parts[2].split('.');
    const seconds = parseInt(secParts[0]);
    const frac = secParts.length > 1 ? parseFloat('0.' + secParts[1]) : 0;
    let time = hours * 3600 + minutes * 60 + seconds + frac;
    // If there's a 4th part, it's frames
    if (parts.length === 4) {
      time += parseInt(parts[3]) / frameRate;
    }
    return time;
  }

  return parseFloat(str) || 0;
}

// ── SRT Conversion ────────────────────────────────────────

/**
 * Convert an array of {start, end, text} lines to SRT format string.
 * SRT format:
 *   1
 *   00:00:01,200 --> 00:00:03,400
 *   Hello world
 */
function linesToSrt(lines) {
  return lines.map((line, i) => {
    const idx = i + 1;
    const startSrt = secondsToSrtTime(line.start);
    const endSrt = secondsToSrtTime(line.end);
    return `${idx}\n${startSrt} --> ${endSrt}\n${line.text}`;
  }).join('\n\n');
}

function secondsToSrtTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec % 1) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}
