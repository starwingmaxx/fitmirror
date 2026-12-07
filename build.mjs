import { copyFile, mkdir, readdir } from "node:fs/promises";

const path = (relative) => new URL(relative, import.meta.url);
await mkdir(path("dist/assets/"), { recursive: true });
for (const file of await readdir(path("src/"))) {
  await copyFile(path(`src/${file}`), path(`dist/${file}`));
}
for (const file of await readdir(path("../assets/"))) {
  if (file.endsWith(".jpg")) await copyFile(path(`../assets/${file}`), path(`dist/assets/${file}`));
}
await copyFile(path("../design-system/fitmirror/tokens.css"), path("dist/tokens.css"));
await copyFile(path("src/worker.js"), path("dist/_worker.js"));
