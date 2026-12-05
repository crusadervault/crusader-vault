// Templar: Clipboard Guard. Watches the clipboard for wallet addresses and raises the alarm when one is
// swapped for another (clipboard hijacker malware) or when a look-alike address shows up (address poisoning).
"use strict";
const { spawn, execFileSync } = require("node:child_process");

const KINDS = [
  { kind: "evm", re: /^0x[0-9a-fA-F]{40}$/ },
  { kind: "btc", re: /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/ },
  { kind: "sol", re: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ },
];

/** What kind of address is this text, if it is exactly one address. */
function addressKind(text) {
  const t = String(text || "").trim();
  for (const k of KINDS) if (k.re.test(t)) return k.kind;
  return null;
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const ends = (a, b, n = 4) => {
  const x = a.toLowerCase().replace(/^0x/, ""), y = b.toLowerCase().replace(/^0x/, "");
  return x.slice(0, n) === y.slice(0, n) && x.slice(-n) === y.slice(-n);
};

/**
 * The decision logic, kept pure so it can be tested. Feed it clipboard values with timestamps.
 * swapMs: a human cannot copy two different addresses this fast; malware swaps within milliseconds.
 */
function createDetector({ swapMs = 1500, historySize = 50 } = {}) {
  let last = null;            // { addr, kind, at }
  const history = [];         // addresses seen this session
  return function observe(text, at = Date.now()) {
    const kind = addressKind(text);
    if (!kind) { last = null; return { type: "other" }; }
    const addr = String(text).trim();
    let event = { type: "address", kind, addr };
    if (last && last.kind === kind && !same(last.addr, addr) && at - last.at <= swapMs) {
      event = { type: "swap", kind, from: last.addr, to: addr, ms: at - last.at };
    } else {
      const twin = history.find((h) => h.kind === kind && !same(h.addr, addr) && ends(h.addr, addr));
      if (twin) event = { type: "lookalike", kind, addr, twin: twin.addr };
    }
    if (!history.some((h) => same(h.addr, addr))) { history.push({ addr, kind }); if (history.length > historySize) history.shift(); }
    last = { addr, kind, at };
    return event;
  };
}

/** Reads the clipboard in a loop and calls onText(text) on every change. Returns a stop function. */
function watchClipboard(onText, { intervalMs = 250 } = {}) {
  if (process.platform === "win32") {
    // one long-lived PowerShell; each change is printed as one base64 line so newlines in the clipboard are safe
    const ps = `$p=$null; while($true){ try{ $t=Get-Clipboard -Raw -ErrorAction Stop }catch{ $t=$null }; if($t -ne $p){ $p=$t; if($t){ [Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t))) } else { [Console]::Out.WriteLine('-') } }; Start-Sleep -Milliseconds ${intervalMs} }`;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", ps], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        onText(line === "-" || !line ? "" : Buffer.from(line, "base64").toString("utf8"));
      }
    });
    return () => child.kill();
  }
  const read = process.platform === "darwin" ? ["pbpaste", []] : ["sh", ["-c", "wl-paste -n 2>/dev/null || xclip -o -selection clipboard 2>/dev/null || xsel -b 2>/dev/null"]];
  let prev = null;
  const timer = setInterval(() => {
    let t = "";
    try { t = execFileSync(read[0], read[1], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch {}
    if (t !== prev) { prev = t; onText(t); }
  }, intervalMs);
  return () => clearInterval(timer);
}

/** Puts text back on the clipboard (used to undo a swap when --restore is on). */
function writeClipboard(text) {
  if (process.platform === "win32") execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -Value $input"], { input: text, windowsHide: true });
  else if (process.platform === "darwin") execFileSync("pbcopy", [], { input: text });
  else execFileSync("sh", ["-c", "wl-copy 2>/dev/null || xclip -selection clipboard"], { input: text });
}

module.exports = { addressKind, createDetector, watchClipboard, writeClipboard };
