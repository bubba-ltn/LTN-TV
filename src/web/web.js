// The browser version's controls: real buttons and a channel list around the screen, never over a player. Loaded after player.js, whose channels,
// tune() and settings it uses. The app's overlays (guide, banner, settings) are not shown here (web.css).
(() => {
  const el = (id) => document.getElementById(id);
  const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const list = el("weblist"), rows = new Map(); // channel id -> its button
  let listSig = "", room = null;

  // Start over and recent episodes: listed under the buttons, never over the player.
  let epsShown = false, epsSig = "", epsFor = "";
  function renderEpisodes() {
    const found = ltnEpisodes(channels[tuned]), over = el("wover"), more = el("weps"), box = el("wepslist");
    const behind = ltnOffLive();
    over.hidden = !behind && !found?.current;
    put(over, behind ? "Back to Live" : "Start over");
    more.hidden = !found;
    if (channels[tuned].id !== epsFor) { epsFor = channels[tuned].id; epsShown = false; } // the list closes on a change of channel
    const open = epsShown && !!found;
    more.setAttribute("aria-expanded", open);
    box.hidden = !open;
    const items = open ? found.list : [], sig = open ? channels[tuned].id + found.heading + items.map((v) => v.id).join() : "";
    if (sig === epsSig) return;
    epsSig = sig;
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset.id : "";
    box.textContent = "";
    if (!open) return;
    const head = document.createElement("h2");
    head.textContent = items.length ? found.heading : "No episodes to show just now.";
    box.append(head);
    for (const video of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = video.title;
      b.dataset.id = video.id;
      b.onclick = () => { epsShown = false; ltnPlayDemand(video); render(); el("wover").focus({ preventScroll: true }); el("screen").scrollIntoView({ block: "nearest" }); };
      box.append(b);
      if (video.id === focused) b.focus({ preventScroll: true });
    }
  }
  function toggleEpisodes() {
    epsShown = !epsShown;
    if (epsShown && !ltnFeedNews()) ltnFeedFetch("news").then(render).catch(() => {});
    render();
  }
  function overOrLive() {
    if (ltnOffLive()) backToLive(); else startOver();
    render();
  }

  const go = (i) => { if (!started) begin(); select(i); render(); };
  function step(d) { if (!started) return begin(); surf(d); render(); }

  function captions() {
    setS({ captions: !S.captions });
    if (S.captions) ytCmd("loadModule", ["captions"]); else ytNoCaptions();
    render();
  }
  function buildList(indexes) {
    list.textContent = ""; rows.clear();
    for (const i of indexes) {
      const ch = channels[i], b = document.createElement("button");
      b.type = "button";
      for (const c of ["wnum", "wname", "wnow", "wlive"]) { const s = document.createElement("span"); s.className = c; b.append(s); }
      b.onclick = () => { go(channels.findIndex((c) => c.id === ch.id)); el("screen").scrollIntoView({ block: "nearest" }); };
      rows.set(ch.id, b);
      list.append(b);
    }
  }

  function render() {
    if (!channels.length) return;
    renderControls();
    renderEpisodes();
    const now = Date.now() / 1000, ch = channels[tuned], line = nowLine(ch, now);
    const screen = el("brk").classList.contains("on") ? "break" : el("yt").classList.contains("on") ? "yt" : el("tw").classList.contains("on") ? "tw" : el("ltn").classList.contains("on") ? "news" : "";
    if (document.body.dataset.screen !== screen) document.body.dataset.screen = screen;
    put(el("webchannel"), ch.num + "  " + ch.name);
    put(el("webtitle"), line.t || "");
    put(el("webnext"), line.demand ? "Watching from the start" : line.n && ch.kind !== "twitch" ? "Next: " + line.n.replace(/^Up next: /, "") : line.n || "");
    const msg = el("msg").style.display === "flex" ? el("msg").textContent : "";
    const none = S.favOnly && !channels.some((c) => isFav(c.id)) ? "No favorites yet, so every channel is listed. Use the Favorite button to add this one." : "";
    put(el("webstatus"), msg || (el("bars").style.display === "flex" ? "Loading channel..." : none));
    const mute = el("wmute"), cc = el("wcc"), fav = el("wfav"), only = el("wfavonly"), pause = el("wpause");
    mute.hidden = cc.hidden = screen === "tw"; // Twitch's frame cannot be told from here: its own controls do both
    put(mute, S.muteWindow ? "Unmute" : "Mute");
    put(cc, S.captions ? "Captions on" : "Captions off"); cc.setAttribute("aria-pressed", !!S.captions);
    put(fav, isFav(ch.id) ? "\u2605 Favorite" : "\u2606 Favorite"); fav.setAttribute("aria-pressed", isFav(ch.id));
    put(only, S.favOnly ? "Show all" : "Favorites only");
    pause.hidden = screen !== "news"; put(pause, ltnPaused ? "Resume news" : "Pause news");
    const indexes = chList(), sig = indexes.map((i) => channels[i].id + channels[i].name + channels[i].num).join();
    if (sig !== listSig) { listSig = sig; buildList(indexes); }
    for (const i of indexes) {
      const c = channels[i], b = rows.get(c.id), live = isLive(c);
      const [num, name, on, tag] = b.children;
      put(num, String(c.num)); put(name, c.name); put(on, nowLine(c, now).t || ""); put(tag, live ? "LIVE" : "");
      if (i === tuned) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    }
  }

  el("wprev").onclick = () => step(-1);
  el("wnext").onclick = () => step(1);
  el("wmute").onclick = () => { toggleMute(); render(); };
  el("wcc").onclick = captions;
  el("wover").onclick = overOrLive;
  el("weps").onclick = toggleEpisodes;
  el("wfull").onclick = () => window.bw.fullscreen();
  el("wfull").hidden = !document.fullscreenEnabled; // iPhone: the player's own full-screen button is the way
  el("wfav").onclick = () => { toggleFav(channels[tuned] && channels[tuned].id); render(); };
  el("wfavonly").onclick = () => { setS({ favOnly: !S.favOnly }); render(); };
  el("wpause").onclick = () => { ltnTogglePause(); render(); };
  el("wwithdraw").onclick = () => { // forget the agreement and everything this page saved; the next screen contacts nobody
    setPlayerControls(false, false);
    for (const k of Object.keys(localStorage)) if (/^(ltn|bw)-/.test(k)) localStorage.removeItem(k);
    location.replace("./");
  };

  // Player controls: until the viewer turns them on, no click, tap or Tab reaches a player. ytf and Twitch's frame are both replaced as channels load.
  const screenBox = el("screen");
  let watched = null, loadedAt = 0, played = false; // the YouTube frame and address on screen, since when, and whether it has played
  function lockFrames() {
    const locked = !inPlayerControls();
    for (const f of screenBox.querySelectorAll("iframe")) {
      f.toggleAttribute("inert", locked);
      if (locked) f.setAttribute("tabindex", "-1"); else f.removeAttribute("tabindex");
    }
  }
  function renderControls() {
    const on = inPlayerControls(), up = playerUp();
    if (on && !up) return setPlayerControls(false, false); // an ad break, the news, or the narrow-screen notice took the player
    const button = el("wpc"), note = el("wpcnote");
    const lostFocus = !on && document.activeElement === note;
    button.hidden = !up;
    put(button, on ? "Controls on" : "Player controls");
    button.setAttribute("aria-pressed", on);
    note.hidden = !on;
    el("wpchint").hidden = on || !up;
    if (lostFocus && up) button.focus();
    watchStart();
  }
  function watchStart() { // a YouTube player that has not started after 5 s may be waiting for a tap, which locked it cannot get
    const frame = el("ytf"), src = el("yt").classList.contains("on") ? frame.getAttribute("src") : null;
    const key = src && tuneGen + " " + src;
    if (key !== watched) { watched = key; loadedAt = Date.now(); played = false; }
    if (ytInfo.playerState === 1) played = true;
    el("wpchint").classList.toggle("strong", !!key && !played && Date.now() - loadedAt >= 5000);
  }
  // A click or tap inside an unlocked player leaves the keyboard there, and the page hears no keys: take it back. A keyboard user who tabbed
  // into the player keeps it. (The page is not told where a click inside a player was, so a Tab just before is what tells the two apart.)
  let tabbedAt = 0;
  const reclaim = () => setTimeout(() => {
    const a = document.activeElement;
    if (Date.now() - tabbedAt > 500 && document.hasFocus() && a && a.tagName === "IFRAME") { a.blur(); window.focus(); }
  }, 150);
  addEventListener("blur", reclaim);
  el("wpc").onclick = () => { togglePlayerControls(); render(); };
  el("wpcnote").onclick = () => { setPlayerControls(false); render(); };
  document.addEventListener("playercontrols", () => { lockFrames(); renderControls(); });
  new MutationObserver(() => { lockFrames(); renderControls(); }).observe(screenBox, { childList: true, subtree: true });
  const layers = new MutationObserver(renderControls);
  for (const id of ["ltn", "yt", "tw", "brk"]) layers.observe(el(id), { attributes: true, attributeFilter: ["class"] });
  lockFrames();

  // The keyboard, in the capture phase: the app's shortcuts would open screens this page does not have.
  addEventListener("keydown", (e) => {
    if (e.key === "Tab") tabbedAt = Date.now();
    if (e.key === "Tab" || e.ctrlKey || e.metaKey || e.altKey) return e.stopImmediatePropagation();
    if (!started) return; // any key starts (player.js)
    // player.js owns player controls: P, and while they are on, the two keys that leave them
    if (e.key === "p" || e.key === "P" || (inPlayerControls() && (e.key === "Escape" || e.key === "Backspace"))) return;
    e.stopImmediatePropagation();
    const k = e.key, free = e.target === document.body;
    if (/^[0-9]$/.test(k)) typeDigit(k);
    else if (k === "m" || k === "M") toggleMute();
    else if (k === "c" || k === "C") captions();
    else if (k === "e" || k === "E") toggleEpisodes();
    else if (k === "r" || k === "R") startOver();
    else if (k === "l" || k === "L") backToLive();
    else if (k === "f" || k === "F") window.bw.fullscreen();
    else if (free && (k === "ArrowUp" || k === "ArrowDown")) step(k === "ArrowUp" ? 1 : -1);
    else return;
    e.preventDefault();
    render();
  }, true);

  // turning the phone can make or take the room Twitch needs
  addEventListener("resize", () => {
    const fits = document.documentElement.clientWidth >= 400;
    if (room !== null && fits !== room && started && document.body.dataset.screen === "tw") tune(tuned, false);
    room = fits;
  });
  room = document.documentElement.clientWidth >= 400;
  new MutationObserver(render).observe(el("msg"), { childList: true, attributes: true });
  setInterval(render, 1000);
  bootP.then(render);
})();
