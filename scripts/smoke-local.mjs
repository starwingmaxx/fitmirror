import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createWorker } from "../src/worker.js";
import { localAssets, readTestKey } from "./local.mjs";

const serve = process.argv.includes("--serve");
const port = serve ? Number(process.env.PORT ?? 8788) : 0;
const key = serve ? undefined : await readTestKey().catch((error) => {
  console.error(error.message);
  return undefined;
});
const worker = createWorker({ localAssets });
const server = createServer(async (incoming, outgoing) => {
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const options = { method: incoming.method, headers: incoming.headers };
    if (!["GET", "HEAD"].includes(incoming.method)) Object.assign(options, { body: incoming, duplex: "half" });
    const response = await worker.fetch(new Request(origin + incoming.url, options), { CLOTHSY_API_KEY: key });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500).end();
  }
});
server.listen(port, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
console.log(`FitMirror listening at ${origin}`);
if (!serve) {
  try {
    let failed = false;
    for (const path of ["/", "/health", "/api/credits"]) {
      const response = await fetch(origin + path);
      if (path === "/api/credits") {
        const data = await response.json();
        console.log(`${path} ${response.status} (${response.ok ? data.credits + " credits" : data.code})`);
        failed ||= response.status !== 200 || !Number.isFinite(data.credits);
      } else {
        console.log(`${path} ${response.status}`);
        assert.equal(response.status, 200);
        if (path === "/") assert.match(await response.text(), /<title>FitMirror/);
        else assert.deepEqual(await response.json(), { ok: true });
      }
    }
    if (failed) process.exitCode = 1;
  } finally {
    server.close();
  }
}
