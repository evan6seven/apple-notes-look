import { Compartment } from "@codemirror/state";
import { drawSelection, EditorView } from "@codemirror/view";
import { addIcon, MarkdownView, Notice, Platform, Plugin } from "obsidian";
import { isSupportedNoteFile, NoteIndex } from "./index/NoteIndex";
import { AppleNotesSettingTab } from "./settings";
import { AppleNotesSettings, DEFAULT_SETTINGS } from "./types";
import { AppleNotesShell } from "./ui/AppleNotesShell";
import { searchHighlightExtension } from "./ui/searchHighlight";
import { ICONS } from "./utils/icons";

const RIBBON_ICON_ID = "apple-notes-look-icon";

export default class AppleNotesPlugin extends Plugin {
  settings: AppleNotesSettings = { ...DEFAULT_SETTINGS };
  private index!: NoteIndex;
  private shell!: AppleNotesShell;
  private cursorCompartment = new Compartment();

  async onload(): Promise<void> {
    await this.loadSettings();

    addIcon(RIBBON_ICON_ID, ICONS.appleNotesRibbon);

    // Enable CodeMirror drawSelection on desktop in Apple Notes mode so we can
    // render Apple Notes' thicker rounded-cap yellow cursor without interfering
    // with iOS/Android native touch selection handles.
    this.registerEditorExtension(
      this.cursorCompartment.of(
        !Platform.isMobile && this.settings.enabled
          ? drawSelection({ cursorBlinkRate: 1050 })
          : []
      )
    );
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
    this.addRibbonIcon(RIBBON_ICON_ID, "Toggle Apple Notes Mode", () => {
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

    this.addCommand({
      id: "toggle-pin-active-note",
      name: "Pin / Unpin Active Note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || !isSupportedNoteFile(file)) return false;
        if (!checking) {
          void this.index.togglePin(file).then((pinned) => {
            new Notice(pinned ? "Pinned" : "Unpinned");
          });
        }
        return true;
      },
    });

    this.addCommand({
      id: "focus-apple-notes-search",
      name: "Search Notes",
      checkCallback: (checking) => {
        if (!this.settings.enabled) return false;
        if (!checking) this.shell.focusSearch();
        return true;
      },
    });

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

  private reconfigureEditorCursor(enabled: boolean): void {
    const ext =
      !Platform.isMobile && enabled
        ? drawSelection({ cursorBlinkRate: 1050 })
        : [];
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
    const { hideAllProperties: _legacy, ...saved } = (await this.loadData()) ?? {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
  }

  private async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
