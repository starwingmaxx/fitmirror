const BASE = "https://api.clothsyai.fabricvton.com/api/v1";
const LIMIT = 4 * 1024 * 1024;
const FRIENDLY = {
  PERSON_PHOTO_REJECTED: "That photo couldn't be used — try a clear full-length photo.",
  INSUFFICIENT_CREDITS: "You’re out of try-on credits. You can still browse and download your looks.",
};

const json = (data, status = 200) => Response.json(data, {
  status,
  headers: { "Cache-Control": "no-store" },
});

class RequestError extends Error {
  constructor(code, status, message) {
    super(message ?? FRIENDLY[code] ?? "The fitting service couldn't finish your request. Please try again.");
    this.code = code;
    this.status = status;
  }
}

function safeCode(data) {
  const code = data?.code ?? data?.error?.code ?? data?.errorCode;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : undefined;
}

async function upstream(send, key, path, options = {}) {
  const response = await send(BASE + path, {
    ...options,
    redirect: "error",
    headers: { ...options.headers, Authorization: `Bearer ${key}` },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const code = safeCode(data) ?? `UPSTREAM_${response.status}`;
    throw new RequestError(code, response.status >= 400 && response.status < 500 ? response.status : 502);
  }
  return data;
}

async function validateImage(file, label) {
  const invalid = () => new RequestError("INVALID_IMAGE", 400, `${label} must be a JPEG or PNG, up to 4 MB.`);
  if (!(file instanceof Blob) || !file.size || file.size > LIMIT) throw invalid();
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
  if (!(file.type === "image/jpeg" && jpeg) && !(file.type === "image/png" && png)) throw invalid();
}

async function createTryon(request, call, asset) {
  const length = Number(request.headers.get("Content-Length"));
  if (length > LIMIT * 2 + 65536) throw new RequestError("INVALID_IMAGE", 400, "Each image must be up to 4 MB.");
  const form = await request.formData().catch(() => {
    throw new RequestError("INVALID_FORM", 400, "Send the fitting room selections as a multipart form.");
  });
  if (form.get("consent") !== "true") {
    throw new RequestError("CONSENT_REQUIRED", 400, "Confirm adult consent before trying on a garment.");
  }
  const person = form.get("person");
  let garment = form.get("garment");
  let title = form.get("title");
  const preset = form.get("garmentPreset");
  await validateImage(person, "Your model photo");
  if (preset !== null) {
    if (garment || typeof preset !== "string") throw new RequestError("INVALID_PRESET", 400, "Choose one garment.");
    const catalog = await (await asset("/garments.json")).json();
    const item = catalog.find(({ id }) => id === preset);
    if (!item) throw new RequestError("INVALID_PRESET", 400, "Choose a garment from the rack.");
    const response = await asset(item.image);
    if (!response.ok) throw new RequestError("ASSET_UNAVAILABLE", 503, "This garment is temporarily unavailable.");
    garment = new File([await response.blob()], item.image.split("/").pop(), { type: "image/jpeg" });
    title = item.title;
  }
  await validateImage(garment, "Your garment image");
  if (typeof title !== "string" || !title.trim() || title.length > 120) {
    throw new RequestError("INVALID_TITLE", 400, "Enter a garment title up to 120 characters.");
  }
  async function upload(file) {
    const body = new FormData();
    body.set("file", file, file.name);
    const { id } = await call("/images", { method: "POST", body });
    if (typeof id !== "string" || !id) throw new RequestError("INVALID_UPLOAD_RESPONSE", 502);
    return id;
  }
  const personImageId = await upload(person);
  const garmentImageId = await upload(garment);
  // Live REST contract (verified 2026-12-07 by direct calls): POST /tryons
  // requires a flat body plus an Idempotency-Key header; the docs' nested
  // SDK-style body ({person:{imageId}}) is rejected with
  // MISSING_IDEMPOTENCY_KEY / validation errors.
  const result = await call("/tryons", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ personImageId, garmentImageId, title: title.trim(), consent: true }),
  });
  if (typeof result.id !== "string" || !result.id) throw new RequestError("INVALID_TRYON_RESPONSE", 502);
  return json({ id: result.id }, 202);
}

export function createWorker({ send = globalThis.fetch, localAssets } = {}) {
  return {
    async fetch(request, env = {}) {
      const url = new URL(request.url);
      const asset = (path) => {
        const assetRequest = new Request(new URL(path, url));
        return localAssets?.(assetRequest) ?? env.ASSETS?.fetch(assetRequest) ?? Promise.resolve(new Response(null, { status: 404 }));
      };
      if (url.pathname === "/health" && request.method === "GET") return json({ ok: true });
      if (!url.pathname.startsWith("/api/")) {
        return localAssets?.(request) ?? env.ASSETS?.fetch(request) ?? new Response(null, { status: 404 });
      }
      if (!env.CLOTHSY_API_KEY) return json({ code: "SERVICE_UNAVAILABLE", message: "The fitting service is unavailable right now." }, 503);
      const call = (path, options) => upstream(send, env.CLOTHSY_API_KEY, path, options);
      try {
        if (request.method === "GET" && url.pathname === "/api/credits") {
          const { credits } = await call("/account");
          if (!Number.isFinite(credits) || credits < 0) throw new RequestError("INVALID_CREDITS_RESPONSE", 502);
          return json({ credits });
        }
        if (request.method === "POST" && url.pathname === "/api/tryon") return await createTryon(request, call, asset);
        const match = url.pathname.match(/^\/api\/tryon\/([A-Za-z0-9_-]+)$/);
        if (request.method === "GET" && match) {
          const data = await call(`/tryons/${match[1]}`);
          const { status, resultUrl } = data;
          if (typeof status !== "string") throw new RequestError("INVALID_TRYON_RESPONSE", 502);
          if (["failed", "error", "rejected", "canceled", "cancelled"].includes(status)) {
            const code = safeCode(data) ?? safeCode({ code: data.message }) ?? "TRYON_FAILED";
            return json({ status, code, message: new RequestError(code, 502).message });
          }
          return json({ status, resultUrl: typeof resultUrl === "string" && resultUrl.startsWith("https://") ? resultUrl : undefined });
        }
        return json({ code: "NOT_FOUND", message: "That fitting room endpoint doesn't exist." }, 404);
      } catch (error) {
        const safe = error instanceof RequestError ? error : new RequestError("UPSTREAM_UNAVAILABLE", 502);
        return json({ code: safe.code, message: safe.message }, safe.status);
      }
    },
  };
}

export default createWorker();
