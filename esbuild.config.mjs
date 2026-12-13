import esbuild from "esbuild";
import process from "node:process";
import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { builtinModules } from "node:module";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const prod = process.argv[2] === "production";
const privateBuild = process.argv.includes("--private-icons");
if (privateBuild && !prod) throw new Error("Private icons require a production build.");

function expandHome(rawPath) {
  if (rawPath === "~") return homedir();
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return join(homedir(), rawPath.slice(2));
  }
  return resolve(rawPath);
}

async function readEnvValue(name) {
  if (process.env[name]?.trim()) return process.env[name].trim();
  const envContent = await readFile(resolve(".env.local"), "utf8").catch(() => null);
  if (!envContent) return null;
  const pattern = new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`);
  for (const line of envContent.split(/\r?\n/)) {
    const match = line.match(pattern);
    if (match) return match[1].replace(/^["']|["']$/g, "");
  }
  return null;
}

function parseGitHubIconSpec(rawSpec) {
  let spec = rawSpec.trim();
  let ref = null;
  let filePath = "icons.ts";

  const blobMatch = spec.match(
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/blob\/([^/\s]+)\/(.+)$/
  );
  if (blobMatch) {
    return { owner: blobMatch[1], repo: blobMatch[2], ref: blobMatch[3], filePath: blobMatch[4] };
  }

  spec = spec
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/^git@github\.com:/, "")
    .replace(/\.git(?=@|:|$)/, "");

  const atIndex = spec.lastIndexOf("@");
  if (atIndex > 0) {
    ref = spec.slice(atIndex + 1).trim() || null;
    spec = spec.slice(0, atIndex);
  }

  const colonIndex = spec.indexOf(":");
  if (colonIndex > 0) {
    filePath = spec.slice(colonIndex + 1).replace(/^\/+/, "") || "icons.ts";
    spec = spec.slice(0, colonIndex);
  }

  const parts = spec.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length < 2) {
    throw new Error(
      `Invalid APPLE_NOTES_LOOK_PRIVATE_ICONS_REPO "${rawSpec}". Use "owner/repo", "owner/repo:path/to/icons.ts", or a GitHub URL.`
    );
  }

  const [owner, repo, ...rest] = parts;
  if (rest.length > 0 && colonIndex < 0) {
    filePath = rest.join("/");
  }
  return { owner, repo, ref, filePath };
}

async function fetchPrivateIconsFromGitHub(rawSpec) {
  const { owner, repo, ref, filePath } = parseGitHubIconSpec(rawSpec);
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const endpoint = `repos/${owner}/${repo}/contents/${encodedPath}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`;

  try {
    const { stdout } = await execFileAsync(
      "gh",
      ["api", "-H", "Accept: application/vnd.github.raw+json", endpoint],
      { maxBuffer: 5 * 1024 * 1024 }
    );
    return { source: stdout, label: `${owner}/${repo}:${filePath}${ref ? `@${ref}` : ""}` };
  } catch (ghErr) {
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    if (!token) {
      const detail = ghErr?.stderr?.trim() || ghErr?.message || String(ghErr);
      throw new Error(
        `Could not fetch private icons from GitHub (${owner}/${repo}:${filePath}) via gh CLI. ` +
          `Authenticate with "gh auth login" or set GH_TOKEN/GITHUB_TOKEN. (${detail})`
      );
    }
    const res = await fetch(`https://api.github.com/${endpoint}`, {
      headers: {
        Accept: "application/vnd.github.raw+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "apple-notes-look-build",
      },
    });
    if (!res.ok) {
      throw new Error(
        `GitHub API request failed (${res.status} ${res.statusText}) for ${owner}/${repo}:${filePath}.`
      );
    }
    return { source: await res.text(), label: `${owner}/${repo}:${filePath}${ref ? `@${ref}` : ""}` };
  }
}

const publicIconModule = resolve("src/utils/icons");
let privateOutput = null;
const plugins = [];

if (privateBuild) {
  const rawVaultPath = await readEnvValue("OBSIDIAN_VAULT_PATH");
  if (!rawVaultPath) {
    throw new Error(
      "OBSIDIAN_VAULT_PATH is required for private builds. Set it in your environment or .env.local (e.g. OBSIDIAN_VAULT_PATH=~/Obsidian/MyVault)."
    );
  }
  const manifest = JSON.parse(await readFile(resolve("manifest.json"), "utf8"));
  privateOutput = join(expandHome(rawVaultPath), ".obsidian", "plugins", manifest.id);

  const rawIconRepo = await readEnvValue("APPLE_NOTES_LOOK_PRIVATE_ICONS_REPO");
  if (rawIconRepo) {
    const { source, label } = await fetchPrivateIconsFromGitHub(rawIconRepo);
    console.log(`Loaded private icons from GitHub -> ${label}`);
    plugins.push({
      name: "private-github-icons",
      setup(build) {
        build.onResolve({ filter: /(?:^|\/)icons$/ }, (args) => {
          if (resolve(args.resolveDir, args.path) === publicIconModule) {
            return { path: label, namespace: "private-github-icons" };
          }
        });
        build.onLoad({ filter: /.*/, namespace: "private-github-icons" }, () => ({
          contents: source,
          loader: "ts",
          resolveDir: resolve("src/utils"),
        }));
      },
    });
  } else {
    const rawIconSource = await readEnvValue("APPLE_NOTES_LOOK_PRIVATE_ICONS");
    const iconSource = rawIconSource
      ? expandHome(rawIconSource)
      : join(homedir(), ".config/apple-notes-look/icons.ts");
    if (!(await stat(iconSource).catch(() => null))?.isFile()) {
      throw new Error(
        "Private icon source missing. Set APPLE_NOTES_LOOK_PRIVATE_ICONS_REPO (e.g. owner/repo) or APPLE_NOTES_LOOK_PRIVATE_ICONS in your environment or .env.local."
      );
    }
    plugins.push({
      name: "private-local-icons",
      setup(build) {
        build.onResolve({ filter: /(?:^|\/)icons$/ }, (args) => {
          if (resolve(args.resolveDir, args.path) === publicIconModule) return { path: iconSource };
        });
      },
    });
  }
}

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinModules,
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  plugins,
  outfile: privateBuild ? join(privateOutput, "main.js") : "main.js",
});

if (prod) {
  try {
    if (privateBuild) {
      await mkdir(privateOutput, { recursive: true });
    }
    await context.rebuild();
    if (privateBuild) {
      await Promise.all(["manifest.json", "styles.css"].map(file => copyFile(file, join(privateOutput, file))));
      console.log(`Built private plugin bundle -> ${privateOutput}`);
    }
  } finally {
    await context.dispose();
  }
} else {
  await context.watch();
}
