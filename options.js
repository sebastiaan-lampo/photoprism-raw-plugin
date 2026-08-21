const api = typeof browser !== "undefined" ? browser : chrome;

const DEFAULTS = {
  pathMode: "filename",
  prefix: "",
};

// Sample stored path used only for the live preview.
const SAMPLE = "2026/08/20260802_132822_992C503C.cr2";

const $ = (sel) => document.querySelector(sel);

function currentMode() {
  const checked = document.querySelector('input[name="pathMode"]:checked');
  return checked ? checked.value : "filename";
}

function applyPrefix(value, prefix) {
  if (!prefix) return value;
  const sep = prefix.includes("\\") ? "\\" : "/";
  let base = prefix;
  let rest = value;
  if (base.endsWith("/") || base.endsWith("\\")) base = base.slice(0, -1);
  if (rest.startsWith("/") || rest.startsWith("\\")) rest = rest.slice(1);
  if (sep === "\\") rest = rest.replace(/\//g, "\\");
  return base + sep + rest;
}

function updatePreview() {
  const mode = currentMode();
  const prefix = $("#prefix").value;
  const value = mode === "fullpath" ? SAMPLE : SAMPLE.split("/").pop();
  $("#preview").textContent = applyPrefix(value, prefix);
}

async function restore() {
  let stored = DEFAULTS;
  try {
    stored = await api.storage.sync.get(DEFAULTS);
  } catch (e) {
    console.warn("could not read settings", e);
  }
  const radio = document.querySelector(
    `input[name="pathMode"][value="${stored.pathMode}"]`
  );
  if (radio) radio.checked = true;
  $("#prefix").value = stored.prefix || "";
  updatePreview();
}

async function save() {
  const settings = {
    pathMode: currentMode(),
    prefix: $("#prefix").value,
  };
  await api.storage.sync.set(settings);
  const status = $("#status");
  status.classList.add("show");
  setTimeout(() => status.classList.remove("show"), 1400);
}

document.addEventListener("DOMContentLoaded", () => {
  restore();
  $("#prefix").addEventListener("input", updatePreview);
  document
    .querySelectorAll('input[name="pathMode"]')
    .forEach((r) => r.addEventListener("change", updatePreview));
  $("#save").addEventListener("click", save);
});
