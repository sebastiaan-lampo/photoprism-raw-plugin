/* PhotoPrism Raw Filename Copier  v1.3
 *
 * Reuses the existing RAW badge on each tile as the trigger.
 * On click it fetches the photo details from the API and inspects the Files array:
 *   - 0 raw files  -> small "no raw files" message
 *   - 1 raw file   -> copies the filename to the clipboard + visual confirmation
 *   - 2+ raw files -> opens the photo's Files tab
 *
 * A "raw" file is one whose FileType (or MediaType) is "raw".
 */

console.log("[RawCopier] loaded on " + location.href);

(() => {
  "use strict";

  // true  -> copy full path,   e.g. "2026/08/20260802_132822_992C503C.cr2"
  // false -> copy bare filename, e.g. "20260802_132822_992C503C.cr2"
  const COPY_FULL_PATH = false;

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
    // Preferred: async Clipboard API (needs a secure context: https/localhost).
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        /* fall through to legacy path */
      }
    }
    // Fallback for plain HTTP origins like http://dominion.local:2342
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    Object.assign(ta.style, {
      position: "fixed",
      top: "-9999px",
      left: "-9999px",
      opacity: "0",
    });
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_) {
      ok = false;
    }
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
  function displayName(file) {
    const name = file.Name || "";
    return COPY_FULL_PATH ? name : name.split("/").pop();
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
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 200); }, 2200);
  }

  // Briefly recolour the RAW badge to confirm the action visually.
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
        const name = displayName(raws[0]);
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
    // The RAW indicator icon PhotoPrism already renders on raw tiles.
    const icon = tile.querySelector(".action-raw, i.mdi-raw");
    if (!icon || icon.dataset.rawCopyBound) return;

    icon.dataset.rawCopyBound = "1";
    icon.style.cursor = "pointer";
    icon.title = "Copy RAW filename";

    // Capture phase + stop propagation so we don't trigger the viewer (input-open).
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

  function start() {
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
