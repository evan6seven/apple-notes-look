# Local Obsidian Vault Builds

After every change to plugin code, styles, or `manifest.json`, check whether `OBSIDIAN_VAULT_PATH` is configured in the environment or `.env.local`. Whenever it is set, automatically build and install to that vault before finishing:

- Run `npm run build:private` if `APPLE_NOTES_LOOK_PRIVATE_ICONS_REPO` or `APPLE_NOTES_LOOK_PRIVATE_ICONS` is also set (in the environment or `.env.local`).
- Otherwise run `npm run deploy`.
