// Crusader Vault site server. Zero dependencies: static files + a small read-only API.
//   GET /api/exposure?address=…  has this address revealed its public key? (EVM chains via RPC, Bitcoin via mempool.space)
//   GET /api/proof               tests, deployed contracts and token, from proof.json (filled at deploy)
//   GET /api/token, /api/burns   the $CRUSADE CA, burned supply and the burn log (checked on chain)
//   /owner-<key> + /api/panel/*  the private owner panel: post the CA, buy back & burn, dev burn. It never holds a key:
//                                every transaction is signed by the owner's own wallet.
import http from "node:http";
import crypto from "node:crypto";
import { ethers } from "ethers";
import { createToken } from "./owner/token.mjs";
import { createProof } from "./proof.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(DIR, "public");
const PORT = +process.env.PORT || 5600;
const EVM = [
  { name: "Robinhood Chain", rpc: process.env.RPC_ROBINHOOD || "https://rpc.mainnet.chain.robinhood.com" },
  { name: "Ethereum", rpc: process.env.RPC_ETHEREUM || "https://ethereum-rpc.publicnode.com" },
  { name: "Base", rpc: process.env.RPC_BASE || "https://mainnet.base.org" },
  { name: "Arbitrum", rpc: process.env.RPC_ARBITRUM || "https://arb1.arbitrum.io/rpc" },
];
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };
const HEADERS = {
  "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};

const json = (res, code, body) => { res.writeHead(code, { ...HEADERS, "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };

// --- small per-IP rate limit for the API (30 requests / minute)
const hits = new Map();
const limited = (ip) => { const now = Date.now(), h = (hits.get(ip) || []).filter((t) => now - t < 60_000); h.push(now); hits.set(ip, h); return h.length > 30; };
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 60_000)) hits.delete(k); }, 60_000).unref();

// --- exposure check, cached 5 minutes
const cache = new Map();
async function rpc(url, method, params) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(8000) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
}
async function exposure(addr) {
  const key = addr.toLowerCase(), hit = cache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.v;
  let v;
  if (/^0x[0-9a-fA-F]{40}$/.test(addr)) {
    const chains = await Promise.all(EVM.map(async (c) => {
      try {
        const [nc, code] = await Promise.all([rpc(c.rpc, "eth_getTransactionCount", [addr, "latest"]), rpc(c.rpc, "eth_getCode", [addr, "latest"])]);
        const n = parseInt(nc, 16), delegated = /^0xef0100/i.test(code || ""), contract = !!code && code !== "0x" && !delegated;
        // a contract has no private key, so its nonce (contracts it created) reveals nothing
        return { name: c.name, nonce: contract ? 0 : n, contract, exposed: !contract && n > 0 };
      }
      catch { return { name: c.name, error: true }; }
    }));
    const burn = /^0x0{40}$/i.test(addr) || /^0x0{36}dead$/i.test(addr) || /^0x000000000000000000000000000000000000dead$/i.test(addr);
    const contract = chains.some((c) => c.contract);
    v = { kind: burn ? "burn" : contract ? "contract" : "evm", chains, exposed: !burn && !contract && chains.some((c) => c.exposed) };
  } else {
    let row;
    try {
      const r = await fetch("https://mempool.space/api/address/" + encodeURIComponent(addr), { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error("http " + r.status);
      const j = await r.json(), spent = (j.chain_stats?.spent_txo_count || 0) + (j.mempool_stats?.spent_txo_count || 0);
      row = { name: "Bitcoin", spent, exposed: spent > 0 || /^bc1p/i.test(addr) };
    } catch { row = { name: "Bitcoin", error: true }; }
    v = { kind: "btc", chains: [row], exposed: !!row.exposed };
  }
  cache.set(key, { at: Date.now(), v });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return v;
}

const readProof = () => { try { return JSON.parse(fs.readFileSync(path.join(DIR, "proof.json"), "utf8")); } catch { return {}; } };

// ---------- the owner panel (token engine copied from the tested Shikigami panel) ----------
const DATA = process.env.DATA_DIR || path.join(DIR, ".data");
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
const token = createToken({ dataDir: DATA });
// the vault factory: deployed once from the panel by the owner's wallet. It uses the ML-DSA-65 and SLH-DSA verifiers already
// live and source-verified on Robinhood Chain (unchanged MIT code, see vault/NOTICE.md), so Crusader only deploys its own factory.
const FACTORY_ART = JSON.parse(fs.readFileSync(path.join(DIR, "owner", "factory-artifact.json"), "utf8"));
const VERIFIERS = { mldsa: "0xA6a6811188769EA93cB97629EDBC2588F417DbE2", slhdsa: "0x4b2089E758B83b6fcd7F07C7F0D3195BBf25E716" };
const DEPLOY_FILE = path.join(DATA, "deploy.json");
const deployed = () => { try { return JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8")); } catch { return {}; } };
async function factoryDeployData(from) {
  const data = new ethers.ContractFactory(FACTORY_ART.abi, FACTORY_ART.bytecode).interface.encodeDeploy([VERIFIERS.mldsa, VERIFIERS.slhdsa]);
  const tx = { from, data: FACTORY_ART.bytecode + data.slice(2) };
  let gas = null; try { gas = "0x" + (((await token.provider.estimateGas(tx)) * 125n) / 100n).toString(16); } catch (e) { console.error("factory gas estimate:", e.shortMessage || e.message); }
  return { to: null, value: "0x0", data: tx.data, gas, verifiers: VERIFIERS };
}
async function saveFactory(hash, by) {
  hash = String(hash || "").trim().toLowerCase(); if (!/^0x[0-9a-f]{64}$/.test(hash)) throw fail("That is not a transaction hash.");
  let rc = null; for (let i = 0; i < 15 && !rc; i++) { rc = await token.provider.getTransactionReceipt(hash).catch(() => null); if (!rc) await new Promise((r) => setTimeout(r, 2500)); }
  if (!rc) throw fail("Transaction not found yet. Try again in a few seconds.", 404);
  if (rc.status !== 1 || !rc.contractAddress) throw fail("That transaction did not create a contract.");
  const f = new ethers.Contract(rc.contractAddress, FACTORY_ART.abi, token.provider);
  const tx = await token.provider.getTransaction(hash);
  if (tx.data.slice(0, FACTORY_ART.bytecode.length).toLowerCase() !== FACTORY_ART.bytecode.toLowerCase()) throw fail("That contract is not the Crusader vault factory.");
  const implementation = await f.implementation();
  const rec = { factory: rc.contractAddress, implementation, ...VERIFIERS, tx: hash, block: rc.blockNumber, by, at: new Date().toISOString() };
  const t = DEPLOY_FILE + ".tmp"; fs.writeFileSync(t, JSON.stringify(rec, null, 1), { mode: 0o600 }); fs.renameSync(t, DEPLOY_FILE);
  return rec;
}
const proof = createProof({ token, deployed, readProof, rpc: (m, p) => rpc(EVM[0].rpc, m, p) });
const OWNER_HTML = path.join(DIR, "owner", "panel.html"), WALLET_JS = path.join(DIR, "owner", "wallet.js");
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const COOKIE = "cv_s", nonces = new Map();
const SESS_FILE = path.join(DATA, "sessions.json");
const sessions = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(SESS_FILE, "utf8")); } catch { return {}; } })()));
const saveSessions = () => { const now = Date.now(), o = {}; for (const [k, v] of sessions) if (v.exp > now) o[k] = v; const t = SESS_FILE + ".tmp"; fs.writeFileSync(t, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(t, SESS_FILE); };
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
function nonce(wallet) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(wallet || ""))) throw fail("Connect a wallet first.");
  const n = crypto.randomBytes(16).toString("hex"), w = wallet.toLowerCase();
  const message = `Crusader Vault owner panel\n\nSign to sign in. This is free and sends nothing.\n\nWallet: ${w}\nNonce: ${n}`;
  for (const [k, v] of nonces) if (v.exp < Date.now()) nonces.delete(k);
  nonces.set(n, { w, message, exp: Date.now() + 5 * 60_000 });
  return { nonce: n, message };
}
function verify(wallet, n, sig) {
  const r = nonces.get(String(n)); nonces.delete(String(n));
  if (!r || r.exp < Date.now() || r.w !== String(wallet).toLowerCase()) throw fail("Sign-in expired. Try again.", 401);
  let who; try { who = ethers.verifyMessage(r.message, String(sig)).toLowerCase(); } catch { who = ""; }
  if (who !== r.w) throw fail("That signature is not from this wallet.", 401);
  const t = crypto.randomBytes(32).toString("hex"); sessions.set(sha(t), { w: who, exp: Date.now() + 30 * 864e5 }); saveSessions();
  return t;
}
// CRUSADE_OWNER_WALLETS (comma-separated) is the allowlist. Without it, the first wallet that signs in on the private panel
// address becomes the owner (DATA/panel-owner.json) and every other wallet is refused.
const OWNER_FILE = path.join(DATA, "panel-owner.json");
const isW = (a) => /^0x[0-9a-f]{40}$/.test(a);
const envOwners = () => (process.env.CRUSADE_OWNER_WALLETS || "").split(",").map((x) => x.trim().toLowerCase()).filter(isW);
const savedOwner = () => { try { const o = JSON.parse(fs.readFileSync(OWNER_FILE, "utf8")).wallet; return isW(o) ? o : null; } catch { return null; } };
const ownerList = () => { const e = envOwners(); if (e.length) return e; const x = savedOwner(); return x ? [x] : []; };
function panelOwner(wallet, keyOk) {
  if (!keyOk || !wallet) return false;
  const list = ownerList(); if (list.length) return list.includes(wallet);
  const t = OWNER_FILE + ".tmp"; fs.writeFileSync(t, JSON.stringify({ wallet, at: new Date().toISOString() }), { mode: 0o600 }); fs.renameSync(t, OWNER_FILE);
  console.log(`panel owner set to ${wallet} (first sign-in with the panel key)`); return true;
}
const tokenOf = (req) => (new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`).exec(req.headers.cookie || "") || [])[1];
const who = (req) => { const t = tokenOf(req), x = t && sessions.get(sha(t)); return x && x.exp > Date.now() ? x.w : null; };
const body = (req) => new Promise((ok, no) => { let d = ""; req.on("data", (c) => { d += c; if (d.length > 16384) { no(fail("Request too large.", 413)); req.destroy(); } }); req.on("end", () => { try { ok(d ? JSON.parse(d) : {}); } catch { no(fail("Bad JSON.")); } }); req.on("error", no); });
const PANEL_CSP = HEADERS["content-security-policy"].replace("connect-src 'self'", "connect-src 'self' https://rpc.mainnet.chain.robinhood.com");
async function api(req, res, url, ip) {
  const k = `${req.method} ${url.pathname}`;
  if (k === "GET /api/token" || k === "GET /api/burns") return json(res, 200, await token.publicView().catch(() => ({ live: false })));
  if (k === "POST /api/auth/nonce") { const b = await body(req); return json(res, 200, nonce(b.wallet)); }
  if (k === "POST /api/auth/verify") { const b = await body(req), t = verify(b.wallet, b.nonce, b.signature); res.setHeader("set-cookie", `${COOKIE}=${t}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Strict${req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}`); return json(res, 200, { ok: true }); }
  if (k === "POST /api/auth/logout") { const t = tokenOf(req); if (t) { sessions.delete(sha(t)); saveSessions(); } res.setHeader("set-cookie", `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`); return json(res, 200, { ok: true }); }
  if (!url.pathname.startsWith("/api/panel/")) return false;
  const w = who(req);
  if (!w && k === "GET /api/panel/me") return json(res, 200, { wallet: null });
  if (!w) return json(res, 401, { error: "Sign in with your wallet first." });
  const b = req.method === "POST" ? await body(req) : {};
  const owner = panelOwner(w, String(req.headers["x-panel-key"] || "") === token.panelKey());
  if (k === "GET /api/panel/me") { const c = token.config(); return json(res, 200, { wallet: w, owner, ownersSet: ownerList().length > 0, chainId: token.chainId, ca: c.ca || null, symbol: c.symbol, route: c.route || null }); }
  if (!owner) return json(res, 403, { error: "This wallet is not an owner of the panel." });
  if (k === "POST /api/panel/ca") return json(res, 200, await token.setCa(b.ca, w));
  if (k === "POST /api/panel/quote") return json(res, 200, await token.quote(b.usd, w));
  if (k === "POST /api/panel/devburn") return json(res, 200, await token.devBurnTx(w));
  if (k === "POST /api/panel/record") return json(res, 200, await token.recordBurn(b.hash));
  if (k === "GET /api/panel/factory") return json(res, 200, { deployed: deployed(), deploy: deployed().factory ? null : await factoryDeployData(w) });
  if (k === "POST /api/panel/factory") return json(res, 200, await saveFactory(b.hash, w));
  return json(res, 404, { error: "Not found." });
}
const sendFile = (res, f, extra = {}) => fs.readFile(f, (e, d) => { if (e) { res.writeHead(404, HEADERS); return res.end("Not found"); } res.writeHead(200, { ...HEADERS, "content-type": TYPES[path.extname(f)] || "text/plain", "cache-control": "no-cache", ...extra }); res.end(d); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").toString().split(",")[0].trim();
  if (req.method === "GET" && url.pathname === "/owner-" + token.panelKey()) return sendFile(res, OWNER_HTML, { "x-robots-tag": "noindex, nofollow", "content-security-policy": PANEL_CSP });
  if (req.method === "GET" && url.pathname === "/owner-wallet.js") return sendFile(res, WALLET_JS);
  if (req.method === "GET" && (url.pathname === "/proof" || url.pathname === "/proof/")) { const h = await proof.html().catch(() => null); res.writeHead(h ? 200 : 503, { ...HEADERS, "content-type": TYPES[".html"], "cache-control": "no-cache" }); return res.end(h || "The proof checks did not answer. Try again in a minute."); }
  if (req.method === "GET" && url.pathname === "/proof.json") return json(res, 200, await proof.build().catch(() => ({ error: "checks did not answer" })));
  if (req.method === "GET" && url.pathname === "/llms.txt") { res.writeHead(200, { ...HEADERS, "content-type": TYPES[".txt"] }); return res.end(proof.llms()); }
  if (url.pathname === "/robots.txt") { res.writeHead(200, { ...HEADERS, "content-type": "text/plain" }); return res.end("User-agent: *\nDisallow: /owner-\nDisallow: /api/\n"); }
  if (url.pathname.startsWith("/api/")) {
    if (limited(ip)) return json(res, 429, { error: "Too many requests. Try again in a minute." });
    try { if ((await api(req, res, url, ip)) !== false) return; }
    catch (e) { if (!e.status) console.error(e); return json(res, e.status || 500, { error: e.status ? e.message : "Server error." }); }
    if (req.method !== "GET") return json(res, 405, { error: "GET only" });
    if (url.pathname === "/api/exposure") {
      const a = (url.searchParams.get("address") || "").trim();
      const ok = /^0x[0-9a-fA-F]{40}$/.test(a) || /^(bc1[02-9ac-hj-np-z]{39,59}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/i.test(a);
      if (!ok) return json(res, 400, { error: "Not an EVM or Bitcoin address" });
      return json(res, 200, { address: a, ...(await exposure(a)) });
    }
    if (url.pathname === "/api/proof") { const pr = readProof(), c = token.config(), d = deployed(); if (c.ca) pr.token = c.ca; if (d.factory) pr.contracts = { ...(pr.contracts || {}), factory: d.factory, implementation: d.implementation, mldsa: d.mldsa, slhdsa: d.slhdsa, deployTx: d.tx }; return json(res, 200, pr); }
    if (url.pathname === "/api/health") return json(res, 200, { ok: true });
    return json(res, 404, { error: "Not found" });
  }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(PUB, path.normalize(p).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(PUB)) { res.writeHead(403, HEADERS); return res.end("Forbidden"); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { ...HEADERS, "content-type": "text/plain" }); return res.end("Not found"); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { ...HEADERS, "content-type": TYPES[ext] || "application/octet-stream", "cache-control": [".html", ".css", ".js"].includes(ext) ? "no-cache" : "public, max-age=86400" });
    fs.createReadStream(file).pipe(res);
  });
}).listen(PORT, process.env.HOST || "0.0.0.0", () => console.log(`Crusader Vault on http://${process.env.HOST || "localhost"}:${PORT}`));
