// Keeps the video player clear. YouTube's and Twitch's terms do not allow anything in front of their players, so whenever a banner, message, number or
// note is showing, the player shrinks to the space left over; while a menu or question is up it moves to a corner (see "dock" in index.html).
// A new on-screen element belongs in TOP, BOTTOM or MENUS below.
(() => {
  const el = (id) => document.getElementById(id);
  const TOP = ["nextlive", "digits", "msg"], BOTTOM = ["banner", "pchint", "upnext", "touchbar", "fsnote"].filter((id) => document.getElementById(id)) /* touchbar, fsnote: the web page only */, MENUS = ["guide", "settings", "eps", "quit", "upd"], PLAYERS = ["yt", "tw"];
  const GAP = 8;
  const shown = (n) => { const s = getComputedStyle(n); return s.display !== "none" && s.visibility !== "hidden"; };
  const set = (name, px) => { const v = px + "px", st = document.documentElement.style; if (st.getPropertyValue(name) !== v) st.setProperty(name, v); };

  // A change of size glides instead of jumping: 250ms, or twice that when the picture changes by more than half. It starts gently and finishes quickly.
  // The picture itself is resized (not stretched with a transform), so it never looks squashed on the way.
  const EASE = "cubic-bezier(0.6, 0, 0.8, 1)", SHORT = 250, LONG = 500;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let glide = null, holds = [], screen = "", last = null;
  const playing = () => PLAYERS.map(el).find((n) => n.classList.contains("on")) || null;
  const corner = (node) => getComputedStyle(node).borderTopLeftRadius; // square at full size, rounded when smaller (index.html)
  const box = (r, radius) => ({ top: r.top + "px", left: r.left + "px", width: r.width + "px", height: r.height + "px", right: "auto", bottom: "auto", borderRadius: radius });
  const same = (a, b) => ["top", "left", "width", "height"].every((k) => Math.abs(a[k] - b[k]) < 1);
  const share = (a, b) => Math.abs(a - b) / Math.max(a, b, 1); // of the larger one, so shrinking and growing back take the same time
  const touches = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  // Move the player from where it is on screen now to where the styles have just put it.
  function move(node, from, radius, running) {
    const to = node.getBoundingClientRect();
    const carryOn = running && running.node === node && same(running.to, to); // the same move, asked for again
    if (!carryOn && same(from, to)) return;
    const duration = carryOn ? running.duration : Math.max(share(from.width, to.width), share(from.height, to.height)) > 0.5 ? LONG : SHORT;
    const frames = carryOn ? running.frames : [box(from, radius), box(to, corner(node))];
    const anim = node.animate(frames, { duration, easing: EASE });
    if (carryOn) anim.currentTime = running.at;
    glide = { node, anim, to, frames, duration };
    anim.onfinish = () => { glide = null; };
    // A notice appears at once, but the player takes a moment to get out of its way: until it has, the notice stays unseen.
    for (const id of [...TOP, ...BOTTOM]) {
      const n = el(id);
      if (shown(n) && touches(n.getBoundingClientRect(), from)) holds.push(n.animate([{ opacity: 0 }, { opacity: 0 }], { duration: duration - (carryOn ? running.at : 0) }));
    }
  }

  function layout() {
    const node = playing(), from = node && node === last && node.getBoundingClientRect(); // includes a move still under way
    const radius = from && corner(node);
    const running = glide && { ...glide, at: glide.anim.currentTime || 0 };
    glide?.anim.cancel();
    for (const h of holds) h.cancel();
    holds = []; glide = null;
    const sameScreen = screen === innerWidth + "x" + innerHeight; // a resized window is followed at once
    screen = innerWidth + "x" + innerHeight;
    last = node;
    arrange();
    if (from && sameScreen && !still.matches) move(node, from, radius, running);
  }

  function arrange() {
    const player = PLAYERS.some((id) => el(id).classList.contains("on"));
    const dock = player && MENUS.some((id) => el(id).classList.contains("on"));
    document.body.classList.toggle("hasplayer", player);
    document.body.classList.toggle("dock", dock);
    const msg = el("msg"), note = el("nextlive");
    const msgTop = player && !dock && shown(note) ? Math.ceil(note.getBoundingClientRect().bottom) + "px" : "";
    if (msg.style.top !== msgTop) msg.style.top = msgTop; // the message goes under the note, not across it
    let top = 0, bottom = 0;
    document.body.classList.remove("tight");
    if (player && !dock) {
      for (const id of TOP) if (shown(el(id))) top = Math.max(top, Math.ceil(el(id).getBoundingClientRect().bottom) + GAP);
      for (const id of BOTTOM) if (shown(el(id))) bottom = Math.max(bottom, Math.ceil(innerHeight - el(id).getBoundingClientRect().top) + GAP);
    }
    // a short browser window: rather than take Twitch under 300 high, the notices are not shown (web.css)
    if (PLATFORM.web && el("tw").classList.contains("on") && innerHeight - top - bottom < 300 && !document.body.classList.contains("pc")) {
      document.body.classList.add("tight");
      top = bottom = 0;
    }
    if (bottom && !top) top = GAP; // as much room above the picture as between it and the panel under it
    if (top && !bottom) bottom = GAP; // and as much below it as under a note at the top
    document.body.classList.toggle("inset", top > 0 || bottom > 0); // something took room from the picture
    // Keep the player the shape of the picture, so the space around it shows our background, not the player's own black bars.
    let side = 0;
    if (player && !dock) {
      const room = innerHeight - top - bottom, w = Math.min(innerWidth, room * 16 / 9), h = w * 9 / 16;
      const small = PLATFORM.web && el("yt").classList.contains("on"); // a phone: YouTube may be 200 high, so the picture keeps its shape there too
      if (w >= (small ? 356 : 400) && h >= (small ? 200 : 300)) { // Twitch needs 400 x 300; in a smaller space the player takes all of it
        side = Math.floor((innerWidth - w) / 2);
        const spare = Math.floor((room - h) / 2);
        top += spare; bottom += spare;
      }
    }
    set("--player-side", side);
    set("--player-top", top);
    set("--player-bottom", bottom);
  }

  const watch = new MutationObserver(layout), size = new ResizeObserver(layout);
  for (const id of [...TOP, ...BOTTOM, ...MENUS, ...PLAYERS]) {
    watch.observe(el(id), { attributes: true, attributeFilter: ["class", "style"] });
    if (!PLAYERS.includes(id)) size.observe(el(id));
  }
  addEventListener("resize", layout);
  window.stageLayout = layout; // for code that measures the screen right after opening a menu
  layout();

  // In "player controls" (player.js) the player can be clicked, but a click would leave the keyboard inside it: take the keyboard straight back.
  // Not when the whole window lost focus (a YouTube link opened the browser): that would pull the app in front of it.
  if (PLATFORM.web) return;
  const reclaim = () => setTimeout(() => { const a = document.activeElement; if (document.hasFocus() && a && a.tagName === "IFRAME") { a.blur(); window.focus(); } }, 150);
  addEventListener("blur", reclaim);
  setInterval(() => { if (document.activeElement && document.activeElement.tagName === "IFRAME") reclaim(); }, 1000); // focus moving between frames fires no event
})();
