import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function fail(message) {
  console.error(`\nError: ${message}\n`);
  process.exit(1);
}

function run(cmd, args, options = {}) {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    }).trim();
  } catch (err) {
    if (options.allowFailure) return null;
    const stderr = err?.stderr?.toString?.().trim();
    const stdout = err?.stdout?.toString?.().trim();
    const detail = stderr || stdout || err?.message || String(err);
    throw new Error(`${cmd} ${args.join(" ")} failed: ${detail}`);
  }
}

function runInherit(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: "inherit" });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} exited with code ${res.status}`);
  }
}

function parseArgs(argv) {
  let dryRun = false;
  let bumpArg = null;
  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/release.mjs [keep|patch|minor|major|X.Y.Z] [--dry-run]\n" +
          "Choose keep (0), minor (2), or patch (3). Major (1) switches to YY.0.0 when the local year is newer."
      );
      process.exit(0);
    } else if (!bumpArg) {
      bumpArg = arg;
    } else {
      fail(`Unexpected argument: ${arg}`);
    }
  }
  return { dryRun, bumpArg };
}

async function promptForVersion(currentVersion, options) {
  console.log(`\nCurrent version: ${currentVersion}`);
  for (const { key, label, version, detail } of options) {
    const suffix = detail ? ` (${detail})` : "";
    console.log(`  ${key}  ${label.padEnd(5)} → ${version}${suffix}`);
  }
  const keys = options.map(({ key }) => key).join("/");
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `Choose release version [${keys}]: `,
  });
  input.prompt();
  for await (const line of input) {
    const choice = line.trim().toLowerCase();
    const selected = options.find(
      ({ key, name, label, aliases = [] }) =>
        choice === key ||
        choice === name ||
        choice === label.toLowerCase() ||
        aliases.includes(choice)
    );
    if (selected) {
      input.close();
      return selected.version;
    }
    console.log(`Choose an available option [${keys}].`);
    input.prompt();
  }
  fail("No version selected. Release cancelled.");
}

async function computeNextVersion(
  currentVersion,
  bumpArg,
  { existingTagCommit } = {}
) {
  const match = currentVersion.match(SEMVER_RE);
  if (!match) {
    fail(
      `manifest.json version "${currentVersion}" is not valid semver (expected X.Y.Z).`
    );
  }
  const [major, minor, patch] = match.slice(1).map(Number);

  if (bumpArg && SEMVER_RE.test(bumpArg)) {
    return bumpArg;
  }
  const year = new Date().getFullYear() % 100;
  if (major > year) {
    fail(`Version ${currentVersion} is ahead of release year ${year}. Check the system date or specify a version.`);
  }
  const options = [
    { key: "2", name: "minor", label: "Minor", version: `${major}.${minor + 1}.0` },
    { key: "3", name: "patch", label: "Patch", version: `${major}.${minor}.${patch + 1}` },
    {
      key: "0",
      name: "keep",
      label: "Keep",
      aliases: ["current"],
      version: currentVersion,
      detail: existingTagCommit ? "re-release" : undefined,
    },
  ];
  if (major < year) {
    options.unshift({ key: "1", name: "major", label: "Year", version: `${year}.0.0` });
  }
  if (!bumpArg) return promptForVersion(currentVersion, options);
  const normalizedArg = bumpArg.toLowerCase();
  const selected = options.find(
    ({ name, aliases = [] }) => name === normalizedArg || aliases.includes(normalizedArg)
  );
  if (selected) return selected.version;
  if (normalizedArg === "major") {
    fail(`Version ${currentVersion} already uses the current year. Choose keep, minor, or patch.`);
  }
  fail(
    `Invalid version/bump "${bumpArg}". Use ${options.map(({ name }) => name).join(", ")}, or X.Y.Z.`
  );
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8"));
}

function writeJson(filePath, data) {
  fs.writeFileSync(
    path.resolve(filePath),
    `${JSON.stringify(data, null, 2)}\n`,
    "utf8"
  );
}

function parseGitHubRepo(remoteUrl) {
  if (!remoteUrl) return null;
  const ssh = remoteUrl.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  return ssh ? `${ssh[1]}/${ssh[2]}` : null;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function watchReleaseWorkflow(tag, sha, repoSlug) {
  const ghVersion = run("gh", ["--version"], { allowFailure: true });
  if (!ghVersion) {
    console.log(
      "gh CLI not found; skipping live workflow watch. Check GitHub Actions for release progress."
    );
    return;
  }

  console.log(`\nWaiting for GitHub Actions release workflow for ${tag}...`);
  let runInfo = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    sleep(2000);
    const raw = run(
      "gh",
      [
        "run",
        "list",
        "--workflow",
        "release.yml",
        "--limit",
        "5",
        "--json",
        "databaseId,headBranch,headSha,status,url",
      ],
      { allowFailure: true }
    );
    if (!raw) continue;
    try {
      const runs = JSON.parse(raw);
      runInfo = runs.find((r) =>
        sha ? r.headSha === sha && r.headBranch === tag : r.headBranch === tag
      );
      if (runInfo) break;
    } catch {
      // retry
    }
  }

  if (!runInfo) {
    console.log(
      repoSlug
        ? `Workflow run has not appeared yet. Track it at: https://github.com/${repoSlug}/actions/workflows/release.yml`
        : "Workflow run has not appeared yet. Check GitHub Actions."
    );
    return;
  }

  console.log(`Watching workflow run: ${runInfo.url}`);
  runInherit("gh", ["run", "watch", String(runInfo.databaseId), "--exit-status"]);

  if (repoSlug) {
    console.log(
      `\nRelease ${tag} published: https://github.com/${repoSlug}/releases/tag/${tag}`
    );
  }
}

const { dryRun, bumpArg } = parseArgs(process.argv.slice(2));

// 1. Verify git repository & branch state
const insideWorkTree = run("git", ["rev-parse", "--is-inside-work-tree"], {
  allowFailure: true,
});
if (insideWorkTree !== "true") {
  fail("Not inside a git repository.");
}

const branch = run("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], {
  allowFailure: true,
});
if (!branch) {
  fail(
    "Repository is in a detached HEAD state. Check out a pushed branch before releasing."
  );
}

// 2. Fail if there are any uncommitted/untracked local changes
const statusOutput = run("git", ["status", "--porcelain"]);
if (statusOutput) {
  const preview = statusOutput
    .split(/\r?\n/)
    .slice(0, 10)
    .map((line) => `  ${line}`)
    .join("\n");
  fail(
    `Local code is not pushed (working tree has uncommitted changes).\n` +
      `Commit and push your local changes before running a GitHub release.\n\n${preview}`
  );
}

// 3. Fail if current branch has no upstream tracking branch
const upstream = run(
  "git",
  ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
  { allowFailure: true }
);
if (!upstream) {
  fail(
    `Local branch "${branch}" is not pushed (no upstream tracking branch).\n` +
      `Push your branch first: git push -u origin ${branch}`
  );
}

const remote =
  run("git", ["config", `branch.${branch}.remote`], { allowFailure: true }) ||
  upstream.split("/")[0] ||
  "origin";

console.log(`Checking remote sync with ${upstream}...`);
run("git", ["fetch", "--tags", remote]);

// 4. Fail if local branch is ahead (unpushed commits) or behind upstream
const countsRaw = run("git", [
  "rev-list",
  "--left-right",
  "--count",
  `${upstream}...HEAD`,
]);
const [behind, ahead] = countsRaw.split(/\s+/).map(Number);

if (ahead > 0) {
  const plural = ahead === 1 ? "commit" : "commits";
  fail(
    `Local code is not pushed: branch "${branch}" is ahead of ${upstream} by ${ahead} ${plural}.\n` +
      `Push your local commits first (git push) before running a GitHub release.`
  );
}

if (behind > 0) {
  const plural = behind === 1 ? "commit" : "commits";
  fail(
    `Local branch "${branch}" is behind ${upstream} by ${behind} ${plural}.\n` +
      `Pull the latest changes before running a GitHub release.`
  );
}

// 5. Determine target version from manifest.json & existing tags
const manifest = readJson("manifest.json");
const pkg = readJson("package.json");
const versions = readJson("versions.json");

const currentVersion = manifest.version;
if (!SEMVER_RE.test(currentVersion)) {
  fail(
    `manifest.json version "${currentVersion}" is not valid semver (expected X.Y.Z).`
  );
}

const headSha = run("git", ["rev-parse", "HEAD"]);
const existingTagCommit = run(
  "git",
  ["rev-list", "-n", "1", `refs/tags/${currentVersion}`],
  { allowFailure: true }
);

const lockPath = path.resolve("package-lock.json");
const lock = fs.existsSync(lockPath) ? readJson("package-lock.json") : null;

let targetVersion = currentVersion;
let needsCommit = false;
let reRelease = false;

if (!existingTagCommit && !bumpArg) {
  // User already bumped manifest.json and pushed it
  if (pkg.version !== currentVersion) {
    fail(
      `Version mismatch: manifest.json is ${currentVersion} but package.json is ${pkg.version}. Align them, commit, and push first.`
    );
  }
  if (!Object.prototype.hasOwnProperty.call(versions, currentVersion)) {
    fail(
      `versions.json is missing an entry for ${currentVersion}. Add it, commit, and push first.`
    );
  }
  targetVersion = currentVersion;
  needsCommit = false;
} else {
  if (!bumpArg && existingTagCommit === headSha) {
    fail(
      `HEAD is already tagged as ${currentVersion}. There are no new commits to release.`
    );
  }
  targetVersion = await computeNextVersion(currentVersion, bumpArg, {
    existingTagCommit,
  });
  reRelease = targetVersion === currentVersion && Boolean(existingTagCommit);
  if (!reRelease) {
    const targetTagExists = run(
      "git",
      ["rev-parse", "-q", "--verify", `refs/tags/${targetVersion}`],
      { allowFailure: true }
    );
    if (targetTagExists) {
      fail(`Tag ${targetVersion} already exists.`);
    }
  }
  const lockNeedsUpdate =
    Boolean(lock) &&
    (lock.version !== targetVersion ||
      (lock.packages?.[""] && lock.packages[""].version !== targetVersion));
  needsCommit =
    manifest.version !== targetVersion ||
    pkg.version !== targetVersion ||
    versions[targetVersion] !== manifest.minAppVersion ||
    lockNeedsUpdate;

  if (reRelease && !needsCommit && existingTagCommit === headSha) {
    fail(
      `HEAD is already tagged as ${targetVersion}. Commit and push new changes before re-releasing ${targetVersion}.`
    );
  }
}

const remoteUrl = run("git", ["remote", "get-url", remote], {
  allowFailure: true,
});
const repoSlug = parseGitHubRepo(remoteUrl);

// 6. Run lint check locally before tagging/pushing
console.log("Running lint checks...");
runInherit("npm", ["run", "lint"]);

if (dryRun) {
  let actionSummary;
  if (reRelease) {
    actionSummary = needsCommit
      ? `sync release metadata and move existing tag ${targetVersion}`
      : `move existing tag ${targetVersion} to HEAD`;
  } else if (needsCommit) {
    actionSummary =
      targetVersion !== currentVersion
        ? `bump ${currentVersion} -> ${targetVersion}`
        : `sync release metadata and tag ${targetVersion}`;
  } else {
    actionSummary = "tag existing version";
  }
  console.log(
    `\n[dry-run] Would ${reRelease ? "re-release" : "release"} ${targetVersion} from ${branch} (${actionSummary}) and push to ${remote}.`
  );
  process.exit(0);
}

// 7. Create release commit (if needed), tag, and push to trigger GitHub Actions
const tagRefspec = reRelease
  ? `+refs/tags/${targetVersion}`
  : `refs/tags/${targetVersion}`;

if (needsCommit) {
  const isVersionBump = targetVersion !== currentVersion;
  console.log(
    isVersionBump
      ? `\nBumping version ${currentVersion} -> ${targetVersion}...`
      : `\nUpdating release metadata for ${targetVersion}...`
  );
  const filesToStage = [];

  if (manifest.version !== targetVersion) {
    manifest.version = targetVersion;
    writeJson("manifest.json", manifest);
    filesToStage.push("manifest.json");
  }
  if (pkg.version !== targetVersion) {
    pkg.version = targetVersion;
    writeJson("package.json", pkg);
    filesToStage.push("package.json");
  }
  if (versions[targetVersion] !== manifest.minAppVersion) {
    versions[targetVersion] = manifest.minAppVersion;
    writeJson("versions.json", versions);
    filesToStage.push("versions.json");
  }
  if (
    lock &&
    (lock.version !== targetVersion ||
      (lock.packages?.[""] && lock.packages[""].version !== targetVersion))
  ) {
    lock.version = targetVersion;
    if (lock.packages?.[""]) {
      lock.packages[""].version = targetVersion;
    }
    writeJson("package-lock.json", lock);
    filesToStage.push("package-lock.json");
  }

  run("git", ["add", ...filesToStage]);
  run("git", [
    "commit",
    "-m",
    isVersionBump
      ? `Release ${targetVersion}`
      : `Update release metadata for ${targetVersion}`,
  ]);
  run("git", reRelease ? ["tag", "-f", targetVersion] : ["tag", targetVersion]);

  try {
    console.log(
      `Pushing ${branch} and ${reRelease ? "updated " : ""}tag ${targetVersion} to ${remote}...`
    );
    runInherit("git", ["push", "--atomic", remote, branch, tagRefspec]);
  } catch (err) {
    if (reRelease) {
      run("git", ["tag", "-f", targetVersion, existingTagCommit], {
        allowFailure: true,
      });
    } else {
      run("git", ["tag", "-d", targetVersion], { allowFailure: true });
    }
    run("git", ["reset", "--hard", headSha], { allowFailure: true });
    fail(`Failed to push release ${targetVersion}: ${err.message}`);
  }
} else {
  console.log(
    reRelease
      ? `\nMoving tag ${targetVersion} to HEAD...`
      : `\nTagging HEAD as ${targetVersion}...`
  );
  run("git", reRelease ? ["tag", "-f", targetVersion] : ["tag", targetVersion]);
  try {
    console.log(
      `Pushing ${reRelease ? "updated " : ""}tag ${targetVersion} to ${remote}...`
    );
    runInherit("git", ["push", remote, tagRefspec]);
  } catch (err) {
    if (reRelease) {
      run("git", ["tag", "-f", targetVersion, existingTagCommit], {
        allowFailure: true,
      });
    } else {
      run("git", ["tag", "-d", targetVersion], { allowFailure: true });
    }
    fail(`Failed to push tag ${targetVersion}: ${err.message}`);
  }
}

const releasedSha = run("git", ["rev-parse", "HEAD"]);
console.log(`\nPushed tag ${targetVersion} (${releasedSha.slice(0, 7)}).`);
watchReleaseWorkflow(targetVersion, releasedSha, repoSlug);
