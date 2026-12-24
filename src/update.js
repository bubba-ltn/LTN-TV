// Updates from this repository's GitHub releases: which file may be downloaded, and whether what arrived may be run.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const http = require("./http");

const REPO = "bubba-ltn/LTN-TV";
const API_URL = "https://api.github.com/repos/" + REPO + "/releases/latest";
const RELEASES_PAGE = "https://github.com/" + REPO + "/releases";
const API_HOSTS = ["api.github.com"];
// github.com answers a release download with a redirect to its file store
const DOWNLOAD_HOSTS = ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"];
const MAX_BYTES = 500 * 1024 * 1024;

const verNum = (v) => String(v).replace(/^v/i, "").split(".").map((x) => parseInt(x, 10) || 0);
function verNewer(a, b) {
  const x = verNum(a), y = verNum(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** The address must be this repository's release download for this tag and this file name (an installer or its signature). */
function isReleaseAsset(url, tag, name) {
  return /^LTN-TV-(Setup|Portable)-\d+\.\d+\.\d+\.exe(\.sig)?$/.test(name) && /^v?\d+\.\d+\.\d+$/.test(tag)
    && url === "https://github.com/" + REPO + "/releases/download/" + tag + "/" + name;
}

/** What the latest release offers. asset is null when there is nothing this build is allowed to download. */
function readRelease(release, portable) {
  const tag = String(release.tag_name || "");
  const version = tag.replace(/^v/i, "");
  const wanted = "LTN-TV-" + (portable ? "Portable" : "Setup") + "-" + version + ".exe";
  const find = (name) => (release.assets || []).find((x) => x.name === name && isReleaseAsset(x.browser_download_url, tag, x.name));
  const a = find(wanted), sig = find(wanted + ".sig");
  const page = String(release.html_url || "");
  return {
    tag, version,
    notes: String(release.body || "").slice(0, 600),
    url: page.startsWith(RELEASES_PAGE + "/") ? page : RELEASES_PAGE,
    asset: a ? { name: a.name, url: a.browser_download_url, size: a.size, digest: a.digest || "", sigUrl: sig ? sig.browser_download_url : "" } : null,
    portable,
  };
}

/** "sha256:<64 hex>" -> the hex, or "" when the release does not give one. */
const expectedSha256 = (asset) => (/^sha256:([0-9a-f]{64})$/i.exec(String(asset?.digest || "")) || [])[1]?.toLowerCase() || "";

/** What the release key signs: the version (so an old installer cannot be offered as a new one), the file name and its contents. */
const signedMessage = ({ version, name, sha256 }) => Buffer.from(["ltn-tv-release-v1", version, name, sha256, ""].join("\n"), "utf8");

function verifySignature(facts, signature, publicKey) {
  try { return crypto.verify(null, signedMessage(facts), publicKey, Buffer.from(String(signature).trim(), "base64")); } catch { return false; }
}

async function sha256File(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * The single gate every downloaded installer passes before it is run. Deletes the file and throws unless it matches the release's checksum AND
 * carries a valid signature from the release key for a version newer than the one running.
 * @param {string} file @param {{name: string, digest: string}} asset
 * @param {{version: string, current: string, signature: string, publicKey: string}} trust
 */
async function verifyInstaller(file, asset, { version, current, signature, publicKey }) {
  try {
    const want = expectedSha256(asset);
    if (!want) throw new Error("the release gives no checksum for this file, so it was not installed");
    const got = await sha256File(file);
    if (got !== want) throw new Error("the downloaded file does not match the release checksum, so it was deleted");
    if (!verNewer(version, current)) throw new Error("this release is not newer than the installed version");
    if (asset.name !== "LTN-TV-Setup-" + version + ".exe" || !verifySignature({ version, name: asset.name, sha256: got }, signature, publicKey))
      throw new Error("the update is not signed by Love Thy Nerd, so it was deleted");
  } catch (e) {
    fs.rmSync(file, { force: true });
    throw e;
  }
}

/**
 * Download into its own new folder under tmpDir, check it, and give back the path.
 * @param {{request: Function}} net
 * @param {{name: string, url: string, size: number, digest: string, sigUrl: string}} asset
 * @param {{tmpDir: string, version: string, current: string, publicKey: string, onProgress?: (percent: number) => void}} opts
 */
async function downloadInstaller(net, asset, { tmpDir, version, current, publicKey, onProgress = () => {} }) {
  if (!expectedSha256(asset)) throw new Error("the release gives no checksum for this file, so it was not downloaded");
  if (!asset.sigUrl) throw new Error("the release is not signed, so it was not downloaded");
  const headers = { "User-Agent": "LTN-TV" };
  const sig = await http.text(net, asset.sigUrl, { hosts: DOWNLOAD_HOSTS, headers, maxBytes: 1024 });
  if (sig.status !== 200) throw new Error("HTTP " + sig.status);
  const dir = fs.mkdtempSync(path.join(tmpDir, "ltn-tv-update-"));
  const file = path.join(dir, path.basename(asset.name));
  try {
    const res = await http.open(net, asset.url, { hosts: DOWNLOAD_HOSTS, headers, timeoutMs: 60000 });
    if (res.status !== 200) { res.close(); throw new Error("HTTP " + res.status); }
    const total = asset.size || 0;
    const out = await fs.promises.open(file, "w");
    let got = 0;
    try {
      for await (const chunk of res.stream) {
        got += chunk.length;
        if (got > MAX_BYTES) throw new Error("download is too large");
        await out.write(chunk);
        if (total) onProgress(Math.min(100, Math.round((got / total) * 100)));
      }
    } finally { await out.close(); }
    if (total && got !== total) throw new Error("download was cut short");
    await verifyInstaller(file, asset, { version, current, signature: sig.body, publicKey });
    return file;
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

async function latestRelease(net, portable) {
  const r = await http.text(net, API_URL, { hosts: API_HOSTS, headers: { Accept: "application/vnd.github+json", "User-Agent": "LTN-TV" }, maxBytes: 1024 * 1024 });
  if (r.status !== 200) throw new Error("HTTP " + r.status);
  return readRelease(JSON.parse(r.body), portable);
}

/**
 * The small helper that runs the checked installer silently (/S), then opens LTN TV again. Windows' own cmd and ping are named by full path and it
 * starts in System32, so nothing planted beside the app or in the temp folder can be picked up. The two paths travel as environment variables:
 * written into the command line, a "%" in a folder name would be expanded by cmd.
 */
function installerCommand(file, exe, env) {
  const system32 = path.join(env.SystemRoot || "C:\\Windows", "System32");
  const line = 'start /wait "" "%LTN_UPDATE_FILE%" /S --updated & "' + path.join(system32, "ping.exe") + '" -n 3 127.0.0.1 >nul & start "" "%LTN_APP_EXE%"';
  return {
    command: path.join(system32, "cmd.exe"),
    args: ["/d", "/v:off", "/s", "/c", '"' + line + '"'],
    options: { cwd: system32, env: { ...env, LTN_UPDATE_FILE: file, LTN_APP_EXE: exe }, detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true },
  };
}

module.exports = { installerCommand,  REPO, RELEASES_PAGE, verNewer, isReleaseAsset, readRelease, expectedSha256, signedMessage, verifySignature, sha256File, verifyInstaller, downloadInstaller, latestRelease };
