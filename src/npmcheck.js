// Hospitaller: Supply-Chain Guard. Checks an npm package before you install it:
// install scripts, age, downloads, look-alike names, and what its install script touches.
"use strict";

const POPULAR = ("react react-dom vue angular svelte next nuxt express koa fastify axios lodash underscore moment dayjs date-fns " +
  "chalk commander yargs inquirer ora debug dotenv uuid nanoid classnames prop-types redux zustand mobx jquery bootstrap " +
  "tailwindcss postcss autoprefixer webpack vite rollup esbuild parcel babel-core typescript ts-node eslint prettier jest " +
  "mocha chai vitest cypress playwright puppeteer electron socket.io ws node-fetch cross-fetch got request superagent " +
  "body-parser cors helmet morgan cookie-parser jsonwebtoken bcrypt bcryptjs passport mongoose sequelize prisma pg mysql " +
  "mysql2 sqlite3 redis ioredis kafkajs aws-sdk firebase stripe ethers web3 viem wagmi hardhat truffle ganache " +
  "@solana/web3.js bs58 bip39 tweetnacl elliptic secp256k1 crypto-js node-forge sharp jimp canvas multer formidable " +
  "nodemailer twilio discord.js telegraf openai @anthropic-ai/sdk langchain zod yup joi ajv glob rimraf mkdirp fs-extra " +
  "chokidar nodemon pm2 concurrently cross-env semver minimist colors cli-table3 boxen figlet").split(/\s+/);

// Edit distance where swapping two neighbouring letters counts as one edit ("axois" vs "axios").
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    const cost = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}

/** Popular packages this name looks like (but is not). */
function lookAlikes(name) {
  const bare = name.replace(/^@[^/]+\//, "");
  const norm = (s) => s.toLowerCase().replace(/[-_.]/g, "");
  const out = [];
  for (const p of POPULAR) {
    if (p === name) return [];
    const pb = p.replace(/^@[^/]+\//, "");
    if (norm(pb) === norm(bare) && pb !== bare) { out.push(p); continue; }
    const d = lev(bare, pb);
    if (pb.length >= 4 && d > 0 && d <= (pb.length >= 8 ? 2 : 1)) out.push(p);
  }
  return out;
}

const RISKY_SCRIPT = [
  { re: /curl|wget|Invoke-WebRequest|iwr\b|fetch\(|https?:\/\//i, why: "downloads something from the internet" },
  { re: /\|\s*(sh|bash|powershell|pwsh|node)\b/i, why: "pipes downloaded code straight into a shell" },
  { re: /base64|atob\(|Buffer\.from\([^)]*,\s*['"]base64/i, why: "decodes hidden (base64) content" },
  { re: /eval\(|new Function\(|child_process|execSync|spawn\(/i, why: "runs code or commands" },
  { re: /\.env\b|process\.env/i, why: "reads environment variables / .env (where API keys live)" },
  { re: /\.ssh|id_rsa|keychain|Login Data|Local Extension Settings|metamask|phantom|exodus|electrum|wallet/i, why: "touches SSH keys, browser data or crypto wallets" },
  { re: /discord(app)?\.com\/api\/webhooks|api\.telegram\.org\/bot/i, why: "sends data to a Discord/Telegram webhook" },
];

// "prepare" only runs for git or local installs, not for packages from the registry
const INSTALL_HOOKS = ["preinstall", "install", "postinstall"];

async function getJSON(url) {
  const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}

/** Check a package spec like "lodash", "lodash@4.17.21" or "@scope/pkg@1.2.3". */
async function checkPackage(spec, { fetchJSON = getJSON } = {}) {
  const at = spec.lastIndexOf("@");
  const name = at > 0 ? spec.slice(0, at) : spec;
  const wanted = at > 0 ? spec.slice(at + 1) : "latest";
  const meta = await fetchJSON("https://registry.npmjs.org/" + name.replace("/", "%2F"));
  const report = { name, version: null, risk: "low", flags: [], info: {} };
  const flag = (level, msg) => { report.flags.push({ level, msg }); if (level === "high" || (level === "medium" && report.risk === "low")) report.risk = level; };

  if (!meta) {
    flag("high", "This package does not exist on npm. A typo here is how attackers catch people: they register the misspelled name.");
    const la = lookAlikes(name);
    if (la.length) flag("high", `Did you mean: ${la.join(", ")}?`);
    return report;
  }
  const version = meta["dist-tags"]?.[wanted] || (meta.versions?.[wanted] ? wanted : null);
  if (!version) { flag("medium", `Version "${wanted}" not found.`); return report; }
  report.version = version;
  const v = meta.versions[version];
  const created = new Date(meta.time?.created || 0), published = new Date(meta.time?.[version] || 0);
  const ageDays = Math.floor((Date.now() - created) / 864e5), verDays = Math.floor((Date.now() - published) / 864e5);
  report.info = { ageDays, versionAgeDays: verDays, maintainers: (meta.maintainers || []).map((m) => m.name), repository: v.repository?.url || null, versions: Object.keys(meta.versions || {}).length };

  const la = lookAlikes(name);
  if (la.length) flag("high", `Name looks like a popular package: ${la.join(", ")}. Check the spelling before installing.`);
  if (ageDays < 7) flag("medium", `Package is only ${ageDays} day(s) old.`);
  if (verDays < 2 && ageDays >= 7) flag("medium", `This version was published ${verDays} day(s) ago. Hijacked packages usually ship a fresh version.`);
  if (!report.info.repository) flag("low", "No source repository listed.");

  const scripts = v.scripts || {};
  for (const h of INSTALL_HOOKS) {
    if (!scripts[h]) continue;
    const s = String(scripts[h]);
    flag("medium", `Runs a "${h}" script on install: ${s.length > 120 ? s.slice(0, 117) + "…" : s}`);
    for (const r of RISKY_SCRIPT) if (r.re.test(s)) flag("high", `The ${h} script ${r.why}.`);
  }

  try {
    const dl = await fetchJSON("https://api.npmjs.org/downloads/point/last-week/" + name);
    report.info.weeklyDownloads = dl?.downloads ?? null;
    if (dl && dl.downloads < 100 && ageDays < 90) flag("low", `Few downloads (${dl.downloads} last week).`);
  } catch { report.info.weeklyDownloads = null; }
  return report;
}

module.exports = { checkPackage, lookAlikes, lev, RISKY_SCRIPT };
