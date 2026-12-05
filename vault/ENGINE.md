# Crusader Vault engine ($CRUSADE)

Contracts: `contracts/engine/` (CrusadeTithe, CrusadeServices, BountyPool, CrusadeBurner, shared EngineBase).
Tests: `test/engine.test.js` (mocks in `contracts/mocks/`). Nothing here is deployed yet.

## Why it differs from the reference

The reference model (hold token = free access; x402 USDG payments go to a team wallet that does buyback & burn) has
three weak points. This engine answers each:

| Reference | Crusade engine |
|---|---|
| Revenue sits in an ordinary wallet the team controls | Revenue sits in CrusadeTithe, which has no withdraw: buckets can only go to their fixed destinations |
| The source of each buyback cannot be proved | Every payment is an on-chain `Tithe` event with a source tag and ref; the burner only buys to 0x…dEaD and labels each burn against the tithe's released totals |
| One revenue source (x402) | Four tagged sources: Pons creator fees, subscriptions, x402 calls, other; plus a bounty pool that pays threat reporters |

## Money flow

```
 Pons creator fees (ETH) ──┐
 x402 calls (USDG) ── CrusadeServices ──┐
 subscriptions (USDG) ─ CrusadeServices ─┤
 other / direct sends ─────────────────┐ │
                                       v v
                                 CrusadeTithe   (split on arrival, per token: ETH and USDG)
                                   │  release()  — anyone, any time
             ┌─────────────────────┼─────────────────────┐
         buyback 40%           bounty 30%             ops 30%
             v                     v                     v
       CrusadeBurner           BountyPool            opsWallet
             │                     │
  burnViaCurve (Pons curve)   council proposes award (≤10% of free balance)
  burnViaRouter (DEX router)  48 h veto window (council / watchers)
  burnHeld                    anyone executes -> reporter
             v
   $CRUSADE -> 0x000000000000000000000000000000000000dEaD
```

## Roles

All admin handovers in every contract: the admin queues a successor, the successor accepts no earlier than 2 days
later (`TIMELOCK = 2 days`); the admin can cancel before acceptance.

### CrusadeTithe
- **Anyone**: `pay` (USDG, transferFrom; credits the amount actually received), `payETH`, plain ETH send (= CreatorFee),
  `sync` (credits ETH/USDG that arrived without `pay` as source Other), `release`, `executeSplit` /
  `executeDestinations` after their eta.
- **Admin can**: queue / cancel a split change, queue / cancel a destinations change, queue / cancel an admin
  handover, renounce (drops every queued change, freezing the configuration).
- **Admin cannot**: move any funds, change anything without the 2-day wait, set buyback < 30%, ops > 30%, a split that
  does not sum to 100%, or a zero-address destination.
- Split: default buyback 4000 / bounty 3000 / ops 3000 bps. Bounty and ops round down; dust goes to buyback.
- If a destination refuses a transfer, that bucket stays (`ReleaseFailed`) and the other buckets still go out.
- On-chain totals for /proof: `stats(token)` → unreleased, accrued, released per bucket and received per source;
  also `unreleased`, `accrued`, `released`, `totalBySource`.

### CrusadeServices
- **Anyone**: `pay(serviceId, ref)` at the current price; the USDG is forwarded to CrusadeTithe in the same call
  (source X402 or Subscription), so this contract never holds revenue. `executePriceIncrease` after eta.
- Refs: required for x402, optional for subscriptions; a non-zero ref can be used once (`refs(ref)` returns payer,
  time, service — the x402 server checks this). Subscriptions add 30 days to `max(now, paidUntil)` (stacking).
  `hasAccess(user, id)` is true for an active subscription service with `paidUntil > now`.
- **Admin can**: add a service (starts active at its price), switch a service on/off, lower a price (immediate),
  queue / cancel a price increase (2 days), handover, renounce (drops queued increases).
- **Admin cannot**: raise a price without the 2-day wait, change a service's kind, touch funds.

### BountyPool
- **Council** (= `admin`, `council()`): `propose(reporter, token, amount, reportHash)` with
  `amount ≤ 10% of (balance − reserved)` for that token, one live award per reportHash; cancel any award not yet
  executed; add watchers (immediate); queue / cancel watcher removal (2 days); council handover (2 days).
- **Watchers**: cancel an award during its 48-hour window; resign themselves.
- **Anyone**: `execute(id)` once 48 hours have passed; `executeWatcherRemoval` after eta; send ETH / tokens in.
- **Nobody**: can take funds out any other way. The council cannot renounce (that would lock the pool forever).

### CrusadeBurner
- **Keeper** (`keeper`; `address(0)` = anyone; `KEEPER_DISABLED` = nobody):
  - `burnViaCurve(ethIn, minOut)`: `curve.buy{value: ethIn}(ethIn, minOut, DEAD)`; reverts unless DEAD's $CRUSADE
    rose by ≥ minOut and > 0.
  - `burnViaRouter(spendToken, spendAmount, data, minOut)`: exact approval (or ETH value) to the router, call, reset
    approval to 0; reverts unless DEAD's $CRUSADE rose by ≥ minOut and > 0, the burner's spendToken balance fell by
    ≤ spendAmount, and the token's spend today stays within `dailyCap[token]`. `spendToken` cannot be $CRUSADE.
- **Anyone**: `burnHeld()` sends $CRUSADE sitting in the burner to DEAD; `execute*` after eta.
- **Admin can**: queue / cancel curve, router, keeper (2 days); raise a daily cap (2 days) or lower it (immediate);
  `disableKeeper()` (immediate, stops all burning until a new keeper passes the timelock); `setTithe` once (label
  only); handover; renounce.
- **Admin cannot**: withdraw anything — there is no withdraw/sweep/rescue function.
- /proof: `totalEthSpent`, `totalBurned`, `burnCount`, `totalSpent(token)`, `totalReceivedEth(sender)`,
  `spentToday(token)`; every burn emits `Burned(path, spendToken, spent, crusadeBurned, txSourceNote)` where the note
  is `TITHE_BUYBACK` if the burner's cumulative spend in that token is covered by what the tithe has released to the
  buyback bucket, `MIXED_FUNDS` if not, `HELD` for burnHeld, `UNATTRIBUTED` if no tithe is set.

## Timelocks and bounds

| Item | Delay | Bound |
|---|---|---|
| Admin / council handover (all contracts) | 2 days, then successor accepts | — |
| Tithe split | 2 days | buyback ≥ 3000, ops ≤ 3000, sum = 10000 bps |
| Tithe destinations | 2 days | non-zero |
| Service price increase | 2 days | decreases immediate |
| Bounty award | 48 hours | ≤ 10% of free balance per award |
| Watcher removal | 2 days | additions immediate |
| Burner curve / router / keeper | 2 days | `disableKeeper` immediate |
| Burner daily cap increase | 2 days | decreases immediate; cap 0 = router path closed for that token |

## Known limitations (be honest about these)

1. **Price quality is not enforced.** `minOut` is the caller's choice. A careless or compromised keeper can buy at a
   bad price (minOut = 1 and get sandwiched). The curve path has no daily cap. Keep the keeper a single, restricted
   key and use `disableKeeper()` the moment it looks wrong.
2. **The router path checks balances, not intent.** A router that runs arbitrary commands (Universal-Router style)
   can burn exactly `minOut` and send the rest of the spent value elsewhere, including to the keeper. The DEAD-balance
   check does not prevent that. The loss is bounded by the keeper choice, the public 2-day router timelock and a small
   per-token daily cap. Prefer a plain swap router over a command router.
3. **Pons curve assumptions.** The burner assumes the Pons curve accepts `recipient = 0x…dEaD`, takes ETH as quote with
   `quoteIn == msg.value`, and delivers tokens to the recipient within the call. Verify against the real curve
   contract before deploying; the tests use a mock.
4. **Bounty council trust.** The council picks who gets paid. Caps, the 48-hour window and watcher vetoes limit and
   expose abuse but do not prevent it: a council can propose many 10% awards in a row (each visible for 48 hours), and
   a hostile watcher can veto every award (the council can then queue that watcher's removal).
5. **Tokens other than ETH and the quote token** sent to CrusadeTithe are not tracked and stay there. Services accept
   only the quote token. The bounty pool can pay any token it holds.
6. **Liveness of destinations.** If a destination refuses funds, its bucket waits until the admin queues a new
   destination (2 days).
7. **The `txSourceNote` label is cumulative**, not per-transaction: it proves the burner's total spending in a token is
   covered by tithe buyback releases, not that a specific wei came from a specific payment.
8. **Not audited.** The engine has unit tests against mocks only.
