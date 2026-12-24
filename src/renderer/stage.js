// Keeps the video player clear. YouTube's and Twitch's terms do not allow anything in front of their players, so whenever a banner, message, number or
// note is showing, the player shrinks to the space left over; while a menu or question is up it moves to a corner (see "dock" in index.html).
// A new on-screen element belongs in TOP, BOTTOM or MENUS below.
(() => {
  const el = (id) => document.getElementById(id);
  const TOP = ["nextlive", "digits", "msg"], BOTTOM = ["banner", "pchint", "upnext"], MENUS = ["guide", "settings", "quit", "upd"], PLAYERS = ["yt", "tw"];
  const GAP = 8;
  const shown = (n) => { const s = getComputedStyle(n); return s.display !== "none" && s.visibility !== "hidden"; };
  const set = (name, px) => { const v = px + "px", st = document.documentElement.style; if (st.getPropertyValue(name) !== v) st.setProperty(name, v); };

  function layout() {
    const player = PLAYERS.some((id) => el(id).classList.contains("on"));
    const dock = player && MENUS.some((id) => el(id).classList.contains("on"));
    document.body.classList.toggle("hasplayer", player);
    document.body.classList.toggle("dock", dock);
    const msg = el("msg"), note = el("nextlive");
    const msgTop = player && !dock && shown(note) ? Math.ceil(note.getBoundingClientRect().bottom) + "px" : "";
    if (msg.style.top !== msgTop) msg.style.top = msgTop; // the message goes under the note, not across it
    let top = 0, bottom = 0;
    if (player && !dock) {
      for (const id of TOP) if (shown(el(id))) top = Math.max(top, Math.ceil(el(id).getBoundingClientRect().bottom) + GAP);
      for (const id of BOTTOM) if (shown(el(id))) bottom = Math.max(bottom, Math.ceil(innerHeight - el(id).getBoundingClientRect().top) + GAP);
    }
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
  const reclaim = () => setTimeout(() => { const a = document.activeElement; if (document.hasFocus() && a && a.tagName === "IFRAME") { a.blur(); window.focus(); } }, 150);
  addEventListener("blur", reclaim);
  setInterval(() => { if (document.activeElement && document.activeElement.tagName === "IFRAME") reclaim(); }, 1000); // focus moving between frames fires no event
})();
