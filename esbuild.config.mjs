import esbuild from "esbuild";
import process from "node:process";
import { copyFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import builtins from "builtin-modules";

const prod = process.argv[2] === "production";
const privateBuild = process.argv.includes("--private-icons");
if (privateBuild && !prod) throw new Error("Private icons require a production build.");

const publicIconModule = resolve("src/utils/icons");
const privateOutput = ".local-build/private";
const plugins = [];

if (privateBuild) {
  const iconSource = resolve(
    process.env.APPLE_NOTES_LOOK_PRIVATE_ICONS || join(homedir(), ".config/apple-notes-look/icons.ts")
  );
  if (!(await stat(iconSource).catch(() => null))?.isFile()) {
    throw new Error("Private icon source missing. Set APPLE_NOTES_LOOK_PRIVATE_ICONS to your local icons module.");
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
    ...builtins,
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
    await context.rebuild();
    if (privateBuild) {
      await Promise.all(["manifest.json", "styles.css"].map(file => copyFile(file, join(privateOutput, file))));
    }
  } finally {
    await context.dispose();
  }
} else {
  await context.watch();
}
