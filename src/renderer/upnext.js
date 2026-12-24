// "Coming up": for the last half minute of a scheduled programme, a bar under the player names the next one and counts down.
// When it starts, the channel banner shows briefly as "now playing". Nothing is ever drawn over the player (stage.js makes room).
(() => {
  const WARN = 30, SHORTEST = 90; // seconds: when the bar appears, and the shortest programme it is worth showing for
  let announced = ""; // the airing the bar was last shown for
  let channel = 0; // tuneGen at that time: after a channel change nothing is "next"
  const bar = $("#upnext"), say = $("#unsay");

  function tick() {
    if (channel !== tuneGen) { announced = ""; channel = tuneGen; }
    const c = started && S.comingUp && $("#yt").classList.contains("on") ? ltnComingUp() : null;
    if (c && announced && c.airing !== announced) { announced = ""; if (mode !== "guide" && !settingsOpen) banner(); }
    const show = !!(c && c.title && c.len >= SHORTEST && c.left > 0 && c.left <= WARN && !$("#banner").classList.contains("on")
      && mode !== "guide" && !settingsOpen && !document.body.classList.contains("dock") && !document.body.classList.contains("pc"));
    if (show) {
      $("#untitle").textContent = c.title;
      $("#unleft").textContent = (c.brk ? "break in 0:" : "in 0:") + String(Math.ceil(c.left)).padStart(2, "0");
      if (announced !== c.airing) { announced = c.airing; say.textContent = "Coming up: " + c.title; }
    }
    if (bar.classList.contains("on") !== show) bar.classList.toggle("on", show);
  }
  setInterval(tick, 1000);
})();
