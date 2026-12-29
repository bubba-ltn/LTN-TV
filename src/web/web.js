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

  // Full screen. Where a page can have it, the button does it. An iPhone cannot (no page can there, in any browser), so the button says how to
  // get the same from the home screen. From the home screen there are no bars left to hide, so no button.
  const onHome = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // an iPad calls itself a Mac
  const fullNow = () => document.fullscreenElement || document.webkitFullscreenElement;
  const howTo = () => {
    el("fsnote").querySelector("p").textContent = ios
      ? "For full screen: open this page in Safari, tap Share, then Add to Home Screen. Open LTN TV from its new icon."
      : "This browser can\u2019t go full screen. In its menu choose Add to Home screen, then open LTN TV from the new icon.";
    el("fsnote").classList.add("on");
  };
  el("tfull").hidden = onHome;
  el("tfull").onclick = () => {
    const page = document.documentElement, ask = page.requestFullscreen || page.webkitRequestFullscreen;
    if (fullNow()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else if (ask && (document.fullscreenEnabled || document.webkitFullscreenEnabled)) Promise.resolve(ask.call(page)).catch(howTo);
    else if (el("fsnote").classList.contains("on")) el("fsnote").classList.remove("on");
    else howTo();
  };
  el("fsok").onclick = () => el("fsnote").classList.remove("on");
  for (const change of ["fullscreenchange", "webkitfullscreenchange"]) document.addEventListener(change, () => {
    el("tfull").querySelector("span").textContent = fullNow() ? "Exit" : "Full";
    el("tfull").setAttribute("aria-label", fullNow() ? "Exit full screen" : "Full screen");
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
  addEventListener("touchstart", (e) => { from = e.touches.length === 1 && !e.target.closest("#touchbar, #fsnote, #settings, #eps, #ltn, #brk, #start") ? e.touches[0] : null; }, { passive: true });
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
