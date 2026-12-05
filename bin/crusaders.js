#!/usr/bin/env node
// Crusaders: a local AI security agent for your machine and wallets. Nothing leaves this computer.
"use strict";
const path = require("node:path");
const os = require("node:os");
const { scanDir } = require("../src/secrets");
const { checkPackage } = require("../src/npmcheck");
const { createDetector, watchClipboard, writeClipboard } = require("../src/clipboard");
const shield = require("../src/shield");

const C = process.stdout.isTTY && !process.env.NO_COLOR
  ? { r: (s) => `\x1b[31m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m` }
  : { r: String, y: String, g: String, d: String, b: String };
const LVL = { high: C.r("HIGH"), medium: C.y("MED "), low: C.d("LOW ") };

const HELP = `${C.b("crusaders")} · local AI security agent. Nothing leaves this computer.

  crusaders scan [dir]            Teutonic · find private keys, seed phrases and API keys in files
  crusaders npm <pkg>[@ver] ...   Hospitaller · check npm packages before you install them
  crusaders clipboard [--restore] Templar · watch the clipboard for swapped or look-alike wallet addresses
  crusaders shield                Shield · how to guard Claude Code (prints the hook config)
  crusaders shield install        add the Shield hook to ~/.claude/settings.json (backup kept)
  crusaders shield test "<cmd>"   show what Shield would decide for a command

Options: --json for machine-readable output.`;

async function main(argv) {
  const [cmd, ...rest] = argv;
  const json = rest.includes("--json");
  const args = rest.filter((a) => !a.startsWith("--"));

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") return console.log(HELP);

  if (cmd === "scan") {
    const root = path.resolve(args[0] || ".");
    if (!json) console.log(C.d(`Teutonic scanning ${root} …`));
    const { files, results } = scanDir(root);
    if (json) return console.log(JSON.stringify({ root, files, results }, null, 2));
    let n = 0;
    for (const r of results) {
      console.log("\n" + C.b(path.relative(root, r.file) || r.file));
      for (const f of r.findings) { n++; console.log(`  ${LVL[f.sev]}  line ${f.line}  ${f.label}  ${C.d(f.preview)}`); }
    }
    console.log(`\n${files} files checked · ${n ? C.r(n + " secret(s) found") : C.g("no secrets found")}`);
    if (n) console.log(C.d("Move keys into a password manager or an encrypted vault, and rotate any key that was ever committed or shared."));
    process.exitCode = n ? 1 : 0;
    return;
  }

  if (cmd === "npm") {
    if (!args.length) return console.log("usage: crusaders npm <pkg>[@version] ...");
    let worst = "low";
    const all = [];
    for (const spec of args) {
      const r = await checkPackage(spec);
      all.push(r);
      if (r.risk === "high" || (r.risk === "medium" && worst === "low")) worst = r.risk;
      if (json) continue;
      const tag = r.risk === "high" ? C.r("DO NOT INSTALL") : r.risk === "medium" ? C.y("CHECK FIRST") : C.g("looks fine");
      console.log(`\n${C.b(r.name)}${r.version ? "@" + r.version : ""}  ${tag}`);
      if (r.info.ageDays != null) console.log(C.d(`  age ${r.info.ageDays}d · this version ${r.info.versionAgeDays}d · ${r.info.weeklyDownloads ?? "?"} downloads/week · maintainers ${r.info.maintainers?.join(", ") || "?"}`));
      for (const f of r.flags) console.log(`  ${LVL[f.level]}  ${f.msg}`);
    }
    if (json) console.log(JSON.stringify(all, null, 2));
    process.exitCode = worst === "high" ? 2 : worst === "medium" ? 1 : 0;
    return;
  }

  if (cmd === "clipboard") {
    const restore = rest.includes("--restore");
    const observe = createDetector();
    console.log(C.b("Templar is guarding your clipboard.") + C.d(` Copy a wallet address to test. ${restore ? "Swaps are undone automatically." : "Add --restore to undo swaps automatically."} Ctrl+C to stop.`));
    watchClipboard((text) => {
      const e = observe(text);
      const t = new Date().toLocaleTimeString();
      if (e.type === "address") console.log(C.d(`[${t}] ${e.kind} address copied: `) + highlight(e.addr));
      if (e.type === "swap") {
        process.stdout.write("\x07");
        console.log(C.r(`\n[${t}] ALERT: the ${e.kind} address you copied was swapped ${e.ms} ms later.`));
        console.log(`  you copied: ${highlight(e.from)}\n  now holds:  ${C.r(e.to)}`);
        console.log(C.r("  Something on this computer is rewriting your clipboard. Do not paste. Scan for malware."));
        if (restore) { try { writeClipboard(e.from); console.log(C.g("  Restored the address you copied.")); } catch {} }
      }
      if (e.type === "lookalike") {
        process.stdout.write("\x07");
        console.log(C.y(`\n[${t}] WARNING: this ${e.kind} address looks like one you copied earlier but is different.`));
        console.log(`  earlier: ${highlight(e.twin)}\n  now:     ${C.y(e.addr)}`);
        console.log(C.y("  Same start and end, different middle: classic address poisoning. Check every character."));
      }
    });
    return new Promise(() => {});
  }

  if (cmd === "shield") {
    const sub = args[0];
    const hookCmd = `node "${path.resolve(__dirname, "crusaders.js")}" shield hook`;
    if (sub === "hook") return shield.runHook();
    if (sub === "test") {
      const d = shield.inspect("Bash", { command: args.slice(1).join(" ") });
      return console.log(`${d.level === "deny" ? C.r("DENY") : d.level === "ask" ? C.y("ASK ") : C.g("ALLOW")}  ${d.reason || "nothing risky found"}`);
    }
    if (sub === "install") {
      const p = shield.installHook(path.join(os.homedir(), ".claude", "settings.json"), hookCmd);
      return console.log(C.g("Shield installed in ") + p + C.d("\nA backup of the old file is next to it (.crusaders-backup). Restart Claude Code to load it."));
    }
    console.log(C.b("Shield guards Claude Code.") + " Add this to ~/.claude/settings.json, or run `crusaders shield install`:\n");
    console.log(JSON.stringify(shield.hookConfig(hookCmd), null, 2));
    console.log(C.d("\nIt blocks: wiping drives, curl|sh, turning off antivirus, reading wallet/SSH secrets, uploading secrets, webhook drops. It asks first for .env files, autostart entries and force-push to main. Log: ~/.crusaders/shield.log"));
    return;
  }

  console.log(`Unknown command "${cmd}".\n\n${HELP}`);
  process.exitCode = 1;
}

/** Show an address with its start and end in bold, so people actually compare them. */
function highlight(a) { return a.length < 14 ? a : C.b(a.slice(0, 6)) + a.slice(6, -6) + C.b(a.slice(-6)); }

main(process.argv.slice(2)).catch((e) => { console.error(C.r("error: ") + e.message); process.exitCode = 1; });
