import {
  App,
  Editor,
  EditorChange,
  EditorPosition,
  MarkdownView,
  Menu,
  Notice,
  TFile,
} from "obsidian";
import { NoteIndex } from "../index/NoteIndex";
import { AppleNotesSettings } from "../types";
import { formatEditorDateHeader } from "../utils/dates";
import { ICONS, setSvgIcon } from "../utils/icons";
import { isHtmlElement } from "../utils/dom";

export interface EditorChromeCallbacks {
  onCreateNote: () => void;
  onBackToNotes: () => void;
  onTogglePin: (file: TFile) => void;
  onDeleteNote: (file: TFile) => void;
  onDuplicateNote: (file: TFile) => void;
  onMoveNotePrompt: (file: TFile) => void;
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

    this.toolbarEl = createDiv({ cls: "an-editor-toolbar" });

    // The compact editor header returns to the notes list.
    const leftGroup = this.toolbarEl.createDiv({
      cls: "an-toolbar-group an-toolbar-left",
    });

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

    this.centerPillEl = this.createEditorPill(this.toolbarEl, true);

    // Right: Clear on desktop for Windows window controls | More (...) + Done (mobile)
    const rightGroup = this.toolbarEl.createDiv({
      cls: "an-toolbar-group an-toolbar-right",
    });

    const moreBtn = rightGroup.createEl("button", {
      cls: "an-glass-circle an-icon-more an-mobile-only-btn",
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
      const doc = this.toolbarEl.ownerDocument;
      if (isHtmlElement(doc.activeElement)) {
        doc.activeElement.blur();
      }
      doc.body.removeClass("an-mobile-keyboard-open");
    });

    // Mobile editor actions and Compose share the bottom bar.
    this.mobileBottomBarEl = createDiv({
      cls: "an-mobile-bottom-bar an-mobile-editor-bottom",
    });

    this.mobileEditorPillEl = this.createEditorPill(
      this.mobileBottomBarEl,
      false
    );
    this.mobileEditorPillEl.addClass("an-mobile-editor-pill");

    const mComposeBtn = this.mobileBottomBarEl.createEl("button", {
      cls: "an-glass-circle an-icon-compose",
      attr: { "aria-label": "New Note", title: "New Note" },
    });
    setSvgIcon(mComposeBtn, ICONS.compose);
    mComposeBtn.addEventListener("click", () => this.callbacks.onCreateNote());
  }

  private createEditorPill(
    parent: HTMLElement,
    includeMore: boolean
  ): HTMLElement {
    const pill = parent.createDiv({ cls: "an-glass-pill" });
    const historyBtn = pill.createEl("button", {
      cls: "an-pill-btn an-icon-back",
      attr: { "aria-label": "Navigate back", title: "Navigate back" },
    });
    setSvgIcon(historyBtn, ICONS.chevronLeft);
    historyBtn.addEventListener("click", () => this.executeCommand("app:go-back"));

    const checklistBtn = pill.createEl("button", {
      cls: "an-pill-btn an-icon-checklist",
      attr: { "aria-label": "Checklist", title: "Toggle Checklist" },
    });
    setSvgIcon(checklistBtn, ICONS.checklist);
    checklistBtn.addEventListener("click", () => this.toggleChecklist());

    const tableBtn = pill.createEl("button", {
      cls: "an-pill-btn an-icon-table",
      attr: { "aria-label": "Insert Table", title: "Insert Table" },
    });
    setSvgIcon(tableBtn, ICONS.table);
    tableBtn.addEventListener("click", () => this.insertTable());

    const attachBtn = pill.createEl("button", {
      cls: "an-pill-btn an-icon-attach",
      attr: { "aria-label": "Attach File", title: "Attach File" },
    });
    setSvgIcon(attachBtn, ICONS.paperclip);
    attachBtn.addEventListener("click", () => this.triggerFileAttach());

    if (includeMore) {
      const moreBtn = pill.createEl("button", {
        cls: "an-pill-btn an-icon-more",
        attr: { "aria-label": "Note Actions", title: "Note Actions" },
      });
      setSvgIcon(moreBtn, ICONS.more);
      moreBtn.addEventListener("click", (e) => this.openNoteMenu(e));
    }

    return pill;
  }

  setMarkdownToolbarVisible(visible: boolean): void {
    this.centerPillEl.classList.toggle("an-navigation-only", !visible);
    this.mobileEditorPillEl.classList.toggle("an-navigation-only", !visible);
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

    // Remove any date headers inside embedded notes (e.g. if injected before an update)
    view.contentEl
      .querySelectorAll(
        ".markdown-embed .an-editor-date-header, .internal-embed .an-editor-date-header"
      )
      .forEach((el) => el.remove());

    const containers = view.contentEl.querySelectorAll<HTMLElement>(
      ":scope > .markdown-source-view > .cm-editor > .cm-scroller > .cm-sizer, :scope > .markdown-reading-view > .markdown-preview-view > .markdown-preview-sizer"
    );

    containers.forEach((sizer) => {
      let header = sizer.querySelector<HTMLElement>(
        ":scope > .an-editor-date-header"
      );
      if (!header) {
        header = createDiv({ cls: "an-editor-date-header" });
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
    this.app.workspace.containerEl.ownerDocument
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

    const anchor = editor.getCursor("anchor");
    const head = editor.getCursor("head");
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");

    const changes: EditorChange[] = [];
    const chMappers = new Map<number, (ch: number) => number>();

    for (let lineNum = from.line; lineNum <= to.line; lineNum++) {
      const line = editor.getLine(lineNum);
      const checklistMatch = line.match(/^(\s*)[-*+]\s+\[[ xX]\]\s*/);
      if (checklistMatch) {
        const indentLen = checklistMatch[1].length;
        const oldPrefixLen = checklistMatch[0].length;
        changes.push({
          from: { line: lineNum, ch: indentLen },
          to: { line: lineNum, ch: oldPrefixLen },
          text: "",
        });
        const delta = indentLen - oldPrefixLen;
        chMappers.set(lineNum, (ch) => {
          if (ch < indentLen) return ch;
          if (ch <= oldPrefixLen) return indentLen;
          return ch + delta;
        });
        continue;
      }

      const bulletMatch = line.match(/^(\s*)[-*+]\s+/);
      if (bulletMatch) {
        const indentLen = bulletMatch[1].length;
        const oldPrefixLen = bulletMatch[0].length;
        const replacement = "- [ ] ";
        const newPrefixLen = indentLen + replacement.length;
        changes.push({
          from: { line: lineNum, ch: indentLen },
          to: { line: lineNum, ch: oldPrefixLen },
          text: replacement,
        });
        const delta = newPrefixLen - oldPrefixLen;
        chMappers.set(lineNum, (ch) =>
          ch <= oldPrefixLen ? newPrefixLen : ch + delta
        );
        continue;
      }

      const indentLen = line.match(/^(\s*)/)?.[1].length ?? 0;
      const insertion = "- [ ] ";
      const newPrefixLen = indentLen + insertion.length;
      changes.push({
        from: { line: lineNum, ch: indentLen },
        to: { line: lineNum, ch: indentLen },
        text: insertion,
      });
      chMappers.set(lineNum, (ch) =>
        ch <= indentLen ? newPrefixLen : ch + insertion.length
      );
    }

    const mapPos = (pos: EditorPosition): EditorPosition => {
      const mapper = chMappers.get(pos.line);
      return mapper ? { line: pos.line, ch: mapper(pos.ch) } : pos;
    };

    const nextAnchor = mapPos(anchor);
    const nextHead = mapPos(head);

    editor.focus();
    editor.transaction({ changes });
    if (nextAnchor.line === nextHead.line && nextAnchor.ch === nextHead.ch) {
      editor.setCursor(nextHead);
    } else {
      editor.setSelection(nextAnchor, nextHead);
    }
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

    const input = createEl("input", { type: "file" });
    input.multiple = true;
    input.addEventListener("change", () => {
      void this.handleFileAttach(input, view);
    });
    input.click();
  }

  private async handleFileAttach(
    input: HTMLInputElement,
    view: MarkdownView
  ): Promise<void> {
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
  }

  private executeCommand(id: string): void {
    const app = this.app as App & {
      commands?: { executeCommandById?: (id: string) => void };
    };
    app.commands?.executeCommandById?.(id);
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

      if (this.toolbarEl.ownerDocument.body.classList.contains("an-compact-mode")) {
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
            .onClick(() => this.executeCommand("editor:open-search"))
        );

        menu.addItem((item) =>
          item
            .setTitle(
              mdView?.getMode() === "preview"
                ? "Switch to Editing View"
                : "Switch to Reading View"
            )
            .setIcon(mdView?.getMode() === "preview" ? "pencil" : "book-open")
            .onClick(() => this.executeCommand("markdown:toggle-preview"))
        );
      }
    }

    if (isMarkdown) {
      menu.addItem((item) =>
        item
          .setTitle("Show Properties")
          .setIcon("eye")
          .setChecked(settings.showProperties)
          .onClick(() =>
            this.callbacks.onUpdateSettings({
              showProperties: !settings.showProperties,
            })
          )
      );
    }

    menu.addSeparator();

    if (this.toolbarEl.ownerDocument.body.classList.contains("an-compact-mode")) {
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
