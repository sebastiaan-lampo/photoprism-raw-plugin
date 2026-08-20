/* PhotoPrism Raw Filename Copier
 *
 * Adds a button to every photo tile.
 * On click it fetches the photo details from the API and inspects the Files array:
 *   - 0 raw files      -> small "no raw files" message
 *   - 1 raw file       -> copies the filename to the clipboard + visual confirmation
 *   - 2+ raw files     -> opens the photo's Files tab
 *
 * A "raw" file is one whose FileType (or MediaType) is "raw".
 */

(() => {
  "use strict";

  // Loud startup log so we can confirm the script actually injects.
  console.log(
    "%c[RawCopier] content script loaded on " + location.href,
    "color:#7c4dff;font-weight:bold"
  );

  // --- Config -------------------------------------------------------------

  // true  -> copy the full stored path, e.g. "2026/08/20260802_132822_992C503C.cr2"
  // false -> copy only the bare filename, e.g. "20260802_132822_992C503C.cr2"
  const COPY_FULL_PATH = false;

  // --- Auth ---------------------------------------------------------------

  function getToken() {
    return localStorage.getItem("session.token");

    // AI CODE
    const knownKeys = [
      "session_id",
      "sessionId",
      "session",
      "access_token",
      "auth_token",
    ];
    for (const k of knownKeys) {
      const v = localStorage.getItem(k);
      if (v) return v;
    }
    for (const k of Object.keys(localStorage)) {
      if (/session|token/i.test(k)) {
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
      position: "fixed",
      bottom: "24px",
      left: "50%",
      transform: "translateX(-50%)",
      background: colors[kind] || colors.info,
      color: "white",
      padding: "10px 16px",
      borderRadius: "6px",
      fontSize: "14px",
      fontFamily: "system-ui, sans-serif",
      zIndex: "999999",
      boxShadow: "0 2px 8px rgba(0,0,0,0.4)",
      opacity: "0",
      transition: "opacity 0.15s ease",
      pointerEvents: "none",
      maxWidth: "80vw",
      textAlign: "center",
    });
    document.body.appendChild(el);
    requestAnimationFrame(() => (el.style.opacity = "1"));
    setTimeout(() => {
      el.style.opacity = "0";
      setTimeout(() => el.remove(), 200);
    }, 2200);
  }

  function flash(btn, ok = true) {
    const old = btn.textContent;
    btn.textContent = ok ? "\u2705" : "\u26A0\uFE0F";
    setTimeout(() => {
      btn.textContent = old;
    }, 1000);
  }

  function openFilesTab(tile) {
    const editBtn =
      tile.querySelector(".action-title-edit") ||
      tile.querySelector(".meta-title");
    if (editBtn) editBtn.click();

    const start = Date.now();
    const timer = setInterval(() => {
      const tab = Array.from(
        document.querySelectorAll(".v-tab, button, a, [role='tab']")
      ).find(
        (el) => el.textContent.trim() === "Files" && el.offsetParent !== null
      );
      if (tab) {
        tab.click();
        clearInterval(timer);
      } else if (Date.now() - start > 4000) {
        clearInterval(timer);
        toast("Opened photo — switch to the Files tab", "info");
      }
    }, 100);
  }

  // --- Main click handler -------------------------------------------------

  async function handleClick(tile, btn) {
    const uid = tile.dataset.uid;
    if (!uid) {
      toast("No photo UID on this tile", "err");
      return;
    }
    btn.disabled = true;
    try {
      const photo = await fetchPhoto(uid);
      const raws = rawFilesOf(photo);
      if (raws.length === 0) {
        toast("No raw files available", "warn");
        flash(btn, false);
      } else if (raws.length === 1) {
        const name = displayName(raws[0]);
        await navigator.clipboard.writeText(name);
        toast("Copied: " + name, "ok");
        flash(btn, true);
      } else {
        toast(`${raws.length} raw files — opening Files tab`, "info");
        openFilesTab(tile);
      }
    } catch (e) {
      console.error("[RawCopier]", e);
      toast("Error: " + e.message, "err");
      flash(btn, false);
    } finally {
      btn.disabled = false;
    }
  }

  // --- Button injection ---------------------------------------------------

  function addButton(tile) {
    if (tile.querySelector(".pp-raw-copy-btn")) return;

    // Prefer the .preview container, but fall back to the tile itself.
    const host = tile.querySelector(".preview") || tile;
    if (getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }

    const btn = document.createElement("button");
    btn.className = "pp-raw-copy-btn";
    btn.textContent = "\uD83D\uDCCB";
    btn.title = "Copy RAW filename";
    Object.assign(btn.style, {
      position: "absolute",
      top: "6px",
      left: "6px",
      zIndex: "10000",
      background: "rgba(0,0,0,0.65)",
      color: "white",
      border: "none",
      borderRadius: "4px",
      cursor: "pointer",
      padding: "3px 6px",
      fontSize: "14px",
      lineHeight: "1",
    });
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleClick(tile, btn);
    });
    host.appendChild(btn);
  }

  function scan() {
    // Primary selector, plus a couple of fallbacks in case classes differ.
    const tiles = document.querySelectorAll(
      ".media.result.is-photo, [data-uid].is-photo, [data-uid].media"
    );
    if (tiles.length) {
      console.log("[RawCopier] tiles found:", tiles.length);
    }
    tiles.forEach(addButton);
  }

  scan();

  const mo = new MutationObserver(() => scan());
  mo.observe(document.documentElement, { childList: true, subtree: true });

  // Safety net: rescan a few times after load in case the SPA is slow.
  let ticks = 0;
  const poll = setInterval(() => {
    scan();
    if (++ticks > 20) clearInterval(poll); // ~10s
  }, 500);
})();
