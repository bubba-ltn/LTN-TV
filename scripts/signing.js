// Shared by the release signing scripts. The private key lives outside every repository and is never printed.
const os = require("os");
const path = require("path");

const KEY_DIR = process.env.LTN_SIGNING_DIR || path.join(os.homedir(), ".ltn-signing");
const PRIVATE_KEY = path.join(KEY_DIR, "ltn-tv-release-ed25519.pem");

module.exports = { KEY_DIR, PRIVATE_KEY };
