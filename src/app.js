const byId = (id) => document.getElementById(id);
const models = [
  { id: "woman", title: "Studio Woman", image: "/assets/model-woman.jpg" },
  { id: "man", title: "Studio Man", image: "/assets/model-man.jpg" },
];
const storageKey = "fitmirror.looks";
const selected = new Set();
const imageUrls = new Map();
let looks = [];
let garments = [];
let currentLook;
let credits;
let busy = false;
let database;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderChoices(container, items, isModel) {
  const fileField = byId(isModel ? "person-file" : "garment-file");
  items.forEach((item, index) => {
    const card = element("label", undefined, "choice");
    const radio = element("input");
    radio.type = "radio";
    radio.name = container;
    radio.value = item.id;
    radio.checked = index === 0;
    radio.addEventListener("change", () => {
      fileField.value = "";
      updateFile(fileField);
    });
    const image = element("img");
    image.alt = "";
    image.src = item.image;
    const label = element("span", item.title);
    if (isModel) label.append(element("small", "AI-generated model"));
    card.append(radio, image, label);
    byId(container).append(card);
  });
}

function updateFile(input) {
  const file = input.files[0];
  const person = input.id === "person-file";
  const error = byId(person ? "person-error" : "garment-error");
  const valid = !file || (["image/jpeg", "image/png"].includes(file.type) && file.size > 0 && file.size <= 4 * 1024 * 1024);
  input.setCustomValidity(valid ? "" : "Choose a JPEG or PNG image up to 4 MB.");
  error.textContent = input.validationMessage;
  error.hidden = valid;
  input.setAttribute("aria-invalid", String(!valid));
  if (file && valid) {
    const radio = document.querySelector(`input[name="${person ? "models" : "garments"}"]:checked`);
    if (radio) radio.checked = false;
  }
  if (!person) {
    byId("title-field").hidden = !file || !valid;
    byId("garment-title").required = Boolean(file && valid);
  }
  updateSubmit();
}

function updateSubmit() {
  byId("submit").disabled = busy || credits === 0 || !garments.length
    || !byId("fitting-form").matches(":valid");
}

async function api(path, options) {
  const response = await fetch(path, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.message || "The fitting service is temporarily unavailable.");
  return value;
}

async function refreshCredits() {
  try {
    ({ credits } = await api("/api/credits"));
    byId("credits").textContent = `${credits} ${credits === 1 ? "credit" : "credits"} left`;
    if (credits === 0 && !byId("feedback").textContent) {
      byId("feedback").textContent = "You’re out of try-on credits. Your lookbook is still available.";
    }
  } catch {
    byId("credits").textContent = "Credits unavailable";
  }
  updateSubmit();
}

function imageStore() {
  database ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open("fitmirror-images", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("results");
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  return database;
}

async function storedImage(id, blob) {
  const db = await imageStore();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("results", blob ? "readwrite" : "readonly");
    const store = transaction.objectStore("results");
    const request = blob ? store.put(blob, id) : store.get(id);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function fetchImage(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("This image could not be downloaded.");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/") || !blob.size) throw new Error("The image is unavailable.");
  return blob;
}

async function download(look) {
  try {
    const url = imageUrls.get(look.id) ?? look.resultUrl;
    const blob = await fetchImage(url);
    const localUrl = URL.createObjectURL(blob);
    const link = element("a");
    link.href = localUrl;
    const extension = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
    link.download = `fitmirror-${look.id}.${extension}`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(localUrl), 1000);
    byId("look-feedback").textContent = "";
  } catch {
    byId("look-feedback").textContent = "This look could not be downloaded. Its image link may have expired.";
    byId("look-feedback").scrollIntoView({ block: "nearest" });
  }
}

function lookCard(look, selectable) {
  const card = element("article", undefined, "look panel");
  const image = element("img");
  image.alt = `AI-generated try-on of ${look.title}`;
  image.src = imageUrls.get(look.id) ?? look.resultUrl;
  image.loading = "lazy";
  const downloadButton = element("button", "Download look", "button secondary");
  downloadButton.type = "button";
  downloadButton.addEventListener("click", () => download(look));
  card.append(image, element("h3", look.title), element("p", look.model), downloadButton);
  if (selectable) {
    const input = element("input");
    input.type = "checkbox";
    input.value = look.id;
    input.checked = selected.has(look.id);
    const label = element("label");
    label.append(input, "Select to compare");
    input.setAttribute("aria-label", `Select ${look.title} on ${look.model} to compare`);
    input.addEventListener("change", () => {
      if (input.checked) selected.add(look.id);
      else selected.delete(look.id);
      byId("compare-view").hidden = true;
      updateCompare();
    });
    card.append(label);
  }
  return card;
}

function updateCompare() {
  const ready = selected.size === 2;
  byId("compare").disabled = !ready;
  for (const input of byId("looks").querySelectorAll("input")) input.disabled = ready && !input.checked;
}

function renderLooks() {
  byId("looks").replaceChildren(...looks.map((look) => lookCard(look, true)));
  byId("empty-looks").hidden = Boolean(looks.length);
  byId("compare").hidden = looks.length < 2;
  updateCompare();
}

async function restoreLooks() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (Array.isArray(saved)) looks = saved.filter((look) => look?.id && look.title && look.resultUrl);
  } catch {
    byId("look-feedback").textContent = "Saved looks could not be loaded from this browser.";
  }
  renderLooks();
  await Promise.all(looks.map(async (look) => {
    const blob = await storedImage(look.id).catch(() => null);
    if (blob) imageUrls.set(look.id, URL.createObjectURL(blob));
  }));
  renderLooks();
}

async function saveLook(look) {
  looks.unshift(look);
  renderLooks();
  try {
    localStorage.setItem(storageKey, JSON.stringify(looks));
  } catch {
    byId("look-feedback").textContent = "This browser could not save the look across sessions.";
  }
  try {
    const blob = await fetchImage(look.resultUrl);
    imageUrls.set(look.id, URL.createObjectURL(blob));
    renderLooks();
    await storedImage(look.id, blob);
  } catch {
    byId("look-feedback").textContent ||= "This look uses a temporary image link. It may expire after 24 hours.";
  }
}

async function poll(id) {
  for (let attempt = 0; attempt < 120; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const state = await api(`/api/tryon/${encodeURIComponent(id)}`);
    if (state.resultUrl) return state.resultUrl;
    if (state.message) throw new Error(state.message);
    if (["success", "succeeded", "completed"].includes(state.status)) throw new Error("The try-on finished without an image.");
  }
  throw new Error("This try-on is taking longer than expected.");
}

async function submit(event) {
  event.preventDefault();
  if (busy || credits === 0) return;
  busy = true;
  const form = byId("fitting-form");
  const feedback = byId("feedback");
  const person = byId("person-file").files[0];
  const garment = byId("garment-file").files[0];
  const model = models.find(({ id }) => document.querySelector('input[name="models"]:checked')?.value === id);
  const preset = garments.find(({ id }) => document.querySelector('input[name="garments"]:checked')?.value === id);
  const title = garment ? byId("garment-title").value.trim() : preset?.title;
  const controls = form.querySelectorAll("input");
  controls.forEach((control) => { control.disabled = true; });
  updateSubmit();
  form.setAttribute("aria-busy", "true");
  feedback.textContent = "Preparing your try-on…";
  try {
    if (!title || (!person && !model)) throw new Error("Choose a model and a garment with a title.");
    const body = new FormData();
    body.set("person", person ?? await fetchImage(model.image), person?.name ?? "model.jpg");
    if (garment) body.set("garment", garment);
    else body.set("garmentPreset", preset.id);
    body.set("title", title);
    body.set("consent", String(byId("consent").checked));
    const { id } = await api("/api/tryon", { method: "POST", body });
    feedback.textContent = "Creating your look. This usually takes about a minute.";
    const resultUrl = await poll(id);
    currentLook = { id, resultUrl, title, model: model && !person ? `${model.title} · AI-generated model` : "Uploaded model" };
    const before = byId("before");
    if (before.src.startsWith("blob:")) URL.revokeObjectURL(before.src);
    before.src = person ? URL.createObjectURL(person) : model.image;
    byId("after").src = resultUrl;
    byId("result-title").textContent = title;
    byId("slider").value = "50";
    byId("comparison").style.setProperty("--split", "50%");
    byId("result").hidden = false;
    feedback.textContent = "Your look is ready.";
    byId("result-title").focus();
    void saveLook(currentLook);
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    form.removeAttribute("aria-busy");
    controls.forEach((control) => { control.disabled = false; });
    await refreshCredits();
    busy = false;
    updateSubmit();
  }
}

byId("fitting-form").addEventListener("submit", submit);
byId("fitting-form").addEventListener("input", updateSubmit);
for (const id of ["person-file", "garment-file"]) {
  byId(id).addEventListener("change", (event) => updateFile(event.currentTarget));
}
byId("slider").addEventListener("input", (event) => {
  byId("comparison").style.setProperty("--split", `${event.currentTarget.value}%`);
});
byId("download-result").addEventListener("click", () => download(currentLook));
byId("compare").addEventListener("click", () => {
  byId("compare-grid").replaceChildren(...looks.filter(({ id }) => selected.has(id)).map((look) => lookCard(look, false)));
  byId("compare-view").hidden = false;
  byId("compare-title").focus();
});

renderChoices("models", models, true);
void restoreLooks();
void refreshCredits();
try {
  garments = await api("/garments.json");
  renderChoices("garments", garments, false);
  updateSubmit();
} catch {
  byId("feedback").textContent = "The garment rack could not be loaded. Refresh to try again.";
}
