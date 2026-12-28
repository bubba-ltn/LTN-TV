// Start over and recent episodes (renderer/ltn.js): on demand plays one video and then goes back to live.
const test = require("node:test");
const assert = require("node:assert/strict");
const { page } = require("./page");

test("an advert's time does not move the place to come back to", async () => {
  const p = page({});
  p.run("var setPlayerControls = () => {}, showMsg = () => {}, inPlayerControls = () => false"); // player.js, not loaded here
  p.run(`ltnPlayDemand({ id: "aaaaaaaaaaa", title: "One" }, 600)`);
  const at = () => p.run("ytDemand.at");
  assert.match(p.frame().src, /aaaaaaaaaaa\?start=600&/);
  assert.equal(at(), 600);
  p.run("ytDemand.at = 600; ytInfo = { currentTime: 4, playerState: 1 }");
  p.run("ytDemandTick(tuneGen)");
  assert.equal(at(), 600);
  p.run("ytInfo = { currentTime: 612, playerState: 1 }; ytDemandTick(tuneGen)");
  assert.equal(at(), 612);
});
