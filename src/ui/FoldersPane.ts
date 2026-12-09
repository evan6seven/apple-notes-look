import { App, Menu, Notice, TFolder } from "obsidian";
import { NoteIndex } from "../index/NoteIndex";
import {
  AppleNotesSettings,
  FOLDER_ALL_ID,
  FOLDER_ROOT_ID,
  FolderTreeItem,
} from "../types";
import { ICONS, setSvgIcon } from "../utils/icons";
import { TextPromptModal } from "./PromptModal";

export interface FoldersPaneCallbacks {
  onSelectFolder: (folderId: string) => void;
  onToggleSidebar: () => void;
  onCreateNoteInFolder: (folder: TFolder | null) => void;
  onMoveNoteToFolder: (notePath: string, folder: TFolder) => void;
  onToggleFolderCollapse: (folderPath: string) => void;
  onExitAppleNotesMode: () => void;
}

export class FoldersPane {
  readonly el: HTMLElement;
  private app: App;
  private index: NoteIndex;
  private getSettings: () => AppleNotesSettings;
  private callbacks: FoldersPaneCallbacks;
  private scrollEl: HTMLElement;

  constructor(
    app: App,
    index: NoteIndex,
    getSettings: () => AppleNotesSettings,
    callbacks: FoldersPaneCallbacks
  ) {
    this.app = app;
    this.index = index;
    this.getSettings = getSettings;
    this.callbacks = callbacks;

    this.el = document.createElement("div");
    this.el.className = "an-folders-pane";

    const headerEl = this.el.createDiv({ cls: "an-folders-header" });
    headerEl.createDiv({ cls: "an-mobile-folders-title", text: "Folders" });

    const actionsEl = headerEl.createDiv({ cls: "an-folders-header-actions" });

    const newFolderBtn = actionsEl.createEl("button", {
      cls: "an-glass-circle an-icon-folder-plus",
      attr: { "aria-label": "New Folder", title: "New Folder" },
    });
    setSvgIcon(newFolderBtn, ICONS.folderPlus);
    newFolderBtn.addEventListener("click", () => this.promptNewFolder(null));

    const toggleSidebarBtn = actionsEl.createEl("button", {
      cls: "an-glass-circle an-icon-sidebar an-desktop-only-btn",
      attr: { "aria-label": "Hide Folders", title: "Hide Folders" },
    });
    setSvgIcon(toggleSidebarBtn, ICONS.sidebar);
    toggleSidebarBtn.addEventListener("click", () =>
      this.callbacks.onToggleSidebar()
    );

    const mobileMoreBtn = actionsEl.createEl("button", {
      cls: "an-glass-circle an-icon-more an-mobile-only-btn",
      attr: { "aria-label": "Folder Actions", title: "Folder Actions" },
    });
    setSvgIcon(mobileMoreBtn, ICONS.more);
    mobileMoreBtn.addEventListener("click", (e) => this.openMobileHeaderMenu(e));

    this.scrollEl = this.el.createDiv({ cls: "an-folders-scroll" });

    // Mobile bottom bar with floating New Note button
    const bottomBar = this.el.createDiv({
      cls: "an-mobile-bottom-bar an-mobile-folders-bottom",
    });
    const composeBtn = bottomBar.createEl("button", {
      cls: "an-glass-circle an-icon-compose",
      attr: { "aria-label": "New Note", title: "New Note" },
    });
    setSvgIcon(composeBtn, ICONS.compose);
    composeBtn.addEventListener("click", () =>
      this.callbacks.onCreateNoteInFolder(null)
    );
  }

  private openMobileHeaderMenu(e: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("New Folder")
        .setIcon("folder-plus")
        .onClick(() => this.promptNewFolder(null))
    );
    menu.addItem((item) =>
      item
        .setTitle("New Note")
        .setIcon("square-pen")
        .onClick(() => this.callbacks.onCreateNoteInFolder(null))
    );
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("Switch to Standard Obsidian")
        .setIcon("layout-dashboard")
        .onClick(() => this.callbacks.onExitAppleNotesMode())
    );
    menu.showAtMouseEvent(e);
  }

  render(): void {
    const settings = this.getSettings();
    const scrollTop = this.scrollEl.scrollTop;
    this.scrollEl.empty();

    const sectionLabel =
      settings.accountLabel.trim() || this.app.vault.getName() || "Notes";
    this.scrollEl.createDiv({
      cls: "an-folders-section-title",
      text: sectionLabel,
    });

    const tree = this.index.getFolderTree();
    const collapsed = new Set(settings.collapsedFolders);

    const renderNodes = (nodes: FolderTreeItem[]) => {
      for (const node of nodes) {
        this.renderRow(node, collapsed);
        if (node.hasChildren && !collapsed.has(node.id)) {
          renderNodes(node.children);
        }
      }
    };

    renderNodes(tree);
    this.scrollEl.scrollTop = scrollTop;
  }

  private renderRow(node: FolderTreeItem, collapsed: Set<string>): void {
    const settings = this.getSettings();
    const isSelected = settings.selectedFolderId === node.id;

    const row = this.scrollEl.createDiv({
      cls: `an-folder-row${isSelected ? " is-selected" : ""}`,
      attr: { "data-folder-id": node.id },
    });

    if (node.depth > 0) {
      row.style.paddingLeft = `${10 + node.depth * 16}px`;
    }

    // Disclosure chevron
    const chevronEl = row.createSpan({ cls: "an-folder-chevron" });
    if (node.hasChildren) {
      chevronEl.addClass("has-children");
      if (!collapsed.has(node.id)) {
        chevronEl.addClass("is-expanded");
      }
      setSvgIcon(chevronEl, ICONS.chevronRight);
      chevronEl.addEventListener("click", (e) => {
        e.stopPropagation();
        this.callbacks.onToggleFolderCollapse(node.id);
      });
    }

    // Yellow folder icon
    const iconEl = row.createSpan({ cls: "an-folder-icon" });
    setSvgIcon(iconEl, ICONS.folder);

    // Name
    row.createSpan({ cls: "an-folder-name", text: node.name });

    // Count
    row.createSpan({
      cls: "an-folder-count",
      text: String(node.count),
    });

    // Right disclosure arrow shown in mobile/compact list view
    const navChevronEl = row.createSpan({ cls: "an-folder-nav-chevron" });
    setSvgIcon(navChevronEl, ICONS.chevronRight);

    row.addEventListener("click", () => {
      this.callbacks.onSelectFolder(node.id);
    });

    // Context menu
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.openFolderMenu(e, node);
    });

    // Drag & drop target (move note into folder)
    if (node.id !== FOLDER_ALL_ID) {
      row.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types.includes("text/x-an-note-path")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          row.addClass("is-drop-target");
        }
      });
      row.addEventListener("dragleave", () => {
        row.removeClass("is-drop-target");
      });
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        row.removeClass("is-drop-target");
        const notePath = e.dataTransfer?.getData("text/x-an-note-path");
        const targetFolder =
          node.id === FOLDER_ROOT_ID ? this.app.vault.getRoot() : node.folder;
        if (notePath && targetFolder) {
          this.callbacks.onMoveNoteToFolder(notePath, targetFolder);
        }
      });
    }
  }

  private openFolderMenu(e: MouseEvent, node: FolderTreeItem): void {
    const menu = new Menu();

    menu.addItem((item) =>
      item
        .setTitle("New Note")
        .setIcon("square-pen")
        .onClick(() => {
          const target =
            node.id === FOLDER_ALL_ID || node.id === FOLDER_ROOT_ID
              ? this.app.vault.getRoot()
              : node.folder;
          this.callbacks.onCreateNoteInFolder(target);
        })
    );

    if (node.id === FOLDER_ALL_ID || node.id === FOLDER_ROOT_ID) {
      menu.addItem((item) =>
        item
          .setTitle("New Folder")
          .setIcon("folder-plus")
          .onClick(() => this.promptNewFolder(null))
      );
    } else if (node.folder) {
      const folder = node.folder;
      menu.addItem((item) =>
        item
          .setTitle("New Subfolder")
          .setIcon("folder-plus")
          .onClick(() => this.promptNewFolder(folder))
      );

      menu.addSeparator();

      menu.addItem((item) =>
        item
          .setTitle("Rename Folder")
          .setIcon("pencil")
          .onClick(() => this.promptRenameFolder(folder))
      );

      menu.addItem((item) =>
        item
          .setTitle("Delete Folder")
          .setIcon("trash")
          .onClick(async () => {
            try {
              const wasSelected =
                this.getSettings().selectedFolderId === folder.path;
              await this.app.fileManager.trashFile(folder);
              if (wasSelected) {
                this.callbacks.onSelectFolder(FOLDER_ALL_ID);
              }
            } catch (err) {
              new Notice(`Could not delete folder: ${String(err)}`);
            }
          })
      );
    }

    menu.showAtMouseEvent(e);
  }

  promptNewFolder(parent: TFolder | null): void {
    const parentPath = parent && !parent.isRoot() ? parent.path : "";
    new TextPromptModal(this.app, {
      title: parentPath ? `New Subfolder in ${parent!.name}` : "New Folder",
      placeholder: "Folder name",
      confirmLabel: "Create",
      onSubmit: async (name) => {
        const sanitized = name.replace(/[\\/]/g, "-").trim();
        if (!sanitized) return;
        const fullPath = parentPath ? `${parentPath}/${sanitized}` : sanitized;
        try {
          await this.app.vault.createFolder(fullPath);
          this.callbacks.onSelectFolder(fullPath);
        } catch (err) {
          new Notice(`Could not create folder: ${String(err)}`);
        }
      },
    }).open();
  }

  private promptRenameFolder(folder: TFolder): void {
    new TextPromptModal(this.app, {
      title: "Rename Folder",
      initialValue: folder.name,
      confirmLabel: "Rename",
      onSubmit: async (newName) => {
        const sanitized = newName.replace(/[\\/]/g, "-").trim();
        if (!sanitized || sanitized === folder.name) return;
        const parentPath =
          folder.parent && !folder.parent.isRoot() ? folder.parent.path : "";
        const newPath = parentPath ? `${parentPath}/${sanitized}` : sanitized;
        try {
          const wasSelected =
            this.getSettings().selectedFolderId === folder.path;
          await this.app.fileManager.renameFile(folder, newPath);
          if (wasSelected) {
            this.callbacks.onSelectFolder(newPath);
          }
        } catch (err) {
          new Notice(`Could not rename folder: ${String(err)}`);
        }
      },
    }).open();
  }
}
