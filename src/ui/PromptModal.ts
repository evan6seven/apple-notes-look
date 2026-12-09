import { App, FuzzySuggestModal, Modal, Setting, TFolder } from "obsidian";
import { FOLDER_ROOT_ID } from "../types";

export class TextPromptModal extends Modal {
  private titleText: string;
  private placeholder: string;
  private initialValue: string;
  private confirmLabel: string;
  private onSubmit: (value: string) => void;

  constructor(
    app: App,
    options: {
      title: string;
      placeholder?: string;
      initialValue?: string;
      confirmLabel?: string;
      onSubmit: (value: string) => void;
    }
  ) {
    super(app);
    this.titleText = options.title;
    this.placeholder = options.placeholder ?? "";
    this.initialValue = options.initialValue ?? "";
    this.confirmLabel = options.confirmLabel ?? "Save";
    this.onSubmit = options.onSubmit;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("an-prompt-modal");

    contentEl.createEl("h3", { text: this.titleText });

    let value = this.initialValue;
    const inputSetting = new Setting(contentEl).addText((text) => {
      text.setPlaceholder(this.placeholder);
      text.setValue(this.initialValue);
      text.onChange((v) => {
        value = v;
      });
      window.setTimeout(() => {
        text.inputEl.focus();
        text.inputEl.select();
      }, 10);
      text.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const trimmed = value.trim();
          if (trimmed) {
            this.close();
            this.onSubmit(trimmed);
          }
        }
      });
    });
    inputSetting.settingEl.addClass("an-prompt-input-setting");

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => this.close())
      )
      .addButton((btn) =>
        btn
          .setButtonText(this.confirmLabel)
          .setCta()
          .onClick(() => {
            const trimmed = value.trim();
            if (trimmed) {
              this.close();
              this.onSubmit(trimmed);
            }
          })
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface FolderChoice {
  id: string;
  label: string;
  folder: TFolder;
}

export class MoveToFolderModal extends FuzzySuggestModal<FolderChoice> {
  private choices: FolderChoice[];
  private onChoose: (folder: TFolder) => void;

  constructor(
    app: App,
    rootLabel: string,
    isExcluded: (path: string) => boolean,
    onChoose: (folder: TFolder) => void,
    options?: { placeholder?: string; excludeSubtreePath?: string }
  ) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder(options?.placeholder ?? "Move note to folder…");

    const excludeSubtree = options?.excludeSubtreePath;
    const root = app.vault.getRoot();
    const list: FolderChoice[] = [
      { id: FOLDER_ROOT_ID, label: `${rootLabel} (Root)`, folder: root },
    ];

    const walk = (folder: TFolder) => {
      const children = folder.children
        .filter((c): c is TFolder => c instanceof TFolder)
        .filter((c) => !isExcluded(c.path))
        .filter(
          (c) =>
            !excludeSubtree ||
            (c.path !== excludeSubtree &&
              !c.path.startsWith(`${excludeSubtree}/`))
        )
        .sort((a, b) => a.path.localeCompare(b.path));
      for (const child of children) {
        list.push({ id: child.path, label: child.path, folder: child });
        walk(child);
      }
    };
    walk(root);
    this.choices = list;
  }

  getItems(): FolderChoice[] {
    return this.choices;
  }

  getItemText(item: FolderChoice): string {
    return item.label;
  }

  onChooseItem(item: FolderChoice): void {
    this.onChoose(item.folder);
  }
}
