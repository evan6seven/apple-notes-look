import { App, TAbstractFile, TFile, TFolder } from "obsidian";
import {
  AppleNotesSettings,
  FOLDER_ALL_ID,
  FOLDER_ROOT_ID,
  FolderTreeItem,
  NoteFileType,
  NoteMeta,
  PinScope,
} from "../types";
import { getParentPath } from "../utils/folderDrag";
import { parseSearchTerms } from "../utils/search";
import { extractNoteContent } from "../utils/snippet";

export type IndexListener = () => void;

export function isSupportedNoteFile(file: TAbstractFile): file is TFile {
  return (
    file instanceof TFile &&
    (file.extension === "md" || file.extension === "base")
  );
}

function frontmatterPinScope(fm?: Record<string, unknown>): PinScope | null {
  if (fm?.pinned === true || fm?.pinned === "true") return "global";
  const folderPin = fm?.["pinned-in-folder"];
  return folderPin === true || folderPin === "true" ? "folder" : null;
}

function getFileType(file: TFile): NoteFileType {
  return file.extension === "base" ? "base" : "markdown";
}

function summarizeBaseYaml(raw: string): { snippet: string; searchableText: string } {
  const viewNames: string[] = [];
  const nameRe = /^\s*-?\s*name\s*:\s*["']?([^"'\r\n]+?)["']?\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = nameRe.exec(raw)) !== null) {
    const val = match[1].trim();
    if (val) viewNames.push(val);
    if (viewNames.length >= 3) break;
  }
  const snippet =
    viewNames.length > 0 ? `Base · ${viewNames.join(", ")}` : "Base";
  return {
    snippet,
    searchableText: `base ${viewNames.join(" ")} ${raw}`.toLowerCase(),
  };
}

export class NoteIndex {
  private app: App;
  private getSettings: () => AppleNotesSettings;
  private updateSettings: (partial: Partial<AppleNotesSettings>) => Promise<void>;
  private notes = new Map<string, NoteMeta>();
  private listeners = new Set<IndexListener>();
  private notifyTimer: number | null = null;
  private isIndexing = false;
  private needsReindex = false;

  constructor(
    app: App,
    getSettings: () => AppleNotesSettings,
    updateSettings: (partial: Partial<AppleNotesSettings>) => Promise<void>
  ) {
    this.app = app;
    this.getSettings = getSettings;
    this.updateSettings = updateSettings;
  }

  onChange(listener: IndexListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private scheduleNotify(immediate = false): void {
    if (immediate) {
      if (this.notifyTimer !== null) {
        window.clearTimeout(this.notifyTimer);
        this.notifyTimer = null;
      }
      for (const listener of this.listeners) listener();
      return;
    }

    if (this.notifyTimer !== null) return;
    this.notifyTimer = window.setTimeout(() => {
      this.notifyTimer = null;
      for (const listener of this.listeners) listener();
    }, 60);
  }

  getAttachmentFolderPath(): string | null {
    const vaultWithConfig = this.app.vault as unknown as {
      getConfig?: (key: string) => unknown;
    };
    const raw = vaultWithConfig.getConfig?.("attachmentFolderPath");
    if (typeof raw !== "string") return null;
    const normalized = raw.replace(/^\/+|\/+$/g, "").replace(/^\.\//, "");
    if (!normalized || normalized === ".") return null;
    return normalized;
  }

  isFolderExcluded(folderPath: string): boolean {
    if (!folderPath) return false;
    const settings = this.getSettings();
    const parts = folderPath.split("/");
    if (parts.some((p) => p.startsWith("."))) return true;

    const excluded = new Set(
      settings.excludedFolders
        .map((f) => f.trim().replace(/^\/+|\/+$/g, ""))
        .filter(Boolean)
    );

    if (settings.hideAttachmentFolder) {
      const att = this.getAttachmentFolderPath();
      if (att) excluded.add(att);
    }

    for (const ex of excluded) {
      if (folderPath === ex || folderPath.startsWith(`${ex}/`)) {
        return true;
      }
    }
    return false;
  }

  isFileExcluded(file: TFile): boolean {
    const folderPath = file.parent?.isRoot() ? "" : file.parent?.path ?? "";
    return this.isFolderExcluded(folderPath);
  }

  readPinScope(file: TFile): PinScope | null {
    if (file.extension === "base") {
      const settings = this.getSettings();
      if (settings.pinnedNonMarkdownPaths.includes(file.path)) return "global";
      return settings.folderPinnedNonMarkdownPaths.includes(file.path) ? "folder" : null;
    }
    return frontmatterPinScope(this.app.metadataCache.getFileCache(file)?.frontmatter);
  }

  async indexAll(): Promise<void> {
    if (this.isIndexing) {
      this.needsReindex = true;
      return;
    }
    this.isIndexing = true;
    try {
      do {
        this.needsReindex = false;
        const files = this.app.vault
          .getFiles()
          .filter((f) => isSupportedNoteFile(f));
        this.notes.clear();

        for (const file of files) {
          if (this.isFileExcluded(file)) continue;
          this.notes.set(file.path, this.buildBasicMeta(file));
        }
        this.scheduleNotify(true);

        const BATCH_SIZE = 25;
        for (let i = 0; i < files.length; i += BATCH_SIZE) {
          if (this.needsReindex) break;
          const batch = files.slice(i, i + BATCH_SIZE);
          await Promise.all(
            batch.map(async (file) => {
              if (this.isFileExcluded(file)) return;
              await this.refreshFileContent(file, false);
            })
          );
          this.scheduleNotify(false);
          await new Promise((r) => window.setTimeout(r, 0));
        }
        this.scheduleNotify(true);
      } while (this.needsReindex);
    } finally {
      this.isIndexing = false;
    }
  }

  private buildBasicMeta(file: TFile): NoteMeta {
    const settings = this.getSettings();
    const isRoot = !file.parent || file.parent.isRoot();
    const fileType = getFileType(file);
    return {
      file,
      path: file.path,
      title: file.basename,
      fileType,
      folderPath: isRoot ? "" : file.parent!.path,
      folderLabel: isRoot ? settings.rootFolderLabel : file.parent!.name,
      pinScope: this.readPinScope(file),
      mtime: file.stat.mtime,
      ctime: file.stat.ctime,
      snippet: fileType === "base" ? "Base" : "",
      rawContent: "",
      searchableText: fileType === "base" ? "base" : "",
      thumbnailUrl: null,
      thumbnailPath: null,
    };
  }

  async refreshFileContent(file: TFile, notify = true): Promise<void> {
    if (!isSupportedNoteFile(file)) return;
    if (this.isFileExcluded(file)) {
      if (this.notes.delete(file.path) && notify) {
        this.scheduleNotify(false);
      }
      return;
    }

    try {
      const raw = await this.app.vault.cachedRead(file);
      const settings = this.getSettings();
      const isRoot = !file.parent || file.parent.isRoot();
      const fileType = getFileType(file);

      if (fileType === "base") {
        const baseSummary = summarizeBaseYaml(raw);
        this.notes.set(file.path, {
          file,
          path: file.path,
          title: file.basename,
          fileType: "base",
          folderPath: isRoot ? "" : file.parent!.path,
          folderLabel: isRoot ? settings.rootFolderLabel : file.parent!.name,
          pinScope: this.readPinScope(file),
          mtime: file.stat.mtime,
          ctime: file.stat.ctime,
          snippet: baseSummary.snippet,
          rawContent: raw,
          searchableText: baseSummary.searchableText,
          thumbnailUrl: null,
          thumbnailPath: null,
        });
      } else {
        const extracted = extractNoteContent(this.app, file, raw);
        this.notes.set(file.path, {
          file,
          path: file.path,
          title: file.basename,
          fileType: "markdown",
          folderPath: isRoot ? "" : file.parent!.path,
          folderLabel: isRoot ? settings.rootFolderLabel : file.parent!.name,
          pinScope: this.readPinScope(file),
          mtime: file.stat.mtime,
          ctime: file.stat.ctime,
          snippet: extracted.snippet,
          rawContent: raw,
          searchableText: extracted.searchableText,
          thumbnailUrl: extracted.thumbnailUrl,
          thumbnailPath: extracted.thumbnailPath,
        });
      }
      if (notify) this.scheduleNotify(false);
    } catch {
      // File may have been deleted concurrently
    }
  }

  refreshMetadataOnly(file: TFile): void {
    if (!isSupportedNoteFile(file)) return;
    const existing = this.notes.get(file.path);
    if (!existing) {
      void this.refreshFileContent(file, true);
      return;
    }
    const pinScope = this.readPinScope(file);
    const changed =
      existing.pinScope !== pinScope ||
      existing.mtime !== file.stat.mtime ||
      existing.ctime !== file.stat.ctime;
    existing.pinScope = pinScope;
    existing.mtime = file.stat.mtime;
    existing.ctime = file.stat.ctime;
    if (changed) this.scheduleNotify(false);
  }

  // Bases have no note frontmatter. Keep both lists in sync on file and folder moves.
  private updateBasePinPaths(oldPath: string, newPath?: string): void {
    const settings = this.getSettings();
    const patch: Partial<AppleNotesSettings> = {};
    const matches = (path: string) => path === oldPath || path.startsWith(`${oldPath}/`);
    for (const key of ["pinnedNonMarkdownPaths", "folderPinnedNonMarkdownPaths"] as const) {
      const paths = settings[key];
      if (!paths.some(matches)) continue;
      patch[key] = newPath === undefined
        ? paths.filter(path => !matches(path))
        : paths.map(path => matches(path) ? newPath + path.slice(oldPath.length) : path);
    }
    if (Object.keys(patch).length) void this.updateSettings(patch);
  }

  handleDelete(file: TAbstractFile): void {
    this.updateBasePinPaths(file.path);
    if (file instanceof TFile) {
      if (this.notes.delete(file.path)) {
        this.scheduleNotify(false);
      }
    } else if (file instanceof TFolder) {
      const prefix = `${file.path}/`;
      const order = this.getSettings().orderedFolderPaths;
      const remaining = order.filter(path => path !== file.path && !path.startsWith(prefix));
      if (remaining.length !== order.length) {
        void this.updateSettings({ orderedFolderPaths: remaining });
      }
      for (const key of Array.from(this.notes.keys())) {
        if (key.startsWith(prefix)) {
          this.notes.delete(key);
        }
      }
      this.scheduleNotify(false);
    }
  }

  handleRename(file: TAbstractFile, oldPath: string): void {
    this.updateBasePinPaths(oldPath, file.path);
    if (isSupportedNoteFile(file)) {
      this.notes.delete(oldPath);
      void this.refreshFileContent(file, true);
    } else if (file instanceof TFolder) {
      const oldPrefix = `${oldPath}/`;
      const order = this.getSettings().orderedFolderPaths;
      if (order.some(path => path === oldPath || path.startsWith(oldPrefix))) {
        const sameParent = getParentPath(file.path) === getParentPath(oldPath);
        const renamed = order
          .filter(path => path !== oldPath || sameParent)
          .map(path => path === oldPath || path.startsWith(oldPrefix)
            ? file.path + path.slice(oldPath.length)
            : path);
        void this.updateSettings({ orderedFolderPaths: renamed });
      }
      for (const key of Array.from(this.notes.keys())) {
        if (key.startsWith(oldPrefix)) {
          this.notes.delete(key);
        }
      }
      const walk = (folder: TFolder) => {
        for (const child of folder.children) {
          if (isSupportedNoteFile(child)) {
            void this.refreshFileContent(child, false);
          } else if (child instanceof TFolder) {
            walk(child);
          }
        }
      };
      walk(file);
      this.scheduleNotify(false);
    }
  }

  rebuildExclusions(): void {
    void this.indexAll();
  }

  getNote(path: string): NoteMeta | undefined {
    return this.notes.get(path);
  }

  getAllNotes(): NoteMeta[] {
    return Array.from(this.notes.values());
  }

  getNotesForFolder(folderId: string, searchQuery = ""): NoteMeta[] {
    const settings = this.getSettings();
    const terms = parseSearchTerms(searchQuery);
    const result: NoteMeta[] = [];

    for (const note of this.notes.values()) {
      let inFolder = false;
      if (folderId === FOLDER_ALL_ID) {
        inFolder = true;
      } else if (folderId === FOLDER_ROOT_ID) {
        inFolder = note.folderPath === "";
      } else if (settings.includeSubfolderNotes) {
        inFolder =
          note.folderPath === folderId ||
          note.folderPath.startsWith(`${folderId}/`);
      } else {
        inFolder = note.folderPath === folderId;
      }

      if (!inFolder) continue;

      if (terms.length > 0) {
        const haystack = `${note.title.toLowerCase()}\n${note.folderPath.toLowerCase()}\n${note.folderLabel.toLowerCase()}\n${note.snippet.toLowerCase()}\n${note.searchableText}`;
        if (!terms.every((t) => haystack.includes(t))) continue;
      }

      result.push(note);
    }

    const dir = settings.sortOrder === "asc" ? 1 : -1;
    result.sort((a, b) => {
      if (settings.sortBy === "title") {
        return a.title.localeCompare(b.title, undefined, { numeric: true }) * dir;
      }
      if (settings.sortBy === "ctime") {
        return (a.ctime - b.ctime) * dir;
      }
      return (a.mtime - b.mtime) * dir;
    });

    return result;
  }

  private folderComparator() {
    const rank = new Map(this.getSettings().orderedFolderPaths.map((path, i) => [path, i]));
    return (a: TFolder, b: TFolder) => {
      const aRank = rank.get(a.path) ?? Infinity;
      const bRank = rank.get(b.path) ?? Infinity;
      return aRank === bRank
        ? a.name.localeCompare(b.name, undefined, { numeric: true })
        : aRank - bRank;
    };
  }

  async reorderFolder(sourcePath: string, targetPath: string, placement: "before" | "after"): Promise<void> {
    const source = this.app.vault.getAbstractFileByPath(sourcePath);
    const target = this.app.vault.getAbstractFileByPath(targetPath);
    if (!(source instanceof TFolder) || !(target instanceof TFolder) ||
        !source.parent || source.parent !== target.parent || source === target) return;

    const siblings = source.parent.children
      .filter((child): child is TFolder => child instanceof TFolder && child !== source)
      .sort(this.folderComparator())
      .map(child => child.path);
    siblings.splice(siblings.indexOf(targetPath) + (placement === "after" ? 1 : 0), 0, sourcePath);
    const parent = getParentPath(sourcePath);
    const otherFolders = this.getSettings().orderedFolderPaths.filter(path => getParentPath(path) !== parent);
    await this.updateSettings({ orderedFolderPaths: [...otherFolders, ...siblings] });
  }

  getFolderTree(): FolderTreeItem[] {
    const settings = this.getSettings();
    const root = this.app.vault.getRoot();

    const directCounts = new Map<string, number>();
    const recursiveCounts = new Map<string, number>();
    let totalCount = 0;
    let rootCount = 0;

    for (const note of this.notes.values()) {
      totalCount++;
      if (!note.folderPath) {
        rootCount++;
      } else {
        directCounts.set(
          note.folderPath,
          (directCounts.get(note.folderPath) ?? 0) + 1
        );
        const segments = note.folderPath.split("/");
        let acc = "";
        for (const seg of segments) {
          acc = acc ? `${acc}/${seg}` : seg;
          recursiveCounts.set(acc, (recursiveCounts.get(acc) ?? 0) + 1);
        }
      }
    }

    const items: FolderTreeItem[] = [
      {
        id: FOLDER_ALL_ID,
        name: settings.allNotesLabel || "All Notes",
        folder: null,
        count: totalCount,
        depth: 0,
        isVirtual: true,
        hasChildren: false,
        children: [],
      },
    ];

    if (rootCount > 0) {
      items.push({
        id: FOLDER_ROOT_ID,
        name: settings.rootFolderLabel || "Notes",
        folder: root,
        count: rootCount,
        depth: 0,
        isVirtual: true,
        hasChildren: false,
        children: [],
      });
    }

    const compareFolders = this.folderComparator();
    const buildFolderNode = (folder: TFolder, depth: number): FolderTreeItem | null => {
      if (this.isFolderExcluded(folder.path)) return null;

      const subFolders = folder.children
        .filter((c): c is TFolder => c instanceof TFolder)
        .filter((c) => !this.isFolderExcluded(c.path))
        .sort(compareFolders);

      const children: FolderTreeItem[] = [];
      for (const sub of subFolders) {
        const node = buildFolderNode(sub, depth + 1);
        if (node) children.push(node);
      }

      const count = settings.includeSubfolderNotes
        ? recursiveCounts.get(folder.path) ?? 0
        : directCounts.get(folder.path) ?? 0;

      return {
        id: folder.path,
        name: folder.name,
        folder,
        count,
        depth,
        isVirtual: false,
        hasChildren: children.length > 0,
        children,
      };
    };

    const topFolders = root.children
      .filter((c): c is TFolder => c instanceof TFolder)
      .filter((c) => !this.isFolderExcluded(c.path))
      .sort(compareFolders);

    for (const folder of topFolders) {
      const node = buildFolderNode(folder, 0);
      if (node) items.push(node);
    }

    return items;
  }

  getFolderDisplayName(folderId: string): string {
    const settings = this.getSettings();
    if (folderId === FOLDER_ALL_ID) return settings.allNotesLabel || "All Notes";
    if (folderId === FOLDER_ROOT_ID) return settings.rootFolderLabel || "Notes";
    const af = this.app.vault.getAbstractFileByPath(folderId);
    if (af instanceof TFolder) return af.name;
    return folderId.split("/").pop() || settings.allNotesLabel || "All Notes";
  }

  getDirectSubfolders(folderId: string): FolderTreeItem[] {
    if (folderId === FOLDER_ALL_ID || folderId === FOLDER_ROOT_ID) return [];
    const af = this.app.vault.getAbstractFileByPath(folderId);
    if (!(af instanceof TFolder)) return [];

    const settings = this.getSettings();
    const subFolders = af.children
      .filter((c): c is TFolder => c instanceof TFolder)
      .filter((c) => !this.isFolderExcluded(c.path))
      .sort(this.folderComparator());

    if (subFolders.length === 0) return [];

    const directCounts = new Map<string, number>();
    const recursiveCounts = new Map<string, number>();
    for (const note of this.notes.values()) {
      if (!note.folderPath) continue;
      directCounts.set(
        note.folderPath,
        (directCounts.get(note.folderPath) ?? 0) + 1
      );
      const segments = note.folderPath.split("/");
      let acc = "";
      for (const seg of segments) {
        acc = acc ? `${acc}/${seg}` : seg;
        recursiveCounts.set(acc, (recursiveCounts.get(acc) ?? 0) + 1);
      }
    }

    return subFolders.map((folder) => {
      const hasChildren = folder.children.some(
        (c) => c instanceof TFolder && !this.isFolderExcluded(c.path)
      );
      const count = settings.includeSubfolderNotes
        ? recursiveCounts.get(folder.path) ?? 0
        : directCounts.get(folder.path) ?? 0;

      return {
        id: folder.path,
        name: folder.name,
        folder,
        count,
        depth: 0,
        isVirtual: false,
        hasChildren,
        children: [],
      };
    });
  }

  getParentFolderId(folderId: string): string | null {
    if (folderId === FOLDER_ALL_ID || folderId === FOLDER_ROOT_ID) return null;
    const af = this.app.vault.getAbstractFileByPath(folderId);
    if (!(af instanceof TFolder)) return null;
    if (af.parent && !af.parent.isRoot()) {
      return af.parent.path;
    }
    return null;
  }

  async togglePin(file: TFile, scope: PinScope): Promise<boolean> {
    let next: PinScope | null = null;
    if (file.extension === "base") {
      const settings = this.getSettings();
      next = this.readPinScope(file) === scope ? null : scope;
      const globalPins = settings.pinnedNonMarkdownPaths.filter(path => path !== file.path);
      const folderPins = settings.folderPinnedNonMarkdownPaths.filter(path => path !== file.path);
      if (next === "global") globalPins.push(file.path);
      if (next === "folder") folderPins.push(file.path);
      await this.updateSettings({
        pinnedNonMarkdownPaths: globalPins,
        folderPinnedNonMarkdownPaths: folderPins,
      });
    } else {
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        next = frontmatterPinScope(fm) === scope ? null : scope;
        if (fm.pinned === true || fm.pinned === "true") delete fm.pinned;
        if (fm["pinned-in-folder"] === true || fm["pinned-in-folder"] === "true") {
          delete fm["pinned-in-folder"];
        }
        if (next === "global") fm.pinned = true;
        if (next === "folder") fm["pinned-in-folder"] = true;
      });
    }

    const existing = this.notes.get(file.path);
    if (existing) {
      existing.pinScope = next;
      this.scheduleNotify(true);
    }
    return next !== null;
  }
}
