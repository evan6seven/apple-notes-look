import { App, Menu, Platform, TFile, TFolder } from "obsidian";
import { addPinActions, TogglePin } from "./pinMenu";
import { NoteIndex } from "../index/NoteIndex";
import {
  AppleNotesSettings,
  FOLDER_ALL_ID,
  FOLDER_ROOT_ID,
  NoteMeta,
  SortField,
} from "../types";
import { formatShortNoteDate, getDateGroupLabel } from "../utils/dates";
import {
  attachMobileFolderTouchDrag,
  FolderDropHandler,
  attachFolderMouseDrag,
  getFolderRowDrop,
  canNestFolder,
} from "../utils/folderDrag";
import { ICONS, setSvgIcon } from "../utils/icons";
import { isHtmlElement } from "../utils/dom";
import {
  buildMatchSnippet,
  parseSearchTerms,
  renderHighlightedRanges,
  renderHighlightedText,
  scoreSearchMatch,
} from "../utils/search";

export interface NotesListCallbacks {
  onSelectNote: (file: TFile, focusEditor?: boolean) => void;
  onSelectSubfolder: (folderId: string) => void;
  onDropFolder: FolderDropHandler;
  onMoveFolderPrompt: (folder: TFolder) => void;
  onTogglePin: TogglePin;
  onDeleteNote: (file: TFile) => void;
  onDuplicateNote: (file: TFile) => void;
  onMoveNotePrompt: (file: TFile) => void;
  onCreateNote: () => void;
  onToggleSidebar: () => void;
  onBackToFolders: () => void;
  onTogglePinnedCollapsed: () => void;
  onSearchChange: (query: string) => void;
  onClearSearch: () => void;
  onUpdateSettings: (partial: Partial<AppleNotesSettings>) => void;
  onOpenObsidianDrawer: () => void;
  onExitAppleNotesMode: () => void;
  isCompactMode: () => boolean;
}

export class NotesListPane {
  readonly el: HTMLElement;
  private app: App;
  private index: NoteIndex;
  private getSettings: () => AppleNotesSettings;
  private callbacks: NotesListCallbacks;

  private headerEl: HTMLElement;
  private collapsedSidebarBtn: HTMLButtonElement;
  private titleEl: HTMLElement;
  private countEl: HTMLElement;
  private scrollEl: HTMLElement;
  private searchWrapEl: HTMLElement;
  private desktopSearchInputEl: HTMLInputElement;
  private desktopSearchExpanded = false;
  private mobileSearchInputEl: HTMLInputElement;
  private mobileSearchClearBtn: HTMLButtonElement;

  private activeFilePath: string | null = null;
  private searchQuery = "";
  private renderedOrder: NoteMeta[] = [];
  private closeOpenSwipe: (() => void) | null = null;
  private lastRenderContextKey: string | null = null;
  private reorderAnimEndTime = 0;

  constructor(
    app: App,
    index: NoteIndex,
    getSettings: () => AppleNotesSettings,
    callbacks: NotesListCallbacks
  ) {
    this.app = app;
    this.index = index;
    this.getSettings = getSettings;
    this.callbacks = callbacks;

    this.el = createDiv({ cls: "an-notes-pane" });

    // Header
    this.headerEl = this.el.createDiv({ cls: "an-notes-header" });

    // Mobile back-to-folders circular glass button
    const mobileBackBtn = this.headerEl.createEl("button", {
      cls: "an-glass-circle an-icon-back an-mobile-back-btn",
      attr: { "aria-label": "Folders", title: "Folders" },
    });
    setSvgIcon(mobileBackBtn, ICONS.chevronLeft);
    mobileBackBtn.addEventListener("click", () =>
      this.callbacks.onBackToFolders()
    );

    this.collapsedSidebarBtn = this.headerEl.createEl("button", {
      cls: "an-glass-circle an-collapsed-sidebar-btn an-icon-sidebar",
      attr: { "aria-label": "Show Folders", title: "Show Folders" },
    });
    setSvgIcon(this.collapsedSidebarBtn, ICONS.sidebar);
    this.collapsedSidebarBtn.addEventListener("click", () =>
      this.callbacks.onToggleSidebar()
    );

    const titleGroup = this.headerEl.createDiv({ cls: "an-notes-header-title" });
    this.titleEl = titleGroup.createDiv({ cls: "an-notes-folder-title" });
    this.countEl = titleGroup.createDiv({ cls: "an-notes-folder-count" });

    const actionsEl = this.headerEl.createDiv({
      cls: "an-notes-header-actions",
    });

    this.searchWrapEl = actionsEl.createDiv({
      cls: "an-search-pill-wrap an-desktop-only-wrap",
    });

    const searchBtn = this.searchWrapEl.createEl("button", {
      cls: "an-glass-circle an-search-trigger an-icon-search",
      attr: { "aria-label": "Search Notes", title: "Search Notes" },
    });
    setSvgIcon(searchBtn, ICONS.search);
    searchBtn.addEventListener("click", () => this.openDesktopSearch());

    const searchField = this.searchWrapEl.createDiv({
      cls: "an-search-input-pill",
    });
    const desktopSearchIcon = searchField.createSpan({
      cls: "an-search-inline-icon",
    });
    setSvgIcon(desktopSearchIcon, ICONS.search);

    this.desktopSearchInputEl = searchField.createEl("input", {
      type: "text",
      cls: "an-search-input",
      attr: { placeholder: "Search" },
    });
    this.desktopSearchInputEl.addEventListener("input", () => {
      this.callbacks.onSearchChange(this.desktopSearchInputEl.value);
    });
    this.desktopSearchInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.callbacks.onClearSearch();
      }
    });

    const closeSearchBtn = searchField.createEl("button", {
      cls: "an-search-close-btn",
      attr: { "aria-label": "Clear Search", title: "Clear Search" },
    });
    setSvgIcon(closeSearchBtn, ICONS.close);
    closeSearchBtn.addEventListener("click", () =>
      this.callbacks.onClearSearch()
    );

    const moreBtn = actionsEl.createEl("button", {
      cls: "an-glass-circle an-notes-more-btn an-icon-more",
      attr: { "aria-label": "View Options", title: "View Options" },
    });
    setSvgIcon(moreBtn, ICONS.more);
    moreBtn.addEventListener("click", (e) => this.openSortMenu(e));

    // Scrollable list
    this.scrollEl = this.el.createDiv({
      cls: "an-notes-scroll",
      attr: { tabindex: "0" },
    });

    this.scrollEl.addEventListener("keydown", (e) => this.handleKeydown(e));
    this.scrollEl.addEventListener(
      "scroll",
      () => {
        if (this.closeOpenSwipe) {
          this.closeOpenSwipe();
        }
      },
      { passive: true }
    );

    // Mobile floating bottom bar: Liquid Glass Search pill + New Note button
    const bottomBar = this.el.createDiv({
      cls: "an-mobile-bottom-bar an-mobile-notes-bottom",
    });

    const searchPill = bottomBar.createDiv({ cls: "an-mobile-search-pill" });
    const searchIcon = searchPill.createSpan({ cls: "an-search-inline-icon" });
    setSvgIcon(searchIcon, ICONS.search);

    this.mobileSearchInputEl = searchPill.createEl("input", {
      type: "text",
      cls: "an-search-input",
      attr: { placeholder: "Search" },
    });
    this.mobileSearchInputEl.addEventListener("input", () => {
      const val = this.mobileSearchInputEl.value;
      this.mobileSearchClearBtn.classList.toggle("is-visible", val.length > 0);
      this.callbacks.onSearchChange(val);
    });
    this.mobileSearchInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.callbacks.onClearSearch();
      }
    });

    this.mobileSearchClearBtn = searchPill.createEl("button", {
      cls: "an-search-close-btn an-mobile-search-clear",
      attr: { "aria-label": "Clear Search", title: "Clear Search" },
    });
    setSvgIcon(this.mobileSearchClearBtn, ICONS.close);
    this.mobileSearchClearBtn.addEventListener("click", () => {
      this.callbacks.onClearSearch();
      this.mobileSearchInputEl.blur();
    });

    const composeBtn = bottomBar.createEl("button", {
      cls: "an-glass-circle an-icon-compose",
      attr: { "aria-label": "New Note", title: "New Note" },
    });
    setSvgIcon(composeBtn, ICONS.compose);
    composeBtn.addEventListener("click", () => this.callbacks.onCreateNote());
  }

  focusMobileSearch(): void {
    this.mobileSearchInputEl.focus();
    this.mobileSearchInputEl.select();
  }

  openDesktopSearch(): void {
    this.desktopSearchExpanded = true;
    this.headerEl.addClass("is-search-open");
    this.searchWrapEl.addClass("is-expanded");
    window.setTimeout(() => {
      this.desktopSearchInputEl.focus();
      this.desktopSearchInputEl.select();
    }, 10);
  }

  clearAndCloseSearch(): void {
    this.desktopSearchExpanded = false;
    this.headerEl.removeClass("is-search-open");
    this.searchWrapEl.removeClass("is-expanded");
    this.desktopSearchInputEl.value = "";
    this.setSearchQuery("");
  }

  animateSubfolderTransition(direction: "push" | "pop"): void {
    if (typeof this.scrollEl.animate !== "function") return;
    const fromX = direction === "push" ? "26%" : "-26%";
    this.scrollEl.animate(
      [
        { transform: `translate3d(${fromX}, 0, 0)`, opacity: 0.35 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      {
        duration: 280,
        easing: "cubic-bezier(0.32, 0.72, 0, 1)",
      }
    );
  }

  setActiveFile(path: string | null): void {
    if (this.activeFilePath === path) return;
    this.activeFilePath = path;
    // Fast DOM highlight update without full re-render if card exists
    const cards = this.scrollEl.querySelectorAll<HTMLElement>(".an-note-card");
    let found = false;
    cards.forEach((card) => {
      const match = card.dataset.notePath === path;
      card.classList.toggle("is-selected", match);
      if (match) {
        found = true;
        card.scrollIntoView({ block: "nearest" });
      }
    });
    this.syncBeforeSelectedCards();
    if (!found && path) {
      this.render();
    }
  }

  private syncBeforeSelectedCards(): void {
    const cards = this.scrollEl.querySelectorAll<HTMLElement>(".an-note-card");
    cards.forEach((card) => {
      const next = card.nextElementSibling;
      card.classList.toggle(
        "an-before-selected",
        Boolean(
          next &&
            next.classList.contains("an-note-card") &&
            next.classList.contains("is-selected")
        )
      );
    });
  }

  setSearchQuery(query: string): void {
    this.searchQuery = query;
    if (this.mobileSearchInputEl.value !== query) {
      this.mobileSearchInputEl.value = query;
    }
    if (this.desktopSearchInputEl.value !== query) {
      this.desktopSearchInputEl.value = query;
    }
    if (
      !query &&
      this.desktopSearchExpanded &&
      this.el.ownerDocument.activeElement !== this.desktopSearchInputEl
    ) {
      this.desktopSearchExpanded = false;
      this.headerEl.removeClass("is-search-open");
      this.searchWrapEl.removeClass("is-expanded");
    }
    this.mobileSearchClearBtn.classList.toggle("is-visible", query.length > 0);
    this.render();
  }

  getRenderedOrder(): NoteMeta[] {
    return this.renderedOrder;
  }

  render(): void {
    const settings = this.getSettings();
    const scrollTop = this.scrollEl.scrollTop;
    const isCompact = this.callbacks.isCompactMode();

    const folderName = this.index.getFolderDisplayName(settings.selectedFolderId);
    const hasSearch = Boolean(this.searchQuery.trim());
    const contextKey = [
      settings.selectedFolderId,
      this.searchQuery.trim(),
      settings.sortBy,
      settings.sortOrder,
      settings.groupByDate ? "1" : "0",
      settings.includeSubfolderNotes ? "1" : "0",
      settings.pinnedCollapsed ? "1" : "0",
      isCompact ? "1" : "0",
    ].join("\0");

    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isVisible =
      !isCompact || this.el.ownerDocument.body.dataset.anMobileView === "notes";
    const containerRectBefore = this.scrollEl.getBoundingClientRect();
    const canAnimate =
      !reducedMotion &&
      isVisible &&
      this.lastRenderContextKey === contextKey &&
      this.renderedOrder.length > 0 &&
      containerRectBefore.height > 0 &&
      typeof Element.prototype.animate === "function";

    const prevCardRects = new Map<
      string,
      { top: number; height: number; visible: boolean }
    >();
    const prevSectionTops = new Map<string, number>();
    const prevIndexByPath = new Map<string, number>();

    if (canAnimate) {
      this.renderedOrder.forEach((n, idx) => prevIndexByPath.set(n.path, idx));
      this.scrollEl
        .querySelectorAll<HTMLElement>(".an-note-card[data-note-path]")
        .forEach((card) => {
          const path = card.dataset.notePath;
          if (!path) return;
          const rect = card.getBoundingClientRect();
          const visible =
            rect.bottom > containerRectBefore.top &&
            rect.top < containerRectBefore.bottom;
          prevCardRects.set(path, {
            top: rect.top,
            height: rect.height,
            visible,
          });
        });
      this.scrollEl
        .querySelectorAll<HTMLElement>(
          ".an-list-section-header[data-section-key]"
        )
        .forEach((header) => {
          const key = header.dataset.sectionKey;
          if (!key) return;
          prevSectionTops.set(key, header.getBoundingClientRect().top);
        });
    }

    this.lastRenderContextKey = contextKey;

    const notes = this.index.getNotesForFolder(
      hasSearch ? FOLDER_ALL_ID : settings.selectedFolderId,
      this.searchQuery
    );

    this.titleEl.setText(hasSearch ? "Search" : folderName);
    this.countEl.setText(
      hasSearch
        ? `Found ${notes.length === 1 ? "1 note" : `${notes.length} notes`}`
        : notes.length === 1
          ? "1 note"
          : `${notes.length} notes`
    );

    this.scrollEl.empty();
    this.renderedOrder = [];
    this.closeOpenSwipe = null;

    // Mobile-only large folder title + count header (hidden on desktop)
    const mobileLargeHeader = this.scrollEl.createDiv({
      cls: "an-mobile-notes-large-header",
    });
    mobileLargeHeader.createDiv({
      cls: "an-mobile-notes-large-title",
      text: hasSearch ? "Search" : folderName,
    });
    mobileLargeHeader.createDiv({
      cls: "an-mobile-notes-large-count",
      text: hasSearch
        ? `Found ${notes.length === 1 ? "1 Note" : `${notes.length} Notes`}`
        : notes.length === 1
          ? "1 Note"
          : `${notes.length} Notes`,
    });

    if (hasSearch) {
      this.scrollEl.createDiv({
        cls: "an-search-status",
        text: `Found ${notes.length === 1 ? "1 note" : `${notes.length} notes`}`,
      });
    }

    const subfolders =
      isCompact && !this.searchQuery.trim()
        ? this.index.getDirectSubfolders(settings.selectedFolderId)
        : [];

    if (subfolders.length > 0) {
      const subSection = this.scrollEl.createDiv({
        cls: "an-mobile-subfolders-section",
      });
      const subHeader = subSection.createDiv({
        cls: "an-list-section-header",
      });
      subHeader.createSpan({
        cls: "an-list-section-title",
        text: "Folders",
      });

      const subGroup = subSection.createDiv({
        cls: "an-folders-list-group an-mobile-subfolders-card",
      });

      for (const sub of subfolders) {
        const row = subGroup.createDiv({
          cls: "an-folder-row an-mobile-subfolder-row",
          attr: { "data-folder-id": sub.id },
        });

        const iconEl = row.createSpan({ cls: "an-folder-icon" });
        setSvgIcon(iconEl, ICONS.folder);

        row.createSpan({ cls: "an-folder-name", text: sub.name });
        row.createSpan({ cls: "an-folder-count", text: String(sub.count) });

        const navChevronEl = row.createSpan({ cls: "an-folder-nav-chevron" });
        setSvgIcon(navChevronEl, ICONS.chevronRight);

        row.addEventListener("click", () => {
          this.callbacks.onSelectSubfolder(sub.id);
        });

        // Mobile touch long-press + drag on subfolder rows:
        // drop onto a sibling subfolder to nest deeper, or onto the '<' Back button to move up one level.
        const parentDestinationId =
          this.index.getParentFolderId(settings.selectedFolderId) ??
          FOLDER_ROOT_ID;

        attachFolderMouseDrag(row, this.scrollEl, sub.name, this.callbacks.onDropFolder);
        attachMobileFolderTouchDrag({
          row,
          sourcePath: sub.id,
          folderName: sub.name,
          scrollContainer: this.scrollEl,
          isCompactMode: () => this.callbacks.isCompactMode(),
          resolveDropTarget: (clientX, clientY) => {
            const els = this.el.ownerDocument.elementsFromPoint(clientX, clientY);
            for (const el of els) {
              if (!isHtmlElement(el)) continue;
              const targetRow = el.closest<HTMLElement>(
                ".an-notes-pane .an-mobile-subfolder-row[data-folder-id]"
              );
              if (targetRow && targetRow !== row) {
                return getFolderRowDrop(sub.id, targetRow, clientY);
              }
              const backHit = el.closest<HTMLElement>(
                ".an-notes-pane .an-mobile-back-btn"
              );
              if (backHit && canNestFolder(sub.id, parentDestinationId)) {
                return {
                  targetEl: backHit,
                  targetFolderId: parentDestinationId,
                  placement: "inside",
                };
              }
            }
            return null;
          },
          onDrop: this.callbacks.onDropFolder,
        });
      }
    }

    if (notes.length === 0) {
      if (subfolders.length === 0) {
        const empty = this.scrollEl.createDiv({ cls: "an-notes-empty" });
        empty.createDiv({
          cls: "an-notes-empty-title",
          text: this.searchQuery.trim() ? "No Matching Notes" : "No Notes",
        });
      }
      this.syncBeforeSelectedCards();
    this.scrollEl.scrollTop = scrollTop;
      return;
    }

    const showFolderBadge =
      settings.selectedFolderId === FOLDER_ALL_ID ||
      settings.includeSubfolderNotes ||
      hasSearch;

    if (hasSearch) {
      const searchTerms = parseSearchTerms(this.searchQuery);
      let topHits: NoteMeta[];
      let restNotes: NoteMeta[];

      if (notes.length > 2) {
        const ranked = [...notes].sort((a, b) => {
          const diff =
            scoreSearchMatch(b, searchTerms, this.searchQuery) -
            scoreSearchMatch(a, searchTerms, this.searchQuery);
          return diff !== 0 ? diff : b.mtime - a.mtime;
        });
        topHits = ranked.slice(0, 2);
        const topHitPaths = new Set(topHits.map((n) => n.path));
        restNotes = notes.filter((n) => !topHitPaths.has(n.path));
      } else {
        topHits = notes;
        restNotes = [];
      }

      if (topHits.length > 0) {
        const topHeader = this.scrollEl.createDiv({
          cls: "an-list-section-header",
          attr: { "data-section-key": "Top Hits" },
        });
        topHeader.createSpan({
          cls: "an-list-section-title",
          text: "Top Hits",
        });
        const topGroup = this.scrollEl.createDiv({ cls: "an-list-group" });
        for (const note of topHits) {
          this.renderedOrder.push(note);
          this.renderNoteCard(topGroup, note, showFolderBadge, searchTerms);
        }
      }

      if (restNotes.length > 0) {
        const notesHeader = this.scrollEl.createDiv({
          cls: "an-list-section-header",
          attr: { "data-section-key": "Notes" },
        });
        notesHeader.createSpan({
          cls: "an-list-section-title",
          text: "Notes",
        });
        const notesGroup = this.scrollEl.createDiv({ cls: "an-list-group" });
        for (const note of restNotes) {
          this.renderedOrder.push(note);
          this.renderNoteCard(notesGroup, note, showFolderBadge, searchTerms);
        }
      }

      this.syncBeforeSelectedCards();
    this.scrollEl.scrollTop = scrollTop;
      if (canAnimate) {
        this.animateListReorder(prevCardRects, prevSectionTops, prevIndexByPath);
      }
      return;
    }

    const pinned: NoteMeta[] = [];
    const regular: NoteMeta[] = [];
    for (const note of notes) {
      const ownFolder = note.folderPath || FOLDER_ROOT_ID;
      const isPinned = note.pinScope === "global" ||
        (note.pinScope === "folder" && settings.selectedFolderId === ownFolder);
      if (isPinned) pinned.push(note);
      else regular.push(note);
    }

    // Pinned section
    if (pinned.length > 0) {
      const sectionHeader = this.scrollEl.createDiv({
        cls: "an-list-section-header is-collapsible",
        attr: { "data-section-key": "Pinned" },
      });
      sectionHeader.createSpan({
        cls: "an-list-section-title",
        text: "Pinned",
      });
      const chevron = sectionHeader.createSpan({
        cls: `an-list-section-chevron${settings.pinnedCollapsed ? " is-collapsed" : ""}`,
      });
      setSvgIcon(chevron, ICONS.chevronDown);
      sectionHeader.addEventListener("click", () =>
        this.callbacks.onTogglePinnedCollapsed()
      );

      if (!settings.pinnedCollapsed) {
        const groupEl = this.scrollEl.createDiv({ cls: "an-list-group" });
        for (const note of pinned) {
          this.renderedOrder.push(note);
          this.renderNoteCard(groupEl, note, showFolderBadge);
        }
      }
    }

    // Regular notes (grouped by date or flat)
    const shouldGroupByDate =
      settings.groupByDate && settings.sortBy !== "title";

    if (shouldGroupByDate) {
      const now = new Date();
      let currentBucket: string | null = null;
      let groupEl: HTMLElement | null = null;

      for (const note of regular) {
        const ts = settings.sortBy === "ctime" ? note.ctime : note.mtime;
        const bucket = getDateGroupLabel(ts, now);
        if (bucket !== currentBucket) {
          currentBucket = bucket;
          const header = this.scrollEl.createDiv({
            cls: "an-list-section-header",
            attr: { "data-section-key": bucket },
          });
          header.createSpan({ cls: "an-list-section-title", text: bucket });
          groupEl = this.scrollEl.createDiv({ cls: "an-list-group" });
        }
        this.renderedOrder.push(note);
        this.renderNoteCard(groupEl!, note, showFolderBadge);
      }
    } else if (regular.length > 0) {
      if (pinned.length > 0) {
        const header = this.scrollEl.createDiv({
          cls: "an-list-section-header",
          attr: { "data-section-key": "Notes" },
        });
        header.createSpan({ cls: "an-list-section-title", text: "Notes" });
      }
      const groupEl = this.scrollEl.createDiv({ cls: "an-list-group" });
      for (const note of regular) {
        this.renderedOrder.push(note);
        this.renderNoteCard(groupEl, note, showFolderBadge);
      }
    }

    this.syncBeforeSelectedCards();
    this.scrollEl.scrollTop = scrollTop;
    if (canAnimate) {
      this.animateListReorder(prevCardRects, prevSectionTops, prevIndexByPath);
    }
  }

  private animateListReorder(
    prevCardRects: Map<string, { top: number; height: number; visible: boolean }>,
    prevSectionTops: Map<string, number>,
    prevIndexByPath: Map<string, number>
  ): void {
    const newIndexByPath = new Map<string, number>();
    let orderChanged = this.renderedOrder.length !== prevIndexByPath.size;
    this.renderedOrder.forEach((n, idx) => {
      newIndexByPath.set(n.path, idx);
      if (prevIndexByPath.get(n.path) !== idx) {
        orderChanged = true;
      }
    });

    const containerRect = this.scrollEl.getBoundingClientRect();
    if (containerRect.height <= 0) return;

    // If the active note was visible and just moved above the current scroll viewport
    // (e.g. edited an older note so it jumped to the top of Today), keep it in view.
    if (orderChanged && this.activeFilePath) {
      const prevActive = prevCardRects.get(this.activeFilePath);
      const prevIdx = prevIndexByPath.get(this.activeFilePath);
      const nextIdx = newIndexByPath.get(this.activeFilePath);
      if (
        prevActive?.visible &&
        prevIdx !== undefined &&
        nextIdx !== undefined &&
        nextIdx < prevIdx
      ) {
        const activeCard = Array.from(
          this.scrollEl.querySelectorAll<HTMLElement>(
            ".an-note-card[data-note-path]"
          )
        ).find((el) => el.dataset.notePath === this.activeFilePath);
        if (activeCard) {
          const activeRect = activeCard.getBoundingClientRect();
          if (activeRect.top < containerRect.top) {
            if (nextIdx === 0) {
              this.scrollEl.scrollTop = 0;
            } else {
              this.scrollEl.scrollTop = Math.max(
                0,
                this.scrollEl.scrollTop + (activeRect.top - containerRect.top) - 42
              );
            }
          }
        }
      }
    }

    const now = performance.now();
    const inFlight = now < this.reorderAnimEndTime;
    if (!orderChanged && !inFlight) return;

    const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
    const duration = orderChanged
      ? 380
      : Math.max(90, Math.min(380, this.reorderAnimEndTime - now));
    if (orderChanged) {
      this.reorderAnimEndTime = now + duration;
    }

    const maxDelta = containerRect.height + 80;
    const viewTop = containerRect.top - 120;
    const viewBottom = containerRect.bottom + 120;

    // Animate section headers (glide existing headers, gently reveal newly created ones)
    this.scrollEl
      .querySelectorAll<HTMLElement>(".an-list-section-header[data-section-key]")
      .forEach((header) => {
        const key = header.dataset.sectionKey;
        if (!key) return;
        const rect = header.getBoundingClientRect();
        const isNearView = rect.bottom > viewTop && rect.top < viewBottom;
        const prevTop = prevSectionTops.get(key);

        if (prevTop === undefined) {
          if (isNearView && orderChanged) {
            header.animate(
              [
                { opacity: 0, transform: "translate3d(0, -6px, 0)" },
                { opacity: 1, transform: "translate3d(0, 0, 0)" },
              ],
              { duration: Math.min(260, duration), easing: EASE }
            );
          }
          return;
        }

        const rawDy = prevTop - rect.top;
        if (Math.abs(rawDy) < 1) return;
        const wasNearView = prevTop + rect.height > viewTop && prevTop < viewBottom;
        if (!isNearView && !wasNearView) return;

        const dy = Math.max(-maxDelta, Math.min(maxDelta, rawDy));
        header.animate(
          [
            { transform: `translate3d(0, ${dy}px, 0)` },
            { transform: "translate3d(0, 0, 0)" },
          ],
          { duration, easing: EASE }
        );
      });

    // Animate note cards with Apple Notes FLIP gliding
    this.scrollEl
      .querySelectorAll<HTMLElement>(".an-note-card[data-note-path]")
      .forEach((card) => {
        const path = card.dataset.notePath;
        if (!path) return;
        const rect = card.getBoundingClientRect();
        const isNearView = rect.bottom > viewTop && rect.top < viewBottom;
        const prev = prevCardRects.get(path);

        if (!prev) {
          if (isNearView && orderChanged) {
            card.animate(
              [
                {
                  opacity: 0,
                  transform: "translate3d(0, -10px, 0) scale(0.985)",
                },
                {
                  opacity: 1,
                  transform: "translate3d(0, 0, 0) scale(1)",
                },
              ],
              { duration: Math.min(300, duration), easing: EASE }
            );
          }
          return;
        }

        const rawDy = prev.top - rect.top;
        if (Math.abs(rawDy) < 1) return;
        const wasNearView = prev.top + prev.height > viewTop && prev.top < viewBottom;
        if (!isNearView && !wasNearView) return;

        const dy = Math.max(-maxDelta, Math.min(maxDelta, rawDy));
        const prevIdx = prevIndexByPath.get(path);
        const nextIdx = newIndexByPath.get(path);
        const isPromoted =
          dy > 2 &&
          ((prevIdx !== undefined && nextIdx !== undefined && nextIdx < prevIdx) ||
            path === this.activeFilePath);

        const isDark = this.el.ownerDocument.body.hasClass("theme-dark");
        const liftShadow = isDark
          ? "0 6px 18px rgba(0, 0, 0, 0.42)"
          : "0 4px 14px rgba(0, 0, 0, 0.11)";
        const keyframes: Keyframe[] = isPromoted
          ? [
              {
                transform: `translate3d(0, ${dy}px, 0)`,
                boxShadow: liftShadow,
              },
              {
                transform: "translate3d(0, 0, 0)",
                boxShadow: "0 0 0 rgba(0, 0, 0, 0)",
              },
            ]
          : [
              { transform: `translate3d(0, ${dy}px, 0)` },
              { transform: "translate3d(0, 0, 0)" },
            ];

        const anim = card.animate(keyframes, { duration, easing: EASE });

        if (isPromoted) {
          card.addClass("is-reordering-promoted");
          const cleanup = () => card.removeClass("is-reordering-promoted");
          anim.addEventListener("finish", cleanup, { once: true });
          anim.addEventListener("cancel", cleanup, { once: true });
        }
      });
  }

  private renderNoteCard(
    container: HTMLElement,
    note: NoteMeta,
    showFolderBadge: boolean,
    searchTerms: string[] = []
  ): void {
    const settings = this.getSettings();
    const isSelected = this.activeFilePath === note.path;
    const ts = settings.sortBy === "ctime" ? note.ctime : note.mtime;

    const card = container.createDiv({
      cls: `an-note-card${isSelected ? " is-selected" : ""}`,
      attr: {
        "data-note-path": note.path,
        draggable: "true",
      },
    });

    // Mobile-only swipe-left destructive delete action (hidden on desktop)
    const swipeActions = card.createDiv({
      cls: "an-note-swipe-actions",
      attr: { "aria-hidden": "true" },
    });
    const swipeDeleteBtn = swipeActions.createEl("button", {
      cls: "an-note-swipe-delete",
      attr: { "aria-label": "Delete Note", title: "Delete", tabindex: "-1" },
    });
    const trashIconEl = swipeDeleteBtn.createSpan({
      cls: "an-swipe-trash-icon",
    });
    setSvgIcon(trashIconEl, ICONS.trash);

    // Surface wrapper: display:contents on desktop (zero layout impact),
    // sliding card layer on mobile.
    const surfaceEl = card.createDiv({ cls: "an-note-card-surface" });

    const mainCol = surfaceEl.createDiv({ cls: "an-note-card-main" });

    const titleRow = mainCol.createDiv({ cls: "an-note-title-row" });
    if (note.fileType === "base") {
      const baseIcon = titleRow.createSpan({
        cls: "an-base-icon",
        attr: { title: "Obsidian Base" },
      });
      setSvgIcon(baseIcon, ICONS.table);
    }
    const titleEl = titleRow.createDiv({
      cls: "an-note-title",
    });
    if (searchTerms.length > 0) {
      renderHighlightedText(titleEl, note.title, searchTerms);
    } else {
      titleEl.setText(note.title);
    }

    const metaRow = mainCol.createDiv({ cls: "an-note-meta" });
    metaRow.createSpan({
      cls: "an-note-date",
      text: formatShortNoteDate(ts),
    });
    const snippetEl = metaRow.createSpan({
      cls: "an-note-snippet",
    });
    if (searchTerms.length > 0) {
      const matchSnippet = buildMatchSnippet(
        note.rawContent,
        note.snippet || "No additional text",
        searchTerms
      );
      renderHighlightedRanges(
        snippetEl,
        matchSnippet.text,
        matchSnippet.highlights
      );
    } else {
      snippetEl.setText(note.snippet || "No additional text");
    }

    if (showFolderBadge) {
      const folderRow = mainCol.createDiv({ cls: "an-note-folder" });
      const iconSpan = folderRow.createSpan({ cls: "an-note-folder-icon" });
      setSvgIcon(iconSpan, ICONS.folderSmall);
      folderRow.createSpan({
        cls: "an-note-folder-name",
        text: note.folderLabel,
      });
    }

    if (note.thumbnailUrl) {
      const thumbWrap = surfaceEl.createDiv({ cls: "an-note-thumb" });
      const img = thumbWrap.createEl("img", {
        attr: {
          src: note.thumbnailUrl,
          alt: "",
          loading: "lazy",
        },
      });
      img.addEventListener("error", () => {
        thumbWrap.remove();
      });
    }

    // Mobile swipe-left-to-delete interaction (full swipe deletes immediately,
    // partial swipe reveals the red trash button).
    const ACTION_WIDTH = 84;
    let swipeOffset = 0;
    let isSwipeOpen = false;
    let isDeleting = false;
    let suppressNextClick = false;
    let resetTimer: number | null = null;

    const clearResetTimer = () => {
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    const setSurfaceOffset = (px: number, animate: boolean) => {
      swipeOffset = px;
      surfaceEl.setCssStyles({
        transition: animate
          ? "transform 240ms cubic-bezier(0.32, 0.72, 0, 1)"
          : "none",
        transform: px === 0 ? "" : `translate3d(${px}px, 0, 0)`,
      });
    };

    const closeSwipe = (animate = true) => {
      clearResetTimer();
      isSwipeOpen = false;
      card.removeClass("is-swipe-open");
      card.removeClass("is-full-swipe");
      swipeActions.setAttribute("aria-hidden", "true");
      setSurfaceOffset(0, animate);
      if (this.closeOpenSwipe === closeThisCard) {
        this.closeOpenSwipe = null;
      }
      if (animate) {
        resetTimer = window.setTimeout(() => {
          resetTimer = null;
          if (!isSwipeOpen && swipeOffset === 0) {
            card.removeClass("is-swiping");
            surfaceEl.setCssStyles({ transition: "" });
          }
        }, 250);
      } else {
        card.removeClass("is-swiping");
        surfaceEl.setCssStyles({ transition: "" });
      }
    };

    const closeThisCard = () => closeSwipe(true);

    const commitDelete = () => {
      if (isDeleting) return;
      isDeleting = true;
      clearResetTimer();
      if (this.closeOpenSwipe === closeThisCard) {
        this.closeOpenSwipe = null;
      }
      const cardHeight = card.getBoundingClientRect().height;
      card.addClass("is-swiping");
      card.addClass("is-full-swipe");
      card.addClass("is-deleting");
      card.setCssProps({ "--an-card-collapse-height": `${cardHeight}px` });
      setSurfaceOffset(-card.getBoundingClientRect().width, true);

      window.setTimeout(() => {
        card.addClass("is-collapsing");
      }, 150);

      window.setTimeout(() => {
        this.callbacks.onDeleteNote(note.file);
      }, 310);
    };

    swipeDeleteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      commitDelete();
    });

    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let dragStartOffset = 0;
    let swipeLocked: "horizontal" | "vertical" | null = null;
    let cardWidth = 0;
    let wasFullSwipe = false;

    card.addEventListener(
      "touchstart",
      (e) => {
        if (!this.callbacks.isCompactMode() || isDeleting) return;
        if (e.touches.length !== 1) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest(".an-note-swipe-delete")) return;

        if (this.closeOpenSwipe && this.closeOpenSwipe !== closeThisCard) {
          this.closeOpenSwipe();
        }

        const touch = e.touches[0];
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
        touchStartTime = Date.now();
        dragStartOffset = isSwipeOpen ? -ACTION_WIDTH : 0;
        swipeLocked = null;
        wasFullSwipe = false;
        cardWidth = card.getBoundingClientRect().width || window.innerWidth;
        clearResetTimer();
      },
      { passive: true }
    );

    card.addEventListener(
      "touchmove",
      (e) => {
        if (!this.callbacks.isCompactMode() || isDeleting) return;
        if (e.touches.length !== 1 || swipeLocked === "vertical") return;

        const touch = e.touches[0];
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;

        if (swipeLocked === null) {
          // Leave left-edge rightward swipes for back navigation
          if (touchStartX <= 34 && dx > 0 && !isSwipeOpen) {
            swipeLocked = "vertical";
            return;
          }
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
            swipeLocked = "vertical";
            return;
          }
          if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            // Only engage horizontal swipe if dragging left, or closing an open swipe
            if (dx < 0 || isSwipeOpen) {
              swipeLocked = "horizontal";
              card.addClass("is-swiping");
              swipeActions.setAttribute("aria-hidden", "false");
            } else {
              swipeLocked = "vertical";
              return;
            }
          } else {
            return;
          }
        }

        // Prevent scroll jitter & block Obsidian's right-drawer swipe
        e.preventDefault();
        e.stopPropagation();

        const rawOffset = dragStartOffset + dx;
        const clamped = Math.max(-cardWidth, Math.min(0, rawOffset));
        setSurfaceOffset(clamped, false);

        const fullThreshold = Math.max(185, cardWidth * 0.54);
        const nowFull = -clamped >= fullThreshold;
        if (nowFull !== wasFullSwipe) {
          wasFullSwipe = nowFull;
          card.classList.toggle("is-full-swipe", nowFull);
          if (nowFull && typeof navigator.vibrate === "function") {
            try {
              navigator.vibrate(10);
            } catch {
              // ignore unsupported vibrate
            }
          }
        }
      },
      { passive: false }
    );

    const finishSwipe = (e: TouchEvent) => {
      if (swipeLocked !== "horizontal" || isDeleting) {
        swipeLocked = null;
        return;
      }
      e.stopPropagation();
      swipeLocked = null;
      suppressNextClick = true;
      window.setTimeout(() => {
        suppressNextClick = false;
      }, 320);

      const elapsed = Math.max(1, Date.now() - touchStartTime);
      const velocity = (swipeOffset - dragStartOffset) / elapsed; // px/ms (negative = left)
      const fullThreshold = Math.max(185, cardWidth * 0.54);

      if (
        -swipeOffset >= fullThreshold ||
        (velocity < -0.8 && -swipeOffset > 100)
      ) {
        commitDelete();
      } else if (
        -swipeOffset >= 44 ||
        (velocity < -0.35 && -swipeOffset > 22)
      ) {
        isSwipeOpen = true;
        card.addClass("is-swipe-open");
        card.removeClass("is-full-swipe");
        swipeActions.setAttribute("aria-hidden", "false");
        setSurfaceOffset(-ACTION_WIDTH, true);
        this.closeOpenSwipe = closeThisCard;
      } else {
        closeSwipe(true);
      }
    };

    card.addEventListener("touchend", finishSwipe, { passive: true });
    card.addEventListener("touchcancel", finishSwipe, { passive: true });

    surfaceEl.addEventListener("click", () => {
      if (suppressNextClick || isDeleting) return;
      if (isSwipeOpen) {
        closeSwipe(true);
        return;
      }
      if (this.closeOpenSwipe) {
        this.closeOpenSwipe();
        return;
      }
      this.callbacks.onSelectNote(note.file, false);
    });

    surfaceEl.addEventListener("dblclick", () => {
      if (isSwipeOpen || isDeleting) return;
      this.callbacks.onSelectNote(note.file, true);
    });

    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.openNoteContextMenu(e, note);
    });

    card.addEventListener("dragstart", (e) => {
      if (this.callbacks.isCompactMode()) {
        e.preventDefault();
        return;
      }
      e.dataTransfer?.setData("text/x-an-note-path", note.path);
      e.dataTransfer?.setData("text/plain", note.title);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      card.addClass("is-dragging");
    });

    card.addEventListener("dragend", () => {
      card.removeClass("is-dragging");
    });
  }

  private handleKeydown(e: KeyboardEvent): void {
    if (this.renderedOrder.length === 0) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") {
      return;
    }

    const idx = this.renderedOrder.findIndex(
      (n) => n.path === this.activeFilePath
    );

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next =
        idx < 0
          ? 0
          : Math.min(this.renderedOrder.length - 1, idx + 1);
      this.callbacks.onSelectNote(this.renderedOrder[next].file, false);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = idx <= 0 ? 0 : idx - 1;
      this.callbacks.onSelectNote(this.renderedOrder[prev].file, false);
    } else if (e.key === "Enter" && idx >= 0) {
      e.preventDefault();
      this.callbacks.onSelectNote(this.renderedOrder[idx].file, true);
    }
  }

  private openNoteContextMenu(e: MouseEvent, note: NoteMeta): void {
    const menu = new Menu();

    addPinActions(menu, note.file, note.pinScope, this.callbacks.onTogglePin);

    menu.addItem((item) =>
      item
        .setTitle("New Note")
        .setIcon("square-pen")
        .onClick(() => this.callbacks.onCreateNote())
    );

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("Move to Folder…")
        .setIcon("folder-input")
        .onClick(() => this.callbacks.onMoveNotePrompt(note.file))
    );

    menu.addItem((item) =>
      item
        .setTitle("Duplicate Note")
        .setIcon("copy")
        .onClick(() => this.callbacks.onDuplicateNote(note.file))
    );

    if (!Platform.isMobile) {
      menu.addItem((item) =>
        item
          .setTitle("Reveal in Finder")
          .setIcon("folder-open")
          .onClick(() => {
            const appWithReveal = this.app as unknown as {
              showInFolder?: (path: string) => void;
            };
            appWithReveal.showInFolder?.(note.file.path);
          })
      );
    }

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("Delete")
        .setIcon("trash")
        .onClick(() => this.callbacks.onDeleteNote(note.file))
    );

    menu.showAtMouseEvent(e);
  }

  private openSortMenu(e: MouseEvent): void {
    const settings = this.getSettings();
    const menu = new Menu();

    const addSortOption = (field: SortField, label: string) => {
      menu.addItem((item) =>
        item
          .setTitle(`Sort by ${label}`)
          .setChecked(settings.sortBy === field)
          .onClick(() => {
            const defaultOrder = field === "title" ? "asc" : "desc";
            this.callbacks.onUpdateSettings({
              sortBy: field,
              sortOrder: defaultOrder,
            });
          })
      );
    };

    addSortOption("mtime", "Date Edited");
    addSortOption("ctime", "Date Created");
    addSortOption("title", "Title");

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle(
          settings.sortBy === "title" ? "Ascending (A–Z)" : "Newest First"
        )
        .setChecked(
          settings.sortBy === "title"
            ? settings.sortOrder === "asc"
            : settings.sortOrder === "desc"
        )
        .onClick(() =>
          this.callbacks.onUpdateSettings({
            sortOrder: settings.sortBy === "title" ? "asc" : "desc",
          })
        )
    );

    menu.addItem((item) =>
      item
        .setTitle(
          settings.sortBy === "title" ? "Descending (Z–A)" : "Oldest First"
        )
        .setChecked(
          settings.sortBy === "title"
            ? settings.sortOrder === "desc"
            : settings.sortOrder === "asc"
        )
        .onClick(() =>
          this.callbacks.onUpdateSettings({
            sortOrder: settings.sortBy === "title" ? "desc" : "asc",
          })
        )
    );

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("Group by Date")
        .setChecked(settings.groupByDate)
        .onClick(() =>
          this.callbacks.onUpdateSettings({
            groupByDate: !settings.groupByDate,
          })
        )
    );

    menu.addItem((item) =>
      item
        .setTitle("Include Subfolder Notes")
        .setChecked(settings.includeSubfolderNotes)
        .onClick(() =>
          this.callbacks.onUpdateSettings({
            includeSubfolderNotes: !settings.includeSubfolderNotes,
          })
        )
    );

    const selectedAf =
      settings.selectedFolderId !== FOLDER_ALL_ID &&
      settings.selectedFolderId !== FOLDER_ROOT_ID
        ? this.app.vault.getAbstractFileByPath(settings.selectedFolderId)
        : null;
    if (selectedAf instanceof TFolder) {
      menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle(`Move “${selectedAf.name}” to Folder…`)
          .setIcon("folder-input")
          .onClick(() => this.callbacks.onMoveFolderPrompt(selectedAf))
      );
    }

    menu.addSeparator();

    if (this.callbacks.isCompactMode()) {
      menu.addItem((item) =>
        item
          .setTitle("Open Obsidian Sidebar")
          .setIcon("panel-left")
          .onClick(() => this.callbacks.onOpenObsidianDrawer())
      );
    } else {
      menu.addItem((item) =>
        item
          .setTitle(
            settings.sidebarCollapsed ? "Show Folders" : "Hide Folders"
          )
          .setIcon("panel-left")
          .onClick(() => this.callbacks.onToggleSidebar())
      );
    }

    menu.addItem((item) =>
      item
        .setTitle("Switch to Standard Obsidian")
        .setIcon("layout-dashboard")
        .onClick(() => this.callbacks.onExitAppleNotesMode())
    );

    menu.showAtMouseEvent(e);
  }
}
