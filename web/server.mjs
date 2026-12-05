// Crusader Vault site server. Zero dependencies: static files + a small read-only API.
//   GET /api/exposure?address=…  has this address revealed its public key? (EVM chains via RPC, Bitcoin via mempool.space)
//   GET /api/proof               tests, deployed contracts and token, from proof.json (filled at deploy)
import http from "node:http";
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

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").toString().split(",")[0].trim();
  if (url.pathname.startsWith("/api/")) {
    if (req.method !== "GET") return json(res, 405, { error: "GET only" });
    if (limited(ip)) return json(res, 429, { error: "Too many requests. Try again in a minute." });
    if (url.pathname === "/api/exposure") {
      const a = (url.searchParams.get("address") || "").trim();
      const ok = /^0x[0-9a-fA-F]{40}$/.test(a) || /^(bc1[02-9ac-hj-np-z]{39,59}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/i.test(a);
      if (!ok) return json(res, 400, { error: "Not an EVM or Bitcoin address" });
      return json(res, 200, { address: a, ...(await exposure(a)) });
    }
    if (url.pathname === "/api/proof") return json(res, 200, readProof());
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
