import {
  App,
  MarkdownView,
  Notice,
  Platform,
  TFile,
  TFolder,
  WorkspaceLeaf,
} from "obsidian";
import { NoteIndex } from "../index/NoteIndex";
import {
  AppleNotesSettings,
  CompactView,
  FOLDER_ALL_ID,
  FOLDER_ROOT_ID,
} from "../types";
import { EditorChrome } from "./EditorChrome";
import { FoldersPane } from "./FoldersPane";
import { NotesListPane } from "./NotesListPane";
import { MoveToFolderModal } from "./PromptModal";

const COMPACT_BREAKPOINT_PX = 768;

export interface ShellCallbacks {
  getSettings: () => AppleNotesSettings;
  updateSettings: (partial: Partial<AppleNotesSettings>) => Promise<void>;
  disableAppleNotesMode: () => Promise<void>;
}

export class AppleNotesShell {
  private app: App;
  private index: NoteIndex;
  private callbacks: ShellCallbacks;

  private shellLeftEl: HTMLElement | null = null;
  private foldersPane: FoldersPane | null = null;
  private notesPane: NotesListPane | null = null;
  private editorChrome: EditorChrome | null = null;
  private mounted = false;
  private unsubscribeIndex: (() => void) | null = null;

  private compactMode = false;
  private compactView: CompactView = "notes";
  private resizeHandler: (() => void) | null = null;
  private touchStartHandler: ((e: TouchEvent) => void) | null = null;
  private touchEndHandler: ((e: TouchEvent) => void) | null = null;
  private swipeStartX: number | null = null;
  private swipeStartY: number | null = null;
  private suppressAutoEditorJump = false;

  constructor(app: App, index: NoteIndex, callbacks: ShellCallbacks) {
    this.app = app;
    this.index = index;
    this.callbacks = callbacks;
  }

  isMounted(): boolean {
    return this.mounted;
  }

  isCompactMode(): boolean {
    return this.compactMode;
  }

  private computeCompactMode(): boolean {
    return Platform.isPhone || window.innerWidth <= COMPACT_BREAKPOINT_PX;
  }

  setCompactView(view: CompactView): void {
    this.compactView = view;
    if (this.mounted) {
      document.body.dataset.anMobileView = view;
    }
  }

  navigateBack(): void {
    if (!this.compactMode) return;
    if (this.compactView === "editor") {
      // Blur active input/editor cleanly when returning to the notes list
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      this.setCompactView("notes");
    } else if (this.compactView === "notes") {
      this.setCompactView("folders");
    }
  }

  mount(): void {
    if (this.mounted) {
      this.syncCompactMode();
      this.applySettingsClasses();
      this.refreshAll();
      return;
    }

    const workspaceEl = document.querySelector<HTMLElement>(".workspace");
    const rootSplitEl = document.querySelector<HTMLElement>(
      ".workspace-split.mod-root"
    );
    if (!workspaceEl || !rootSplitEl) return;

    this.mounted = true;
    document.body.addClass("apple-notes-mode");
    this.compactMode = this.computeCompactMode();
    this.compactView = "notes";
    this.syncCompactMode();
    this.applySettingsClasses();

    this.shellLeftEl = document.createElement("div");
    this.shellLeftEl.className = "an-shell-left";

    // Column 1: Folders
    this.foldersPane = new FoldersPane(
      this.app,
      this.index,
      () => this.callbacks.getSettings(),
      {
        onSelectFolder: (folderId) => this.selectFolder(folderId),
        onToggleSidebar: () => this.toggleSidebar(),
        onCreateNoteInFolder: (folder) => void this.createNote(folder),
        onMoveNoteToFolder: (notePath, folder) =>
          void this.moveNoteByPath(notePath, folder),
        onToggleFolderCollapse: (folderPath) =>
          this.toggleFolderCollapse(folderPath),
        onExitAppleNotesMode: () => void this.callbacks.disableAppleNotesMode(),
      }
    );

    // Splitter 1: Folders | Notes List
    const splitter1 = this.createSplitter("folders");

    // Column 2: Notes List
    this.notesPane = new NotesListPane(
      this.app,
      this.index,
      () => this.callbacks.getSettings(),
      {
        onSelectNote: (file, focusEditor) =>
          void this.openNote(file, focusEditor),
        onTogglePin: (file) => void this.togglePin(file),
        onDeleteNote: (file) => void this.deleteNote(file),
        onDuplicateNote: (file) => void this.duplicateNote(file),
        onMoveNotePrompt: (file) => this.promptMoveNote(file),
        onCreateNote: () => void this.createNote(null),
        onToggleSidebar: () => this.toggleSidebar(),
        onBackToFolders: () => this.setCompactView("folders"),
        onTogglePinnedCollapsed: () => this.togglePinnedCollapsed(),
        onSearchChange: (q) => this.handleSearchChange(q),
        onClearSearch: () => this.clearSearch(),
        onUpdateSettings: (partial) => void this.handleSettingsUpdate(partial),
        onExitAppleNotesMode: () => void this.callbacks.disableAppleNotesMode(),
      }
    );

    // Splitter 2: Notes List | Editor
    const splitter2 = this.createSplitter("notes");

    this.shellLeftEl.appendChild(this.foldersPane.el);
    this.shellLeftEl.appendChild(splitter1);
    this.shellLeftEl.appendChild(this.notesPane.el);
    this.shellLeftEl.appendChild(splitter2);

    workspaceEl.insertBefore(this.shellLeftEl, workspaceEl.firstChild);

    // Column 3 overlay: Editor Toolbar
    this.editorChrome = new EditorChrome(
      this.app,
      this.index,
      () => this.callbacks.getSettings(),
      {
        onCreateNote: () => void this.createNote(null),
        onBackToNotes: () => this.navigateBack(),
        onTogglePin: (file) => void this.togglePin(file),
        onDeleteNote: (file) => void this.deleteNote(file),
        onDuplicateNote: (file) => void this.duplicateNote(file),
        onMoveNotePrompt: (file) => this.promptMoveNote(file),
        onSearchChange: (q) => this.handleSearchChange(q),
        onToggleSidebar: () => this.toggleSidebar(),
        onUpdateSettings: (partial) => void this.handleSettingsUpdate(partial),
        onExitAppleNotesMode: () => void this.callbacks.disableAppleNotesMode(),
      }
    );

    rootSplitEl.prepend(this.editorChrome.toolbarEl);

    this.applyPaneWidths();

    this.resizeHandler = () => this.syncCompactMode();
    window.addEventListener("resize", this.resizeHandler);

    // Left-edge swipe-right gesture for native iOS-style back navigation
    this.touchStartHandler = (e: TouchEvent) => {
      if (!this.compactMode || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (touch.clientX <= 36) {
        this.swipeStartX = touch.clientX;
        this.swipeStartY = touch.clientY;
      } else {
        this.swipeStartX = null;
        this.swipeStartY = null;
      }
    };
    this.touchEndHandler = (e: TouchEvent) => {
      if (
        !this.compactMode ||
        this.swipeStartX === null ||
        this.swipeStartY === null ||
        e.changedTouches.length !== 1
      ) {
        return;
      }
      const touch = e.changedTouches[0];
      const dx = touch.clientX - this.swipeStartX;
      const dy = Math.abs(touch.clientY - this.swipeStartY);
      this.swipeStartX = null;
      this.swipeStartY = null;
      if (dx >= 56 && dy < 48) {
        this.navigateBack();
      }
    };
    workspaceEl.addEventListener("touchstart", this.touchStartHandler, {
      passive: true,
    });
    workspaceEl.addEventListener("touchend", this.touchEndHandler, {
      passive: true,
    });

    this.unsubscribeIndex = this.index.onChange(() => this.refreshAll());
    this.refreshAll();

    // Sync active file or auto-open the top note if desktop editor is empty
    const activeFile = this.app.workspace.getActiveFile();
    if (
      activeFile &&
      (activeFile.extension === "md" || activeFile.extension === "base")
    ) {
      this.notesPane.setActiveFile(activeFile.path);
      this.editorChrome.updateDateHeaderForActiveView();
    } else if (!this.compactMode) {
      const first = this.notesPane.getRenderedOrder()[0];
      if (first) {
        void this.openNote(first.file, false);
      }
    }
  }

  unmount(): void {
    if (!this.mounted) return;
    this.mounted = false;

    if (this.unsubscribeIndex) {
      this.unsubscribeIndex();
      this.unsubscribeIndex = null;
    }

    if (this.resizeHandler) {
      window.removeEventListener("resize", this.resizeHandler);
      this.resizeHandler = null;
    }

    const workspaceEl = document.querySelector<HTMLElement>(".workspace");
    if (workspaceEl) {
      if (this.touchStartHandler) {
        workspaceEl.removeEventListener("touchstart", this.touchStartHandler);
      }
      if (this.touchEndHandler) {
        workspaceEl.removeEventListener("touchend", this.touchEndHandler);
      }
    }
    this.touchStartHandler = null;
    this.touchEndHandler = null;

    this.editorChrome?.destroy();
    this.editorChrome = null;

    this.shellLeftEl?.remove();
    this.shellLeftEl = null;
    this.foldersPane = null;
    this.notesPane = null;

    document.body.removeClass("apple-notes-mode");
    document.body.removeClass("an-compact-mode");
    document.body.removeClass("an-sidebar-collapsed");
    document.body.removeClass("an-hide-all-properties");
    document.body.removeClass("an-show-ribbon");
    delete document.body.dataset.anMobileView;
  }

  private syncCompactMode(): void {
    if (!this.mounted) return;
    const next = this.computeCompactMode();
    this.compactMode = next;
    document.body.classList.toggle("an-compact-mode", next);
    if (next) {
      document.body.dataset.anMobileView = this.compactView;
    } else {
      delete document.body.dataset.anMobileView;
      this.applyPaneWidths();
    }
  }

  applySettingsClasses(): void {
    if (!this.mounted) return;
    const s = this.callbacks.getSettings();
    document.body.classList.toggle("an-sidebar-collapsed", s.sidebarCollapsed);
    document.body.classList.toggle("an-hide-all-properties", s.hideAllProperties);
    document.body.classList.toggle("an-show-ribbon", s.showRibbonInAppleNotesMode);
  }

  applyPaneWidths(): void {
    if (!this.foldersPane || !this.notesPane) return;
    if (this.compactMode) {
      this.foldersPane.el.style.width = "";
      this.notesPane.el.style.width = "";
      return;
    }
    const s = this.callbacks.getSettings();
    this.foldersPane.el.style.width = `${s.foldersPaneWidth}px`;
    this.notesPane.el.style.width = `${s.notesPaneWidth}px`;
  }

  refreshAll(): void {
    if (!this.mounted) return;
    const settings = this.callbacks.getSettings();
    if (
      settings.selectedFolderId !== FOLDER_ALL_ID &&
      settings.selectedFolderId !== FOLDER_ROOT_ID
    ) {
      const af = this.app.vault.getAbstractFileByPath(settings.selectedFolderId);
      if (!(af instanceof TFolder)) {
        void this.callbacks.updateSettings({ selectedFolderId: FOLDER_ALL_ID });
      }
    }
    this.foldersPane?.render();
    this.notesPane?.render();
    const activePath = this.app.workspace.getActiveFile()?.path ?? null;
    if (activePath) {
      this.notesPane?.setActiveFile(activePath);
    }
    this.editorChrome?.updateDateHeaderForActiveView();
  }

  onActiveFileChange(file: TFile | null): void {
    if (!this.mounted) return;
    this.notesPane?.setActiveFile(file?.path ?? null);
    if (
      this.compactMode &&
      !this.suppressAutoEditorJump &&
      file &&
      (file.extension === "md" || file.extension === "base")
    ) {
      // If user opened a file via wikilink / Quick Switcher while in editor or notes,
      // ensure the editor screen is visible.
      if (this.compactView === "editor") {
        this.setCompactView("editor");
      }
    }
    this.editorChrome?.updateDateHeaderForActiveView();
    window.setTimeout(() => {
      this.editorChrome?.updateDateHeaderForActiveView();
    }, 60);
    window.setTimeout(() => {
      this.editorChrome?.updateDateHeaderForActiveView();
    }, 180);
  }

  onLayoutChange(): void {
    if (!this.mounted) return;
    this.editorChrome?.updateDateHeaderForActiveView();
    window.setTimeout(() => {
      this.editorChrome?.updateDateHeaderForActiveView();
    }, 100);
  }

  focusSearch(): void {
    if (!this.mounted) return;
    if (this.compactMode) {
      this.setCompactView("notes");
      window.setTimeout(() => this.notesPane?.focusMobileSearch(), 40);
    } else {
      this.editorChrome?.openSearch();
    }
  }

  private handleSearchChange(query: string): void {
    this.notesPane?.setSearchQuery(query);
    this.editorChrome?.setSearchValue(query);
  }

  private clearSearch(): void {
    this.notesPane?.setSearchQuery("");
    this.editorChrome?.clearAndCloseSearch();
  }

  toggleSidebar(): void {
    if (this.compactMode) {
      this.setCompactView(this.compactView === "folders" ? "notes" : "folders");
      return;
    }
    const cur = this.callbacks.getSettings().sidebarCollapsed;
    void this.handleSettingsUpdate({ sidebarCollapsed: !cur });
  }

  async createNote(explicitFolder: TFolder | null): Promise<void> {
    const targetFolder = explicitFolder ?? this.getSelectedTargetFolder();
    const folderPrefix =
      targetFolder && !targetFolder.isRoot() ? `${targetFolder.path}/` : "";

    const base = "Untitled";
    let path = `${folderPrefix}${base}.md`;
    let n = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = `${folderPrefix}${base} ${n}.md`;
      n++;
    }

    try {
      const file = await this.app.vault.create(path, "");
      await this.index.refreshFileContent(file, true);
      await this.openNote(file, false);
      window.setTimeout(() => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const titleEl = view?.contentEl.querySelector<HTMLElement>(".inline-title");
        if (titleEl) {
          titleEl.focus();
          const range = document.createRange();
          range.selectNodeContents(titleEl);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        } else {
          view?.editor.focus();
        }
      }, 60);
    } catch (err) {
      new Notice(`Could not create note: ${String(err)}`);
    }
  }

  async openNote(file: TFile, focusEditor = false): Promise<void> {
    const leaf = this.getOrCreatePrimaryLeaf();
    await leaf.openFile(file, { active: true });
    this.app.workspace.setActiveLeaf(leaf, { focus: focusEditor });
    this.notesPane?.setActiveFile(file.path);
    if (this.compactMode) {
      this.setCompactView("editor");
    }
    this.editorChrome?.updateDateHeaderForActiveView();
    window.setTimeout(() => {
      this.editorChrome?.updateDateHeaderForActiveView();
      if (focusEditor && leaf.view instanceof MarkdownView) {
        leaf.view.editor.focus();
      }
    }, 50);
  }

  private getOrCreatePrimaryLeaf(): WorkspaceLeaf {
    const recentRoot = this.app.workspace.getMostRecentLeaf(
      this.app.workspace.rootSplit
    );
    if (recentRoot) return recentRoot;

    let firstRootLeaf: WorkspaceLeaf | null = null;
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (!firstRootLeaf) firstRootLeaf = leaf;
    });

    return firstRootLeaf ?? this.app.workspace.getLeaf(false);
  }

  private getSelectedTargetFolder(): TFolder {
    const id = this.callbacks.getSettings().selectedFolderId;
    if (id === FOLDER_ALL_ID || id === FOLDER_ROOT_ID) {
      return this.app.vault.getRoot();
    }
    const af = this.app.vault.getAbstractFileByPath(id);
    return af instanceof TFolder ? af : this.app.vault.getRoot();
  }

  private selectFolder(folderId: string): void {
    void this.handleSettingsUpdate({ selectedFolderId: folderId }).then(() => {
      if (this.compactMode) {
        this.setCompactView("notes");
        return;
      }
      const order = this.notesPane?.getRenderedOrder() ?? [];
      if (order.length === 0) return;
      const activePath = this.app.workspace.getActiveFile()?.path;
      const alreadyVisible = order.some((n) => n.path === activePath);
      if (!alreadyVisible) {
        void this.openNote(order[0].file, false);
      }
    });
  }

  private toggleFolderCollapse(folderPath: string): void {
    const current = new Set(this.callbacks.getSettings().collapsedFolders);
    if (current.has(folderPath)) {
      current.delete(folderPath);
    } else {
      current.add(folderPath);
    }
    void this.handleSettingsUpdate({ collapsedFolders: Array.from(current) });
  }

  private togglePinnedCollapsed(): void {
    const cur = this.callbacks.getSettings().pinnedCollapsed;
    void this.handleSettingsUpdate({ pinnedCollapsed: !cur });
  }

  private async handleSettingsUpdate(
    partial: Partial<AppleNotesSettings>
  ): Promise<void> {
    await this.callbacks.updateSettings(partial);
    this.applySettingsClasses();
    this.applyPaneWidths();
    this.refreshAll();
  }

  async togglePin(file: TFile): Promise<void> {
    try {
      await this.index.togglePin(file);
    } catch (err) {
      new Notice(`Could not update pin status: ${String(err)}`);
    }
  }

  private async deleteNote(file: TFile): Promise<void> {
    const order = this.notesPane?.getRenderedOrder() ?? [];
    const idx = order.findIndex((n) => n.path === file.path);
    const nextCandidate =
      idx >= 0
        ? order[idx + 1]?.file ?? order[idx - 1]?.file ?? null
        : null;

    try {
      this.suppressAutoEditorJump = true;
      await this.app.fileManager.trashFile(file);
      if (this.compactMode) {
        this.setCompactView("notes");
      } else if (nextCandidate) {
        await this.openNote(nextCandidate, false);
      }
    } catch (err) {
      new Notice(`Could not delete note: ${String(err)}`);
    } finally {
      this.suppressAutoEditorJump = false;
    }
  }

  private async duplicateNote(file: TFile): Promise<void> {
    try {
      const content = await this.app.vault.read(file);
      const prefix =
        file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : "";
      const ext = file.extension ? `.${file.extension}` : ".md";
      let copyPath = `${prefix}${file.basename} copy${ext}`;
      let n = 2;
      while (this.app.vault.getAbstractFileByPath(copyPath)) {
        copyPath = `${prefix}${file.basename} copy ${n}${ext}`;
        n++;
      }
      const created = await this.app.vault.create(copyPath, content);
      await this.index.refreshFileContent(created, true);
      await this.openNote(created, false);
    } catch (err) {
      new Notice(`Could not duplicate: ${String(err)}`);
    }
  }

  private promptMoveNote(file: TFile): void {
    const settings = this.callbacks.getSettings();
    new MoveToFolderModal(
      this.app,
      settings.rootFolderLabel || "Notes",
      (p) => this.index.isFolderExcluded(p),
      (folder) => void this.moveNoteByPath(file.path, folder)
    ).open();
  }

  private async moveNoteByPath(notePath: string, folder: TFolder): Promise<void> {
    const af = this.app.vault.getAbstractFileByPath(notePath);
    if (!(af instanceof TFile)) return;
    const targetPrefix = folder.isRoot() ? "" : `${folder.path}/`;
    const newPath = `${targetPrefix}${af.name}`;
    if (newPath === af.path) return;
    try {
      await this.app.fileManager.renameFile(af, newPath);
      new Notice(
        `Moved “${af.basename}” to ${folder.isRoot() ? this.callbacks.getSettings().rootFolderLabel : folder.name}`
      );
    } catch (err) {
      new Notice(`Could not move note: ${String(err)}`);
    }
  }

  private createSplitter(target: "folders" | "notes"): HTMLElement {
    const splitter = document.createElement("div");
    splitter.className = `an-splitter an-splitter-${target}`;

    splitter.addEventListener("mousedown", (e) => {
      if (this.compactMode) return;
      e.preventDefault();
      const startX = e.clientX;
      const settings = this.callbacks.getSettings();
      const startWidth =
        target === "folders"
          ? settings.foldersPaneWidth
          : settings.notesPaneWidth;
      const minW = target === "folders" ? 160 : 210;
      const maxW = target === "folders" ? 380 : 480;

      splitter.addClass("is-dragging");
      document.body.addClass("an-is-resizing");

      const onMove = (ev: MouseEvent) => {
        const next = Math.max(
          minW,
          Math.min(maxW, startWidth + (ev.clientX - startX))
        );
        if (target === "folders" && this.foldersPane) {
          this.foldersPane.el.style.width = `${next}px`;
        } else if (target === "notes" && this.notesPane) {
          this.notesPane.el.style.width = `${next}px`;
        }
      };

      const onUp = (ev: MouseEvent) => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        splitter.removeClass("is-dragging");
        document.body.removeClass("an-is-resizing");
        const finalWidth = Math.round(
          Math.max(minW, Math.min(maxW, startWidth + (ev.clientX - startX)))
        );
        void this.callbacks.updateSettings(
          target === "folders"
            ? { foldersPaneWidth: finalWidth }
            : { notesPaneWidth: finalWidth }
        );
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    return splitter;
  }
}
