import fs from "fs";
import path from "path";
import os from "os";

function loadLocalVaultPath() {
  if (process.env.OBSIDIAN_VAULT_PATH) {
    return process.env.OBSIDIAN_VAULT_PATH;
  }
  const envFile = path.resolve(".env.local");
  if (fs.existsSync(envFile)) {
    const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const match = line.match(/^\s*OBSIDIAN_VAULT_PATH\s*=\s*(.+?)\s*$/);
      if (match) {
        return match[1].replace(/^["']|["']$/g, "");
      }
    }
  }
  return null;
}

const rawVault = loadLocalVaultPath();
if (!rawVault) {
  console.error(
    "Set OBSIDIAN_VAULT_PATH in your environment or .env.local (e.g. OBSIDIAN_VAULT_PATH=~/Obsidian/MyVault)"
  );
  process.exit(1);
}

const expandedVault = rawVault.startsWith("~")
  ? path.join(os.homedir(), rawVault.slice(1))
  : path.resolve(rawVault);

const vaultPluginDir = path.join(
  expandedVault,
  ".obsidian",
  "plugins",
  "apple-notes-look"
);

fs.mkdirSync(vaultPluginDir, { recursive: true });

for (const file of ["main.js", "manifest.json", "styles.css"]) {
  const src = path.resolve(file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(vaultPluginDir, file));
    console.log(`Copied ${file} -> ${vaultPluginDir}`);
  }
}
