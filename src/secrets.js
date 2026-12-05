// Teutonic: Secret Guard. Finds private keys, seed phrases and API keys stored in plain files.
// Everything runs on this machine; nothing is sent anywhere.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const WORDS = new Set(fs.readFileSync(path.join(__dirname, "data", "bip39-english.txt"), "utf8").split(/\r?\n/).filter(Boolean));

// Named token formats. Each entry: id, label, regex (global), severity.
const PATTERNS = [
  { id: "anthropic-key", label: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, sev: "high" },
  { id: "openai-key", label: "OpenAI API key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g, sev: "high" },
  { id: "github-token", label: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}/g, sev: "high" },
  { id: "aws-key", label: "AWS access key id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, sev: "high" },
  { id: "npm-token", label: "npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/g, sev: "high" },
  { id: "slack-token", label: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, sev: "medium" },
  { id: "telegram-bot", label: "Telegram bot token", re: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g, sev: "medium" },
  { id: "pem-key", label: "PEM private key", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g, sev: "high" },
];

// A 32-byte hex secret next to a word that says it is a key. Bare 64-hex strings are usually tx hashes,
// so they only count when the line names them as a key.
const EVM_KEY = /\b(?:0x)?[0-9a-fA-F]{64}\b/g;
const KEY_HINT = /(priv(?:ate)?[_ -]?key|secret|signer|deployer[_ -]?key|wallet[_ -]?key|pk\s*[:=])/i;

/** Seed phrases: a run of 12, 15, 18, 21 or 24 BIP39 words in a row. */
function findSeedPhrases(text) {
  const out = [];
  const tokens = [...text.matchAll(/[a-z]+/g)];
  let run = [];
  const flush = () => {
    // 12 to 24 words is a seed; a much longer run is a word list or prose, not a secret
    if (run.length >= 12 && run.length <= 30) {
      const n = [24, 21, 18, 15, 12].find((k) => run.length >= k);
      out.push({ index: run[0].index, words: n });
    }
    run = [];
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = run[run.length - 1];
    const gap = prev ? text.slice(prev.index + prev[0].length, t.index) : "";
    if (WORDS.has(t[0]) && (!prev || /^[\s,"'\]\[-]{1,4}$/.test(gap))) run.push(t);
    else { flush(); if (WORDS.has(t[0])) run.push(t); }
  }
  flush();
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;
const mask = (s) => (s.length <= 10 ? "****" : s.slice(0, 6) + "…" + s.slice(-4));

/** Scan one text. Returns findings without the full secret (only a masked preview). */
function scanText(text) {
  const found = [];
  for (const p of PATTERNS) {
    for (const m of text.matchAll(p.re)) found.push({ id: p.id, label: p.label, sev: p.sev, line: lineOf(text, m.index), preview: mask(m[0]) });
  }
  for (const m of text.matchAll(EVM_KEY)) {
    const lineStart = text.lastIndexOf("\n", m.index) + 1;
    const lineEnd = text.indexOf("\n", m.index);
    const line = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
    if (KEY_HINT.test(line)) found.push({ id: "evm-private-key", label: "Wallet private key (hex)", sev: "high", line: lineOf(text, m.index), preview: mask(m[0]) });
  }
  for (const s of findSeedPhrases(text)) found.push({ id: "seed-phrase", label: `Seed phrase (${s.words} words)`, sev: "high", line: lineOf(text, s.index), preview: "[hidden]" });
  return found;
}

const SKIP_DIRS = new Set(["node_modules", ".git", ".hg", ".svn", "dist", "build", ".next", ".cache", "__pycache__", ".venv", "venv", "AppData", "Library", "$Recycle.Bin"]);
const TEXT_EXT = /\.(env|txt|md|json|js|cjs|mjs|ts|tsx|jsx|py|sh|ps1|bat|cmd|toml|ya?ml|ini|cfg|conf|log|csv|html|sol|rs|go|java|kt|rb|php|key|pem)$/i;
const MAX_BYTES = 2 * 1024 * 1024;

/** Walk a directory and scan text-like files. */
function scanDir(root, { maxFiles = 20000, onFile } = {}) {
  const results = [];
  let files = 0;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files >= maxFiles) return;
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); continue; }
      const isEnv = /^\.env(\..+)?$/.test(e.name);
      if (!isEnv && !TEXT_EXT.test(e.name)) continue;
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.size > MAX_BYTES) continue;
      files++;
      if (onFile) onFile(p);
      let text; try { text = fs.readFileSync(p, "utf8"); } catch { continue; }
      const f = scanText(text);
      if (f.length) results.push({ file: p, findings: f });
    }
  };
  walk(root);
  return { files, results };
}

module.exports = { scanText, scanDir, findSeedPhrases, WORDS };
