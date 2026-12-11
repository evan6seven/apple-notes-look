import { App, TFile } from "obsidian";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "avif",
  "bmp",
  "heic",
  "heif",
]);

export const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const WIKI_EMBED_RE = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const MD_IMAGE_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export interface ExtractedNoteContent {
  snippet: string;
  searchableText: string;
  thumbnailUrl: string | null;
  thumbnailPath: string | null;
}

function isImagePath(filePath: string): boolean {
  const clean = filePath.split("?")[0].split("#")[0];
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return false;
  return IMAGE_EXTENSIONS.has(clean.slice(dot + 1).toLowerCase());
}

function findFirstThumbnail(
  app: App,
  sourceFile: TFile,
  body: string
): { url: string | null; path: string | null } {
  const candidates: Array<{ index: number; link: string }> = [];

  WIKI_EMBED_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKI_EMBED_RE.exec(body)) !== null) {
    const link = match[1].trim();
    if (isImagePath(link)) {
      candidates.push({ index: match.index, link });
      break;
    }
  }

  MD_IMAGE_RE.lastIndex = 0;
  while ((match = MD_IMAGE_RE.exec(body)) !== null) {
    let link = match[1].trim();
    if (link.startsWith("<") && link.endsWith(">")) {
      link = link.slice(1, -1);
    }
    try {
      link = decodeURIComponent(link);
    } catch {
      // keep raw link
    }
    if (isImagePath(link)) {
      candidates.push({ index: match.index, link });
      break;
    }
  }

  candidates.sort((a, b) => a.index - b.index);

  for (const candidate of candidates) {
    if (/^https?:\/\//i.test(candidate.link)) {
      return { url: candidate.link, path: candidate.link };
    }
    const dest = app.metadataCache.getFirstLinkpathDest(
      candidate.link,
      sourceFile.path
    );
    if (dest instanceof TFile && isImagePath(dest.path)) {
      return {
        url: app.vault.getResourcePath(dest),
        path: dest.path,
      };
    }
  }

  return { url: null, path: null };
}

export function cleanLine(raw: string): string {
  let line = raw.trim();
  if (!line) return "";

  // Skip markdown table divider rows like | --- | --- | or | -- | -- |
  if (/^\|?[\s:|-]+\|?$/.test(line) && line.includes("-")) {
    return "";
  }
  // Skip code fence delimiters and horizontal rules
  if (/^```/.test(line) || /^[-*_]{3,}$/.test(line)) {
    return "";
  }

  // Strip object replacement chars from Apple Notes imports
  line = line.replace(/\uFFFC/g, " ");

  // Strip embeds and images
  line = line.replace(/!\[\[[^\]]*\]\]/g, " ");
  line = line.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");

  // Convert wiki links [[target|alias]] -> alias, [[target]] -> target
  line = line.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
  line = line.replace(/\[\[([^\]]+)\]\]/g, "$1");

  // Convert markdown links [label](url) -> label
  line = line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");

  // Convert HTML tags (<br>, <p>, <b>, etc.) to spaces
  line = line.replace(/<br\s*\/?>/gi, " ");
  line = line.replace(/<[^>]+>/g, " ");

  // Strip leading markdown syntax (headings, blockquotes, lists, checkboxes)
  line = line.replace(/^#{1,6}\s+/, "");
  line = line.replace(/^>\s*/, "");
  line = line.replace(/^[-*+]\s+\[[ xX]\]\s*/, "");
  line = line.replace(/^[-*+]\s+/, "");
  line = line.replace(/^\d+\.\s+/, "");

  // Replace table pipes with spaces
  line = line.replace(/\|/g, " ");

  // Strip inline markdown emphasis / highlight / code markers
  line = line.replace(/(\*\*|__|~~|==|`)/g, "");
  line = line.replace(/(^|\s)\*([^*]+)\*(?=\s|$)/g, "$1$2");

  // Collapse whitespace
  line = line.replace(/\s+/g, " ").trim();
  return line;
}

export function extractNoteContent(
  app: App,
  file: TFile,
  rawContent: string
): ExtractedNoteContent {
  const body = rawContent.replace(FRONTMATTER_RE, "");
  const thumbnail = findFirstThumbnail(app, file, body);

  const lines = body.split(/\r?\n/);
  const cleanedLines: string[] = [];
  let snippet = "";

  for (const rawLine of lines) {
    const cleaned = cleanLine(rawLine);
    if (!cleaned) continue;
    if (!snippet) {
      snippet = cleaned.length > 140 ? `${cleaned.slice(0, 140)}…` : cleaned;
    }
    cleanedLines.push(cleaned);
  }

  const cleanedText = cleanedLines.join(" ");
  const normalizedRaw = rawContent.replace(/\s+/g, " ").trim();
  const searchableText =
    normalizedRaw && normalizedRaw !== cleanedText
      ? `${cleanedText}\n${normalizedRaw}`.toLowerCase()
      : cleanedText.toLowerCase();

  return {
    snippet: snippet || "No additional text",
    searchableText,
    thumbnailUrl: thumbnail.url,
    thumbnailPath: thumbnail.path,
  };
}
