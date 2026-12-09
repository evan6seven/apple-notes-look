import { App, Menu, Platform, TFile } from "obsidian";
import { NoteIndex } from "../index/NoteIndex";
import {
  AppleNotesSettings,
  FOLDER_ALL_ID,
  NoteMeta,
  SortField,
} from "../types";
import { formatShortNoteDate, getDateGroupLabel } from "../utils/dates";
import { ICONS, setSvgIcon } from "../utils/icons";

export interface NotesListCallbacks {
  onSelectNote: (file: TFile, focusEditor?: boolean) => void;
  onTogglePin: (file: TFile) => void;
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
  onExitAppleNotesMode: () => void;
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
  private mobileSearchInputEl: HTMLInputElement;
  private mobileSearchClearBtn: HTMLButtonElement;

  private activeFilePath: string | null = null;
  private searchQuery = "";
  private renderedOrder: NoteMeta[] = [];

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

    this.el = document.createElement("div");
    this.el.className = "an-notes-pane";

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

    const moreBtn = this.headerEl.createEl("button", {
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
    if (!found && path) {
      this.render();
    }
  }

  setSearchQuery(query: string): void {
    this.searchQuery = query;
    if (this.mobileSearchInputEl.value !== query) {
      this.mobileSearchInputEl.value = query;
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

    const folderName = this.index.getFolderDisplayName(settings.selectedFolderId);
    const notes = this.index.getNotesForFolder(
      settings.selectedFolderId,
      this.searchQuery
    );

    this.titleEl.setText(folderName);
    this.countEl.setText(
      notes.length === 1 ? "1 note" : `${notes.length} notes`
    );

    this.scrollEl.empty();
    this.renderedOrder = [];

    if (this.searchQuery.trim()) {
      const banner = this.scrollEl.createDiv({ cls: "an-search-status" });
      banner.createSpan({
        text: `Filtering by “${this.searchQuery.trim()}”`,
      });
      const clearBtn = banner.createEl("button", {
        cls: "an-search-status-clear",
        text: "Clear",
      });
      clearBtn.addEventListener("click", () => this.callbacks.onClearSearch());
    }

    if (notes.length === 0) {
      const empty = this.scrollEl.createDiv({ cls: "an-notes-empty" });
      empty.createDiv({
        cls: "an-notes-empty-title",
        text: this.searchQuery.trim() ? "No Matching Notes" : "No Notes",
      });
      return;
    }

    const showFolderBadge =
      settings.selectedFolderId === FOLDER_ALL_ID ||
      settings.includeSubfolderNotes ||
      Boolean(this.searchQuery.trim());

    const pinned = notes.filter((n) => n.pinned);
    const regular = notes.filter((n) => !n.pinned);

    // Pinned section
    if (pinned.length > 0) {
      const sectionHeader = this.scrollEl.createDiv({
        cls: "an-list-section-header is-collapsible",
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
        });
        header.createSpan({ cls: "an-list-section-title", text: "Notes" });
      }
      const groupEl = this.scrollEl.createDiv({ cls: "an-list-group" });
      for (const note of regular) {
        this.renderedOrder.push(note);
        this.renderNoteCard(groupEl, note, showFolderBadge);
      }
    }

    this.scrollEl.scrollTop = scrollTop;
  }

  private renderNoteCard(
    container: HTMLElement,
    note: NoteMeta,
    showFolderBadge: boolean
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

    const mainCol = card.createDiv({ cls: "an-note-card-main" });

    const titleRow = mainCol.createDiv({ cls: "an-note-title-row" });
    if (note.fileType === "base") {
      const baseIcon = titleRow.createSpan({
        cls: "an-base-icon",
        attr: { title: "Obsidian Base" },
      });
      setSvgIcon(baseIcon, ICONS.table);
    }
    titleRow.createDiv({
      cls: "an-note-title",
      text: note.title,
    });

    const metaRow = mainCol.createDiv({ cls: "an-note-meta" });
    metaRow.createSpan({
      cls: "an-note-date",
      text: formatShortNoteDate(ts),
    });
    metaRow.createSpan({
      cls: "an-note-snippet",
      text: note.snippet || "No additional text",
    });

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
      const thumbWrap = card.createDiv({ cls: "an-note-thumb" });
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

    card.addEventListener("click", () => {
      this.callbacks.onSelectNote(note.file, false);
    });

    card.addEventListener("dblclick", () => {
      this.callbacks.onSelectNote(note.file, true);
    });

    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.openNoteContextMenu(e, note);
    });

    card.addEventListener("dragstart", (e) => {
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

    menu.addItem((item) =>
      item
        .setTitle(note.pinned ? "Unpin Note" : "Pin Note")
        .setIcon("pin")
        .onClick(() => this.callbacks.onTogglePin(note.file))
    );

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

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle(
          settings.sidebarCollapsed ? "Show Folders" : "Hide Folders"
        )
        .setIcon("panel-left")
        .onClick(() => this.callbacks.onToggleSidebar())
    );

    menu.addItem((item) =>
      item
        .setTitle("Switch to Standard Obsidian")
        .setIcon("layout-dashboard")
        .onClick(() => this.callbacks.onExitAppleNotesMode())
    );

    menu.showAtMouseEvent(e);
  }
}
