import { NoteMeta } from "../types";
import { cleanLine, FRONTMATTER_RE } from "./snippet";

export interface MatchRange {
  from: number;
  to: number;
}

export interface SnippetMatch {
  text: string;
  highlights: Array<[number, number]>;
}

export function parseSearchTerms(query: string): string[] {
  const terms: string[] = [];
  const re = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(query)) !== null) {
    const term = (match[1] ?? match[2]).trim().toLowerCase();
    if (term) terms.push(term);
  }
  return terms;
}

export function findHighlightRanges(
  text: string,
  terms: string[]
): Array<[number, number]> {
  if (!text || terms.length === 0) return [];
  const lower = text.toLowerCase();
  const raw: Array<[number, number]> = [];

  for (const term of terms) {
    if (!term) continue;
    let pos = 0;
    while (pos <= lower.length - term.length) {
      const idx = lower.indexOf(term, pos);
      if (idx === -1) break;
      raw.push([idx, idx + term.length]);
      pos = idx + term.length;
    }
  }

  if (raw.length === 0) return [];
  raw.sort((a, b) => a[0] - b[0] || b[1] - a[1]);

  const merged: Array<[number, number]> = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = raw[i];
    if (cur[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

export function renderHighlightedRanges(
  container: HTMLElement,
  text: string,
  ranges: Array<[number, number]>
): void {
  container.empty();
  if (!text) return;
  if (ranges.length === 0) {
    container.appendText(text);
    return;
  }

  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) {
      container.appendText(text.slice(cursor, start));
    }
    container.createSpan({
      cls: "an-search-match",
      text: text.slice(start, end),
    });
    cursor = end;
  }
  if (cursor < text.length) {
    container.appendText(text.slice(cursor));
  }
}

export function renderHighlightedText(
  container: HTMLElement,
  text: string,
  terms: string[]
): void {
  renderHighlightedRanges(container, text, findHighlightRanges(text, terms));
}

function buildWindowAroundMatch(
  lineText: string,
  terms: string[]
): SnippetMatch | null {
  const ranges = findHighlightRanges(lineText, terms);
  if (ranges.length === 0) return null;

  const firstStart = ranges[0][0];
  // Keep only a short prefix before the first match (matching Apple Notes)
  // so the highlighted term stays immediately visible even in narrow columns.
  const MAX_PREFIX = 10;
  let sliceStart = 0;

  if (firstStart > MAX_PREFIX) {
    const earliest = firstStart - MAX_PREFIX;
    const prefixSlice = lineText.slice(earliest, firstStart);
    const sepMatch = /[\s\-_/]/.exec(prefixSlice);
    if (sepMatch) {
      sliceStart = earliest + sepMatch.index + 1;
    } else {
      sliceStart = earliest;
    }
  }

  const prefix = sliceStart > 0 ? "…" : "";
  const maxBodyLen = 140;
  const sliced = lineText.slice(sliceStart, sliceStart + maxBodyLen);
  const suffix = sliceStart + maxBodyLen < lineText.length ? "…" : "";
  const display = `${prefix}${sliced}${suffix}`;

  return {
    text: display,
    highlights: findHighlightRanges(display, terms),
  };
}

export function buildMatchSnippet(
  rawContent: string,
  fallbackSnippet: string,
  terms: string[]
): SnippetMatch {
  if (!rawContent || terms.length === 0) {
    return { text: fallbackSnippet, highlights: [] };
  }

  const body = rawContent.replace(FRONTMATTER_RE, "");
  const bodyLines = body.split(/\r?\n/);

  // Pass 1: find the first cleaned body line containing a match
  for (const rawLine of bodyLines) {
    const cleaned = cleanLine(rawLine);
    if (!cleaned) continue;
    const win = buildWindowAroundMatch(cleaned, terms);
    if (win) return win;
  }

  // Pass 2: fallback to raw lines (e.g. URL inside markdown link, embed, or frontmatter)
  for (const rawLine of rawContent.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed === "---") continue;
    const win = buildWindowAroundMatch(trimmed, terms);
    if (win) return win;
  }

  return { text: fallbackSnippet, highlights: [] };
}

export function findDocumentMatchOffsets(
  docText: string,
  terms: string[]
): MatchRange[] {
  if (!docText || terms.length === 0) return [];

  const fmMatch = FRONTMATTER_RE.exec(docText);
  const bodyStart = fmMatch ? fmMatch[0].length : 0;

  const allRanges = findHighlightRanges(docText, terms).map(([from, to]) => ({
    from,
    to,
  }));
  if (allRanges.length === 0) return [];

  const bodyRanges = allRanges.filter((r) => r.from >= bodyStart);
  return bodyRanges.length > 0 ? bodyRanges : allRanges;
}

export function scoreSearchMatch(
  note: NoteMeta,
  terms: string[],
  rawQuery: string
): number {
  const q = rawQuery.trim().toLowerCase();
  const titleLower = note.title.toLowerCase();
  let score = 0;

  if (titleLower === q) {
    score += 1000;
  } else if (titleLower.startsWith(q)) {
    score += 600;
  } else if (titleLower.includes(q)) {
    score += 400;
  }

  let titleTermsMatched = 0;
  for (const term of terms) {
    const idx = titleLower.indexOf(term);
    if (idx !== -1) {
      titleTermsMatched++;
      const atWordStart = idx === 0 || /\W/.test(titleLower[idx - 1]);
      score += atWordStart ? 180 : 120;
    }
  }
  if (terms.length > 1 && titleTermsMatched === terms.length) {
    score += 200;
  }

  if (note.pinScope === "global") {
    score += 40;
  }

  // Subtle recency tie-breaker (up to ~30 points for very recent notes)
  const ageDays = Math.max(0, (Date.now() - note.mtime) / 86_400_000);
  score += Math.max(0, 30 - Math.log10(ageDays + 1) * 10);

  return score;
}
