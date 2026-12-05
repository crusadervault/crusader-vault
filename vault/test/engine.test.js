const { expect } = require("chai");
const { ethers } = require("hardhat");

const DAY = 86400;
const DEAD = "0x000000000000000000000000000000000000dEaD";
const ETH = ethers.ZeroAddress;
const usd = (n) => ethers.parseUnits(String(n), 6);
const eth = (n) => ethers.parseEther(String(n));
const id = (s) => ethers.id(s);
const b32 = (s) => ethers.encodeBytes32String(s);

async function warp(seconds) {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
}
async function gas(txp) {
  return (await (await txp).wait()).gasUsed;
}

describe("Crusade engine", function () {
  let admin, keeper, council, watcher, ops, alice, bob, thief, rando;
  let usdg, crusade, curve, router, pool, burner, tithe, services;

  beforeEach(async () => {
    [admin, keeper, council, watcher, ops, alice, bob, thief, rando] = await ethers.getSigners();
    const T = await ethers.getContractFactory("MockERC20");
    usdg = await T.deploy("USD Global", "USDG", 6);
    crusade = await T.deploy("Crusade", "CRUSADE", 18);
    curve = await (await ethers.getContractFactory("MockPonsCurve")).deploy(await crusade.getAddress(), 1000n);
    router = await (await ethers.getContractFactory("MockRouter")).deploy(await crusade.getAddress());
    pool = await (await ethers.getContractFactory("BountyPool")).deploy(council.address, [watcher.address]);
    burner = await (await ethers.getContractFactory("CrusadeBurner")).deploy(
      admin.address, await crusade.getAddress(), await curve.getAddress(), keeper.address);
    tithe = await (await ethers.getContractFactory("CrusadeTithe")).deploy(
      admin.address, await usdg.getAddress(), await burner.getAddress(), await pool.getAddress(), ops.address);
    services = await (await ethers.getContractFactory("CrusadeServices")).deploy(
      admin.address, await usdg.getAddress(), await tithe.getAddress());
    await burner.setTithe(await tithe.getAddress());
    for (const u of [alice, bob]) {
      await usdg.mint(u.address, usd(10_000));
      await usdg.connect(u).approve(await tithe.getAddress(), ethers.MaxUint256);
      await usdg.connect(u).approve(await services.getAddress(), ethers.MaxUint256);
    }
  });

  // ------------------------------------------------------------------ CrusadeTithe
  describe("CrusadeTithe", () => {
    it("splits USDG 40/30/30 with dust to buyback, emits Tithe, keeps per-source totals", async () => {
      const ref = id("invoice-1");
      await expect(tithe.connect(alice).pay(1, 1001n, ref))
        .to.emit(tithe, "Tithe")
        .withArgs(1, alice.address, await usdg.getAddress(), 1001n, ref, 401n, 300n, 300n);
      const [unrel, accr, rel, bySrc] = await tithe.stats(await usdg.getAddress());
      expect(unrel.map(Number)).to.deep.equal([401, 300, 300]);
      expect(accr.map(Number)).to.deep.equal([401, 300, 300]);
      expect(rel.map(Number)).to.deep.equal([0, 0, 0]);
      expect(bySrc.map(Number)).to.deep.equal([0, 1001, 0, 0]);
      await expect(tithe.connect(alice).pay(4, 1n, ref)).to.be.revertedWithCustomError(tithe, "BadSource");
      await expect(tithe.connect(alice).pay(0, 0n, ref)).to.be.revertedWithCustomError(tithe, "ZeroAmount");
    });

    it("ETH: payETH tags the source, plain transfers count as CreatorFee", async () => {
      await expect(tithe.connect(alice).payETH(2, id("x"), { value: eth(1) }))
        .to.emit(tithe, "Tithe").withArgs(2, alice.address, ETH, eth(1), id("x"), eth(0.4), eth(0.3), eth(0.3));
      await expect(alice.sendTransaction({ to: await tithe.getAddress(), value: eth(2) }))
        .to.emit(tithe, "Tithe").withArgs(0, alice.address, ETH, eth(2), ethers.ZeroHash, eth(0.8), eth(0.6), eth(0.6));
      expect(await tithe.totalBySource(ETH, 0)).to.equal(eth(2));
      expect(await tithe.totalBySource(ETH, 2)).to.equal(eth(1));
      expect(await tithe.unreleased(ETH, 0)).to.equal(eth(1.2));
    });

    it("release() is open to anyone and routes each bucket to its own destination (ETH and USDG)", async () => {
      await tithe.connect(alice).pay(2, usd(100), id("a"));
      await tithe.connect(alice).payETH(0, ethers.ZeroHash, { value: eth(10) });
      const opsEth = await ethers.provider.getBalance(ops.address);
      const tx = tithe.connect(rando).release();
      await expect(tx).to.emit(tithe, "Released").withArgs(await usdg.getAddress(), 0, await burner.getAddress(), usd(40));
      await expect(tx).to.emit(tithe, "Released").withArgs(await usdg.getAddress(), 1, await pool.getAddress(), usd(30));
      await expect(tx).to.emit(tithe, "Released").withArgs(await usdg.getAddress(), 2, ops.address, usd(30));
      await expect(tx).to.emit(tithe, "Released").withArgs(ETH, 0, await burner.getAddress(), eth(4));
      expect(await usdg.balanceOf(await burner.getAddress())).to.equal(usd(40));
      expect(await usdg.balanceOf(await pool.getAddress())).to.equal(usd(30));
      expect(await usdg.balanceOf(ops.address)).to.equal(usd(30));
      expect(await ethers.provider.getBalance(await burner.getAddress())).to.equal(eth(4));
      expect(await ethers.provider.getBalance(await pool.getAddress())).to.equal(eth(3));
      expect((await ethers.provider.getBalance(ops.address)) - opsEth).to.equal(eth(3));
      expect(await ethers.provider.getBalance(await tithe.getAddress())).to.equal(0n);
      expect(await tithe.released(ETH, 0)).to.equal(eth(4));
      expect(await burner.totalReceivedEth(await tithe.getAddress())).to.equal(eth(4));
      // a second release with empty buckets is a harmless no-op
      await expect(tithe.connect(rando).release()).to.not.emit(tithe, "Released");
    });

    it("sync() credits a direct USDG transfer as source Other", async () => {
      await usdg.mint(await tithe.getAddress(), 1000n);
      await expect(tithe.connect(rando).sync()).to.emit(tithe, "Tithe")
        .withArgs(3, rando.address, await usdg.getAddress(), 1000n, b32("SYNC"), 400n, 300n, 300n);
      await expect(tithe.sync()).to.not.emit(tithe, "Tithe");
    });

    it("split change: timelock, cancel, bounds, anyone executes", async () => {
      await expect(tithe.connect(rando).queueSplit(5000, 2000, 3000)).to.be.revertedWithCustomError(tithe, "NotAdmin");
      await expect(tithe.queueSplit(2999, 4001, 3000)).to.be.revertedWithCustomError(tithe, "OutOfBounds"); // buyback < 30%
      await expect(tithe.queueSplit(3000, 3999, 3001)).to.be.revertedWithCustomError(tithe, "OutOfBounds"); // ops > 30%
      await expect(tithe.queueSplit(5000, 2000, 2000)).to.be.revertedWithCustomError(tithe, "OutOfBounds"); // sum != 100%
      await expect(tithe.executeSplit()).to.be.revertedWithCustomError(tithe, "NothingPending");

      await tithe.queueSplit(6000, 2000, 2000);
      expect((await tithe.pendingSplit()).buybackBps).to.equal(6000);
      await warp(2 * DAY - 60);
      await expect(tithe.connect(rando).executeSplit()).to.be.revertedWithCustomError(tithe, "TooEarly");
      await warp(120);
      await expect(tithe.connect(rando).executeSplit()).to.emit(tithe, "SplitChanged").withArgs(6000, 2000, 2000);
      expect(await tithe.buybackBps()).to.equal(6000);

      await tithe.queueSplit(3000, 4000, 3000);
      await tithe.cancelSplit();
      await warp(3 * DAY);
      await expect(tithe.executeSplit()).to.be.revertedWithCustomError(tithe, "NothingPending");
      expect(await tithe.buybackBps()).to.equal(6000);
    });

    it("destinations and admin are timelocked; renounce drops queued changes", async () => {
      await tithe.queueDestinations(thief.address, thief.address, thief.address);
      await expect(tithe.executeDestinations()).to.be.revertedWithCustomError(tithe, "TooEarly");
      await tithe.cancelDestinations();

      await tithe.queueAdmin(bob.address);
      await warp(DAY);
      await expect(tithe.connect(bob).acceptAdmin()).to.be.revertedWithCustomError(tithe, "TooEarly");
      await expect(tithe.connect(rando).acceptAdmin()).to.be.revertedWithCustomError(tithe, "NotPendingAdmin");
      await warp(DAY + 1);
      await tithe.connect(bob).acceptAdmin();
      expect(await tithe.admin()).to.equal(bob.address);

      await tithe.connect(bob).queueDestinations(thief.address, thief.address, thief.address);
      await tithe.connect(bob).renounceAdmin();
      expect(await tithe.admin()).to.equal(ETH);
      await warp(3 * DAY);
      await expect(tithe.executeDestinations()).to.be.revertedWithCustomError(tithe, "NothingPending");
      expect(await tithe.burner()).to.equal(await burner.getAddress());
    });

    it("a destination that refuses funds does not block the others", async () => {
      // the services contract has no receive(): use it as an ETH-refusing ops wallet
      const t2 = await (await ethers.getContractFactory("CrusadeTithe")).deploy(
        admin.address, await usdg.getAddress(), await burner.getAddress(), await pool.getAddress(), await services.getAddress());
      await t2.payETH(0, ethers.ZeroHash, { value: eth(1) });
      const tx = t2.release();
      await expect(tx).to.emit(t2, "ReleaseFailed").withArgs(ETH, 2, await services.getAddress(), eth(0.3));
      await expect(tx).to.emit(t2, "Released").withArgs(ETH, 0, await burner.getAddress(), eth(0.4));
      expect(await t2.unreleased(ETH, 2)).to.equal(eth(0.3));
    });
  });

  // ------------------------------------------------------------------ CrusadeServices
  describe("CrusadeServices", () => {
    beforeEach(async () => {
      await services.addService(usd(0.05), 0); // id 0: x402 scan
      await services.addService(usd(10), 1);   // id 1: monthly subscription
    });

    it("x402 pay forwards to the tithe tagged X402; ref is single-use and required", async () => {
      const ref = id("x402-request-1");
      const tx = services.connect(alice).pay(0, ref);
      await expect(tx).to.emit(services, "Paid").withArgs(0, alice.address, ref, usd(0.05), 0);
      await expect(tx).to.emit(tithe, "Tithe").withArgs(2, await services.getAddress(), await usdg.getAddress(), usd(0.05), ref, 20000n, 15000n, 15000n);
      expect(await usdg.balanceOf(await services.getAddress())).to.equal(0n);
      expect(await usdg.balanceOf(await tithe.getAddress())).to.equal(usd(0.05));
      expect((await services.refs(ref)).payer).to.equal(alice.address);
      await expect(services.connect(bob).pay(0, ref)).to.be.revertedWithCustomError(services, "RefUsed");
      await expect(services.connect(alice).pay(0, ethers.ZeroHash)).to.be.revertedWithCustomError(services, "RefRequired");
      expect(await services.hasAccess(alice.address, 0)).to.equal(false);
    });

    it("subscriptions stack 30 days and hasAccess follows paidUntil", async () => {
      expect(await services.hasAccess(alice.address, 1)).to.equal(false);
      await services.connect(alice).pay(1, ethers.ZeroHash);
      const u1 = await services.paidUntil(alice.address, 1);
      await services.connect(alice).pay(1, id("renewal"));
      const u2 = await services.paidUntil(alice.address, 1);
      expect(u2 - u1).to.equal(BigInt(30 * DAY));
      expect(await tithe.totalBySource(await usdg.getAddress(), 1)).to.equal(usd(20));
      await warp(59 * DAY);
      expect(await services.hasAccess(alice.address, 1)).to.equal(true);
      await warp(2 * DAY);
      expect(await services.hasAccess(alice.address, 1)).to.equal(false);
      // after expiry a new payment starts from now, not from the old end
      await services.connect(alice).pay(1, ethers.ZeroHash);
      const now = BigInt((await ethers.provider.getBlock("latest")).timestamp);
      expect(await services.paidUntil(alice.address, 1)).to.equal(now + BigInt(30 * DAY));
    });

    it("price increase is timelocked; decrease and deactivation are immediate", async () => {
      await expect(services.queuePriceIncrease(1, usd(5))).to.be.revertedWithCustomError(services, "BadParam");
      await services.queuePriceIncrease(1, usd(20));
      await expect(services.connect(rando).executePriceIncrease(1)).to.be.revertedWithCustomError(services, "TooEarly");
      await services.connect(alice).pay(1, ethers.ZeroHash); // still old price
      expect((await services.services(1)).price).to.equal(usd(10));
      await warp(2 * DAY + 1);
      await services.connect(rando).executePriceIncrease(1);
      expect((await services.services(1)).price).to.equal(usd(20));

      await services.decreasePrice(1, usd(15));
      expect((await services.services(1)).price).to.equal(usd(15));
      await expect(services.connect(rando).decreasePrice(1, usd(1))).to.be.revertedWithCustomError(services, "NotAdmin");

      await services.queuePriceIncrease(0, usd(1));
      await services.cancelPriceIncrease(0);
      await warp(3 * DAY);
      await expect(services.executePriceIncrease(0)).to.be.revertedWithCustomError(services, "NothingPending");

      await services.setActive(0, false);
      await expect(services.connect(alice).pay(0, id("r"))).to.be.revertedWithCustomError(services, "Inactive");
    });
  });

  // ------------------------------------------------------------------ BountyPool
  describe("BountyPool", () => {
    beforeEach(async () => {
      await usdg.mint(await pool.getAddress(), usd(1000));
    });

    it("propose -> 48h -> anyone executes; 10% cap counts pending awards", async () => {
      await expect(pool.connect(rando).propose(bob.address, await usdg.getAddress(), usd(10), id("r1")))
        .to.be.revertedWithCustomError(pool, "NotAdmin");
      await expect(pool.connect(council).propose(bob.address, await usdg.getAddress(), usd(100) + 1n, id("r1")))
        .to.be.revertedWithCustomError(pool, "OverCap");
      await expect(pool.connect(council).propose(bob.address, await usdg.getAddress(), usd(100), id("r1")))
        .to.emit(pool, "AwardProposed");
      // free balance is now 900 -> next cap is 90
      await expect(pool.connect(council).propose(bob.address, await usdg.getAddress(), usd(91), id("r2")))
        .to.be.revertedWithCustomError(pool, "OverCap");
      await expect(pool.connect(council).propose(bob.address, await usdg.getAddress(), usd(1), id("r1")))
        .to.be.revertedWithCustomError(pool, "ReportUsed");

      await warp(48 * 3600 - 60);
      await expect(pool.connect(rando).execute(0)).to.be.revertedWithCustomError(pool, "TooEarly");
      await warp(120);
      await expect(pool.connect(rando).execute(0)).to.emit(pool, "AwardExecuted").withArgs(0, bob.address, await usdg.getAddress(), usd(100));
      expect(await usdg.balanceOf(bob.address)).to.equal(usd(10_100));
      expect(await pool.totalPaid(await usdg.getAddress())).to.equal(usd(100));
      expect(await pool.reserved(await usdg.getAddress())).to.equal(0n);
      await expect(pool.execute(0)).to.be.revertedWithCustomError(pool, "NotPending");
    });

    it("watcher cancels inside the window only; council can always cancel; ETH awards work", async () => {
      await pool.connect(council).propose(thief.address, await usdg.getAddress(), usd(50), id("bad"));
      await expect(pool.connect(rando).cancel(0)).to.be.revertedWithCustomError(pool, "NotAllowed");
      await expect(pool.connect(watcher).cancel(0)).to.emit(pool, "AwardCancelled").withArgs(0, watcher.address);
      await warp(3 * DAY);
      await expect(pool.execute(0)).to.be.revertedWithCustomError(pool, "NotPending");

      await pool.connect(council).propose(bob.address, await usdg.getAddress(), usd(50), id("bad")); // report freed by cancel
      await warp(48 * 3600);
      await expect(pool.connect(watcher).cancel(1)).to.be.revertedWithCustomError(pool, "NotAllowed"); // window over
      await pool.connect(council).cancel(1);

      await alice.sendTransaction({ to: await pool.getAddress(), value: eth(10) });
      await expect(pool.connect(council).propose(bob.address, ETH, eth(1.01), id("eth"))).to.be.revertedWithCustomError(pool, "OverCap");
      await pool.connect(council).propose(bob.address, ETH, eth(1), id("eth"));
      await warp(48 * 3600);
      const before = await ethers.provider.getBalance(bob.address);
      await pool.connect(rando).execute(2);
      expect((await ethers.provider.getBalance(bob.address)) - before).to.equal(eth(1));
    });

    it("council change is 2-day timelocked; council cannot renounce; watcher removal is timelocked", async () => {
      await pool.connect(council).queueAdmin(bob.address);
      await expect(pool.connect(bob).acceptAdmin()).to.be.revertedWithCustomError(pool, "TooEarly");
      await expect(pool.connect(council).renounceAdmin()).to.be.revertedWithCustomError(pool, "CannotRenounce");
      await pool.connect(council).queueWatcherRemoval(watcher.address);
      await warp(DAY);
      expect(await pool.isWatcher(watcher.address)).to.equal(true);
      await expect(pool.executeWatcherRemoval(watcher.address)).to.be.revertedWithCustomError(pool, "TooEarly");
      await warp(DAY + 1);
      await pool.connect(rando).executeWatcherRemoval(watcher.address);
      expect(await pool.isWatcher(watcher.address)).to.equal(false);
      await pool.connect(bob).acceptAdmin();
      expect(await pool.council()).to.equal(bob.address);
    });
  });

  // ------------------------------------------------------------------ CrusadeBurner
  describe("CrusadeBurner", () => {
    beforeEach(async () => {
      await tithe.connect(alice).payETH(0, ethers.ZeroHash, { value: eth(10) }); // 4 ETH to buyback
      await tithe.connect(alice).pay(1, usd(1000), id("s"));                       // 400 USDG to buyback
      await tithe.release();
    });

    it("curve path buys to DEAD, records totals, labels the burn as tithe-funded", async () => {
      await expect(burner.connect(rando).burnViaCurve(eth(1), 1n)).to.be.revertedWithCustomError(burner, "NotKeeper");
      const tx = burner.connect(keeper).burnViaCurve(eth(1), eth(1000));
      await expect(tx).to.emit(burner, "Burned").withArgs(0, ETH, eth(1), eth(1000), b32("TITHE_BUYBACK"));
      console.log("      burnViaCurve gas:", (await gas(burner.connect(keeper).burnViaCurve(eth(1), 1n))).toString());
      expect(await crusade.balanceOf(DEAD)).to.equal(eth(2000));
      expect(await burner.totalEthSpent()).to.equal(eth(2));
      expect(await burner.totalBurned()).to.equal(eth(2000));
      expect(await ethers.provider.getBalance(await burner.getAddress())).to.equal(eth(2));
      await expect(burner.connect(keeper).burnViaCurve(eth(3), 1n)).to.be.revertedWithCustomError(burner, "BadParam"); // more than held
    });

    it("curve path fails if minOut is not met or the tokens go elsewhere", async () => {
      await curve.setMode(2, ETH); // delivers half, ignores minTokensOut
      await expect(burner.connect(keeper).burnViaCurve(eth(1), eth(1000))).to.be.revertedWithCustomError(burner, "NotEnoughBurned");
      await curve.setMode(1, thief.address); // mints to thief
      await expect(burner.connect(keeper).burnViaCurve(eth(1), 0n)).to.be.revertedWithCustomError(burner, "NotEnoughBurned");
      expect(await crusade.balanceOf(thief.address)).to.equal(0n);
      expect(await ethers.provider.getBalance(await burner.getAddress())).to.equal(eth(4));
    });

    it("keeper 0 = anyone; disableKeeper stops everyone at once; curve change is timelocked", async () => {
      await burner.queueKeeper(ETH);
      await warp(2 * DAY + 1);
      await burner.connect(rando).executeKeeper();
      await burner.connect(rando).burnViaCurve(eth(0.5), 1n);
      await burner.disableKeeper();
      await expect(burner.connect(rando).burnViaCurve(eth(0.5), 1n)).to.be.revertedWithCustomError(burner, "NotKeeper");

      await burner.queueCurve(thief.address);
      await expect(burner.executeCurve()).to.be.revertedWithCustomError(burner, "TooEarly");
      await burner.cancelCurve();
      await expect(burner.connect(rando).queueCurve(thief.address)).to.be.revertedWithCustomError(burner, "NotAdmin");
    });

    async function openRouter(capToken, cap) {
      await burner.queueRouter(await router.getAddress());
      await burner.setDailyCap(capToken, cap);
      await warp(2 * DAY + 1);
      await burner.executeRouter();
      await burner.executeDailyCap(capToken);
    }

    it("router path: USDG swap to DEAD within cap; approval reset to 0", async () => {
      const u = await usdg.getAddress();
      await expect(burner.connect(keeper).burnViaRouter(u, usd(10), "0x", 1n)).to.be.revertedWithCustomError(burner, "PathOff");
      await openRouter(u, usd(100));
      const data = router.interface.encodeFunctionData("swap", [u, usd(60), eth(500), DEAD]);
      const tx = burner.connect(keeper).burnViaRouter(u, usd(60), data, eth(500));
      await expect(tx).to.emit(burner, "Burned").withArgs(1, u, usd(60), eth(500), b32("TITHE_BUYBACK"));
      expect(await usdg.allowance(await burner.getAddress(), await router.getAddress())).to.equal(0n);
      expect(await burner.spentToday(u)).to.equal(usd(60));
      // daily cap: 60 + 50 > 100
      const data2 = router.interface.encodeFunctionData("swap", [u, usd(50), eth(1), DEAD]);
      await expect(burner.connect(keeper).burnViaRouter(u, usd(50), data2, 1n)).to.be.revertedWithCustomError(burner, "OverDailyCap");
      await warp(DAY);
      console.log("      burnViaRouter (USDG) gas:", (await gas(burner.connect(keeper).burnViaRouter(u, usd(50), data2, 1n))).toString());
    });

    it("router path rejects: tokens not reaching DEAD, minOut miss, overspend, closed cap, ETH variant", async () => {
      const u = await usdg.getAddress();
      await openRouter(u, usd(1000));
      const toThief = router.interface.encodeFunctionData("swap", [u, usd(10), eth(500), thief.address]);
      await expect(burner.connect(keeper).burnViaRouter(u, usd(10), toThief, 1n)).to.be.revertedWithCustomError(burner, "NotEnoughBurned");
      const small = router.interface.encodeFunctionData("swap", [u, usd(10), eth(1), DEAD]);
      await expect(burner.connect(keeper).burnViaRouter(u, usd(10), small, eth(2))).to.be.revertedWithCustomError(burner, "NotEnoughBurned");
      const skim = router.interface.encodeFunctionData("swapAndSkim", [u, usd(10), usd(5), eth(500), DEAD]);
      await expect(burner.connect(keeper).burnViaRouter(u, usd(10), skim, 1n)).to.be.revertedWithCustomError(burner, "OverspentToken");
      // ETH has no cap yet -> router path closed for ETH
      const ethSwap = router.interface.encodeFunctionData("swap", [ETH, eth(1), eth(10), DEAD]);
      await expect(burner.connect(keeper).burnViaRouter(ETH, eth(1), ethSwap, 1n)).to.be.revertedWithCustomError(burner, "OverDailyCap");
      await burner.setDailyCap(ETH, eth(1));
      await warp(2 * DAY + 1);
      await burner.executeDailyCap(ETH);
      await expect(burner.connect(keeper).burnViaRouter(ETH, eth(1), ethSwap, eth(10)))
        .to.emit(burner, "Burned").withArgs(1, ETH, eth(1), eth(10), b32("TITHE_BUYBACK"));
      // lowering a cap is immediate
      await burner.setDailyCap(ETH, 0n);
      expect(await burner.dailyCap(ETH)).to.equal(0n);
      await expect(burner.connect(keeper).burnViaRouter(await crusade.getAddress(), 1n, "0x", 1n)).to.be.revertedWithCustomError(burner, "BadParam");
    });

    it("burner has no way out but burning: held CRUSADE goes to DEAD; outside funding is labelled MIXED_FUNDS", async () => {
      await crusade.mint(await burner.getAddress(), 777n);
      await expect(burner.connect(rando).burnHeld()).to.emit(burner, "Burned").withArgs(2, await crusade.getAddress(), 0, 777n, b32("HELD"));
      await alice.sendTransaction({ to: await burner.getAddress(), value: eth(10) }); // not via tithe
      await expect(burner.connect(keeper).burnViaCurve(eth(5), 1n))
        .to.emit(burner, "Burned").withArgs(0, ETH, eth(5), eth(5000), b32("MIXED_FUNDS"));
      const names = burner.interface.fragments.filter((f) => f.type === "function").map((f) => f.name);
      expect(names.filter((n) => /withdraw|sweep|rescue/i.test(n))).to.deep.equal([]);
    });
  });

  it("gas: tithe pay / release / services pay", async () => {
    await services.addService(usd(0.05), 0);
    console.log("      tithe.pay gas:", (await gas(tithe.connect(alice).pay(2, usd(1), id("g")))).toString());
    console.log("      tithe.payETH gas:", (await gas(tithe.connect(alice).payETH(0, id("g2"), { value: eth(1) }))).toString());
    console.log("      services.pay (x402) gas:", (await gas(services.connect(alice).pay(0, id("g3")))).toString());
    console.log("      tithe.release gas (6 buckets):", (await gas(tithe.release())).toString());
  });
});
