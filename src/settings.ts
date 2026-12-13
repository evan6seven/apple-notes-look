import { App, PluginSettingTab, Setting } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type AppleNotesPlugin from "./main";
import { SortField } from "./types";

type SettingControlKey =
  | "enabled"
  | "accountLabel"
  | "allNotesLabel"
  | "rootFolderLabel"
  | "sortBy"
  | "groupByDate"
  | "includeSubfolderNotes"
  | "hideAttachmentFolder"
  | "excludedFolders"
  | "showProperties"
  | "showRibbonInAppleNotesMode";

export class AppleNotesSettingTab extends PluginSettingTab {
  private plugin: AppleNotesPlugin;

  constructor(app: App, plugin: AppleNotesPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getSettingDefinitions(): SettingDefinitionItem<SettingControlKey>[] {
    return [
      {
        name: "Apple Notes mode",
        desc: "Transform the workspace into a 3-pane Apple Notes layout. You can also toggle this via the ribbon icon or command palette.",
        control: { type: "toggle", key: "enabled" },
      },
      {
        type: "group",
        heading: "Labels",
        items: [
          {
            name: "Account header label",
            desc: "Section heading above the folder list. Leave empty to use your vault name.",
            control: {
              type: "text",
              key: "accountLabel",
              placeholder: this.app.vault.getName(),
            },
          },
          {
            name: "All notes label",
            desc: "Name of the top virtual folder showing every note (e.g., “All Notes” or “All iCloud”).",
            control: {
              type: "text",
              key: "allNotesLabel",
              placeholder: "All Notes",
            },
          },
          {
            name: "Root notes folder label",
            desc: "Display name for notes stored directly in the vault root.",
            control: {
              type: "text",
              key: "rootFolderLabel",
              placeholder: "Notes",
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Note list & folders",
        items: [
          {
            name: "Sort notes by",
            desc: "Default sort field for the middle notes list.",
            control: {
              type: "dropdown",
              key: "sortBy",
              options: {
                mtime: "Date Edited",
                ctime: "Date Created",
                title: "Title",
              },
            },
          },
          {
            name: "Group notes by date",
            desc: "Show Today, Yesterday, Previous 7 Days, Previous 30 Days, and month/year headers.",
            control: { type: "toggle", key: "groupByDate" },
          },
          {
            name: "Include subfolder notes",
            desc: "When selecting a parent folder, also show notes from its subfolders.",
            control: { type: "toggle", key: "includeSubfolderNotes" },
          },
          {
            name: "Hide Obsidian attachment folder",
            desc: "Automatically exclude your vault’s configured attachment folder from the sidebar.",
            control: { type: "toggle", key: "hideAttachmentFolder" },
          },
          {
            name: "Excluded folders",
            desc: "Additional folder paths to hide from the sidebar and All Notes (one per line).",
            control: {
              type: "textarea",
              key: "excludedFolders",
              placeholder: "Templates\nRecently Deleted",
              rows: 3,
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Editor & appearance",
        items: [
          {
            name: "Show note properties",
            desc: "Use Obsidian’s property display setting in Apple Notes mode.",
            control: { type: "toggle", key: "showProperties" },
          },
          {
            name: "Keep Obsidian ribbon visible",
            desc: "Keep Obsidian’s far-left icon bar visible while Apple Notes Mode is active.",
            control: { type: "toggle", key: "showRibbonInAppleNotesMode" },
          },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    switch (key as SettingControlKey) {
      case "enabled":
        return this.plugin.settings.enabled;
      case "accountLabel":
        return this.plugin.settings.accountLabel;
      case "allNotesLabel":
        return this.plugin.settings.allNotesLabel;
      case "rootFolderLabel":
        return this.plugin.settings.rootFolderLabel;
      case "sortBy":
        return this.plugin.settings.sortBy;
      case "groupByDate":
        return this.plugin.settings.groupByDate;
      case "includeSubfolderNotes":
        return this.plugin.settings.includeSubfolderNotes;
      case "hideAttachmentFolder":
        return this.plugin.settings.hideAttachmentFolder;
      case "excludedFolders":
        return this.plugin.settings.excludedFolders.join("\n");
      case "showProperties":
        return this.plugin.settings.showProperties;
      case "showRibbonInAppleNotesMode":
        return this.plugin.settings.showRibbonInAppleNotesMode;
      default:
        return undefined;
    }
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key as SettingControlKey) {
      case "enabled":
        await this.plugin.setAppleNotesMode(Boolean(value));
        break;
      case "accountLabel":
        await this.plugin.updateSettings({
          accountLabel: typeof value === "string" ? value : "",
        });
        break;
      case "allNotesLabel":
        await this.plugin.updateSettings({
          allNotesLabel:
            (typeof value === "string" ? value.trim() : "") || "All Notes",
        });
        break;
      case "rootFolderLabel":
        await this.plugin.updateSettings({
          rootFolderLabel:
            (typeof value === "string" ? value.trim() : "") || "Notes",
        });
        this.plugin.rebuildIndex();
        break;
      case "sortBy":
        if (value === "mtime" || value === "ctime" || value === "title") {
          await this.plugin.updateSettings({ sortBy: value });
        }
        break;
      case "groupByDate":
        await this.plugin.updateSettings({ groupByDate: Boolean(value) });
        break;
      case "includeSubfolderNotes":
        await this.plugin.updateSettings({
          includeSubfolderNotes: Boolean(value),
        });
        break;
      case "hideAttachmentFolder":
        await this.plugin.updateSettings({
          hideAttachmentFolder: Boolean(value),
        });
        this.plugin.rebuildIndex();
        break;
      case "excludedFolders": {
        const list = (typeof value === "string" ? value : "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        await this.plugin.updateSettings({ excludedFolders: list });
        this.plugin.rebuildIndex();
        break;
      }
      case "showProperties":
        await this.plugin.updateSettings({ showProperties: Boolean(value) });
        break;
      case "showRibbonInAppleNotesMode":
        await this.plugin.updateSettings({
          showRibbonInAppleNotesMode: Boolean(value),
        });
        break;
    }
  }

  // Fallback for Obsidian versions older than 1.13.0.
  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Apple Notes mode")
      .setDesc(
        "Transform the workspace into a 3-pane Apple Notes layout. You can also toggle this via the ribbon icon or command palette."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enabled)
          .onChange(async (value) => {
            await this.plugin.setAppleNotesMode(value);
          })
      );

    new Setting(containerEl).setName("Labels").setHeading();

    new Setting(containerEl)
      .setName("Account header label")
      .setDesc("Section heading above the folder list. Leave empty to use your vault name.")
      .addText((text) =>
        text
          .setPlaceholder(this.app.vault.getName())
          .setValue(this.plugin.settings.accountLabel)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ accountLabel: value });
          })
      );

    new Setting(containerEl)
      .setName("All notes label")
      .setDesc("Name of the top virtual folder showing every note (e.g., “All Notes” or “All iCloud”).")
      .addText((text) =>
        text
          .setPlaceholder("All Notes")
          .setValue(this.plugin.settings.allNotesLabel)
          .onChange(async (value) => {
            await this.plugin.updateSettings({
              allNotesLabel: value.trim() || "All Notes",
            });
          })
      );

    new Setting(containerEl)
      .setName("Root notes folder label")
      .setDesc("Display name for notes stored directly in the vault root.")
      .addText((text) =>
        text
          .setPlaceholder("Notes")
          .setValue(this.plugin.settings.rootFolderLabel)
          .onChange(async (value) => {
            await this.plugin.updateSettings({
              rootFolderLabel: value.trim() || "Notes",
            });
            this.plugin.rebuildIndex();
          })
      );

    new Setting(containerEl).setName("Note list & folders").setHeading();

    new Setting(containerEl)
      .setName("Sort notes by")
      .setDesc("Default sort field for the middle notes list.")
      .addDropdown((dd) =>
        dd
          .addOption("mtime", "Date Edited")
          .addOption("ctime", "Date Created")
          .addOption("title", "Title")
          .setValue(this.plugin.settings.sortBy)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ sortBy: value as SortField });
          })
      );

    new Setting(containerEl)
      .setName("Group notes by date")
      .setDesc("Show Today, Yesterday, Previous 7 Days, Previous 30 Days, and month/year headers.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.groupByDate)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ groupByDate: value });
          })
      );

    new Setting(containerEl)
      .setName("Include subfolder notes")
      .setDesc("When selecting a parent folder, also show notes from its subfolders.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.includeSubfolderNotes)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ includeSubfolderNotes: value });
          })
      );

    new Setting(containerEl)
      .setName("Hide Obsidian attachment folder")
      .setDesc("Automatically exclude your vault’s configured attachment folder from the sidebar.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.hideAttachmentFolder)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ hideAttachmentFolder: value });
            this.plugin.rebuildIndex();
          })
      );

    new Setting(containerEl)
      .setName("Excluded folders")
      .setDesc("Additional folder paths to hide from the sidebar and All Notes (one per line).")
      .addTextArea((area) => {
        area
          .setPlaceholder("Templates\nRecently Deleted")
          .setValue(this.plugin.settings.excludedFolders.join("\n"))
          .onChange(async (value) => {
            const list = value
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean);
            await this.plugin.updateSettings({ excludedFolders: list });
            this.plugin.rebuildIndex();
          });
        area.inputEl.rows = 3;
      });

    new Setting(containerEl).setName("Editor & appearance").setHeading();

    new Setting(containerEl)
      .setName("Show note properties")
      .setDesc("Use Obsidian’s property display setting in Apple Notes mode.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showProperties)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ showProperties: value });
          })
      );

    new Setting(containerEl)
      .setName("Keep Obsidian ribbon visible")
      .setDesc("Keep Obsidian’s far-left icon bar visible while Apple Notes Mode is active.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showRibbonInAppleNotesMode)
          .onChange(async (value) => {
            await this.plugin.updateSettings({
              showRibbonInAppleNotesMode: value,
            });
          })
      );
  }
}
