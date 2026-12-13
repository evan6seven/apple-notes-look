import { App, Menu, Notice, TFolder } from "obsidian";
import { NoteIndex } from "../index/NoteIndex";
import {
  AppleNotesSettings,
  FOLDER_ALL_ID,
  FOLDER_ROOT_ID,
  FolderTreeItem,
} from "../types";
import {
  attachMobileFolderTouchDrag,
  FolderDropHandler,
  attachFolderMouseDrag,
  draggedFolderIn,
  getFolderRowDrop,
  canNestFolder,
} from "../utils/folderDrag";
import { ICONS, setSvgIcon } from "../utils/icons";
import { isHtmlElement } from "../utils/dom";
import { TextPromptModal } from "./PromptModal";

export interface FoldersPaneCallbacks {
  onSelectFolder: (folderId: string) => void;
  onToggleSidebar: () => void;
  onCreateNoteInFolder: (folder: TFolder | null) => void;
  onMoveNoteToFolder: (notePath: string, folder: TFolder) => void;
  onDropFolder: FolderDropHandler;
  onMoveFolderPrompt: (folder: TFolder) => void;
  onToggleFolderCollapse: (folderPath: string) => void;
  onSearchFromFolders: (query: string) => void;
  onOpenObsidianDrawer: () => void;
  onExitAppleNotesMode: () => void;
  isCompactMode: () => boolean;
}

export class FoldersPane {
  readonly el: HTMLElement;
  private app: App;
  private index: NoteIndex;
  private getSettings: () => AppleNotesSettings;
  private callbacks: FoldersPaneCallbacks;
  private scrollEl: HTMLElement;
  private accountCollapsed = false;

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

    this.el = createDiv({ cls: "an-folders-pane" });

    const headerEl = this.el.createDiv({ cls: "an-folders-header" });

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

    // Mobile floating bottom bar: Liquid Glass Search pill + New Note button
    const bottomBar = this.el.createDiv({
      cls: "an-mobile-bottom-bar an-mobile-folders-bottom",
    });

    const searchPill = bottomBar.createDiv({ cls: "an-mobile-search-pill" });
    const searchIcon = searchPill.createSpan({ cls: "an-search-inline-icon" });
    setSvgIcon(searchIcon, ICONS.search);

    const searchInput = searchPill.createEl("input", {
      type: "text",
      cls: "an-search-input",
      attr: { placeholder: "Search" },
    });
    searchInput.addEventListener("input", () => {
      const val = searchInput.value;
      if (val.length > 0) {
        searchInput.value = "";
        this.callbacks.onSearchFromFolders(val);
      }
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const val = searchInput.value;
        searchInput.value = "";
        this.callbacks.onSearchFromFolders(val);
      }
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
        .setTitle("Open Obsidian Sidebar")
        .setIcon("panel-left")
        .onClick(() => this.callbacks.onOpenObsidianDrawer())
    );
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

    // Mobile-only large title ("Folders"), hidden on desktop
    this.scrollEl.createDiv({
      cls: "an-mobile-folders-title",
      text: "Folders",
    });

    const sectionLabel =
      settings.accountLabel.trim() || this.app.vault.getName() || "Notes";
    const sectionHeader = this.scrollEl.createDiv({
      cls: "an-folders-section-header",
    });
    sectionHeader.createDiv({
      cls: "an-folders-section-title",
      text: sectionLabel,
    });
    const sectionChevron = sectionHeader.createSpan({
      cls: `an-folders-section-chevron${this.accountCollapsed ? " is-collapsed" : ""}`,
    });
    setSvgIcon(sectionChevron, ICONS.chevronDown);
    sectionHeader.addEventListener("click", () => {
      if (!this.el.ownerDocument.body.classList.contains("an-compact-mode")) return;
      this.accountCollapsed = !this.accountCollapsed;
      this.render();
    });

    // Desktop drop target on section header to un-nest a dragged subfolder back to vault root
    sectionHeader.addEventListener("dragover", (e) => {
      const draggedFolderPath = draggedFolderIn(this.scrollEl);
      if (
        draggedFolderPath &&
        canNestFolder(draggedFolderPath, FOLDER_ROOT_ID) &&
        e.dataTransfer?.types.includes("text/x-an-folder-path")
      ) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        sectionHeader.addClass("is-drop-target");
      }
    });
    sectionHeader.addEventListener("dragleave", () => {
      sectionHeader.removeClass("is-drop-target");
    });
    sectionHeader.addEventListener("drop", (e) => {
      sectionHeader.removeClass("is-drop-target");
      const folderPath =
        e.dataTransfer?.getData("text/x-an-folder-path") ||
        draggedFolderIn(this.scrollEl);
      if (folderPath && canNestFolder(folderPath, FOLDER_ROOT_ID)) {
        e.preventDefault();
        this.callbacks.onDropFolder(folderPath, FOLDER_ROOT_ID, "inside");
      }
    });

    const tree = this.index.getFolderTree();
    const collapsed = new Set(settings.collapsedFolders);
    const isCompact = this.callbacks.isCompactMode();

    if (!this.accountCollapsed) {
      const listGroupEl = this.scrollEl.createDiv({
        cls: "an-folders-list-group",
      });

      const renderNodes = (nodes: FolderTreeItem[]) => {
        for (const node of nodes) {
          this.renderRow(listGroupEl, node, collapsed, isCompact);
          // On mobile/compact mode, nested subfolders live on the next screen
          // (inside the parent folder's Notes List) instead of inline disclosure trees.
          if (!isCompact && node.hasChildren && !collapsed.has(node.id)) {
            renderNodes(node.children);
          }
        }
      };

      renderNodes(tree);
    }

    this.scrollEl.scrollTop = scrollTop;
  }

  private renderRow(
    container: HTMLElement,
    node: FolderTreeItem,
    collapsed: Set<string>,
    isCompact: boolean
  ): void {
    const settings = this.getSettings();
    const isSelected = settings.selectedFolderId === node.id;

    const row = container.createDiv({
      cls: `an-folder-row${isSelected ? " is-selected" : ""}`,
      attr: {
        "data-folder-id": node.id,
      },
    });

    if (!isCompact && node.depth > 0) {
      row.setCssProps({ "--an-folder-depth": String(node.depth) });
      row.setCssStyles({ paddingLeft: `${10 + node.depth * 16}px` });
    }

    // Disclosure chevron (desktop 3-pane tree only)
    const chevronEl = row.createSpan({ cls: "an-folder-chevron" });
    if (!isCompact && node.hasChildren) {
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

    attachFolderMouseDrag(row, this.scrollEl, node.name, this.callbacks.onDropFolder);
    if (!node.isVirtual && node.folder) {
      attachMobileFolderTouchDrag({
        row,
        sourcePath: node.id,
        folderName: node.name,
        scrollContainer: this.scrollEl,
        isCompactMode: () => this.callbacks.isCompactMode(),
        resolveDropTarget: (clientX, clientY) => {
          const els = this.el.ownerDocument.elementsFromPoint(clientX, clientY);
          for (const el of els) {
            if (!isHtmlElement(el)) continue;
            const targetRow = el.closest<HTMLElement>(
              ".an-folders-pane .an-folder-row[data-folder-id]"
            );
            if (targetRow && targetRow !== row) {
              return getFolderRowDrop(node.id, targetRow, clientY);
            }
            const headerHit = el.closest<HTMLElement>(
              ".an-folders-pane .an-folders-section-header"
            );
            if (headerHit && canNestFolder(node.id, FOLDER_ROOT_ID)) {
              return { targetEl: headerHit, targetFolderId: FOLDER_ROOT_ID, placement: "inside" };
            }
          }
          return null;
        },
        onDrop: this.callbacks.onDropFolder,
      });
    }

    // Notes can also be dragged from the notes list into this folder.
    row.addEventListener("dragover", e => {
      if (node.id !== FOLDER_ALL_ID && e.dataTransfer?.types.includes("text/x-an-note-path")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        row.addClass("is-drop-target");
      }
    });
    row.addEventListener("drop", e => {
      if (node.id !== FOLDER_ALL_ID) {
        const notePath = e.dataTransfer?.getData("text/x-an-note-path");
        const targetFolder =
          node.id === FOLDER_ROOT_ID ? this.app.vault.getRoot() : node.folder;
        if (notePath && targetFolder) {
          e.preventDefault();
          this.callbacks.onMoveNoteToFolder(notePath, targetFolder);
        }
      }
    });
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
          .setTitle("Move Folder…")
          .setIcon("folder-input")
          .onClick(() => this.callbacks.onMoveFolderPrompt(folder))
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
      onSubmit: (name) => {
        void this.createFolder(parentPath, name);
      },
    }).open();
  }

  private async createFolder(parentPath: string, name: string): Promise<void> {
    const sanitized = name.replace(/[\\/]/g, "-").trim();
    if (!sanitized) return;
    const fullPath = parentPath ? `${parentPath}/${sanitized}` : sanitized;
    try {
      await this.app.vault.createFolder(fullPath);
      this.callbacks.onSelectFolder(fullPath);
    } catch (err) {
      new Notice(`Could not create folder: ${String(err)}`);
    }
  }

  private promptRenameFolder(folder: TFolder): void {
    new TextPromptModal(this.app, {
      title: "Rename Folder",
      initialValue: folder.name,
      confirmLabel: "Rename",
      onSubmit: (newName) => {
        void this.renameFolder(folder, newName);
      },
    }).open();
  }

  private async renameFolder(folder: TFolder, newName: string): Promise<void> {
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
  }
}
