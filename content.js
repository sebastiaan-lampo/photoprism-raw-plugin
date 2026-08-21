/* PhotoPrism Raw Filename Copier  v2.0
 *
 * Reuses the existing RAW badge on each tile as the trigger.
 * On click it fetches the photo details from the API and inspects the Files array:
 *   - 0 raw files  -> small "no raw files" message
 *   - 1 raw file   -> copies the filename to the clipboard + visual confirmation
 *   - 2+ raw files -> opens the photo's Files tab
 *
 * Settings (from the options page, stored in storage.sync):
 *   - pathMode : "filename" | "fullpath"   (bare name vs. PhotoPrism's stored path)
 *   - prefix   : string prepended to the result (e.g. a local mount point)
 *
 * A "raw" file is one whose FileType (or MediaType) is "raw".
 */

console.log("[RawCopier] loaded on " + location.href);

(() => {
  "use strict";

  // WebExtension API is `browser` in Firefox; fall back to `chrome`.
  const api = typeof browser !== "undefined" ? browser : chrome;

  // --- Settings -----------------------------------------------------------
  const DEFAULTS = {
    pathMode: "filename", // "filename" | "fullpath"
    prefix: "",           // e.g. "/mnt/photos/originals/" or "Z:\\photos\\"
  };

  let settings = { ...DEFAULTS };

  async function loadSettings() {
    try {
      const stored = await api.storage.sync.get(DEFAULTS);
      settings = { ...DEFAULTS, ...stored };
    } catch (e) {
      console.warn("[RawCopier] could not read settings, using defaults", e);
      settings = { ...DEFAULTS };
    }
  }

  // React live if the user changes options while the page is open.
  if (api.storage && api.storage.onChanged) {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== "sync") return;
      for (const k of Object.keys(changes)) {
        settings[k] = changes[k].newValue;
      }
    });
  }

  // --- Auth ---------------------------------------------------------------
  function getToken() {
    for (const k of Object.keys(localStorage)) {
      if (/pp:.*:session.token/i.test(k)) {
        const v = localStorage.getItem(k);
        if (v && v.length > 20) return v;
      }
    }
    return null;
  }

  async function fetchPhoto(uid) {
    const token = getToken();
    if (!token) throw new Error("no session token found");
    const res = await fetch(`/api/v1/photos/${uid}`, {
      headers: { Authorization: "Bearer " + token },
    });
    if (!res.ok) throw new Error("API " + res.status);
    return res.json();
  }

  // --- Clipboard (with insecure-context fallback) -------------------------
  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        /* fall through */
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    Object.assign(ta.style, {
      position: "fixed", top: "-9999px", left: "-9999px", opacity: "0",
    });
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
    ta.remove();
    if (!ok) throw new Error("clipboard blocked (insecure context)");
    return true;
  }

  // --- Raw file logic -----------------------------------------------------
  function rawFilesOf(photo) {
    return (photo.Files || []).filter(
      (f) => f.FileType === "raw" || f.MediaType === "raw"
    );
  }

  // Join prefix + path without doubling or dropping separators.
  function applyPrefix(value) {
    const prefix = settings.prefix || "";
    if (!prefix) return value;
    // Detect separator style from the prefix (backslash => Windows).
    const sep = prefix.includes("\\") ? "\\" : "/";
    let base = prefix;
    let rest = value;
    if (base.endsWith("/") || base.endsWith("\\")) base = base.slice(0, -1);
    if (rest.startsWith("/") || rest.startsWith("\\")) rest = rest.slice(1);
    // If Windows-style prefix, convert the path's forward slashes to backslashes.
    if (sep === "\\") rest = rest.replace(/\//g, "\\");
    return base + sep + rest;
  }

  function buildName(file) {
    const stored = file.Name || ""; // e.g. "2026/08/20260802_132822_992C503C.cr2"
    const value =
      settings.pathMode === "fullpath" ? stored : stored.split("/").pop();
    return applyPrefix(value);
  }

  // --- UI helpers ---------------------------------------------------------
  function toast(message, kind = "info") {
    const colors = { ok: "#2e7d32", warn: "#ed6c02", err: "#c62828", info: "#333" };
    const el = document.createElement("div");
    el.textContent = message;
    Object.assign(el.style, {
      position: "fixed", bottom: "24px", left: "50%", transform: "translateX(-50%)",
      background: colors[kind] || colors.info, color: "white", padding: "10px 16px",
      borderRadius: "6px", fontSize: "14px", fontFamily: "system-ui, sans-serif",
      zIndex: "2147483647", boxShadow: "0 2px 8px rgba(0,0,0,0.4)", opacity: "0",
      transition: "opacity 0.15s ease", pointerEvents: "none", maxWidth: "80vw",
      textAlign: "center",
    });
    document.body.appendChild(el);
    requestAnimationFrame(() => (el.style.opacity = "1"));
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 200); }, 2400);
  }

  function flashIcon(icon, kind = "ok") {
    const colors = { ok: "#4caf50", warn: "#ed6c02", err: "#e53935" };
    const prevColor = icon.style.color;
    const prevTransform = icon.style.transform;
    icon.style.color = colors[kind] || colors.ok;
    icon.style.transform = "scale(1.35)";
    icon.style.transition = "transform 0.15s ease, color 0.15s ease";
    setTimeout(() => {
      icon.style.color = prevColor;
      icon.style.transform = prevTransform;
    }, 900);
  }

  function openFilesTab(tile) {
    const editBtn =
      tile.querySelector(".action-title-edit") || tile.querySelector(".meta-title");
    if (editBtn) editBtn.click();
    const start = Date.now();
    const timer = setInterval(() => {
      const tab = Array.from(
        document.querySelectorAll(".v-tab, button, a, [role='tab']")
      ).find((el) => el.textContent.trim() === "Files" && el.offsetParent !== null);
      if (tab) { tab.click(); clearInterval(timer); }
      else if (Date.now() - start > 4000) {
        clearInterval(timer);
        toast("Opened photo — switch to the Files tab", "info");
      }
    }, 100);
  }

  // --- Main click handler -------------------------------------------------
  async function handleClick(tile, icon) {
    const uid = tile.dataset.uid;
    if (!uid) { toast("No photo UID on this tile", "err"); return; }
    try {
      const photo = await fetchPhoto(uid);
      const raws = rawFilesOf(photo);
      if (raws.length === 0) {
        toast("No raw files available", "warn");
        flashIcon(icon, "warn");
      } else if (raws.length === 1) {
        const name = buildName(raws[0]);
        await copyText(name);
        toast("Copied: " + name, "ok");
        flashIcon(icon, "ok");
      } else {
        toast(`${raws.length} raw files — opening Files tab`, "info");
        openFilesTab(tile);
      }
    } catch (e) {
      console.error("[RawCopier]", e);
      toast("Error: " + e.message, "err");
      flashIcon(icon, "err");
    }
  }

  // --- Bind to the existing RAW badge -------------------------------------
  function bindTile(tile) {
    const icon = tile.querySelector(".action-raw, i.mdi-raw");
    if (!icon || icon.dataset.rawCopyBound) return;
    icon.dataset.rawCopyBound = "1";
    icon.style.cursor = "pointer";
    icon.title = "Copy RAW filename";
    icon.addEventListener(
      "click",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleClick(tile, icon);
      },
      true
    );
  }

  function scan() {
    document
      .querySelectorAll(".media.result.is-photo, [data-uid].media")
      .forEach(bindTile);
  }

  async function start() {
    await loadSettings();
    scan();
    new MutationObserver(scan).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    let ticks = 0;
    const poll = setInterval(() => {
      scan();
      if (++ticks > 20) clearInterval(poll);
    }, 500);
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
