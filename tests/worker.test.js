import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import worker, { createWorker } from "../src/worker.js";

const env = { CLOTHSY_API_KEY: "fixture-key" };
const host = "https://fitmirror.test";
const fixture = (data, status = 200) => Response.json(data, { status });
const jpeg = new File([new Uint8Array([255, 216, 255, 217])], "image.jpg", { type: "image/jpeg" });

function submission({ consent = "true", person = jpeg, garment = jpeg, preset } = {}) {
  const body = new FormData();
  body.set("person", person);
  if (preset) body.set("garmentPreset", preset);
  else body.set("garment", garment);
  body.set("title", "Denim jacket");
  if (consent !== null) body.set("consent", consent);
  return new Request(host + "/api/tryon", { method: "POST", body });
}

test("try-on uploads both images, submits title, and polls 202 to success", async () => {
  const calls = [];
  const handler = createWorker({ send: async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer fixture-key");
    const path = new URL(url).pathname;
    calls.push(path);
    if (path.endsWith("/images")) {
      assert.equal(options.method, "POST");
      assert.equal(options.body.get("file").type, "image/jpeg");
      return fixture({ id: `image-${calls.length}` }, 201);
    }
    if (path.endsWith("/tryons")) {
      assert.equal(options.method, "POST");
      assert.equal(typeof options.headers["Idempotency-Key"], "string");
      assert.ok(options.headers["Idempotency-Key"].length >= 8);
      assert.deepEqual(JSON.parse(options.body), {
        personImageId: "image-1", garmentImageId: "image-2", title: "Denim jacket", consent: true,
      });
      return fixture({ id: "try-1", status: "pending" }, 202);
    }
    assert.equal(path, "/api/v1/tryons/try-1");
    return calls.length === 4 ? fixture({ status: "pending" }) :
      fixture({ status: "success", resultUrl: "https://images.example/result.jpg" });
  } });
  const created = await handler.fetch(submission(), env);
  assert.equal(created.status, 202);
  assert.deepEqual(await created.json(), { id: "try-1" });
  const poll = () => handler.fetch(new Request(host + "/api/tryon/try-1"), env);
  assert.deepEqual(await (await poll()).json(), { status: "pending" });
  assert.deepEqual(await (await poll()).json(), { status: "success", resultUrl: "https://images.example/result.jpg" });
  assert.equal(calls.length, 5);
});

test("preset uses local catalog and uploads the asset through the same route", async () => {
  let uploads = 0;
  const handler = createWorker({
    localAssets: async (request) => {
      const pathname = new URL(request.url).pathname;
      const file = pathname === "/garments.json" ? "../src/garments.json" : `../..${pathname}`;
      return new Response(await readFile(new URL(file, import.meta.url)));
    },
    send: async (url, options) => {
      if (url.endsWith("/images")) {
        if (++uploads === 2) assert.equal(options.body.get("file").name, "garment-denim-jacket.jpg");
        return fixture({ id: "image" });
      }
      assert.equal(JSON.parse(options.body).title, "Denim jacket");
      return fixture({ id: "test" }, 202);
    },
  });
  assert.equal((await handler.fetch(submission({ preset: "denim-jacket" }), env)).status, 202);
  assert.equal(uploads, 2);
});

for (const [name, options, code] of [
  ["missing consent", { consent: null }, "CONSENT_REQUIRED"],
  ["oversize file", { person: new File([new Uint8Array(4 * 1024 * 1024 + 1)], "large.jpg", { type: "image/jpeg" }) }, "INVALID_IMAGE"],
  ["spoofed image", { garment: new File(["text"], "fake.jpg", { type: "image/jpeg" }) }, "INVALID_IMAGE"],
]) {
  test(`${name} returns 400 before calling any upstream endpoint`, async () => {
    let called = false;
    const handler = createWorker({ send: async () => { called = true; } });
    const response = await handler.fetch(submission(options), env);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, code);
    assert.equal(called, false);
  });
}

test("missing key returns 503 for API and leaves health available", async () => {
  assert.equal((await worker.fetch(new Request(host + "/api/credits"))).status, 503);
  assert.deepEqual(await (await worker.fetch(new Request(host + "/health"))).json(), { ok: true });
});

test("credits endpoint returns only the balance", async () => {
  const handler = createWorker({ send: async (url) => {
    assert.equal(new URL(url).pathname, "/api/v1/account");
    return fixture({ credits: 99, internal: "omitted" });
  } });
  const response = await handler.fetch(new Request(host + "/api/credits"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { credits: 99 });
});

test("upstream errors use the safe message and drop internal details", async () => {
  const handler = createWorker({ send: async () => fixture({
    error: { code: "PERSON_PHOTO_REJECTED", message: "private details" },
  }, 422) });
  const response = await handler.fetch(submission(), env);
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), {
    code: "PERSON_PHOTO_REJECTED", message: "That photo couldn't be used — try a clear full-length photo.",
  });
});
