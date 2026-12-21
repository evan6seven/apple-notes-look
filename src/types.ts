import type { TFile, TFolder } from "obsidian";

export type SortField = "mtime" | "ctime" | "title";
export type SortOrder = "desc" | "asc";
export type CompactView = "folders" | "notes" | "editor";

export interface AppleNotesSettings {
  enabled: boolean;
  accountLabel: string;
  allNotesLabel: string;
  rootFolderLabel: string;
  sortBy: SortField;
  sortOrder: SortOrder;
  groupByDate: boolean;
  sidebarCollapsed: boolean;
  foldersPaneWidth: number;
  notesPaneWidth: number;
  pinnedCollapsed: boolean;
  excludedFolders: string[];
  hideAttachmentFolder: boolean;
  showProperties: boolean;
  dateHeaderType: "mtime" | "ctime";
  selectedFolderId: string;
  collapsedFolders: string[];
  orderedFolderPaths: string[];
  showRibbonInAppleNotesMode: boolean;
  includeSubfolderNotes: boolean;
  pinnedNonMarkdownPaths: string[];
  folderPinnedNonMarkdownPaths: string[];
}

export const DEFAULT_SETTINGS: AppleNotesSettings = {
  enabled: true,
  accountLabel: "",
  allNotesLabel: "All Notes",
  rootFolderLabel: "Notes",
  sortBy: "mtime",
  sortOrder: "desc",
  groupByDate: true,
  sidebarCollapsed: false,
  foldersPaneWidth: 224,
  notesPaneWidth: 286,
  pinnedCollapsed: false,
  excludedFolders: [],
  hideAttachmentFolder: true,
  showProperties: true,
  dateHeaderType: "mtime",
  selectedFolderId: "__all__",
  collapsedFolders: [],
  orderedFolderPaths: [],
  showRibbonInAppleNotesMode: false,
  includeSubfolderNotes: false,
  pinnedNonMarkdownPaths: [],
  folderPinnedNonMarkdownPaths: [],
};

export const FOLDER_ALL_ID = "__all__";
export const FOLDER_ROOT_ID = "__root__";

export type PinScope = "global" | "folder";
export type NoteFileType = "markdown" | "base";

export interface NoteMeta {
  file: TFile;
  path: string;
  title: string;
  fileType: NoteFileType;
  folderPath: string;
  folderLabel: string;
  pinScope: PinScope | null;
  mtime: number;
  ctime: number;
  snippet: string;
  rawContent: string;
  searchableText: string;
  thumbnailUrl: string | null;
  thumbnailPath: string | null;
}

export interface FolderTreeItem {
  id: string;
  name: string;
  folder: TFolder | null;
  count: number;
  depth: number;
  isVirtual: boolean;
  hasChildren: boolean;
  children: FolderTreeItem[];
}
