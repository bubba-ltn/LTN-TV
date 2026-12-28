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
    const msg = el("msg"), stuck = !!key && !played && Date.now() - since >= 8000 && !inPlayerControls() && mode === "tv";
    if (stuck && !msg.textContent) showMsg(HINT);
    else if (!stuck && msg.textContent === HINT) showMsg("");
  }, 1000);

  // The bar of TV buttons, for a finger (web.css shows it only where there is one). Each does what its key does.
  el("tdown").onclick = () => surf(-1);
  el("tup").onclick = () => surf(1);
  el("tguide").onclick = () => openGuide();
  el("tplayer").onclick = () => setPlayerControls(true);
  const muteLabel = () => {
    const text = S.muteWindow ? "Unmute" : "Mute", label = el("tmute").querySelector("span");
    if (label.textContent !== text) label.textContent = text;
    el("tmute").classList.toggle("off", !!S.muteWindow);
  };
  el("tmute").onclick = () => { toggleMute(); muteLabel(); };
  setInterval(muteLabel, 1000);

  // Full screen, offered only where a page can have it: not on an iPhone, and not from the home screen, which has no bars to hide.
  const onHome = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  el("tfull").hidden = !document.fullscreenEnabled || onHome;
  el("tfull").onclick = () => fullscreen();
  document.addEventListener("fullscreenchange", () => {
    const full = !!document.fullscreenElement;
    el("tfull").querySelector("span").textContent = full ? "Exit" : "Full";
    el("tfull").setAttribute("aria-label", full ? "Exit full screen" : "Full screen");
  });

  // With a finger there are no keys to name: the buttons drop their "(G)", and the two hints say what to tap.
  const touch = matchMedia("(pointer: coarse)").matches;
  if (touch) {
    const plain = () => {
      for (const b of document.querySelectorAll("#gbtns button, #sclose, #eclose")) {
        const text = b.textContent.replace(/\s*\((?:[A-Z]|ESC|Esc)\)$/, "");
        if (text !== b.textContent) b.textContent = text;
      }
    };
    plain();
    for (const id of ["gbtns", "sclose", "eclose"]) new MutationObserver(plain).observe(el(id), { childList: true, subtree: true, characterData: true });
    el("pchint").textContent = "PLAYER CONTROLS ON: tap the video to skip ads or use links. Tap here to go back to TV.";
  }

  // Swipes. Watching: up or down changes channel. In the guide: up or down for more channels, sideways for earlier or later.
  let from = null;
  addEventListener("touchstart", (e) => { from = e.touches.length === 1 && !e.target.closest("#touchbar, #settings, #eps, #ltn, #brk, #start") ? e.touches[0] : null; }, { passive: true });
  addEventListener("touchend", (e) => {
    if (!from) return;
    if (mode === "tv") {
      const dy = e.changedTouches[0].clientY - from.clientY, dx = e.changedTouches[0].clientX - from.clientX;
      from = null;
      if (started && !settingsOpen && !epsOpen && Math.abs(dy) >= 60 && Math.abs(dy) > Math.abs(dx)) surf(dy < 0 ? 1 : -1);
      return;
    }
    if (mode !== "guide") return;
    const x = e.changedTouches[0].clientX - from.clientX, y = e.changedTouches[0].clientY - from.clientY;
    from = null;
    if (Math.max(Math.abs(x), Math.abs(y)) < 40) return; // a tap
    if (Math.abs(x) > Math.abs(y)) guideTime(x < 0 ? 1 : -1);
    else guideRows(Math.sign(-y) * Math.max(1, Math.round(Math.abs(y) / 60)), false);
  }, { passive: true });

  // turning the phone can make or take the room Twitch needs
  let room = PLATFORM.twitchFits();
  addEventListener("resize", () => {
    const fits = PLATFORM.twitchFits();
    if (fits !== room && started && el("tw").classList.contains("on")) tune(tuned, false);
    room = fits;
  });
})();
