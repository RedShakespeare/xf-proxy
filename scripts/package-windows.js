import { spawn } from "node:child_process";
import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = "x86_64-pc-windows-gnu";
const tauriBin = path.join(
  repoRoot,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tauri.cmd" : "tauri",
);
const builtExe = path.join(
  repoRoot,
  "src-tauri",
  "target",
  target,
  "release",
  "xf-proxy.exe",
);
const releaseDir = path.dirname(builtExe);
const distDir = path.join(repoRoot, "dist");
const packagedExe = path.join(distDir, "xf-proxy.exe");

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: "inherit",
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} exited with ${code}`));
      }
    });
  });
}

function formatMiB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

async function directorySize(dir) {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await directorySize(entryPath);
    } else if (entry.isFile()) {
      total += (await stat(entryPath)).size;
    }
  }
  return total;
}

await run(tauriBin, ["build", "--target", target]);

await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });
await copyFile(builtExe, packagedExe);

for (const entry of await readdir(releaseDir, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.toLowerCase().endsWith(".dll")) {
    await copyFile(path.join(releaseDir, entry.name), path.join(distDir, entry.name));
  }
}

const exeSize = (await stat(packagedExe)).size;
const totalSize = await directorySize(distDir);
console.log(
  `Packaged ${path.relative(repoRoot, packagedExe)} (${formatMiB(exeSize)} exe, ${formatMiB(totalSize)} total)`,
);
