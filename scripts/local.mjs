import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, extname } from "node:path";

export async function readTestKey() {
  const contents = await readFile(join(homedir(), ".clothsy", "credentials"), "utf8").catch(() => "");
  const key = contents.match(/^CLOTHSY_API_KEY=([^\s]+)\s*$/m)?.[1];
  if (!key) throw new Error("TEST_CREDENTIALS_UNAVAILABLE");
  return key;
}

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".jpg": "image/jpeg",
};

export async function localAssets(request) {
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
  const path = new URL(request.url).pathname;
  const file = path === "/" ? "/index.html" : path;
  if (!/^\/(?:assets\/)?[a-z0-9][a-z0-9.-]*$/i.test(file) || !types[extname(file)]) return new Response(null, { status: 404 });
  try {
    const data = await readFile(new URL(`../dist${file}`, import.meta.url));
    return new Response(request.method === "HEAD" ? null : data, { headers: { "Content-Type": types[extname(file)] } });
  } catch {
    return new Response(null, { status: 404 });
  }
}
