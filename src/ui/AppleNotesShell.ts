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
import { installScrollHistory } from "./scrollHistory";
import { EditorChrome } from "./EditorChrome";
import { FoldersPane } from "./FoldersPane";
import { NotesListPane } from "./NotesListPane";
import { MoveToFolderModal } from "./PromptModal";
import { canNestFolder, FolderPlacement } from "../utils/folderDrag";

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
  private removeScrollHistoryHook: (() => void) | null = null;

  private compactMode = false;
  private compactView: CompactView = "notes";
  private resizeHandler: (() => void) | null = null;
  private touchStartHandler: ((e: TouchEvent) => void) | null = null;
  private touchEndHandler: ((e: TouchEvent) => void) | null = null;
  private blockDrawerTouchHandler: ((e: TouchEvent) => void) | null = null;
  private rootSplitRef: HTMLElement | null = null;
  private focusInHandler: ((e: FocusEvent) => void) | null = null;
  private focusOutHandler: (() => void) | null = null;
  private viewportResizeHandler: (() => void) | null = null;
  private focusOutTimer: number | null = null;
  private maxViewportHeight = 0;
  private swipeStartX: number | null = null;
  private swipeStartY: number | null = null;
  private swipeStartTime = 0;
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
      if (view !== "editor") {
        document.body.removeClass("an-mobile-keyboard-open");
      }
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
      const currentFolderId = this.callbacks.getSettings().selectedFolderId;
      const parentFolderId = this.index.getParentFolderId(currentFolderId);
      if (parentFolderId) {
        void this.handleSettingsUpdate({
          selectedFolderId: parentFolderId,
        }).then(() => {
          this.notesPane?.animateSubfolderTransition("pop");
        });
      } else {
        this.setCompactView("folders");
      }
    }
  }

  openObsidianLeftDrawer(): void {
    document.body.addClass("an-obsidian-drawer-open");
    const ws = this.app.workspace as unknown as {
      leftSplit?: { expand?: () => void };
    };
    ws.leftSplit?.expand?.();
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
    this.removeScrollHistoryHook = installScrollHistory(rootSplitEl);
    document.body.addClass("apple-notes-mode");
    document.body.classList.toggle("an-mobile-platform", Platform.isMobile);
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
        onDropFolder: (source, target, placement) => void this.dropFolder(source, target, placement),
        onMoveFolderPrompt: (folder) => this.promptMoveFolder(folder),
        onToggleFolderCollapse: (folderPath) =>
          this.toggleFolderCollapse(folderPath),
        onSearchFromFolders: (query) => this.handleSearchFromFolders(query),
        onOpenObsidianDrawer: () => this.openObsidianLeftDrawer(),
        onExitAppleNotesMode: () => void this.callbacks.disableAppleNotesMode(),
        isCompactMode: () => this.compactMode,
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
        onSelectSubfolder: (folderId) => this.selectSubfolder(folderId),
        onDropFolder: (source, target, placement) => void this.dropFolder(source, target, placement),
        onMoveFolderPrompt: (folder) => this.promptMoveFolder(folder),
        onTogglePin: (file) => void this.togglePin(file),
        onDeleteNote: (file) => void this.deleteNote(file),
        onDuplicateNote: (file) => void this.duplicateNote(file),
        onMoveNotePrompt: (file) => this.promptMoveNote(file),
        onCreateNote: () => void this.createNote(null),
        onToggleSidebar: () => this.toggleSidebar(),
        onBackToFolders: () => this.navigateBack(),
        onTogglePinnedCollapsed: () => this.togglePinnedCollapsed(),
        onSearchChange: (q) => this.handleSearchChange(q),
        onClearSearch: () => this.clearSearch(),
        onUpdateSettings: (partial) => void this.handleSettingsUpdate(partial),
        onOpenObsidianDrawer: () => this.openObsidianLeftDrawer(),
        onExitAppleNotesMode: () => void this.callbacks.disableAppleNotesMode(),
        isCompactMode: () => this.compactMode,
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
        onOpenObsidianDrawer: () => this.openObsidianLeftDrawer(),
        onExitAppleNotesMode: () => void this.callbacks.disableAppleNotesMode(),
      }
    );

    rootSplitEl.prepend(this.editorChrome.toolbarEl);
    rootSplitEl.appendChild(this.editorChrome.mobileBottomBarEl);
    this.rootSplitRef = rootSplitEl;

    // Ensure Obsidian's mobile side drawers start collapsed on mount
    this.collapseObsidianDrawers(true);

    this.applyPaneWidths();

    this.resizeHandler = () => this.syncCompactMode();
    window.addEventListener("resize", this.resizeHandler);

    // Track editor focus in compact/mobile mode so the floating editor bottom
    // bar hides cleanly when the soft keyboard & Obsidian mobile toolbar appear.
    const isEditorEditableTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (!el.closest(".workspace-split.mod-root")) return false;
      return (
        el.isContentEditable ||
        el.classList.contains("cm-content") ||
        el.classList.contains("inline-title") ||
        el.tagName === "TEXTAREA" ||
        el.tagName === "INPUT"
      );
    };

    this.focusInHandler = (e: FocusEvent) => {
      if (!this.compactMode || this.compactView !== "editor") return;
      if (this.focusOutTimer !== null) {
        window.clearTimeout(this.focusOutTimer);
        this.focusOutTimer = null;
      }
      if (isEditorEditableTarget(e.target)) {
        document.body.addClass("an-mobile-keyboard-open");
      }
    };

    this.focusOutHandler = () => {
      if (!this.compactMode) return;
      if (this.focusOutTimer !== null) {
        window.clearTimeout(this.focusOutTimer);
      }
      this.focusOutTimer = window.setTimeout(() => {
        this.focusOutTimer = null;
        if (!isEditorEditableTarget(document.activeElement)) {
          document.body.removeClass("an-mobile-keyboard-open");
        }
      }, 90);
    };

    document.addEventListener("focusin", this.focusInHandler, true);
    document.addEventListener("focusout", this.focusOutHandler, true);

    if (window.visualViewport) {
      this.maxViewportHeight = Math.max(
        window.innerHeight,
        window.visualViewport.height
      );
      this.viewportResizeHandler = () => {
        if (!this.compactMode || !window.visualViewport) return;
        const h = window.visualViewport.height;
        if (h > this.maxViewportHeight) {
          this.maxViewportHeight = h;
        }
        const keyboardLikelyClosed = this.maxViewportHeight - h < 100;
        if (
          keyboardLikelyClosed &&
          !isEditorEditableTarget(document.activeElement)
        ) {
          document.body.removeClass("an-mobile-keyboard-open");
        }
      };
      window.visualViewport.addEventListener(
        "resize",
        this.viewportResizeHandler
      );
    }

    // Full-width horizontal swipe-right gesture (works from the center of the screen
    // as well as the left edge) to go back from a note or folder. Disabled on the root
    // Folders screen and guarded against text selection, open delete swipes, and inputs.
    const hasHorizontallyScrolledAncestor = (el: HTMLElement | null): boolean => {
      let cur = el;
      while (cur && cur !== workspaceEl) {
        if (cur.scrollWidth > cur.clientWidth + 4 && cur.scrollLeft > 0) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    this.touchStartHandler = (e: TouchEvent) => {
      this.swipeStartX = null;
      this.swipeStartY = null;
      if (!this.compactMode || e.touches.length !== 1) return;
      if (this.compactView === "folders") return;
      if (document.body.hasClass("an-obsidian-drawer-open")) return;
      if (document.body.hasClass("an-folder-touch-dragging")) return;
      if (document.querySelector(".menu, .modal-container")) return;
      if (
        document.body.hasClass("an-folder-touch-dragging") ||
        document.querySelector(
          ".an-note-card.is-swipe-open, .an-note-card.is-swiping"
        )
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, .an-mobile-search-pill, .an-note-swipe-delete, .mobile-toolbar"
        )
      ) {
        return;
      }
      if (hasHorizontallyScrolledAncestor(target)) return;

      const touch = e.touches[0];
      this.swipeStartX = touch.clientX;
      this.swipeStartY = touch.clientY;
      this.swipeStartTime = Date.now();
    };
    this.touchEndHandler = (e: TouchEvent) => {
      if (
        !this.compactMode ||
        this.compactView === "folders" ||
        this.swipeStartX === null ||
        this.swipeStartY === null ||
        e.changedTouches.length !== 1
      ) {
        return;
      }
      const touch = e.changedTouches[0];
      const dx = touch.clientX - this.swipeStartX;
      const dy = Math.abs(touch.clientY - this.swipeStartY);
      const elapsed = Date.now() - this.swipeStartTime;
      this.swipeStartX = null;
      this.swipeStartY = null;

      if (
        document.body.hasClass("an-folder-touch-dragging") ||
        document.querySelector(
          ".an-note-card.is-swipe-open, .an-note-card.is-swiping"
        )
      ) {
        return;
      }
      if (this.compactView === "editor") {
        const selected = window.getSelection()?.toString().trim();
        if (selected) return;
      }

      if (dx >= 64 && dy < 52 && dx > dy * 1.7 && (elapsed < 650 || dx >= 110)) {
        this.navigateBack();
      }
    };
    workspaceEl.addEventListener("touchstart", this.touchStartHandler, {
      capture: true,
      passive: true,
    });
    workspaceEl.addEventListener("touchend", this.touchEndHandler, {
      capture: true,
      passive: true,
    });

    // Block Obsidian's built-in mobile drawer gestures (left-edge hold/swipe for left
    // sidebar and swipe-left for right sidebar) from bubbling up to Obsidian's workspace
    // drawer recognizer while Apple Notes Mode is active on mobile.
    this.blockDrawerTouchHandler = (e: TouchEvent) => {
      if (!this.compactMode) return;
      if (document.body.hasClass("an-obsidian-drawer-open")) {
        const ws = this.app.workspace as unknown as {
          leftSplit?: { collapsed?: boolean };
        };
        if (ws.leftSplit?.collapsed) {
          document.body.removeClass("an-obsidian-drawer-open");
        } else {
          return;
        }
      }
      if (document.querySelector(".menu, .modal-container")) return;
      e.stopPropagation();
    };
    for (const target of [this.shellLeftEl, rootSplitEl]) {
      target.addEventListener("touchstart", this.blockDrawerTouchHandler, {
        passive: true,
      });
      target.addEventListener("touchmove", this.blockDrawerTouchHandler, {
        passive: true,
      });
      target.addEventListener("touchend", this.blockDrawerTouchHandler, {
        passive: true,
      });
      target.addEventListener("touchcancel", this.blockDrawerTouchHandler, {
        passive: true,
      });
    }

    this.unsubscribeIndex = this.index.onChange(() => this.refreshAll());
    this.refreshAll();

    // Enable smooth column slide transitions only after initial layout settles
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (this.mounted) {
          document.body.addClass("an-transitions-ready");
        }
      });
    });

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
    this.removeScrollHistoryHook?.();
    this.removeScrollHistoryHook = null;

    if (this.unsubscribeIndex) {
      this.unsubscribeIndex();
      this.unsubscribeIndex = null;
    }

    if (this.resizeHandler) {
      window.removeEventListener("resize", this.resizeHandler);
      this.resizeHandler = null;
    }

    if (this.focusOutTimer !== null) {
      window.clearTimeout(this.focusOutTimer);
      this.focusOutTimer = null;
    }
    if (this.focusInHandler) {
      document.removeEventListener("focusin", this.focusInHandler, true);
      this.focusInHandler = null;
    }
    if (this.focusOutHandler) {
      document.removeEventListener("focusout", this.focusOutHandler, true);
      this.focusOutHandler = null;
    }
    if (this.viewportResizeHandler && window.visualViewport) {
      window.visualViewport.removeEventListener(
        "resize",
        this.viewportResizeHandler
      );
      this.viewportResizeHandler = null;
    }

    const workspaceEl = document.querySelector<HTMLElement>(".workspace");
    if (workspaceEl) {
      if (this.touchStartHandler) {
        workspaceEl.removeEventListener(
          "touchstart",
          this.touchStartHandler,
          true
        );
      }
      if (this.touchEndHandler) {
        workspaceEl.removeEventListener("touchend", this.touchEndHandler, true);
      }
    }
    if (this.blockDrawerTouchHandler) {
      for (const target of [this.shellLeftEl, this.rootSplitRef]) {
        if (!target) continue;
        target.removeEventListener("touchstart", this.blockDrawerTouchHandler);
        target.removeEventListener("touchmove", this.blockDrawerTouchHandler);
        target.removeEventListener("touchend", this.blockDrawerTouchHandler);
        target.removeEventListener("touchcancel", this.blockDrawerTouchHandler);
      }
    }
    this.touchStartHandler = null;
    this.touchEndHandler = null;
    this.blockDrawerTouchHandler = null;
    this.rootSplitRef = null;

    this.editorChrome?.destroy();
    this.editorChrome = null;

    this.shellLeftEl?.remove();
    this.shellLeftEl = null;
    this.foldersPane = null;
    this.notesPane = null;

    document.body.removeClass("apple-notes-mode");
    document.body.removeClass("an-mobile-platform");
    document.body.removeClass("an-compact-mode");
    document.body.removeClass("an-transitions-ready");
    document.body.removeClass("an-mobile-keyboard-open");
    document.body.removeClass("an-obsidian-drawer-open");
    document.body.removeClass("an-folder-touch-dragging");
    document.body.removeClass("an-sidebar-collapsed");
    document.body.removeClass("an-hide-all-properties");
    document.body.removeClass("an-show-ribbon");
    delete document.body.dataset.anMobileView;
  }

  private syncCompactMode(): void {
    if (!this.mounted) return;
    const prev = this.compactMode;
    const next = this.computeCompactMode();
    this.compactMode = next;
    document.body.classList.toggle("an-compact-mode", next);
    if (next) {
      document.body.dataset.anMobileView = this.compactView;
    } else {
      delete document.body.dataset.anMobileView;
      this.applyPaneWidths();
    }
    if (prev !== next) {
      this.foldersPane?.render();
      this.notesPane?.render();
    }
  }

  applySettingsClasses(): void {
    if (!this.mounted) return;
    const s = this.callbacks.getSettings();
    document.body.classList.toggle("an-sidebar-collapsed", s.sidebarCollapsed);
    document.body.classList.toggle("an-hide-all-properties", !s.showProperties);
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
    if (this.compactMode) {
      const ws = this.app.workspace as unknown as {
        leftSplit?: { collapsed?: boolean; collapse?: () => void };
      };
      if (document.body.hasClass("an-obsidian-drawer-open")) {
        if (ws.leftSplit?.collapsed) {
          document.body.removeClass("an-obsidian-drawer-open");
        }
        this.collapseObsidianDrawers(false);
      } else {
        // Prevent rogue left-edge hold or swipe gestures from leaving Obsidian's drawers open
        this.collapseObsidianDrawers(true);
      }
    }
    this.editorChrome?.updateDateHeaderForActiveView();
    window.setTimeout(() => {
      this.editorChrome?.updateDateHeaderForActiveView();
    }, 100);
  }

  private collapseObsidianDrawers(includeLeft: boolean): void {
    if (!this.compactMode && !Platform.isMobile) return;
    const ws = this.app.workspace as unknown as {
      leftSplit?: { collapsed?: boolean; collapse?: () => void };
      rightSplit?: { collapsed?: boolean; collapse?: () => void };
    };
    if (includeLeft && ws.leftSplit && !ws.leftSplit.collapsed) {
      ws.leftSplit.collapse?.();
    }
    if (ws.rightSplit && !ws.rightSplit.collapsed) {
      ws.rightSplit.collapse?.();
    }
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

  private handleSearchFromFolders(query: string): void {
    const settings = this.callbacks.getSettings();
    const switchAndFocus = () => {
      this.setCompactView("notes");
      this.handleSearchChange(query);
      window.setTimeout(() => this.notesPane?.focusMobileSearch(), 40);
    };
    if (settings.selectedFolderId !== FOLDER_ALL_ID) {
      void this.handleSettingsUpdate({ selectedFolderId: FOLDER_ALL_ID }).then(
        switchAndFocus
      );
    } else {
      switchAndFocus();
    }
  }

  focusActiveEditor(): void {
    const leaf = this.getOrCreatePrimaryLeaf();
    if (leaf.view instanceof MarkdownView) {
      leaf.view.editor.focus();
    }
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

  selectFolder(folderId: string): void {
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

  private selectSubfolder(folderId: string): void {
    void this.handleSettingsUpdate({ selectedFolderId: folderId }).then(() => {
      if (this.compactMode) {
        this.setCompactView("notes");
        this.notesPane?.animateSubfolderTransition("push");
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

  private promptMoveFolder(folder: TFolder): void {
    const settings = this.callbacks.getSettings();
    new MoveToFolderModal(
      this.app,
      settings.accountLabel.trim() || this.app.vault.getName() || "Top Level",
      (p) => this.index.isFolderExcluded(p),
      (targetFolder) =>
        void this.moveFolderByPath(
          folder.path,
          targetFolder.isRoot() ? FOLDER_ROOT_ID : targetFolder.path
        ),
      {
        placeholder: `Move “${folder.name}” into folder…`,
        excludeSubtreePath: folder.path,
      }
    ).open();
  }

  private async dropFolder(source: string, target: string, placement: FolderPlacement): Promise<void> {
    if (placement === "inside") {
      await this.moveFolderByPath(source, target);
      return;
    }
    try {
      await this.index.reorderFolder(source, target, placement);
    } catch (err) {
      new Notice(`Could not save the folder order: ${String(err)}`);
    }
  }

  private async moveFolderByPath(
    sourcePath: string,
    targetFolderId: string
  ): Promise<void> {
    if (!canNestFolder(sourcePath, targetFolderId)) return;

    const sourceAf = this.app.vault.getAbstractFileByPath(sourcePath);
    if (!(sourceAf instanceof TFolder)) return;

    const moveToRoot =
      targetFolderId === FOLDER_ALL_ID || targetFolderId === FOLDER_ROOT_ID;
    const targetFolder = moveToRoot
      ? this.app.vault.getRoot()
      : this.app.vault.getAbstractFileByPath(targetFolderId);
    if (!(targetFolder instanceof TFolder)) return;

    const targetPrefix = targetFolder.isRoot() ? "" : `${targetFolder.path}/`;
    const newPath = `${targetPrefix}${sourceAf.name}`;
    if (newPath === sourceAf.path) return;

    if (this.app.vault.getAbstractFileByPath(newPath)) {
      new Notice(`A folder named “${sourceAf.name}” already exists there.`);
      return;
    }

    const settings = this.callbacks.getSettings();
    const prevSelected = settings.selectedFolderId;
    let nextSelected: string | null = null;
    if (prevSelected === sourcePath) {
      nextSelected = newPath;
    } else if (prevSelected.startsWith(`${sourcePath}/`)) {
      nextSelected = `${newPath}${prevSelected.slice(sourcePath.length)}`;
    }

    // Auto-expand the destination folder so the newly nested folder is immediately visible on desktop
    const nextCollapsed = new Set(settings.collapsedFolders);
    if (!targetFolder.isRoot()) {
      nextCollapsed.delete(targetFolder.path);
    }

    try {
      await this.app.fileManager.renameFile(sourceAf, newPath);
      const patch: Partial<AppleNotesSettings> = {};
      if (nextSelected !== null) {
        patch.selectedFolderId = nextSelected;
      }
      if (nextCollapsed.size !== settings.collapsedFolders.length) {
        patch.collapsedFolders = Array.from(nextCollapsed);
      }
      if (Object.keys(patch).length > 0) {
        await this.handleSettingsUpdate(patch);
      } else {
        this.refreshAll();
      }
      new Notice(
        targetFolder.isRoot()
          ? `Moved “${sourceAf.name}” to top level`
          : `Moved “${sourceAf.name}” into ${targetFolder.name}`
      );
    } catch (err) {
      new Notice(`Could not move folder: ${String(err)}`);
    }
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
