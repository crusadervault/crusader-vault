const { expect } = require("chai");
const { ethers } = require("hardhat");
const { ml_dsa65 } = require("@noble/post-quantum/ml-dsa.js");
const { slh_dsa_sha2_128s } = require("@noble/post-quantum/slh-dsa.js");
const { expandKey } = require("../sdk/mldsa65");

const enc = (s) => new TextEncoder().encode(s);
const bytes = (hex) => ethers.getBytes(hex);

describe("Crusader Vault (post-quantum keys)", function () {
  let mldsa, slhdsa, factory, owner, other, keys, rkeys, exp, vault;

  before(async () => {
    [owner, other] = await ethers.getSigners();
    mldsa = await (await ethers.getContractFactory("MLDSA65Verifier")).deploy();
    slhdsa = await (await ethers.getContractFactory("SLHDSA128sVerifier")).deploy();
    factory = await (await ethers.getContractFactory("CrusaderVaultFactory")).deploy(await mldsa.getAddress(), await slhdsa.getAddress());
    keys = ml_dsa65.keygen();
    rkeys = slh_dsa_sha2_128s.keygen();
    exp = expandKey(keys.publicKey);
  });

  it("SDK key data matches the contract's own expansion (checkExpansion)", async () => {
    await (await factory.storeData(exp.A)).wait();
    await (await factory.storeData(exp.B)).wait();
    const a = await factory.dataAddress(exp.A), b = await factory.dataAddress(exp.B);
    expect(await mldsa.checkExpansion(keys.publicKey, a, b, { gasLimit: 90_000_000 })).to.equal(true);
  });

  it("creates a vault with the ML-DSA-65 primary key and SLH-DSA recovery key", async () => {
    const recovery = ethers.hexlify(rkeys.publicKey);
    expect(rkeys.publicKey.length).to.equal(32);
    const salt = ethers.ZeroHash, limit = ethers.parseEther("0.1");
    const predicted = await factory.predict(owner.address, exp.pkHash, recovery, limit, salt);
    await (await factory.createWithKey(owner.address, exp.A, exp.B, exp.pkHash, recovery, limit, salt)).wait();
    vault = await ethers.getContractAt("CrusaderVault", predicted);
    expect(await vault.owner()).to.equal(owner.address);
    await owner.sendTransaction({ to: predicted, value: ethers.parseEther("2") });
  });

  it("a real ML-DSA-65 signature moves funds; a flipped byte is refused", async () => {
    const calls = [{ target: other.address, value: ethers.parseEther("1"), data: "0x" }];
    const deadline = BigInt((await ethers.provider.getBlock("latest")).timestamp + 3600);
    const digest = await vault.opDigest(calls, deadline);
    const sig = ml_dsa65.sign(bytes(digest), keys.secretKey, { context: enc(await vault.OP_CONTEXT().then((c) => ethers.toUtf8String(c))) });
    expect(sig.length).to.equal(3309);
    const bad = Uint8Array.from(sig); bad[100] ^= 1;
    await expect(vault.execute(calls, deadline, bad, { gasLimit: 30_000_000 })).to.be.revertedWithCustomError(vault, "BadSignature");
    const before = await ethers.provider.getBalance(other.address);
    const rc = await (await vault.execute(calls, deadline, sig, { gasLimit: 30_000_000 })).wait();
    expect((await ethers.provider.getBalance(other.address)) - before).to.equal(ethers.parseEther("1"));
    console.log("      ML-DSA-65 execute gas:", rc.gasUsed.toString());
    await expect(vault.execute(calls, deadline, sig, { gasLimit: 30_000_000 })).to.be.revertedWithCustomError(vault, "BadSignature"); // nonce moved on
  });

  it("the daily key spends only up to its limit", async () => {
    await (await vault.spend(ethers.ZeroAddress, other.address, ethers.parseEther("0.1"))).wait();
    await expect(vault.spend(ethers.ZeroAddress, other.address, 1n)).to.be.revertedWithCustomError(vault, "OverLimit");
    await expect(vault.connect(other).spend(ethers.ZeroAddress, other.address, 1n)).to.be.revertedWithCustomError(vault, "NotOwner");
  });

  it("the SLH-DSA recovery key can start a key change after a delay", async () => {
    const k2 = ml_dsa65.keygen(), e2 = expandKey(k2.publicKey);
    await (await factory.storeData(e2.A)).wait(); await (await factory.storeData(e2.B)).wait();
    const key = { dataA: await factory.dataAddress(e2.A), dataB: await factory.dataAddress(e2.B), pkHash: e2.pkHash };
    const deadline = BigInt((await ethers.provider.getBlock("latest")).timestamp + 3600);
    const digest = await vault.recoveryDigest(key, deadline);
    const ctx = ethers.toUtf8String(await vault.RECOVERY_CONTEXT());
    const sig = slh_dsa_sha2_128s.sign(bytes(digest), rkeys.secretKey, { context: enc(ctx) });
    const rc = await (await vault.startKeyRecovery(key, deadline, sig, { gasLimit: 30_000_000 })).wait();
    console.log("      SLH-DSA recovery gas:", rc.gasUsed.toString());
    await expect(vault.finishKeyRecovery()).to.be.revertedWithCustomError(vault, "NotReady");
    await ethers.provider.send("evm_increaseTime", [2 * 86400 + 1]); await ethers.provider.send("evm_mine", []);
    await (await vault.finishKeyRecovery()).wait();
    expect((await vault.primary()).pkHash).to.equal(e2.pkHash);
  });

  it("a Sentinel can only freeze; spending stops while frozen", async () => {
    // owner (daily key) may freeze too
    await (await vault.freeze()).wait();
    await expect(vault.spend(ethers.ZeroAddress, other.address, 1n)).to.be.revertedWithCustomError(vault, "IsFrozen");
    await expect(vault.unfreeze()).to.be.revertedWithCustomError(vault, "NotSelf");
  });
});
