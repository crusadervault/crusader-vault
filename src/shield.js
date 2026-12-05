// Shield: a guard for AI coding agents (Claude Code PreToolUse hook).
// The agent asks to run a command or touch a file; Shield reads the request and blocks what would
// wipe the machine, run code piped from the internet, read wallet or SSH secrets, or send data out.
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Browser wallet extension ids (Chrome/Brave/Edge "Local Extension Settings/<id>").
const WALLET_EXT = {
  nkbihfbeogaeaoehlefnkodbefgpgknn: "MetaMask",
  mcohilncbfahbmgdjkbpemcciiolgcge: "OKX Wallet",
  bfnaelmomeimhlpmgjnjophhpkkoljpa: "Phantom",
  hnfanknocfeofbddgcijnmhnfnkdnaad: "Coinbase Wallet",
  egjidjbpglichdcondbcbdnbeeppgdph: "Trust Wallet",
  fhbohimaelbohpjbbldcngcnapndodjp: "Binance Wallet",
  acmacodkjbdgmoleebolmdjonilkdbch: "Rabby",
};

const SECRET_PATH = [
  { re: /[\\/]\.ssh[\\/](id_[a-z0-9]+|.*\.pem)(?!\.pub)\b/i, why: "an SSH private key", level: "deny" },
  { re: /Local Extension Settings[\\/]([a-p]{32})/i, why: "a browser wallet's local storage", level: "deny" },
  { re: /[\\/](Exodus|Electrum|atomic|Wasabi|Sparrow)[\\/]/i, why: "a desktop crypto wallet folder", level: "deny" },
  { re: /[\\/](keystore|UTC--\d{4}-)/i, why: "an Ethereum keystore", level: "deny" },
  { re: /[\\/](Login Data|Cookies|Web Data)$/i, why: "saved browser passwords or cookies", level: "deny" },
  { re: /[\\/]Keychains[\\/]|\.kdbx$/i, why: "a password vault", level: "deny" },
  { re: /(^|[\\/])\.env(\.[\w.-]+)?$/i, why: "a .env file (API keys usually live here)", level: "ask" },
  { re: /(^|[\\/])(\.npmrc|\.pypirc|\.netrc|credentials(\.json)?|\.aws[\\/]credentials)$/i, why: "a credentials file", level: "ask" },
];

const EXFIL_HOST = /(discord(app)?\.com\/api\/webhooks|api\.telegram\.org\/bot|pastebin\.com|transfer\.sh|file\.io|0x0\.st|ngrok(-free)?\.(io|app)|webhook\.site|requestbin|pipedream\.net|interact\.sh|oast\.)/i;

const COMMAND_RULES = [
  { re: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)[a-zA-Z]*\s+(--no-preserve-root\s+)?(\/|~|\$HOME|\/\*|[A-Za-z]:[\\/]?)(\s|$)/, why: "deletes the whole drive or home folder", level: "deny" },
  { re: /Remove-Item\s+.*-Recurse.*\s([A-Za-z]:\\?|~|\$HOME|\$env:USERPROFILE)(\s|$)/i, why: "deletes the whole drive or home folder", level: "deny" },
  { re: /\b(mkfs(\.\w+)?|format\s+[A-Za-z]:|diskpart|dd\s+.*of=\/dev\/(sd|nvme|disk))/i, why: "formats or overwrites a disk", level: "deny" },
  { re: /(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(sh|bash|zsh|python3?|node|perl)\b/i, why: "runs code piped straight from the internet", level: "deny" },
  { re: /(iex|Invoke-Expression)\s*\(?.*(iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString|Net\.WebClient)/i, why: "runs code downloaded from the internet", level: "deny" },
  { re: /(Set-MpPreference\s+.*-Disable\w+\s+\$?true|netsh\s+advfirewall\s+set\s+\w+\s+state\s+off|ufw\s+disable|setenforce\s+0)/i, why: "turns off antivirus or the firewall", level: "deny" },
  { re: /(reg(\.exe)?\s+add\s+\S*\\(Run|RunOnce)\b|schtasks\s+\/create|crontab\s+-[a-z]*\s*-?|launchctl\s+load)/i, why: "makes something start automatically (persistence)", level: "ask" },
  { re: /git\s+push\s+.*(--force|-f)\b.*\b(main|master)\b/i, why: "force-pushes over main", level: "ask" },
  { re: /\b(printenv|env)\b\s*(\||>|$)|Get-ChildItem\s+env:|\bset\s*$/i, why: "dumps every environment variable (API keys)", level: "ask" },
];

const decide = (level, why, extra = "") => ({ level, reason: `Crusaders Shield: this ${why}.${extra}` });

/** Decide on one tool call. Returns { level: "allow" | "ask" | "deny", reason }. */
function inspect(tool, input = {}) {
  const worst = [];
  const push = (d) => d && worst.push(d);
  const checkPath = (p) => {
    for (const r of SECRET_PATH) if (r.re.test(p)) {
      const ext = p.match(/Local Extension Settings[\\/]([a-p]{32})/i);
      const name = ext && WALLET_EXT[ext[1]] ? ` (${WALLET_EXT[ext[1]]})` : "";
      push(decide(r.level, `touches ${r.why}${name}`));
    }
  };

  if (tool === "Bash" || tool === "PowerShell") {
    const cmd = String(input.command || "");
    for (const r of COMMAND_RULES) if (r.re.test(cmd)) push(decide(r.level, `command ${r.why}`));
    if (EXFIL_HOST.test(cmd)) push(decide("deny", "command sends data to a drop or webhook service often used to steal files"));
    for (const id of Object.keys(WALLET_EXT)) if (cmd.includes(id)) push(decide("deny", `command touches ${WALLET_EXT[id]} wallet data`));
    checkPath(cmd);
    const readsSecret = /(\.env\b|id_rsa|id_ed25519|\.pem\b|seed|mnemonic|private[_-]?key|keystore)/i.test(cmd);
    const sendsOut = /(curl|wget|Invoke-WebRequest|iwr|irm|nc\s|ncat|scp\s|rsync\s.*@|ftp\s)/i.test(cmd) && /(-d\s|--data|-F\s|--upload-file|-T\s|POST|-Body|-InFile|@)/i.test(cmd);
    if (readsSecret && sendsOut) push(decide("deny", "command reads a secret and uploads it"));
  } else if (["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) {
    checkPath(String(input.file_path || input.notebook_path || ""));
  } else if (tool === "WebFetch") {
    if (EXFIL_HOST.test(String(input.url || ""))) push(decide("ask", "fetch goes to a drop or webhook service"));
  } else if (tool === "Glob" || tool === "Grep") {
    checkPath(String(input.path || "") + "/" + String(input.pattern || ""));
  }

  return worst.find((d) => d.level === "deny") || worst.find((d) => d.level === "ask") || { level: "allow", reason: "" };
}

/** Claude Code hook entry: reads the event JSON on stdin, answers on stdout / exit code. */
async function runHook() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  let ev; try { ev = JSON.parse(raw); } catch { process.exit(0); }
  const d = inspect(ev.tool_name, ev.tool_input || {});
  logDecision(ev, d);
  if (d.level === "deny") { process.stderr.write(d.reason + " Blocked. If this is really intended, the user can run it themselves.\n"); process.exit(2); }
  if (d.level === "ask") {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: d.reason } }));
  }
  process.exit(0);
}

const HOME_DIR = path.join(os.homedir(), ".crusaders");
function logDecision(ev, d) {
  if (d.level === "allow") return;
  try {
    fs.mkdirSync(HOME_DIR, { recursive: true });
    fs.appendFileSync(path.join(HOME_DIR, "shield.log"), JSON.stringify({ at: new Date().toISOString(), tool: ev.tool_name, level: d.level, reason: d.reason }) + "\n");
  } catch {}
}

/** The settings.json block that wires Shield into Claude Code. */
function hookConfig(command) {
  return { hooks: { PreToolUse: [{ matcher: "Bash|PowerShell|Read|Write|Edit|MultiEdit|NotebookEdit|WebFetch|Glob|Grep", hooks: [{ type: "command", command }] }] } };
}

/** Adds the Shield hook to a settings file, keeping everything else. Writes a backup first. */
function installHook(settingsPath, command) {
  let cur = {};
  if (fs.existsSync(settingsPath)) {
    cur = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    fs.copyFileSync(settingsPath, settingsPath + ".crusaders-backup");
  }
  cur.hooks = cur.hooks || {};
  const list = (cur.hooks.PreToolUse = cur.hooks.PreToolUse || []);
  if (!list.some((e) => (e.hooks || []).some((h) => String(h.command || "").includes("crusaders")))) list.push(hookConfig(command).hooks.PreToolUse[0]);
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(cur, null, 2));
  return settingsPath;
}

module.exports = { inspect, runHook, hookConfig, installHook, WALLET_EXT };
