# Crusader Vault

A post-quantum vault with a chain of command on Robinhood Chain, plus **Crusaders**, a local guard for the machine you sign from.

Site: [crusadervault.xyz](https://crusadervault.xyz)

| Part | Folder | What it is | State |
|---|---|---|---|
| Vault contracts | [`vault/contracts/vault`](vault/contracts/vault) | Smart-contract vault: ML-DSA-65 primary key, SLH-DSA recovery key, daily allowances, guardians, Sentinel, inheritance. No admin key, no upgrade path. | 26 contract tests |
| Post-quantum verifiers | [`vault/contracts/pq`](vault/contracts/pq) | On-chain ML-DSA-65 (FIPS 204) and SLH-DSA-128s (FIPS 205) verification | tested |
| Token engine | [`vault/contracts/engine`](vault/contracts/engine) | Tithe (fee split on arrival), Burner (buyback can only burn), Bounty pool, services | tested, see [ENGINE.md](vault/ENGINE.md) |
| JS SDK | [`vault/sdk`](vault/sdk) | Key generation and signing for the vault | tested |
| Crusaders CLI | [`bin`](bin), [`src`](src) | Local guards: clipboard, npm packages, secret files, AI coding agents | 16 tests, on npm as `crusaders` |
| Site | [`web`](web) | crusadervault.xyz, zero-dependency Node server | live |

Contracts are tested, not yet audited and not yet deployed to mainnet. Keep amounts small until they are.

## Crusaders: local guards

```
npx crusaders help
```

| Order | Command | What it guards |
|---|---|---|
| Templar | `crusaders clipboard [--restore]` | Clipboard hijackers that swap the wallet address you copied, and look-alike "address poisoning" addresses |
| Hospitaller | `crusaders npm <pkg>` | npm packages before you install them: look-alike names, missing packages, risky install scripts, fresh versions |
| Teutonic | `crusaders scan [dir]` | Private keys, seed phrases and API keys left in plain files (shown masked, never printed) |
| Shield | `crusaders shield install` | Claude Code: blocks wiping drives, `curl \| sh`, reading wallet/SSH secrets, uploading secrets, webhook drops; asks before `.env` reads and autostart entries |

Every check runs on your computer; nothing is sent anywhere. It is not antivirus and it cannot stop every attack: it blocks the patterns listed above, and the tests show which ones.

`crusaders shield` prints the hook block; `crusaders shield install` adds it to `~/.claude/settings.json` and keeps a backup. Decisions that are not "allow" are logged to `~/.crusaders/shield.log`.

## Run the tests

```
npm test                       # Crusaders CLI
cd vault && npm ci && npm test # contracts, verifiers, engine, SDK
```

## Third-party code

The vault and verifier contracts start from the MIT-licensed Hashfort v3.1 contracts. What changed, and the original
addresses, are in [vault/NOTICE.md](vault/NOTICE.md).

MIT license.
