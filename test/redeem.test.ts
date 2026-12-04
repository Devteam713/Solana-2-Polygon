import { expect } from "chai";
import { ethers } from "ethers";
import fs from "fs";
import os from "os";
import path from "path";
import {
  createRedeemService,
  parsePayload,
  validateVerifiedVm,
  RedeemError,
  ReplayStore,
  VerifiedVm,
} from "../src/redeemServer";

const EMITTER = "0x" + "ab".repeat(32);
const RECIPIENT = "0x1111111111111111111111111111111111111111";

function makePayload(recipient: string, amount: bigint): Uint8Array {
  const amountHex = amount.toString(16).padStart(64, "0");
  return ethers.getBytes(recipient + amountHex);
}

function makeVm(overrides: Partial<VerifiedVm> = {}): VerifiedVm {
  return {
    emitterChainId: 1,
    emitterAddress: EMITTER,
    payload: makePayload(RECIPIENT, 100n),
    hash: "0x" + "cd".repeat(32),
    ...overrides,
  };
}

const config = {
  allowedEmitters: new Set([EMITTER.slice(2)]),
  maxMintAmount: 1_000n,
};

function tmpStore(): ReplayStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "redeem-test-"));
  return new ReplayStore(path.join(dir, "state.json"));
}

describe("redeem payload parsing", function () {
  it("parses recipient and amount from a 52-byte payload", function () {
    const { recipient, amount } = parsePayload(makePayload(RECIPIENT, 12345n));
    expect(recipient).to.equal(ethers.getAddress(RECIPIENT));
    expect(amount).to.equal(12345n);
  });

  it("rejects wrong-length payloads", function () {
    expect(() => parsePayload(new Uint8Array(51))).to.throw(RedeemError);
    expect(() => parsePayload(new Uint8Array(53))).to.throw(RedeemError);
  });
});

describe("validateVerifiedVm", function () {
  it("accepts a Solana VM from an allowlisted emitter within cap", function () {
    const out = validateVerifiedVm(makeVm(), config);
    expect(out.amount).to.equal(100n);
    expect(out.recipient).to.equal(ethers.getAddress(RECIPIENT));
  });

  it("rejects non-Solana emitter chains", function () {
    expect(() => validateVerifiedVm(makeVm({ emitterChainId: 2 }), config)).to.throw(
      /emitter chain/
    );
  });

  it("rejects emitters outside the allowlist", function () {
    expect(() =>
      validateVerifiedVm(makeVm({ emitterAddress: "0x" + "ef".repeat(32) }), config)
    ).to.throw(/allowlist/);
  });

  it("rejects zero recipient, zero amount, and over-cap amounts", function () {
    expect(() =>
      validateVerifiedVm(makeVm({ payload: makePayload(ethers.ZeroAddress, 1n) }), config)
    ).to.throw(/zero address/);
    expect(() =>
      validateVerifiedVm(makeVm({ payload: makePayload(RECIPIENT, 0n) }), config)
    ).to.throw(/Amount must be > 0/);
    expect(() =>
      validateVerifiedVm(makeVm({ payload: makePayload(RECIPIENT, 1_001n) }), config)
    ).to.throw(/MAX_MINT_AMOUNT/);
  });
});

describe("redeem service replay safety", function () {
  function makeService(store: ReplayStore, opts: { receiptStatus?: number | null } = {}) {
    let mintCalls = 0;
    const service = createRedeemService({
      verifyVm: async () => makeVm(),
      mint: async () => {
        mintCalls++;
        return {
          txHash: "0x" + "12".repeat(32),
          wait: async () => ({ status: 1 }),
        };
      },
      getReceipt: async () =>
        opts.receiptStatus === undefined ? null : { status: opts.receiptStatus },
      store,
      config,
    });
    return { service, mintCalls: () => mintCalls };
  }

  it("mints once and rejects a replay of the same VAA", async function () {
    const { service, mintCalls } = makeService(tmpStore());
    const result = await service.redeem(Buffer.from([1, 2, 3]));
    expect(result.amount).to.equal("100");
    await expect(service.redeem(Buffer.from([1, 2, 3]))).to.be.rejectedWith(
      /already processed/
    );
    expect(mintCalls()).to.equal(1);
  });

  it("fails closed when a previous intent has no recorded tx hash", async function () {
    const store = tmpStore();
    const vm = makeVm();
    store.recordIntent(vm.hash.toLowerCase(), RECIPIENT, 100n);
    const { service, mintCalls } = makeService(store);
    await expect(service.redeem(Buffer.from([1]))).to.be.rejectedWith(
      /manual reconciliation/
    );
    expect(mintCalls()).to.equal(0);
  });

  it("reconciles a submitted entry with a successful receipt without re-minting", async function () {
    const store = tmpStore();
    const vm = makeVm();
    store.recordIntent(vm.hash.toLowerCase(), RECIPIENT, 100n);
    store.recordSubmitted(vm.hash.toLowerCase(), "0x" + "34".repeat(32));
    const { service, mintCalls } = makeService(store, { receiptStatus: 1 });
    await expect(service.redeem(Buffer.from([1]))).to.be.rejectedWith(
      /already processed/
    );
    expect(mintCalls()).to.equal(0);
    expect(store.get(vm.hash.toLowerCase())?.status).to.equal("complete");
  });

  it("allows retry only when the previous mint definitively failed", async function () {
    const store = tmpStore();
    const vm = makeVm();
    store.recordIntent(vm.hash.toLowerCase(), RECIPIENT, 100n);
    store.recordSubmitted(vm.hash.toLowerCase(), "0x" + "56".repeat(32));
    const { service, mintCalls } = makeService(store, { receiptStatus: 0 });
    const result = await service.redeem(Buffer.from([1]));
    expect(result.amount).to.equal("100");
    expect(mintCalls()).to.equal(1);
  });

  it("persists state atomically across store reloads", function () {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "redeem-test-"));
    const file = path.join(dir, "state.json");
    const first = new ReplayStore(file);
    first.recordIntent("0xabc", RECIPIENT, 5n);
    const second = new ReplayStore(file);
    expect(second.get("0xabc")?.status).to.equal("intent");
  });
});
