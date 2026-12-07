import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createWorker } from "../src/worker.js";
import { localAssets, readTestKey } from "./local.mjs";

// Node's test discovery also matches this manual script's filename.
if (process.env.NODE_TEST_CONTEXT) process.exit(0);

const verification = new URL("../../verification/", import.meta.url);
const output = new URL("tryon-01-result.jpg", verification);
const worker = createWorker({ localAssets });
let id;
let phase = "setup";

try {
  const env = { CLOTHSY_API_KEY: await readTestKey() };
  async function call(path, options) {
    const response = await worker.fetch(new Request(`http://local.test${path}`, options), env);
    const data = await response.json();
    if (!response.ok || data.code) throw new Error(data.code ?? `WORKER_${response.status}`);
    return data;
  }

  try {
    await readFile(output, { flag: "r" });
    if (!process.argv[2]) throw new Error("RESULT_ALREADY_EXISTS");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  phase = "credits";
  const before = await call("/api/credits");
  console.log(`Credits before check: ${before.credits}`);
  if (!process.argv[2] && before.credits < 1) throw new Error("INSUFFICIENT_CREDITS");
  if (process.argv[2]) {
    id = process.argv[2];
    if (!/^[a-z0-9_-]+$/i.test(id)) throw new Error("INVALID_TRYON_ID");
  } else {
    phase = "assets";
    const photo = await readFile(new URL("../../assets/model-woman.jpg", import.meta.url));
    const body = new FormData();
    body.set("person", new File([photo], "model-woman.jpg", { type: "image/jpeg" }));
    body.set("garmentPreset", "denim-jacket");
    body.set("title", "Denim jacket");
    body.set("consent", "true");
    phase = "create";
    ({ id } = await call("/api/tryon", { method: "POST", body }));
    console.log(`Try-on ID: ${id}`);
  }
  phase = "poll";
  let resultUrl;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (attempt || !process.argv[2]) await delay(2500);
    const result = await call(`/api/tryon/${id}`);
    if (result.resultUrl) {
      resultUrl = result.resultUrl;
      break;
    }
    if (["success", "succeeded", "completed"].includes(result.status)) throw new Error("RESULT_URL_MISSING");
  }
  if (!resultUrl) throw new Error("POLL_TIMEOUT");
  phase = "download";
  const response = await fetch(resultUrl);
  if (!response.ok) throw new Error(`RESULT_DOWNLOAD_${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw new Error("RESULT_IS_NOT_JPEG");
  await mkdir(verification, { recursive: true });
  await writeFile(output, bytes);
  phase = "final-credits";
  const { credits } = await call("/api/credits");
  console.log(`Try-on ID: ${id} | Credits remaining: ${credits} | Result: ../verification/tryon-01-result.jpg`);
  if (!process.argv[2] && before.credits - credits !== 1) throw new Error("UNEXPECTED_CREDIT_DELTA");
} catch (error) {
  const code = /^[A-Z][A-Z0-9_]{1,63}$/.test(error.message) ? error.message : "TEST_IO_ERROR";
  console.error(`Live test failed during ${phase}: ${code}${id ? ` (try-on ID: ${id})` : ""}`);
  process.exitCode = 1;
}
