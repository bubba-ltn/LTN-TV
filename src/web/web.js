// The browser version runs the app's own screens (guide, banner, settings, episodes). This adds only what a browser needs: the players stay locked
// until asked for, touch can do what the keyboard does, and the agreement can be withdrawn. Loaded after player.js and stage.js.
function webWithdraw() { // forget the agreement and everything this page saved; the next screen contacts nobody
  setPlayerControls(false, false);
  for (const k of Object.keys(localStorage)) if (/^(ltn|bw)-/.test(k)) localStorage.removeItem(k);
  location.replace("./");
}
(() => {
  const el = (id) => document.getElementById(id);

  // Player controls: until the viewer turns them on, no click, tap or Tab reaches a player. ytf and Twitch's frame are both replaced as channels load.
  function lockFrames() {
    const locked = !inPlayerControls();
    for (const f of document.querySelectorAll("#yt iframe, #tw iframe")) {
      f.toggleAttribute("inert", locked);
      if (locked) f.setAttribute("tabindex", "-1"); else f.removeAttribute("tabindex");
    }
  }
  document.addEventListener("playercontrols", lockFrames);
  const frames = new MutationObserver(lockFrames);
  for (const id of ["yt", "tw"]) frames.observe(el(id), { childList: true, subtree: true });
  lockFrames();

  // A click or tap inside an unlocked player leaves the keyboard there, and the page hears no keys: take it back. A keyboard user who tabbed
  // into the player keeps it. (The page is not told where a click inside a player was, so a Tab just before is what tells the two apart.)
  let tabbedAt = 0;
  addEventListener("keydown", (e) => { if (e.key === "Tab") tabbedAt = Date.now(); }, true);
  addEventListener("blur", () => setTimeout(() => {
    const a = document.activeElement;
    if (Date.now() - tabbedAt > 500 && document.hasFocus() && a && a.tagName === "IFRAME") { a.blur(); window.focus(); }
  }, 150));

  el("wpc").onclick = () => { closeGuide(); setPlayerControls(true); };
  el("wsettings").onclick = () => { closeGuide(); openSettings(); };
  el("wclose").onclick = () => closeGuide();

  // A browser may hold a video until it is tapped, which a locked player cannot be: say how, and keep saying it until the video plays.
  const HINT = matchMedia("(pointer: coarse)").matches ? "VIDEO NOT STARTING? TAP CONTROLS, THEN THE VIDEO" : "VIDEO NOT STARTING? PRESS P, OR OPEN THE GUIDE AND CHOOSE PLAYER CONTROLS";
  let watched = "", since = 0, played = false;
  setInterval(() => {
    el("wpc").hidden = !playerUp();
    const src = el("yt").classList.contains("on") ? el("ytf").getAttribute("src") : "";
    const key = src && tuneGen + " " + src;
    if (key !== watched) { watched = key; since = Date.now(); played = false; }
    if (ytInfo.playerState === 1) played = true;
    const msg = el("msg"), stuck = !!key && !played && Date.now() - since >= 8000 && !inPlayerControls() && (mode === "tv" || PLATFORM.pinned);
    if (stuck && !msg.textContent) showMsg(HINT);
    else if (!stuck && msg.textContent === HINT) showMsg("");
  }, 1000);

  // Phones: the guide stays open beside the video, with these under both.
  const pinned = PLATFORM.pinned;
  document.body.classList.toggle("pin", pinned);
  const shut = () => { closeSettings(); closeEpisodes(); };
  el("teps").onclick = () => { const open = epsOpen; shut(); if (!open) openEpisodes(); barState(); };
  el("tsettings").onclick = () => { const open = settingsOpen; shut(); if (!open) openSettings(); barState(); };
  el("tplayer").onclick = () => { shut(); togglePlayerControls(); barState(); };
  el("tfav").onclick = () => { toggleFav(channels[tuned]?.id); renderGuide(); renderSettings(); barState(); };
  function barState() {
    const channel = channels[tuned];
    el("teps").disabled = !channel || !ltnSource(channel);
    el("tplayer").disabled = !playerUp() && !inPlayerControls();
    el("tplayer").setAttribute("aria-pressed", String(inPlayerControls()));
    el("tfav").setAttribute("aria-pressed", String(!!channel && isFav(channel.id)));
  }
  if (pinned) {
    setInterval(barState, 500);
    document.addEventListener("playercontrols", barState);
  }

  // With a finger there are no keys to name: the buttons drop their "(G)", and the two hints say what to tap.
  if (pinned) {
    const plain = () => {
      for (const b of document.querySelectorAll("#gbtns button, #sclose, #eclose, #srows .sl, #erows .sl, #ltnpause")) {
        const text = b.textContent.replace(/\s*\((?:[A-Z]|ESC|Esc)\)(?=:|$)/, "").replace("SPACE =", "TAP =");
        if (text !== b.textContent) b.textContent = text;
      }
    };
    plain();
    for (const id of ["gbtns", "sclose", "eclose", "srows", "erows", "ltnpause"]) new MutationObserver(plain).observe(el(id), { childList: true, subtree: true, characterData: true });
    el("pchint").textContent = "PLAYER CONTROLS ON: tap the video to skip ads or use links. Tap here to lock it again.";
  }

  // Touch in the guide: swipe up or down for more channels, sideways for earlier or later.
  let from = null;
  addEventListener("touchstart", (e) => { from = mode === "guide" && e.touches.length === 1 && !e.target.closest("#touchbar, #settings, #eps, #ltn, #brk, #start") ? e.touches[0] : null; }, { passive: true });
  addEventListener("touchend", (e) => {
    if (!from || mode !== "guide") return;
    const x = e.changedTouches[0].clientX - from.clientX, y = e.changedTouches[0].clientY - from.clientY;
    from = null;
    if (Math.max(Math.abs(x), Math.abs(y)) < 40) return; // a tap
    if (Math.abs(x) > Math.abs(y)) guideTime(x < 0 ? 1 : -1);
    else guideRows(Math.sign(-y) * Math.max(1, Math.round(Math.abs(y) / 60)), false);
  }, { passive: true });

  // turning the phone re-fills the guide, and can make or take the room Twitch needs
  let room = PLATFORM.twitchFits();
  addEventListener("resize", () => {
    const fits = PLATFORM.twitchFits();
    if (fits !== room && started && el("tw").classList.contains("on")) tune(tuned, false);
    room = fits;
    renderGuide();
  });
})();
