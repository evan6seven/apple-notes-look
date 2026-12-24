# Apple Notes Look

A plugin for [Obsidian](https://obsidian.md) (desktop & mobile) that gives your workspace a three-pane layout inspired by Apple Notes while preserving Obsidian's native Markdown editing, LiveSync compatibility, and Obsidian Bases support.

This is an independent community plugin. It is not affiliated with or endorsed by Apple or Obsidian.

## Features

- **3-pane macOS Tahoe Liquid Glass layout**: Resizable **Folders**, **Notes List**, and **Editor** panes with floating frosted-glass circular buttons and pill controls, plus full Light and Dark mode support.
- **Instant toggle to standard Obsidian**: Switch back and forth at any time via the ribbon icon, Command Palette (`Apple Notes Look: Toggle Apple Notes Mode`), or the `•••` menu without altering your saved Obsidian workspace layout.
- **Folders sidebar**: Live note counts, collapsible nested folders, automatic hiding of your attachment folder, folder creation/renaming/deletion, and drag-and-drop moving of notes into folders.
  - Drag a folder to the top or bottom edge of a sibling to change their order. A line marks the insertion point. Drop on the center to nest it. On touchscreens, press and hold to start dragging.
- **Rich middle notes list**:
  - Right-click a note or open **Note Actions** to choose **Pin Everywhere** or **Pin in Folder Only**. Both use the collapsible **Pinned** section. A folder-only pin follows the note when moved and leaves it in the regular list in All Notes and ancestor folders. Choosing the other pin type switches the scope.
  - Markdown notes store the pin in YAML frontmatter (`pinned: true` or `pinned-in-folder: true`). Bases store pins in plugin settings.
  - Date-grouped sections (`Today`, `Yesterday`, `Previous 7 Days`, `Previous 30 Days`, month/year) with sorting by Date Edited, Date Created, or Title.
  - Plain-text preview snippets, folder badges, right-aligned image thumbnails, warm-yellow selection highlight, and keyboard navigation (`↑` / `↓` / `Enter`).
- **Apple Notes editor styling**:
  - Centered edited/created timestamp above Obsidian's Inline Title (click the timestamp to toggle between edited and created dates).
  - The properties panel appears when a note has a visible property. Both pin properties stay hidden. Other properties follow Obsidian’s display setting by default. Toggle **Show Properties** in Note Actions to hide or show the panel in Apple Notes mode.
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
- `Pin / Unpin Active Note Everywhere`
- `Pin / Unpin Active Note in Folder Only`

Obsidian's **Search: Search in all files** shortcut (`⌘⇧F` / `Ctrl+Shift+F`, or your custom hotkey) automatically focuses Apple Notes search while Apple Notes mode is active.

## Development

```bash
npm install
npm run build
```

`npm run build` is the community build. It uses Obsidian’s bundled icons and generates the root `main.js` for releases.

For local testing with a compatible icon module stored in a separate private GitHub repository, set `OBSIDIAN_VAULT_PATH` and `APPLE_NOTES_LOOK_PRIVATE_ICONS_REPO` (for example `owner/repo` or `owner/repo:path/to/icons.ts`, authenticated locally via `gh` CLI or `GH_TOKEN`) in your environment or `.env.local` and run `npm run build:private`. It fetches the module directly from GitHub without a local checkout and builds straight into `<OBSIDIAN_VAULT_PATH>/.obsidian/plugins/apple-notes-look/`. (You can still pass a local file path via `APPLE_NOTES_LOOK_PRIVATE_ICONS` as a fallback.) The private icon module and its assets are not distributed with this repository and must not be included in a public release. Both builds use the same plugin ID and settings; install only one per vault.

> Note for future Community Plugins store installs: once published, we may add `data-an-icon` CSS hooks so custom icons can optionally be loaded via a vault-synced CSS snippet (`mask-image`) without needing a local private build.

To deploy the community build directly into a local test vault during development, create a `.env.local` file (gitignored):

```bash
OBSIDIAN_VAULT_PATH=~/Obsidian/MyVault
```

Then run:

```bash
npm run deploy
```

## Releases

Run `npm run release` from a clean, pushed branch. The script previews each available version and asks which number to increase. The year changes only when you choose it.

- **1 (year)** appears only when the local calendar year is newer than the first number. In 2027, it changes `26.1.4` to `27.0.0`.
- **2 (minor)** changes `26.1.4` to `26.2.0` and resets the patch number.
- **3 (patch)** changes `26.1.4` to `26.1.5`.
- **0 (keep)** keeps the current version (e.g. `26.1.4`), syncing `versions.json` if `minAppVersion` changed and moving the existing tag to re-run the GitHub release.

Use `npm run release -- --dry-run` to preview the release. Pass `keep`, `major` (year), `minor`, or `patch` after `--` to skip the prompt. The same year restriction applies to `major`. An explicit `X.Y.Z` or a manually prepared, untagged version bypasses the menu.

The Obsidian manifest and Git tags always use three numbers. GitHub release titles omit a trailing `.0`, so `26.2.0` appears as `26.2` and `26.2.1` appears in full.

## License

[MIT](LICENSE)

The Back and More icons in the community build are from [Heroicons](https://github.com/tailwindlabs/heroicons) (MIT). The copyright and license are included in the JavaScript bundle.
