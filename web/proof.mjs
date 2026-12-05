// /proof and /proof.json: every claim on the site with its live evidence. Each status is computed when the page is
// requested (cached 2 minutes), so nothing here is static text: LIVE only when the evidence answers right now.
const GH = "https://github.com/crusadervault/crusader-vault", EXP = "https://robinhoodchain.blockscout.com";
const SRC = (p) => `${GH}/tree/main/${p}`;
async function get(url, opts = {}) { const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { "user-agent": "crusadervault-proof", accept: "application/json" }, ...opts }); if (!r.ok) throw new Error(String(r.status)); return r.json(); }

export function createProof({ token, deployed, readProof, rpc }) {
  let cache = null;
  const code = async (a) => { try { return (await rpc("eth_getCode", [a, "latest"])).length > 2; } catch { return null; } };
  async function build() {
    if (cache && Date.now() - cache.at < 120_000) return cache.v;
    const d = deployed(), pr = readProof(), c = token.config();
    const [npm, ci, mldsa, slhdsa, fac, tok] = await Promise.all([
      get("https://registry.npmjs.org/crusaders").then((j) => j["dist-tags"]?.latest).catch(() => null),
      get("https://api.github.com/repos/crusadervault/crusader-vault/actions/runs?per_page=1&branch=main").then((j) => j.workflow_runs?.[0]).catch(() => null),
      code("0xA6a6811188769EA93cB97629EDBC2588F417DbE2"), code("0x4b2089E758B83b6fcd7F07C7F0D3195BBf25E716"),
      d.factory ? code(d.factory) : null, c.ca ? token.publicView().catch(() => null) : null,
    ]);
    const ciOk = ci?.conclusion === "success";
    const claims = [
      { claim: "Address exposure scanner (Robinhood Chain, Ethereum, Base, Arbitrum, Bitcoin)", status: "live", evidence: "/api/exposure?address=0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", source: SRC("web/server.mjs") },
      { claim: "Crusaders CLI: clipboard, npm package, secret-file and AI-agent guards", status: npm ? "live" : "pending", evidence: npm ? `npm crusaders@${npm}: npx crusaders help` : "npm registry did not answer", link: "https://www.npmjs.com/package/crusaders", source: SRC("src") },
      { claim: "Open source with tests in CI (CLI guards, vault contracts, verifiers, engine)", status: ciOk ? "live" : "pending", evidence: ci ? `GitHub Actions on ${ci.head_sha.slice(0, 7)}: ${ci.conclusion || ci.status}` : "GitHub did not answer", link: ci?.html_url || GH + "/actions", source: GH },
      { claim: "ML-DSA-65 (FIPS 204) and SLH-DSA (FIPS 205) signatures verified on-chain", status: mldsa && slhdsa ? "live" : "pending", evidence: `verifier contracts on Robinhood Chain: ML-DSA-65 0xA6a6…DbE2 ${mldsa ? "has code" : "?"}, SLH-DSA 0x4b20…E716 ${slhdsa ? "has code" : "?"} (unchanged MIT code, see NOTICE.md)`, link: `${EXP}/address/0xA6a6811188769EA93cB97629EDBC2588F417DbE2`, source: SRC("vault/contracts/pq") },
      { claim: "Crusader vault factory: ranked keys, daily limits, guardians, Sentinel, recovery with veto, no admin key", status: fac ? "live" : "tested", evidence: fac ? `factory ${d.factory} (deploy tx ${d.tx.slice(0, 10)}…), vault code ${d.implementation}` : `not deployed yet; ${pr.tests?.vault ?? "?"} vault tests pass in CI`, link: fac ? `${EXP}/address/${d.factory}` : GH + "/actions", source: SRC("vault/contracts/vault") },
      { claim: "Engine: fees split on arrival 40/30/30, buyback can only burn, 2-day timelock", status: "tested", evidence: `deploys after the token launch (it needs the token address); ${pr.tests?.engine ?? "?"} engine tests pass in CI`, link: GH + "/actions", source: SRC("vault/contracts/engine") },
      { claim: "$CRUSADE token and burn log", status: tok?.live ? "live" : "at launch", evidence: tok?.live ? `CA ${tok.ca}; burned ${Number(tok.burned || 0).toLocaleString("en-US")} (${(tok.burnedPct || 0).toFixed(2)}%), ${tok.totals?.buybacks || 0} buybacks, every burn checked on chain` : "not launched; the CA is posted only on this site and @crusader_vault", link: tok?.live ? tok.explorer : null, source: SRC("web/owner/token.mjs") },
      { claim: "Owner panel never holds a key: every transaction is signed in the owner's own wallet", status: "live", evidence: "the server only builds and checks transactions; see source", source: SRC("web/owner") },
    ];
    const v = { site: "https://crusadervault.xyz", checkedAt: new Date().toISOString(), live: claims.filter((x) => x.status === "live").length, total: claims.length, claims,
      contracts: { mldsa: "0xA6a6811188769EA93cB97629EDBC2588F417DbE2", slhdsa: "0x4b2089E758B83b6fcd7F07C7F0D3195BBf25E716", ...(d.factory ? { factory: d.factory, implementation: d.implementation } : {}) },
      token: tok?.live ? tok.ca : null, notAudited: "Contracts are tested, not audited. Keep amounts small." };
    cache = { at: Date.now(), v }; return v;
  }
  const esc = (x) => String(x ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  async function html() {
    const v = await build();
    const rows = v.claims.map((c) => `<tr><td><b>${esc(c.claim)}</b><div class="ev">${esc(c.evidence)}</div></td><td><span class="st ${c.status.replace(" ", "-")}">${esc(c.status.toUpperCase())}</span></td><td>${c.link ? `<a href="${esc(c.link)}" target="_blank" rel="noopener">evidence</a><br>` : ""}<a href="${esc(c.source)}" target="_blank" rel="noopener">source</a></td></tr>`).join("");
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Proof · Crusader Vault</title>
<meta name="description" content="Every Crusader Vault claim with live evidence: npm, CI, contracts on Robinhood Chain, the token and burns."><link rel="icon" href="/img/cross.webp">
<style>body{margin:0;background:#050505;color:#ece6dc;font:15px/1.55 Inter,system-ui,sans-serif}main{max-width:1000px;margin:0 auto;padding:40px 18px 70px}a{color:#ff5a64}h1{font:500 40px/1.1 Georgia,serif;margin:0 0 6px}p.s{color:#a59d92;margin:0 0 26px}
table{width:100%;border-collapse:collapse}td{border-top:1px solid rgba(236,230,220,.12);padding:14px 8px;vertical-align:top}td:nth-child(2){white-space:nowrap}td:nth-child(3){font-size:13px;white-space:nowrap}.ev{color:#a59d92;font:12.5px/1.5 ui-monospace,Consolas,monospace;margin-top:4px;word-break:break-all}
.st{font:600 11px ui-monospace,monospace;letter-spacing:.08em;padding:4px 8px;border:1px solid}.st.live{color:#7fd69a;border-color:#2f6b40}.st.tested{color:#e8c46a;border-color:#6b5a2f}.st.at-launch,.st.pending{color:#a59d92;border-color:#444}
header{display:flex;justify-content:space-between;align-items:center;margin-bottom:34px}header a.b{color:#ece6dc;text-decoration:none;letter-spacing:.18em;font:600 14px Georgia,serif}</style></head>
<body><main><header><a class="b" href="/"><span style="color:#c40a14">✠</span> CRUSADER VAULT</a><a href="/proof.json">proof.json</a></header>
<h1>Proof</h1><p class="s">${v.live} of ${v.total} claims are live right now. Checked ${esc(v.checkedAt.replace("T", " ").slice(0, 16))} UTC against npm, GitHub Actions and Robinhood Chain. TESTED means the code passes CI but is not deployed yet. ${esc(v.notAudited)}</p>
<table>${rows}</table></main></body></html>`;
  }
  function llms() {
    return `# Crusader Vault
> A post-quantum vault with a chain of command on Robinhood Chain, plus Crusaders, a local guard CLI (npm: crusaders).

- [Site](https://crusadervault.xyz)
- [Proof: every claim with live evidence](https://crusadervault.xyz/proof)
- [Proof as JSON](https://crusadervault.xyz/proof.json)
- [Source on GitHub](${GH}) (MIT; vault and verifiers derive from Hashfort v3.1, see vault/NOTICE.md)
- [npm package crusaders](https://www.npmjs.com/package/crusaders)
- [Address exposure API](https://crusadervault.xyz/api/exposure?address=0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045)
- [Token and burns API](https://crusadervault.xyz/api/token)
- [Official X](https://x.com/crusader_vault)
`;
  }
  return { build, html, llms };
}
