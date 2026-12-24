// Sign built installers:  node scripts/sign-release.js <path to LTN-TV-Setup-x.y.z.exe> [more...]
// SIGN ONLY FILES YOU BUILT ON THIS PC. A signature tells every installed copy to run the file silently: never sign anything downloaded (from the
// GitHub release included) or received from someone else.
// Writes <installer>.sig next to each one. Upload the .sig to the GitHub release together with the installer: without it the app refuses the update.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PRIVATE_KEY } = require("./signing");
const { signedMessage, verifySignature, sha256File } = require("../src/update");
const PUBLIC_KEY = require("../src/release-key");

(async () => {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error("usage: node scripts/sign-release.js <installer.exe> [...]");
  const key = fs.readFileSync(PRIVATE_KEY, "utf8");
  for (const file of files) {
    const name = path.basename(file);
    const m = /^LTN-TV-(?:Setup|Portable)-(\d+\.\d+\.\d+)\.exe$/.exec(name);
    if (!m) throw new Error("not a release installer name: " + name);
    const facts = { version: m[1], name, sha256: await sha256File(file) };
    const sig = crypto.sign(null, signedMessage(facts), key).toString("base64");
    if (!verifySignature(facts, sig, PUBLIC_KEY)) throw new Error("the private key does not match src/release-key.js");
    fs.writeFileSync(file + ".sig", sig + "\n");
    console.log("signed " + name + " (sha256 " + facts.sha256 + ") -> " + name + ".sig");
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
