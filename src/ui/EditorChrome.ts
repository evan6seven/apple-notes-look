import { App, Editor, MarkdownView, Menu, Notice, TFile } from "obsidian";
import { NoteIndex } from "../index/NoteIndex";
import { AppleNotesSettings } from "../types";
import { formatEditorDateHeader } from "../utils/dates";
import { ICONS, setSvgIcon } from "../utils/icons";

export interface EditorChromeCallbacks {
  onCreateNote: () => void;
  onBackToNotes: () => void;
  onTogglePin: (file: TFile) => void;
  onDeleteNote: (file: TFile) => void;
  onDuplicateNote: (file: TFile) => void;
  onMoveNotePrompt: (file: TFile) => void;
  onSearchChange: (query: string) => void;
  onToggleSidebar: () => void;
  onUpdateSettings: (partial: Partial<AppleNotesSettings>) => void;
  onOpenObsidianDrawer: () => void;
  onExitAppleNotesMode: () => void;
}

export class EditorChrome {
  readonly toolbarEl: HTMLElement;
  readonly mobileBottomBarEl: HTMLElement;
  private app: App;
  private index: NoteIndex;
  private getSettings: () => AppleNotesSettings;
  private callbacks: EditorChromeCallbacks;

  private centerPillEl: HTMLElement;
  private mobileEditorPillEl: HTMLElement;
  private searchWrapEl: HTMLElement;
  private searchInputEl: HTMLInputElement;
  private searchExpanded = false;

  constructor(
    app: App,
    index: NoteIndex,
    getSettings: () => AppleNotesSettings,
    callbacks: EditorChromeCallbacks
  ) {
    this.app = app;
    this.index = index;
    this.getSettings = getSettings;
    this.callbacks = callbacks;

    this.toolbarEl = document.createElement("div");
    this.toolbarEl.className = "an-editor-toolbar";

    // Left: Back button (mobile/compact) + Compose button (desktop)
    const leftGroup = this.toolbarEl.createDiv({ cls: "an-toolbar-group" });

    const backBtn = leftGroup.createEl("button", {
      cls: "an-glass-circle an-icon-back an-mobile-back-btn",
      attr: { "aria-label": "Back to Notes", title: "Back to Notes" },
    });
    setSvgIcon(backBtn, ICONS.chevronLeft);
    backBtn.addEventListener("click", () => this.callbacks.onBackToNotes());

    const composeBtn = leftGroup.createEl("button", {
      cls: "an-glass-circle an-icon-compose an-desktop-only-btn",
      attr: { "aria-label": "New Note", title: "New Note" },
    });
    setSvgIcon(composeBtn, ICONS.compose);
    composeBtn.addEventListener("click", () => this.callbacks.onCreateNote());

    // Center: Checklist / Table / Attach glass pill (shown for Markdown notes)
    this.centerPillEl = this.toolbarEl.createDiv({ cls: "an-glass-pill" });

    const checklistBtn = this.centerPillEl.createEl("button", {
      cls: "an-pill-btn an-icon-checklist",
      attr: { "aria-label": "Checklist", title: "Toggle Checklist" },
    });
    setSvgIcon(checklistBtn, ICONS.checklist);
    checklistBtn.addEventListener("click", () => this.toggleChecklist());

    const tableBtn = this.centerPillEl.createEl("button", {
      cls: "an-pill-btn an-icon-table",
      attr: { "aria-label": "Insert Table", title: "Insert Table" },
    });
    setSvgIcon(tableBtn, ICONS.table);
    tableBtn.addEventListener("click", () => this.insertTable());

    const attachBtn = this.centerPillEl.createEl("button", {
      cls: "an-pill-btn an-icon-attach",
      attr: { "aria-label": "Attach File", title: "Attach File" },
    });
    setSvgIcon(attachBtn, ICONS.paperclip);
    attachBtn.addEventListener("click", () => this.triggerFileAttach());

    // Right: More (...) + Search (desktop) | More (...) + Done (mobile)
    const rightGroup = this.toolbarEl.createDiv({
      cls: "an-toolbar-group an-toolbar-right",
    });

    const moreBtn = rightGroup.createEl("button", {
      cls: "an-glass-circle an-icon-more",
      attr: { "aria-label": "Note Actions", title: "Note Actions" },
    });
    setSvgIcon(moreBtn, ICONS.more);
    moreBtn.addEventListener("click", (e) => this.openNoteMenu(e));

    // Mobile-only Done button shown while keyboard is open
    const mobileDoneBtn = rightGroup.createEl("button", {
      cls: "an-glass-circle an-icon-done an-mobile-done-btn",
      attr: { "aria-label": "Done Editing", title: "Done" },
    });
    setSvgIcon(mobileDoneBtn, ICONS.checkmark);
    mobileDoneBtn.addEventListener("click", () => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      document.body.removeClass("an-mobile-keyboard-open");
    });

    this.searchWrapEl = rightGroup.createDiv({
      cls: "an-search-pill-wrap an-desktop-only-wrap",
    });

    const searchBtn = this.searchWrapEl.createEl("button", {
      cls: "an-glass-circle an-search-trigger an-icon-search",
      attr: { "aria-label": "Search Notes", title: "Search Notes" },
    });
    setSvgIcon(searchBtn, ICONS.search);
    searchBtn.addEventListener("click", () => this.openSearch());

    const searchField = this.searchWrapEl.createDiv({
      cls: "an-search-input-pill",
    });
    const inlineIcon = searchField.createSpan({ cls: "an-search-inline-icon" });
    setSvgIcon(inlineIcon, ICONS.search);

    this.searchInputEl = searchField.createEl("input", {
      type: "text",
      cls: "an-search-input",
      attr: { placeholder: "Search" },
    });
    this.searchInputEl.addEventListener("input", () => {
      this.callbacks.onSearchChange(this.searchInputEl.value);
    });
    this.searchInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.clearAndCloseSearch();
      }
    });

    const closeSearchBtn = searchField.createEl("button", {
      cls: "an-search-close-btn",
      attr: { "aria-label": "Clear Search", title: "Clear Search" },
    });
    setSvgIcon(closeSearchBtn, ICONS.close);
    closeSearchBtn.addEventListener("click", () => this.clearAndCloseSearch());

    // Mobile-only floating bottom bar (Checklist / Table / Attach pill + Compose button)
    this.mobileBottomBarEl = document.createElement("div");
    this.mobileBottomBarEl.className =
      "an-mobile-bottom-bar an-mobile-editor-bottom";

    this.mobileEditorPillEl = this.mobileBottomBarEl.createDiv({
      cls: "an-glass-pill an-mobile-editor-pill",
    });

    const mChecklistBtn = this.mobileEditorPillEl.createEl("button", {
      cls: "an-pill-btn an-icon-checklist",
      attr: { "aria-label": "Checklist", title: "Toggle Checklist" },
    });
    setSvgIcon(mChecklistBtn, ICONS.checklist);
    mChecklistBtn.addEventListener("click", () => this.toggleChecklist());

    const mTableBtn = this.mobileEditorPillEl.createEl("button", {
      cls: "an-pill-btn an-icon-table",
      attr: { "aria-label": "Insert Table", title: "Insert Table" },
    });
    setSvgIcon(mTableBtn, ICONS.table);
    mTableBtn.addEventListener("click", () => this.insertTable());

    const mAttachBtn = this.mobileEditorPillEl.createEl("button", {
      cls: "an-pill-btn an-icon-attach",
      attr: { "aria-label": "Attach File", title: "Attach File" },
    });
    setSvgIcon(mAttachBtn, ICONS.paperclip);
    mAttachBtn.addEventListener("click", () => this.triggerFileAttach());

    const mComposeBtn = this.mobileBottomBarEl.createEl("button", {
      cls: "an-glass-circle an-icon-compose",
      attr: { "aria-label": "New Note", title: "New Note" },
    });
    setSvgIcon(mComposeBtn, ICONS.compose);
    mComposeBtn.addEventListener("click", () => this.callbacks.onCreateNote());
  }

  setMarkdownToolbarVisible(visible: boolean): void {
    this.centerPillEl.classList.toggle("is-hidden", !visible);
    this.mobileEditorPillEl.classList.toggle("is-hidden", !visible);
  }

  private async shareActiveNote(): Promise<void> {
    const mdView = this.getActiveMarkdownView();
    const file = this.app.workspace.getActiveFile() ?? mdView?.file ?? null;
    if (!file) return;
    try {
      const content = await this.app.vault.cachedRead(file);
      const nav = navigator as Navigator & {
        share?: (data: { title?: string; text?: string }) => Promise<void>;
      };
      if (typeof nav.share === "function") {
        await nav.share({
          title: file.basename,
          text: content || file.basename,
        });
        return;
      }
      await navigator.clipboard.writeText(content || file.basename);
      new Notice("Copied note to clipboard");
    } catch (err) {
      // Ignore user-cancelled share sheets
      if (err instanceof Error && err.name === "AbortError") return;
      new Notice("Could not share note");
    }
  }

  openSearch(): void {
    this.searchExpanded = true;
    this.searchWrapEl.addClass("is-expanded");
    window.setTimeout(() => {
      this.searchInputEl.focus();
      this.searchInputEl.select();
    }, 10);
  }

  clearAndCloseSearch(): void {
    this.searchInputEl.value = "";
    this.callbacks.onSearchChange("");
    this.searchExpanded = false;
    this.searchWrapEl.removeClass("is-expanded");
  }

  setSearchValue(query: string): void {
    this.searchInputEl.value = query;
    if (
      !query &&
      this.searchExpanded &&
      document.activeElement !== this.searchInputEl
    ) {
      this.searchExpanded = false;
      this.searchWrapEl.removeClass("is-expanded");
    }
  }

  destroy(): void {
    this.removeAllDateHeaders();
    this.toolbarEl.remove();
    this.mobileBottomBarEl.remove();
  }

  updateDateHeaderForActiveView(): void {
    const view = this.getActiveMarkdownView();
    const activeFile = this.app.workspace.getActiveFile();
    const isMarkdown = Boolean(
      view && view.file && (!activeFile || activeFile.extension === "md")
    );
    this.setMarkdownToolbarVisible(isMarkdown);
    if (!view || !view.file) return;
    this.syncDateHeaderInView(view, view.file);
  }

  syncDateHeaderInView(view: MarkdownView, file: TFile): void {
    const settings = this.getSettings();
    const ts =
      settings.dateHeaderType === "ctime" ? file.stat.ctime : file.stat.mtime;
    const formatted = formatEditorDateHeader(ts);
    const tooltip =
      settings.dateHeaderType === "ctime"
        ? "Created date — click to show edited date"
        : "Edited date — click to show created date";

    const containers = view.contentEl.querySelectorAll<HTMLElement>(
      ".cm-sizer, .markdown-preview-sizer"
    );

    containers.forEach((sizer) => {
      let header = sizer.querySelector<HTMLElement>(
        ":scope > .an-editor-date-header"
      );
      if (!header) {
        header = document.createElement("div");
        header.className = "an-editor-date-header";
        header.addEventListener("click", () => {
          const cur = this.getSettings().dateHeaderType;
          this.callbacks.onUpdateSettings({
            dateHeaderType: cur === "mtime" ? "ctime" : "mtime",
          });
        });
        sizer.prepend(header);
      }
      header.textContent = formatted;
      header.setAttribute("title", tooltip);
    });
  }

  removeAllDateHeaders(): void {
    document
      .querySelectorAll(".an-editor-date-header")
      .forEach((el) => el.remove());
  }

  private getActiveMarkdownView(): MarkdownView | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active) return active;
    const leaf = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    if (leaf && leaf.view instanceof MarkdownView) {
      return leaf.view;
    }
    return null;
  }

  private getActiveEditor(): Editor | null {
    return this.getActiveMarkdownView()?.editor ?? null;
  }

  private toggleChecklist(): void {
    const editor = this.getActiveEditor();
    if (!editor) return;
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");
    for (let lineNum = from.line; lineNum <= to.line; lineNum++) {
      const line = editor.getLine(lineNum);
      if (/^\s*-\s+\[[ xX]\]\s*/.test(line)) {
        editor.setLine(lineNum, line.replace(/^(\s*)-\s+\[[ xX]\]\s*/, "$1"));
      } else if (/^\s*[-*+]\s+/.test(line)) {
        editor.setLine(lineNum, line.replace(/^(\s*)[-*+]\s+/, "$1- [ ] "));
      } else {
        editor.setLine(lineNum, `- [ ] ${line}`);
      }
    }
    editor.focus();
  }

  private insertTable(): void {
    const editor = this.getActiveEditor();
    if (!editor) return;
    const cursor = editor.getCursor();
    const curLine = editor.getLine(cursor.line);
    const prefix = curLine.trim().length > 0 ? "\n\n" : "";
    const table = `${prefix}| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n`;
    editor.replaceSelection(table);
    editor.focus();
  }

  private triggerFileAttach(): void {
    const view = this.getActiveMarkdownView();
    if (!view || !view.file) {
      new Notice("Open a note first to attach a file.");
      return;
    }

    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.addEventListener("change", async () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0 || !view.file) return;

      const attFolder = this.index.getAttachmentFolderPath();
      if (attFolder && !this.app.vault.getAbstractFileByPath(attFolder)) {
        try {
          await this.app.vault.createFolder(attFolder);
        } catch {
          // ignore if already exists
        }
      }

      const embeds: string[] = [];
      for (const file of files) {
        const buffer = await file.arrayBuffer();
        let targetPath = attFolder ? `${attFolder}/${file.name}` : file.name;
        let counter = 1;
        while (this.app.vault.getAbstractFileByPath(targetPath)) {
          const dot = file.name.lastIndexOf(".");
          const base = dot >= 0 ? file.name.slice(0, dot) : file.name;
          const ext = dot >= 0 ? file.name.slice(dot) : "";
          const candidate = `${base} ${counter}${ext}`;
          targetPath = attFolder ? `${attFolder}/${candidate}` : candidate;
          counter++;
        }
        const created = await this.app.vault.createBinary(targetPath, buffer);
        embeds.push(`![[${created.name}]]`);
      }

      const editor = view.editor;
      editor.replaceSelection(`\n${embeds.join("\n")}\n`);
      editor.focus();
    });
    input.click();
  }

  private openNoteMenu(e: MouseEvent): void {
    const mdView = this.getActiveMarkdownView();
    const file = this.app.workspace.getActiveFile() ?? mdView?.file ?? null;
    const isMarkdown = Boolean(file && file.extension === "md");
    const settings = this.getSettings();
    const menu = new Menu();

    if (file) {
      const meta = this.index.getNote(file.path);
      const isPinned = meta?.pinned ?? false;

      menu.addItem((item) =>
        item
          .setTitle(
            isPinned
              ? file.extension === "base"
                ? "Unpin Base"
                : "Unpin Note"
              : file.extension === "base"
                ? "Pin Base"
                : "Pin Note"
          )
          .setIcon("pin")
          .setChecked(isPinned)
          .onClick(() => this.callbacks.onTogglePin(file))
      );

      menu.addItem((item) =>
        item
          .setTitle("Move to Folder…")
          .setIcon("folder-input")
          .onClick(() => this.callbacks.onMoveNotePrompt(file))
      );

      menu.addItem((item) =>
        item
          .setTitle(
            file.extension === "base" ? "Duplicate Base" : "Duplicate Note"
          )
          .setIcon("copy")
          .onClick(() => this.callbacks.onDuplicateNote(file))
      );

      if (document.body.classList.contains("an-compact-mode")) {
        menu.addItem((item) =>
          item
            .setTitle("Share Note")
            .setIcon("share")
            .onClick(() => void this.shareActiveNote())
        );
      }

      if (isMarkdown) {
        menu.addSeparator();

        menu.addItem((item) =>
          item
            .setTitle("Find in Note")
            .setIcon("search")
            .onClick(() => {
              const appWithCmd = this.app as unknown as {
                commands?: { executeCommandById?: (id: string) => void };
              };
              appWithCmd.commands?.executeCommandById?.("editor:open-search");
            })
        );

        menu.addItem((item) =>
          item
            .setTitle(
              mdView?.getMode() === "preview"
                ? "Switch to Editing View"
                : "Switch to Reading View"
            )
            .setIcon(mdView?.getMode() === "preview" ? "pencil" : "book-open")
            .onClick(() => {
              const appWithCmd = this.app as unknown as {
                commands?: { executeCommandById?: (id: string) => void };
              };
              appWithCmd.commands?.executeCommandById?.("markdown:toggle-preview");
            })
        );
      }
    }

    if (isMarkdown) {
      menu.addItem((item) =>
        item
          .setTitle("Hide Properties")
          .setIcon("eye-off")
          .setChecked(settings.hideAllProperties)
          .onClick(() =>
            this.callbacks.onUpdateSettings({
              hideAllProperties: !settings.hideAllProperties,
            })
          )
      );
    }

    menu.addSeparator();

    if (document.body.classList.contains("an-compact-mode")) {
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

    if (file) {
      menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle(
            file.extension === "base" ? "Delete Base" : "Delete Note"
          )
          .setIcon("trash")
          .onClick(() => this.callbacks.onDeleteNote(file))
      );
    }

    menu.showAtMouseEvent(e);
  }
}
