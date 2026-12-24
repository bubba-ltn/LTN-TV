// Run once, on the release PC:  node scripts/make-signing-key.js
// Makes the ed25519 key pair that releases are signed with. The private key goes to ~/.ltn-signing/ (back it up, never commit it);
// the public key is written into the app (src/release-key.js). It refuses to replace an existing key: installed copies only trust the old one.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { KEY_DIR, PRIVATE_KEY } = require("./signing");

if (fs.existsSync(PRIVATE_KEY)) {
  console.error("A key already exists at " + PRIVATE_KEY + " - not replacing it.");
  process.exit(1);
}
fs.mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
if (process.platform === "win32") // only this Windows user may read the folder
  execFileSync("icacls", [KEY_DIR, "/inheritance:r", "/grant:r", process.env.USERNAME + ":(OI)(CI)F"], { stdio: "ignore" });
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
fs.writeFileSync(PRIVATE_KEY, privateKey, { flag: "wx", mode: 0o600 });
fs.writeFileSync(path.join(__dirname, "..", "src", "release-key.js"),
  "// The public half of the release signing key (scripts/make-signing-key.js). Updates not signed with the private half are refused.\n" +
  "module.exports = " + JSON.stringify(publicKey) + ";\n");
console.log("Private key written to " + PRIVATE_KEY + " (back it up). Public key written to src/release-key.js.");
