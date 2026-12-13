import { getIcon } from "obsidian";
import { getPublicNavigationIcon } from "./publicNavigationIcons";

// Use Obsidian's bundled Lucide icons rather than redistributing glyphs.
export const ICONS = {
  folder: "folder",
  folderSmall: "folder",
  folderPlus: "folder-plus",
  sidebar: "panel-left",
  more: "more-horizontal",
  compose: "edit",
  checklist: "list-checks",
  table: "table",
  paperclip: "paperclip",
  search: "search",
  chevronLeft: "chevron-left",
  chevronRight: "chevron-right",
  chevronDown: "chevron-down",
  chevronUp: "chevron-up",
  findAll: "text-select",
  replace: "replace",
  replaceAll: "replace-all",
  close: "x",
  appleNotesRibbon: "edit",
  checkmark: "check",
  trash: "trash-2",
  expand: "maximize-2",
  collapse: "minimize-2",
} as const;

const FALLBACKS: Readonly<Record<string, string>> = {
  "panel-left": "sidebar",
  "more-horizontal": "ellipsis",
  edit: "square-pen",
  "text-select": "search",
  replace: "repeat",
  "replace-all": "repeat",
};

export function setSvgIcon(el: HTMLElement, iconId: string): void {
  const fallback = FALLBACKS[iconId];
  const svg =
    getPublicNavigationIcon(iconId, el.ownerDocument) ??
    getIcon(iconId) ??
    (fallback ? getIcon(fallback) : null);
  if (svg) el.replaceChildren(svg);
}

export function registerRibbonIcon(): string {
  return ICONS.appleNotesRibbon;
}
