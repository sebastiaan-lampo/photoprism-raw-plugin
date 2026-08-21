/* PhotoPrism Raw Filename Copier  v1.1
 *
 * Reuses the existing RAW badge on each tile as the trigger.
 *
 * Left click on the RAW icon:
 *   - 0 raw files  -> "no raw files" toast
 *   - 1 raw file   -> copies the filename (per settings) to the clipboard
 *   - 2+ raw files -> opens the photo's Files tab
 *
 * Hover refresh action:
 *   Hovering the RAW badge expands a red refresh icon to the LEFT of the RAW icon.
 *   Clicking it:
 *     1. Deletes the JPEG sidecar file(s) via DELETE /api/v1/photos/{uid}/files/{fileUID}
 *     2. Re-indexes the photo's folder via POST /api/v1/index  (body: { path, rescan })
 *
 * Settings (options page, storage.sync):
 *   - pathMode : "filename" | "fullpath"
 *   - prefix   : string prepended to the copied result
 */

console.log("[RawCopier] loaded on " + location.href);

(() => {
  "use strict";

  const api = typeof browser !== "undefined" ? browser : chrome;

  // --- Settings -----------------------------------------------------------
  const DEFAULTS = { pathMode: "filename", prefix: "" };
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

  if (api.storage && api.storage.onChanged) {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== "sync") return;
      for (const k of Object.keys(changes)) settings[k] = changes[k].newValue;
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

  function authHeaders(extra) {
    const token = getToken();
    if (!token) throw new Error("no session token found");
    return Object.assign({ Authorization: "Bearer " + token }, extra || {});
  }

  async function fetchPhoto(uid) {
    const res = await fetch(`/api/v1/photos/${uid}`, { headers: authHeaders() });
    if (!res.ok) throw new Error("API " + res.status);
    return res.json();
  }

  async function setPrimary(uid, fileUid) {
    const url = `/api/v1/photos/${uid}/files/${fileUid}/primary`;
    let res = await fetch(url, { method: "POST", headers: authHeaders() });
    if (res.status === 404 || res.status === 405) {
      res = await fetch(url, { method: "PUT", headers: authHeaders() });
    }
    if (!res.ok) throw new Error("set primary " + res.status);
    return res.json().catch(() => ({}));
  }

  async function deleteFile(uid, fileUid) {
    const res = await fetch(`/api/v1/photos/${uid}/files/${fileUid}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error("delete " + res.status);
    return res.json().catch(() => ({}));
  }

  async function reindexFolder(path) {
    const res = await fetch(`/api/v1/index`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ path: path || "/", rescan: true }),
    });
    if (!res.ok) throw new Error("index " + res.status);
    return res.json().catch(() => ({}));
  }

  // --- Clipboard (insecure-context fallback) ------------------------------
  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) { }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    Object.assign(ta.style, { position: "fixed", top: "-9999px", left: "-9999px", opacity: "0" });
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
    ta.remove();
    if (!ok) throw new Error("clipboard blocked (insecure context)");
    return true;
  }

  // --- File classification ------------------------------------------------
  function rawFilesOf(photo) {
    return (photo.Files || []).filter(
      (f) => f.FileType === "raw" || f.MediaType === "raw"
    );
  }

  function jpegSidecarsOf(photo) {
    return (photo.Files || []).filter(
      (f) => f.Root === "sidecar" && (f.FileType === "jpg" || f.Mime === "image/jpeg")
    );
  }

  // Best candidate to become primary when we must remove the primary JPEG:
  // prefer a RAW file, else any file in storage rather than in sidecar.
  function primaryCandidate(photo) {
    const files = photo.Files || [];
    return (
      files.find((f) => f.FileType === "raw" || f.MediaType === "raw") ||
      files.find((f) => f.Root === "storage") ||
      null
    );
  }

  function applyPrefix(value) {
    const prefix = settings.prefix || "";
    if (!prefix) return value;
    const sep = prefix.includes("\\") ? "\\" : "/";
    let base = prefix;
    let rest = value;
    if (base.endsWith("/") || base.endsWith("\\")) base = base.slice(0, -1);
    if (rest.startsWith("/") || rest.startsWith("\\")) rest = rest.slice(1);
    if (sep === "\\") rest = rest.replace(/\//g, "\\");
    return base + sep + rest;
  }

  function buildName(file) {
    const stored = file.Name || "";
    const value = settings.pathMode === "fullpath" ? stored : stored.split("/").pop();
    return applyPrefix(value);
  }

  // --- Shared styles (spin keyframe) --------------------------------------
  function ensureStyle() {
    if (document.getElementById("pp-raw-style")) return;
    const s = document.createElement("style");
    s.id = "pp-raw-style";
    s.textContent =
      "@keyframes pp-spin{to{transform:rotate(360deg)}}" +
      ".pp-raw-refresh.spinning{animation:pp-spin .7s linear infinite}";
    (document.head || document.documentElement).appendChild(s);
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
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 200); }, 2600);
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

  // --- RAW icon click (copy) --------------------------------------
  async function handleCopyClick(tile, icon) {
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

  // --- Refresh icon click (promote raw -> delete sidecar -> re-index) -----
  async function handleRefreshClick(tile, icon) {
    const uid = tile.dataset.uid;
    if (!uid) { toast("No photo UID on this tile", "err"); return; }
    if (icon.dataset.busy === "1") return;
    icon.dataset.busy = "1";
    icon.classList.add("spinning");
    try {
      const photo = await fetchPhoto(uid);
      
      /* Photoprism seems to break with a hard force delete. 
       * Export to the sidecars folder instead and trigger a refresh of the folder when done.
       * TODO: Remove this supurfluous code when workflow is confirmed.
       * TODO: Also remove the related helper functions that will no longer be used.

      const sidecars = jpegSidecarsOf(photo);

      if (sidecars.length === 0) {
        toast("No JPEG sidecar found to delete", "warn");
        return;
      }

      // PhotoPrism won't delete a primary file. If a sidecar is primary,
      // promote the RAW (or another non-JPEG file) to primary first.
      const sidecarIsPrimary = sidecars.some((f) => f.Primary);
      if (sidecarIsPrimary) {
        const candidate = primaryCandidate(photo);
        if (!candidate) {
          throw new Error("no non-JPEG file to promote to primary");
        }
        await setPrimary(uid, candidate.UID);
      }

      for (const f of sidecars) {
        await deleteFile(uid, f.UID);
      }


      const n = sidecars.length;
      toast(
        `Deleted ${n} JPEG sidecar${n > 1 ? "s" : ""} & re-indexed ${photo.Path || "/"}`,
        "ok"
      );
*/

      await reindexFolder(photo.Path);
      toast(
        `Re-indexed ${photo.Path || "/"}`,
        "ok"
      );
    } catch (e) {
      console.error("[RawCopier]", e);
      toast("Error: " + e.message, "err");
    } finally {
      icon.classList.remove("spinning");
      icon.dataset.busy = "0";
    }
  }

  // --- Inject the hover refresh control -----------------------------------
  function addRefreshControl(tile, rawIcon) {
    const openBtn = rawIcon.closest(".input-open") || rawIcon.parentElement;
    if (!openBtn || openBtn.dataset.rawRefreshAdded) return;
    openBtn.dataset.rawRefreshAdded = "1";

    // Turn the badge into an auto-width pill so BOTH icons fit inside the
    // dark background. We give it our own background + padding so it grows
    // to the left as the refresh icon expands on hover.
    Object.assign(openBtn.style, {
      display: "inline-flex",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      width: "auto",
      minWidth: "0",
      height: "auto",
      boxSizing: "content-box",
      padding: "4px 7px",
      background: "rgba(0,0,0,0.5)",
      borderRadius: "999px",
    });

    const refresh = document.createElement("i");
    refresh.className = "mdi mdi-refresh pp-raw-refresh";
    refresh.title = "Delete JPEG sidecar & re-index folder";
    Object.assign(refresh.style, {
      color: "#e53935",
      cursor: "pointer",
      maxWidth: "0",
      opacity: "0",
      overflow: "hidden",
      transform: "scale(0.6)",
      marginRight: "0",
      lineHeight: "1",
      transition:
        "max-width 0.18s ease, opacity 0.18s ease, transform 0.18s ease, margin 0.18s ease",
    });
    openBtn.insertBefore(refresh, openBtn.firstChild);

    const reveal = () => {
      refresh.style.maxWidth = "1.4em";
      refresh.style.opacity = "1";
      refresh.style.transform = "scale(1)";
      refresh.style.marginRight = "6px";
    };
    const hide = () => {
      if (refresh.dataset.busy === "1" || refresh.classList.contains("spinning")) return;
      refresh.style.maxWidth = "0";
      refresh.style.opacity = "0";
      refresh.style.transform = "scale(0.6)";
      refresh.style.marginRight = "0";
    };

    openBtn.addEventListener("mouseenter", reveal);
    openBtn.addEventListener("mouseleave", hide);

    refresh.addEventListener(
      "click",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleRefreshClick(tile, refresh);
      },
      true
    );
  }

  // --- Bind everything to a tile ------------------------------------------
  function bindTile(tile) {
    const rawIcon = tile.querySelector(".action-raw, i.mdi-raw");
    if (!rawIcon) return;

    // Copy handler on the RAW icon (guard against double-bind).
    if (!rawIcon.dataset.rawCopyBound) {
      rawIcon.dataset.rawCopyBound = "1";
      rawIcon.style.cursor = "pointer";
      rawIcon.title = "Copy RAW filename";
      rawIcon.addEventListener(
        "click",
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          handleCopyClick(tile, rawIcon);
        },
        true
      );
    }

    // Hover refresh control next to it.
    addRefreshControl(tile, rawIcon);
  }

  function scan() {
    document
      .querySelectorAll(".media.result.is-photo, [data-uid].media")
      .forEach(bindTile);
  }

  async function start() {
    ensureStyle();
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
