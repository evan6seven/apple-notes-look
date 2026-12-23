import { around } from "monkey-around";
import { isHtmlElement } from "../utils/dom";
import {
  App,
  MarkdownView,
  Notice,
  Platform,
  TFile,
  TFolder,
  WorkspaceLeaf,
} from "obsidian";
import { isSupportedNoteFile, NoteIndex } from "../index/NoteIndex";
import {
  AppleNotesSettings,
  CompactView,
  FOLDER_ALL_ID,
  FOLDER_ROOT_ID,
  PinScope,
} from "../types";
import { BasePopoverController } from "./BasePopover";
import { installDocumentSearchIcons } from "./documentSearchIcons";
import { installScrollHistory } from "./scrollHistory";
import {
  applyEditorSearchHighlight,
  scrollEditorToMatch,
} from "./searchHighlight";
import { EditorChrome } from "./EditorChrome";
import { FoldersPane } from "./FoldersPane";
import { NotesListPane } from "./NotesListPane";
import { MoveToFolderModal } from "./PromptModal";
import { canNestFolder, FolderPlacement } from "../utils/folderDrag";
import {
  findDocumentMatchOffsets,
  MatchRange,
  parseSearchTerms,
} from "../utils/search";

const COMPACT_BREAKPOINT_PX = 768;
const PHONE_VIEW_KEY = "apple-notes-look:phone-view";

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
  private basePopover: BasePopoverController | null = null;
  private mounted = false;
  private unsubscribeIndex: (() => void) | null = null;
  private removeScrollHistoryHook: (() => void) | null = null;
  private removeDocumentSearchIcons: (() => void) | null = null;
  private removeGlobalSearchHook: (() => void) | null = null;

  private compactMode = false;
  private compactView: CompactView = "notes";
  private awaitingPhoneEditor = false;
  private resizeHandler: (() => void) | null = null;
  private touchStartHandler: ((e: TouchEvent) => void) | null = null;
  private touchEndHandler: ((e: TouchEvent) => void) | null = null;
  private focusInHandler: ((e: FocusEvent) => void) | null = null;
  private focusOutHandler: (() => void) | null = null;
  private viewportResizeHandler: (() => void) | null = null;
  private focusOutTimer: number | null = null;
  private maxViewportHeight = 0;
  private swipeStartX: number | null = null;
  private swipeStartY: number | null = null;
  private swipeStartTime = 0;
  private suppressAutoEditorJump = false;
  private currentSearchQuery = "";
  private activeMatchIndexByPath = new Map<string, number>();
  private lastActiveFilePath: string | null = null;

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

  private get doc(): Document {
    return this.app.workspace.containerEl.ownerDocument;
  }

  private computeCompactMode(): boolean {
    return Platform.isPhone || window.innerWidth <= COMPACT_BREAKPOINT_PX;
  }

  private restoreCompactView(): void {
    this.compactView = "notes";
    this.awaitingPhoneEditor = false;
    if (!Platform.isPhone) return;

    // Obsidian restores the file. Back leaves it open behind the list or folders.
    let saved: unknown;
    try {
      saved = this.app.loadLocalStorage?.(PHONE_VIEW_KEY);
    } catch {
      // Storage may be unavailable. Use the current workspace below.
    }
    if (saved != null && saved !== "editor") {
      if (saved === "folders") this.compactView = "folders";
      return;
    }

    const file = this.app.workspace.getActiveFile();
    if (file && isSupportedNoteFile(file)) {
      // Also remember an open note on the first upgrade from a build without view state.
      this.setCompactView("editor");
    } else if (!file && saved === "editor") {
      // On cold launch the file-open event can arrive after layout-ready.
      this.awaitingPhoneEditor = true;
    }
  }

  setCompactView(view: CompactView): void {
    this.awaitingPhoneEditor = false;
    this.compactView = view;
    if (this.mounted) {
      this.doc.body.dataset.anMobileView = view;
      if (Platform.isPhone) {
        try {
          this.app.saveLocalStorage?.(PHONE_VIEW_KEY, view);
        } catch {
          // Navigation should still work when local storage is unavailable.
        }
      }
      if (view !== "editor") {
        this.doc.body.removeClass("an-mobile-keyboard-open");
      }
    }
  }

  navigateBack(): void {
    if (!this.compactMode) return;
    if (this.compactView === "editor") {
      // Blur active input/editor cleanly when returning to the notes list
      const activeEl = this.doc.activeElement;
      if (isHtmlElement(activeEl)) {
        activeEl.blur();
      }
      this.setCompactView("notes");
    } else if (this.compactView === "notes") {
      const currentFolderId = this.callbacks.getSettings().selectedFolderId;
      const parentFolderId = this.index.getParentFolderId(currentFolderId);
      if (parentFolderId) {
        if (this.awaitingPhoneEditor) this.setCompactView("notes");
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
    this.doc.body.addClass("an-obsidian-drawer-open");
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

    const doc = this.doc;
    const workspaceEl = doc.querySelector<HTMLElement>(".workspace");
    const rootSplitEl = doc.querySelector<HTMLElement>(
      ".workspace-split.mod-root"
    );
    if (!workspaceEl || !rootSplitEl) return;

    this.mounted = true;
    this.removeScrollHistoryHook = installScrollHistory(rootSplitEl);
    this.removeDocumentSearchIcons = installDocumentSearchIcons(rootSplitEl);
    this.removeGlobalSearchHook = this.installGlobalSearchHook();
    this.basePopover = new BasePopoverController(rootSplitEl);
    doc.body.addClass("apple-notes-mode");
    doc.body.classList.toggle("an-mobile-platform", Platform.isMobile);
    this.compactMode = this.computeCompactMode();
    this.restoreCompactView();
    this.applySettingsClasses();

    this.shellLeftEl = createDiv({ cls: "an-shell-left" });
    this.syncCompactMode();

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
        onTogglePin: (file, scope) => void this.togglePin(file, scope),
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

    // Column 3 overlay: Editor Toolbar
    this.editorChrome = new EditorChrome(
      this.app,
      this.index,
      () => this.callbacks.getSettings(),
      {
        onCreateNote: () => void this.createNote(null),
        onBackToNotes: () => this.navigateBack(),
        onTogglePin: (file, scope) => void this.togglePin(file, scope),
        onDeleteNote: (file) => void this.deleteNote(file),
        onDuplicateNote: (file) => void this.duplicateNote(file),
        onMoveNotePrompt: (file) => this.promptMoveNote(file),
        onToggleSidebar: () => this.toggleSidebar(),
        onUpdateSettings: (partial) => void this.handleSettingsUpdate(partial),
        onOpenObsidianDrawer: () => this.openObsidianLeftDrawer(),
        onExitAppleNotesMode: () => void this.callbacks.disableAppleNotesMode(),
      }
    );

    rootSplitEl.prepend(this.editorChrome.toolbarEl);
    rootSplitEl.appendChild(this.editorChrome.mobileBottomBarEl);

    // Ensure Obsidian's mobile side drawers start collapsed on mount
    this.collapseObsidianDrawers(true);

    this.applyPaneWidths();

    this.resizeHandler = () => this.syncCompactMode();
    window.addEventListener("resize", this.resizeHandler);

    // Track editor focus in compact/mobile mode so the floating editor bottom
    // bar hides cleanly when the soft keyboard & Obsidian mobile toolbar appear.
    const isEditorEditableTarget = (el: EventTarget | null): boolean => {
      if (!isHtmlElement(el)) return false;
      if (!el.closest(".workspace-split.mod-root")) return false;
      if (this.shellLeftEl?.contains(el)) return false;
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
        doc.body.addClass("an-mobile-keyboard-open");
      }
    };

    this.focusOutHandler = () => {
      if (!this.compactMode) return;
      if (this.focusOutTimer !== null) {
        window.clearTimeout(this.focusOutTimer);
      }
      this.focusOutTimer = window.setTimeout(() => {
        this.focusOutTimer = null;
        if (!isEditorEditableTarget(doc.activeElement)) {
          doc.body.removeClass("an-mobile-keyboard-open");
        }
      }, 90);
    };

    doc.addEventListener("focusin", this.focusInHandler, true);
    doc.addEventListener("focusout", this.focusOutHandler, true);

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
          !isEditorEditableTarget(doc.activeElement)
        ) {
          doc.body.removeClass("an-mobile-keyboard-open");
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
      if (doc.body.hasClass("an-obsidian-drawer-open")) return;
      if (doc.body.hasClass("an-folder-touch-dragging")) return;
      if (doc.querySelector(".menu, .modal-container")) return;
      if (
        doc.querySelector(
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
        doc.body.hasClass("an-folder-touch-dragging") ||
        doc.querySelector(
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

    this.unsubscribeIndex = this.index.onChange(() => this.refreshAll());
    this.refreshAll();

    // Enable smooth column slide transitions only after initial layout settles
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (this.mounted) {
          doc.body.addClass("an-transitions-ready");
        }
      });
    });

    // Sync active file or auto-open the top note if desktop editor is empty
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile && isSupportedNoteFile(activeFile)) {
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
    this.currentSearchQuery = "";
    this.activeMatchIndexByPath.clear();
    this.applySearchHighlightsToAllViews(null);
    this.basePopover?.destroy();
    this.basePopover = null;
    this.removeScrollHistoryHook?.();
    this.removeScrollHistoryHook = null;
    this.removeDocumentSearchIcons?.();
    this.removeDocumentSearchIcons = null;
    this.removeGlobalSearchHook?.();
    this.removeGlobalSearchHook = null;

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
    const doc = this.doc;
    if (this.focusInHandler) {
      doc.removeEventListener("focusin", this.focusInHandler, true);
      this.focusInHandler = null;
    }
    if (this.focusOutHandler) {
      doc.removeEventListener("focusout", this.focusOutHandler, true);
      this.focusOutHandler = null;
    }
    if (this.viewportResizeHandler && window.visualViewport) {
      window.visualViewport.removeEventListener(
        "resize",
        this.viewportResizeHandler
      );
      this.viewportResizeHandler = null;
    }

    const workspaceEl = doc.querySelector<HTMLElement>(".workspace");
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
    this.touchStartHandler = null;
    this.touchEndHandler = null;

    this.editorChrome?.destroy();
    this.editorChrome = null;

    this.shellLeftEl?.remove();
    this.shellLeftEl = null;
    this.foldersPane = null;
    this.notesPane = null;

    doc.body.removeClass("apple-notes-mode");
    doc.body.removeClass("an-mobile-platform");
    doc.body.removeClass("an-ipad-windowed");
    doc.body.removeClass("an-compact-mode");
    doc.body.removeClass("an-transitions-ready");
    doc.body.removeClass("an-mobile-keyboard-open");
    doc.body.removeClass("an-obsidian-drawer-open");
    doc.body.removeClass("an-folder-touch-dragging");
    doc.body.removeClass("an-sidebar-collapsed");
    doc.body.removeClass("an-hide-all-properties");
    doc.body.removeClass("an-show-ribbon");
    delete doc.body.dataset.anMobileView;
  }

  private syncCompactMode(): void {
    if (!this.mounted) return;
    const doc = this.doc;
    const prev = this.compactMode;
    const next = this.computeCompactMode();
    this.compactMode = next;
    if (this.shellLeftEl && (prev !== next || !this.shellLeftEl.isConnected)) {
      // Obsidian's mobile pull action only recognizes touches inside the root split.
      const parent = doc.querySelector(next ? ".workspace-split.mod-root" : ".workspace");
      parent?.prepend(this.shellLeftEl);
    }
    if (Platform.isIosApp && Platform.isTablet) {
      // iPadOS can report screen dimensions in portrait order after rotation.
      const { innerWidth, innerHeight, screen } = doc.defaultView ?? window;
      const windowed =
        Math.min(innerWidth, innerHeight) + 1 < Math.min(screen.width, screen.height) ||
        Math.max(innerWidth, innerHeight) + 1 < Math.max(screen.width, screen.height);
      doc.body.classList.toggle("an-ipad-windowed", windowed);
    }
    doc.body.classList.toggle("an-compact-mode", next);
    if (next) {
      doc.body.dataset.anMobileView = this.compactView;
    } else {
      delete doc.body.dataset.anMobileView;
      this.applyPaneWidths();
    }
    if (prev !== next) {
      this.foldersPane?.render();
      this.notesPane?.render();
    }
  }

  applySettingsClasses(): void {
    if (!this.mounted) return;
    const doc = this.doc;
    const s = this.callbacks.getSettings();
    doc.body.classList.toggle("an-sidebar-collapsed", s.sidebarCollapsed);
    doc.body.classList.toggle("an-hide-all-properties", !s.showProperties);
    doc.body.classList.toggle("an-show-ribbon", s.showRibbonInAppleNotesMode);
  }

  applyPaneWidths(): void {
    if (!this.foldersPane || !this.notesPane) return;
    if (this.compactMode) {
      this.foldersPane.el.setCssStyles({ width: "" });
      this.notesPane.el.setCssStyles({ width: "" });
      return;
    }
    const s = this.callbacks.getSettings();
    this.foldersPane.el.setCssStyles({ width: `${s.foldersPaneWidth}px` });
    this.notesPane.el.setCssStyles({ width: `${s.notesPaneWidth}px` });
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
    const nextPath = file?.path ?? null;
    if (nextPath !== this.lastActiveFilePath) {
      this.lastActiveFilePath = nextPath;
      this.basePopover?.close();
    }
    this.notesPane?.setActiveFile(nextPath);
    this.basePopover?.scheduleScan();
    if (
      this.awaitingPhoneEditor &&
      !this.suppressAutoEditorJump &&
      file &&
      isSupportedNoteFile(file)
    ) {
      this.setCompactView("editor");
    }
    this.editorChrome?.updateDateHeaderForActiveView();
    if (this.currentSearchQuery.trim()) {
      this.applySearchHighlightsToAllViews(null);
    }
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
      if (this.doc.body.hasClass("an-obsidian-drawer-open")) {
        if (ws.leftSplit?.collapsed) {
          this.doc.body.removeClass("an-obsidian-drawer-open");
        }
        this.collapseObsidianDrawers(false);
      } else {
        // Prevent rogue left-edge hold or swipe gestures from leaving Obsidian's drawers open
        this.collapseObsidianDrawers(true);
      }
    }
    this.editorChrome?.updateDateHeaderForActiveView();
    this.basePopover?.scheduleScan();
    window.setTimeout(() => {
      this.editorChrome?.updateDateHeaderForActiveView();
      this.basePopover?.scheduleScan();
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

  focusSearch(initialQuery?: string | null): void {
    if (!this.mounted) return;
    const trimmed = initialQuery?.trim();
    if (trimmed) {
      this.handleSearchChange(trimmed);
    }
    if (this.compactMode) {
      this.setCompactView("notes");
      window.setTimeout(() => this.notesPane?.focusMobileSearch(), 40);
    } else {
      this.notesPane?.openDesktopSearch();
    }
  }

  private installGlobalSearchHook(): (() => void) | null {
    interface ObsidianCommands {
      executeCommand: (
        command: { id?: string } | null | undefined,
        evt?: Event
      ) => boolean;
    }
    const commands = (this.app as App & { commands?: Partial<ObsidianCommands> })
      .commands;
    if (!commands || typeof commands.executeCommand !== "function") {
      return null;
    }

    const tryIntercept = (commandId?: string): boolean => {
      if (this.mounted && commandId === "global-search:open") {
        this.focusSearch(this.getSelectedSearchQuery());
        return true;
      }
      return false;
    };
    return around(commands as ObsidianCommands, {
      executeCommand(next: ObsidianCommands["executeCommand"]) {
        return function (
          this: unknown,
          command: { id?: string } | null | undefined,
          evt?: Event
        ): boolean {
          if (tryIntercept(command?.id)) {
            return true;
          }
          return Boolean(next.call(this, command, evt));
        };
      },
    });
  }

  private getSelectedSearchQuery(): string | null {
    const activeEl = this.doc.activeElement;
    if (isHtmlElement(activeEl) && this.shellLeftEl?.contains(activeEl)) {
      return null;
    }

    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view && view.getMode() === "source") {
      const editorSelection = view.editor
        .getSelection()
        .replace(/\s+/g, " ")
        .trim();
      if (editorSelection) return editorSelection;
    }

    const domSelection = window.getSelection();
    if (domSelection && !domSelection.isCollapsed) {
      const anchor = domSelection.anchorNode;
      const anchorEl = isHtmlElement(anchor)
        ? anchor
        : anchor?.parentElement ?? null;
      if (
        anchorEl &&
        anchorEl.closest(".workspace-split.mod-root") &&
        !anchorEl.closest(".an-editor-toolbar, .document-search-container")
      ) {
        const text = domSelection.toString().replace(/\s+/g, " ").trim();
        if (text) return text;
      }
    }

    return null;
  }

  private handleSearchChange(query: string): void {
    this.currentSearchQuery = query;
    this.activeMatchIndexByPath.clear();
    this.notesPane?.setSearchQuery(query);
    const activePath = this.app.workspace.getActiveFile()?.path ?? null;
    this.applySearchHighlightsToAllViews(query.trim() ? activePath : null, 0);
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
    this.currentSearchQuery = "";
    this.activeMatchIndexByPath.clear();
    this.notesPane?.clearAndCloseSearch();
    this.applySearchHighlightsToAllViews(null);
  }

  private applySearchHighlightsToAllViews(
    scrollFilePath: string | null = null,
    matchIndex = 0
  ): void {
    const terms = parseSearchTerms(this.currentSearchQuery);
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      const view = leaf.view;
      const file = view.file;
      if (terms.length === 0 || !file) {
        applyEditorSearchHighlight(view, [], null);
        return;
      }
      const shouldScroll =
        scrollFilePath !== null && file.path === scrollFilePath;
      let target: MatchRange | null = null;
      if (shouldScroll || this.activeMatchIndexByPath.has(file.path)) {
        const docText = view.editor.getValue();
        const matches = findDocumentMatchOffsets(docText, terms);
        if (matches.length > 0) {
          const idx = shouldScroll
            ? matchIndex
            : this.activeMatchIndexByPath.get(file.path) ?? 0;
          target = matches[idx % matches.length];
        }
      }
      applyEditorSearchHighlight(
        view,
        terms,
        shouldScroll ? target : null,
        target ? target.from : null
      );
      if (shouldScroll && target) {
        const scrollTarget = target;
        window.requestAnimationFrame(() => {
          if (view.file?.path === scrollFilePath) {
            scrollEditorToMatch(view, scrollTarget);
          }
        });
        window.setTimeout(() => {
          if (view.file?.path === scrollFilePath) {
            scrollEditorToMatch(view, scrollTarget);
          }
        }, 70);
      }
    });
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
          const range = titleEl.ownerDocument.createRange();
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
    const terms = parseSearchTerms(this.currentSearchQuery);
    const wasSameFile = this.app.workspace.getActiveFile()?.path === file.path;

    let matchIndex = 0;
    let eState: Record<string, unknown> | undefined;

    if (terms.length > 0 && file.extension === "md") {
      if (wasSameFile && this.activeMatchIndexByPath.has(file.path)) {
        matchIndex = (this.activeMatchIndexByPath.get(file.path) ?? 0) + 1;
      }
      this.activeMatchIndexByPath.set(file.path, matchIndex);

      const rawContent = this.index.getNote(file.path)?.rawContent ?? "";
      const matches = findDocumentMatchOffsets(rawContent, terms);
      if (matches.length > 0) {
        const chosen = matches[matchIndex % matches.length];
        if (
          leaf.view instanceof MarkdownView &&
          leaf.view.getMode() === "preview"
        ) {
          const line =
            rawContent.slice(0, chosen.from).split(/\r?\n/).length - 1;
          eState = {
            line,
            match: {
              content: rawContent,
              matches: matches.map((m) => [m.from, m.to]),
            },
          };
        }
      }
    }

    await leaf.openFile(
      file,
      eState ? { active: true, eState } : { active: true }
    );
    this.app.workspace.setActiveLeaf(leaf, { focus: focusEditor });
    this.notesPane?.setActiveFile(file.path);
    if (this.compactMode) {
      this.setCompactView("editor");
    }
    this.editorChrome?.updateDateHeaderForActiveView();

    if (terms.length > 0 && file.extension === "md") {
      this.applySearchHighlightsToAllViews(file.path, matchIndex);
    }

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

  async togglePin(file: TFile, scope: PinScope, showNotice = false): Promise<void> {
    try {
      const pinned = await this.index.togglePin(file, scope);
      if (showNotice) {
        const destination = scope === "folder" ? "in folder only" : "everywhere";
        new Notice(pinned ? `Pinned ${destination}` : "Unpinned");
      }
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
    const splitter = createDiv({ cls: `an-splitter an-splitter-${target}` });

    splitter.addEventListener("mousedown", (e) => {
      if (this.compactMode) return;
      e.preventDefault();
      const doc = this.doc;
      const startX = e.clientX;
      const settings = this.callbacks.getSettings();
      const startWidth =
        target === "folders"
          ? settings.foldersPaneWidth
          : settings.notesPaneWidth;
      const minW = target === "folders" ? 160 : 210;
      const maxW = target === "folders" ? 380 : 480;

      splitter.addClass("is-dragging");
      doc.body.addClass("an-is-resizing");

      const onMove = (ev: MouseEvent) => {
        const next = Math.max(
          minW,
          Math.min(maxW, startWidth + (ev.clientX - startX))
        );
        if (target === "folders" && this.foldersPane) {
          this.foldersPane.el.setCssStyles({ width: `${next}px` });
        } else if (target === "notes" && this.notesPane) {
          this.notesPane.el.setCssStyles({ width: `${next}px` });
        }
      };

      const onUp = (ev: MouseEvent) => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        splitter.removeClass("is-dragging");
        doc.body.removeClass("an-is-resizing");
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
