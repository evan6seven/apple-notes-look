import { Compartment, Prec } from "@codemirror/state";
import { BlockType, drawSelection, EditorView, keymap, ViewPlugin } from "@codemirror/view";
import { MarkdownView, Platform, Plugin } from "obsidian";
import { isSupportedNoteFile, NoteIndex } from "./index/NoteIndex";
import { AppleNotesSettingTab } from "./settings";
import { AppleNotesSettings, DEFAULT_SETTINGS } from "./types";
import { AppleNotesShell } from "./ui/AppleNotesShell";
import { searchHighlightExtension } from "./ui/searchHighlight";
import { registerRibbonIcon } from "./utils/icons";

const noteScroller = 'body.apple-notes-mode .workspace-split.mod-root .workspace-leaf-content[data-type="markdown"] > .view-content > .markdown-source-view.mod-cm6 > .cm-editor > .cm-scroller';

function firstBodyPosition(view: EditorView): number {
  const { doc } = view.state;
  // Obsidian replaces hidden YAML with a block widget before the first body line.
  const first = view.lineBlockAt(0);
  return first.type === BlockType.WidgetRange && doc.line(1).text === "---"
    ? Math.min(first.to + 1, doc.length)
    : 0;
}

function moveUpToTitle(view: EditorView): boolean {
  const { selection, doc } = view.state;
  const { scrollDOM } = view;
  if (
    selection.ranges.length !== 1 ||
    !selection.main.empty ||
    !scrollDOM.matches(noteScroller) ||
    view.composing ||
    view.contentDOM.hasAttribute("aria-activedescendant")
  ) return false;

  const start = firstBodyPosition(view);
  const { head, assoc } = selection.main;
  if (head < start || head > doc.lineAt(start).to) return false;
  const caret = view.coordsAtPos(head, assoc || 1);
  const beginning = view.coordsAtPos(start, 1);
  if (!caret || !beginning || caret.top >= beginning.bottom) return false;

  const title = scrollDOM.querySelector<HTMLElement>(":scope > .cm-sizer > .inline-title");
  if (!title?.isContentEditable || !title.getClientRects().length) return false;

  scrollDOM.scrollTop = 0;
  title.focus({ preventScroll: true });
  // Leave a caret so typing won't replace the entire filename.
  const range = title.ownerDocument.createRange();
  range.selectNodeContents(title);
  range.collapse(false);
  const sel = title.ownerDocument.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return true;
}

// The inline title is outside CodeMirror's contentDOM, so keymaps miss its events.
const titleNavigation = ViewPlugin.define((view) => {
  const { scrollDOM } = view;
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.key !== "ArrowDown" || event.defaultPrevented || event.isComposing ||
      event.shiftKey || event.metaKey || event.ctrlKey || event.altKey ||
      event.target === view.contentDOM || !scrollDOM.matches(noteScroller)
    ) return;

    const title = scrollDOM.querySelector<HTMLElement>(":scope > .cm-sizer > .inline-title");
    if (!title?.isContentEditable || event.target !== title) return;
    const selection = title.ownerDocument.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) return;

    // Let the browser move between wrapped title lines. A caret collapsed
    // after the title's last child can have an empty bounding rectangle.
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (rect.height && rect.bottom + rect.height / 2 < title.getBoundingClientRect().bottom) return;

    event.preventDefault();
    event.stopPropagation();
    view.dispatch({ selection: { anchor: firstBodyPosition(view) }, scrollIntoView: true });
    view.focus();
  };
  scrollDOM.addEventListener("keydown", onKeyDown, true);
  return { destroy: () => scrollDOM.removeEventListener("keydown", onKeyDown, true) };
});

export default class AppleNotesPlugin extends Plugin {
  settings: AppleNotesSettings = { ...DEFAULT_SETTINGS };
  private index!: NoteIndex;
  private shell!: AppleNotesShell;
  private cursorCompartment = new Compartment();

  async onload(): Promise<void> {
    await this.loadSettings();

    // Enable CodeMirror drawSelection on desktop in Apple Notes mode so we can
    // render Apple Notes' thicker rounded-cap yellow cursor without interfering
    // with iOS/Android native touch selection handles.
    this.registerEditorExtension(
      this.cursorCompartment.of(this.getCursorExtension(this.settings.enabled))
    );
    // The toolbar stays fixed while the scroller's top padding scrolls away.
    // Reuse the live padding so Find, Replace and compact mode stay in sync.
    this.registerEditorExtension(
      EditorView.scrollMargins.of(({ scrollDOM }) => {
        if (!scrollDOM.matches(noteScroller)) return null;
        const style = scrollDOM.win.getComputedStyle(scrollDOM);
        const top = parseFloat(style.paddingTop);
        if (Platform.isIosApp && Platform.isTablet && scrollDOM.ownerDocument.body.hasClass("mod-toolbar-open")) {
          return { top, bottom: parseFloat(style.scrollPaddingBottom) || 0 };
        }
        return { top };
      })
    );
    this.registerEditorExtension(Prec.highest(keymap.of([{ key: "ArrowUp", run: moveUpToTitle }])));
    this.registerEditorExtension(titleNavigation);
    this.registerEditorExtension(searchHighlightExtension);

    this.index = new NoteIndex(
      this.app,
      () => this.settings,
      (partial) => this.updateSettings(partial)
    );
    this.shell = new AppleNotesShell(this.app, this.index, {
      getSettings: () => this.settings,
      updateSettings: (partial) => this.updateSettings(partial),
      disableAppleNotesMode: () => this.setAppleNotesMode(false),
    });

    // Ribbon toggle button
    this.addRibbonIcon(registerRibbonIcon(), "Toggle Apple Notes Mode", () => {
      void this.setAppleNotesMode(!this.settings.enabled);
    });

    // Commands
    this.addCommand({
      id: "toggle-apple-notes-mode",
      name: "Toggle Apple Notes Mode",
      callback: () => {
        void this.setAppleNotesMode(!this.settings.enabled);
      },
    });

    this.addCommand({
      id: "toggle-folders-sidebar",
      name: "Toggle Folders Sidebar",
      checkCallback: (checking) => {
        if (!this.settings.enabled) return false;
        if (!checking) this.shell.toggleSidebar();
        return true;
      },
    });

    this.addCommand({
      id: "new-note-in-folder",
      name: "New Note in Current Folder",
      checkCallback: (checking) => {
        if (!this.settings.enabled) return false;
        if (!checking) void this.shell.createNote(null);
        return true;
      },
    });

    for (const scope of ["global", "folder"] as const) {
      this.addCommand({
        id: scope === "global" ? "toggle-pin-active-note" : "toggle-folder-pin-active-note",
        name: scope === "global"
          ? "Pin / Unpin Active Note Everywhere"
          : "Pin / Unpin Active Note in Folder Only",
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveFile();
          if (!file || !isSupportedNoteFile(file)) return false;
          if (!checking) void this.shell.togglePin(file, scope, true);
          return true;
        },
      });
    }

    this.addCommand({
      id: "navigate-back",
      name: "Navigate Back (Mobile / Compact)",
      checkCallback: (checking) => {
        if (!this.settings.enabled || !this.shell.isCompactMode()) return false;
        if (!checking) this.shell.navigateBack();
        return true;
      },
    });

    this.addSettingTab(new AppleNotesSettingTab(this.app, this));

    // Protocol handler for iOS Shortcuts & deep-linking (obsidian://apple-notes-look?view=folders|notes|editor&folder=...&file=...)
    this.registerObsidianProtocolHandler("apple-notes-look", (params) => {
      if (!this.settings.enabled || !this.shell.isMounted()) return;
      if (params.folder) {
        this.shell.selectFolder(params.folder);
      }
      const view = params.view;
      if (view === "folders" || view === "notes" || view === "editor") {
        if (this.shell.isCompactMode()) {
          this.shell.setCompactView(view);
        }
      }
      if (params.file) {
        const target = this.app.metadataCache.getFirstLinkpathDest(
          params.file,
          ""
        );
        if (target && isSupportedNoteFile(target)) {
          void this.shell.openNote(target, params.focus === "1");
          return;
        }
      }
      if (params.focus === "1") {
        window.setTimeout(() => this.shell.focusActiveEditor(), 80);
      }
    });

    // Vault & metadata listeners
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (isSupportedNoteFile(file)) {
          void this.index.refreshFileContent(file, true);
        } else {
          this.shell.refreshAll();
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (isSupportedNoteFile(file)) {
          void this.index.refreshFileContent(file, true);
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.index.handleDelete(file);
        this.shell.refreshAll();
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.index.handleRename(file, oldPath);
        this.shell.refreshAll();
      })
    );

    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        this.index.refreshMetadataOnly(file);
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        this.shell.onActiveFileChange(file);
      })
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.shell.onActiveFileChange(this.app.workspace.getActiveFile());
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.shell.onLayoutChange();
      })
    );

    // Wait for workspace DOM to finish mounting
    this.app.workspace.onLayoutReady(() => {
      void this.index.indexAll();
      if (this.settings.enabled) {
        this.shell.mount();
      }
    });
  }

  onunload(): void {
    this.shell?.unmount();
  }

  async setAppleNotesMode(enabled: boolean): Promise<void> {
    this.settings.enabled = enabled;
    await this.saveSettings();
    this.reconfigureEditorCursor(enabled);
    if (enabled) {
      this.shell.mount();
    } else {
      this.shell.unmount();
    }
  }

  private getCursorExtension(enabled: boolean) {
    return !Platform.isMobile && enabled
      ? [
          drawSelection({ cursorBlinkRate: 1050 }),
          EditorView.editorAttributes.of({ class: "an-draw-selection" }),
        ]
      : [];
  }

  private reconfigureEditorCursor(enabled: boolean): void {
    const ext = this.getCursorExtension(enabled);
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof MarkdownView) {
        const cm = (leaf.view.editor as unknown as { cm?: EditorView })?.cm;
        if (cm) {
          cm.dispatch({
            effects: this.cursorCompartment.reconfigure(ext),
          });
        }
      }
    });
  }

  async updateSettings(partial: Partial<AppleNotesSettings>): Promise<void> {
    Object.assign(this.settings, partial);
    await this.saveSettings();
    if (this.settings.enabled && this.shell.isMounted()) {
      this.shell.applySettingsClasses();
      this.shell.applyPaneWidths();
      this.shell.refreshAll();
    }
  }

  rebuildIndex(): void {
    this.index.rebuildExclusions();
  }

  private async loadSettings(): Promise<void> {
    // Older installs saved hideAllProperties even when it was just the default.
    const raw: unknown = await this.loadData();
    const saved: Partial<AppleNotesSettings> & { hideAllProperties?: unknown } =
      raw && typeof raw === "object" ? raw : {};
    const { hideAllProperties: _legacy, ...rest } = saved;
    this.settings = { ...DEFAULT_SETTINGS, ...rest };
  }

  private async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
