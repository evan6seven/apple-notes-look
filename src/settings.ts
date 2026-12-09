import { App, PluginSettingTab, Setting } from "obsidian";
import type AppleNotesPlugin from "./main";
import { SortField } from "./types";

export class AppleNotesSettingTab extends PluginSettingTab {
  private plugin: AppleNotesPlugin;

  constructor(app: App, plugin: AppleNotesPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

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
      .setName("Hide all frontmatter properties")
      .setDesc(
        "Hide the entire Obsidian Properties block in Apple Notes mode. When off, only the `pinned` property stays hidden."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.hideAllProperties)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ hideAllProperties: value });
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
