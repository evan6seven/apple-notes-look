# Apple Notes Look

A plugin for [Obsidian](https://obsidian.md) (desktop & mobile) that transforms your workspace into a macOS / iOS Apple Notes interface while preserving Obsidian's native Markdown editing, LiveSync compatibility, and Obsidian Bases support.

## Features

- **3-pane macOS Tahoe Liquid Glass layout**: Resizable **Folders**, **Notes List**, and **Editor** panes with floating frosted-glass circular buttons and pill controls, plus full Light and Dark mode support.
- **Instant toggle to standard Obsidian**: Switch back and forth at any time via the ribbon icon, Command Palette (`Apple Notes Look: Toggle Apple Notes Mode`), or the `•••` menu without altering your saved Obsidian workspace layout.
- **Folders sidebar**: Live note counts, collapsible nested folders, automatic hiding of your attachment folder, folder creation/renaming/deletion, and drag-and-drop moving of notes into folders.
  - Drag a folder to the top or bottom edge of a sibling to change their order. A line marks the insertion point. Drop on the center to nest it. On touchscreens, press and hold to start dragging.
- **Rich middle notes list**:
  - Collapsible **Pinned** section backed by YAML frontmatter (`pinned: true`) so pinned notes sync cleanly across devices.
  - Date-grouped sections (`Today`, `Yesterday`, `Previous 7 Days`, `Previous 30 Days`, month/year) with sorting by Date Edited, Date Created, or Title.
  - Plain-text preview snippets, folder badges, right-aligned image thumbnails, warm-yellow selection highlight, and keyboard navigation (`↑` / `↓` / `Enter`).
- **Apple Notes editor styling**:
  - Centered edited/created timestamp above Obsidian's Inline Title (click the timestamp to toggle between edited and created dates).
  - The properties panel appears when a note has a visible property. The `pinned` row stays hidden. Other properties follow Obsidian’s display setting by default. Toggle **Show Properties** in Note Actions to hide or show the panel in Apple Notes mode.
  - **Back**, immediately left of **Checklist**, opens the previous location in the active tab. In compact mode, it’s in the bottom toolbar. **Back to Notes** in the header returns to the notes list.
  - Apple Notes-matched typography, charcoal text color, circular yellow checkboxes, amber-gold links, and clean heading spacing—while keeping Obsidian's native editor untouched.
  - Floating toolbar for **New Note**, **Checklist**, **Insert Table**, **Attach File**, **Note Actions**, and expandable inline **Search**.
- **Obsidian Bases (`.base`) compatibility**: Bases appear alongside your notes in folders and search, open cleanly beneath the floating toolbar, and switch seamlessly back to Markdown notes on click.

## Installation

### From Community Plugins (once published)
1. Open **Settings → Community plugins** in Obsidian.
2. Search for **Apple Notes Look**, click **Install**, and enable it.

### Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/evan6seven/apple-notes-look/releases).
2. Copy them into `<YourVault>/.obsidian/plugins/apple-notes-look/`.
3. Reload Obsidian and enable **Apple Notes Look** in **Settings → Community plugins**.

## Commands

- `Toggle Apple Notes Mode`
- `Toggle Folders Sidebar`
- `New Note in Current Folder`
- `Pin / Unpin Active Note`

Obsidian's **Search: Search in all files** shortcut (`⌘⇧F` / `Ctrl+Shift+F`, or your custom hotkey) automatically focuses Apple Notes search while Apple Notes mode is active.

## Development

```bash
npm install
npm run build
```

To deploy directly into a local test vault during development, create a `.env.local` file (gitignored):

```bash
OBSIDIAN_VAULT_PATH=~/Obsidian/MyVault
```

Then run:

```bash
npm run deploy
```

## License

[MIT](LICENSE)
