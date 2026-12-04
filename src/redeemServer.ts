/**
 * Redemption server for Solana -> Polygon token migration.
 *
 * Accepts POST /redeem { vaa: "<base64 or hex>" } and mints ERC20Migrated
 * tokens on Polygon only after the Wormhole VAA is verified ON-CHAIN by the
 * Wormhole core bridge contract (parseAndVerifyVM). Nothing is minted from
 * unverified bytes.
 *
 * Security model (fail closed at every step):
 * - The core bridge contract verifies guardian signatures; an invalid VM is
 *   rejected before anything else happens.
 * - emitterChainId must be Solana (1) and emitterAddress must be in the
 *   ALLOWED_EMITTERS allowlist.
 * - Recipient and amount are parsed only from the verified VM payload
 *   (exactly 52 bytes: 20-byte recipient + 32-byte big-endian amount).
 * - Recipient must be nonzero, amount must be > 0 and <= MAX_MINT_AMOUNT.
 * - Replay protection is crash-safe: an "intent" record is persisted
 *   atomically before minting, the tx hash is persisted right after
 *   broadcast, and completion is persisted after confirmation. A crash in
 *   any window fails closed for manual reconciliation instead of risking a
 *   double mint. Requests are serialized through an in-process mutex.
 * - The minting wallet must hold BRIDGE_ROLE on ERC20Migrated. Use a
 *   dedicated, minimally funded operator key; the token's supply cap bounds
 *   the worst case.
 *
 * Required env: POLYGON_RPC, PRIVATE_KEY, MIGRATED_TOKEN_ADDRESS,
 * WORMHOLE_CORE_BRIDGE_ADDRESS, ALLOWED_EMITTERS, MAX_MINT_AMOUNT.
 * Optional env: REDEEM_PORT (8080), REDEEM_STATE_FILE (./redeem-state.json).
 */
import express from "express";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { ethers } from "ethers";

export const SOLANA_CHAIN_ID = 1;
export const PAYLOAD_LENGTH = 52; // 20-byte recipient + 32-byte amount

export class RedeemError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface VerifiedVm {
  emitterChainId: number;
  emitterAddress: string; // bytes32 hex
  payload: Uint8Array;
  hash: string; // bytes32 hex, canonical VM hash
}

export interface RedeemConfig {
  allowedEmitters: Set<string>; // lowercase bytes32 hex without 0x
  maxMintAmount: bigint;
}

export function parseVaaInput(input: string): Buffer {
  if (typeof input !== "string" || input.length === 0) {
    throw new RedeemError("vaa required");
  }
  const buf = input.startsWith("0x")
    ? Buffer.from(input.slice(2), "hex")
    : Buffer.from(input, "base64");
  if (buf.length === 0) throw new RedeemError("vaa is empty");
  return buf;
}

/** Parse recipient + amount from a VERIFIED VM payload. Exactly 52 bytes. */
export function parsePayload(payload: Uint8Array): { recipient: string; amount: bigint } {
  if (payload.length !== PAYLOAD_LENGTH) {
    throw new RedeemError(
      `Invalid payload length ${payload.length}, expected ${PAYLOAD_LENGTH}`
    );
  }
  const recipient = ethers.getAddress(
    "0x" + Buffer.from(payload.slice(0, 20)).toString("hex")
  );
  const amount = BigInt("0x" + Buffer.from(payload.slice(20, 52)).toString("hex"));
  return { recipient, amount };
}

function normalizeEmitter(emitter: string): string {
  return emitter.toLowerCase().replace(/^0x/, "");
}

/** Validate a verified VM against chain, allowlist, and amount rules. */
export function validateVerifiedVm(
  vm: VerifiedVm,
  config: RedeemConfig
): { recipient: string; amount: bigint; key: string } {
  if (vm.emitterChainId !== SOLANA_CHAIN_ID) {
    throw new RedeemError(`Unexpected emitter chain ${vm.emitterChainId}`);
  }
  if (!config.allowedEmitters.has(normalizeEmitter(vm.emitterAddress))) {
    throw new RedeemError("Emitter not in allowlist");
  }
  const { recipient, amount } = parsePayload(vm.payload);
  if (recipient === ethers.ZeroAddress) {
    throw new RedeemError("Recipient is zero address");
  }
  if (amount <= 0n) throw new RedeemError("Amount must be > 0");
  if (amount > config.maxMintAmount) {
    throw new RedeemError("Amount exceeds MAX_MINT_AMOUNT");
  }
  return { recipient, amount, key: vm.hash.toLowerCase() };
}

export type EntryStatus = "intent" | "submitted" | "complete";

export interface ReplayEntry {
  status: EntryStatus;
  recipient: string;
  amount: string;
  txHash?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Crash-safe replay store. Every state transition is written atomically
 * (temp file + fsync + rename) before the step it authorizes.
 */
export class ReplayStore {
  private file: string;
  private entries: Record<string, ReplayEntry>;

  constructor(file: string) {
    this.file = file;
    this.entries = this.load();
  }

  private load(): Record<string, ReplayEntry> {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  private persist(): void {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeFileSync(fd, JSON.stringify(this.entries, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
  }

  get(key: string): ReplayEntry | undefined {
    return this.entries[key];
  }

  recordIntent(key: string, recipient: string, amount: bigint): void {
    if (this.entries[key]) {
      throw new RedeemError("VAA already processed or in progress", 409);
    }
    const now = new Date().toISOString();
    this.entries[key] = {
      status: "intent",
      recipient,
      amount: amount.toString(),
      createdAt: now,
      updatedAt: now,
    };
    this.persist();
  }

  recordSubmitted(key: string, txHash: string): void {
    const entry = this.entries[key];
    if (!entry) throw new Error(`No intent recorded for ${key}`);
    entry.status = "submitted";
    entry.txHash = txHash;
    entry.updatedAt = new Date().toISOString();
    this.persist();
  }

  recordComplete(key: string): void {
    const entry = this.entries[key];
    if (!entry) throw new Error(`No intent recorded for ${key}`);
    entry.status = "complete";
    entry.updatedAt = new Date().toISOString();
    this.persist();
  }

  /** Remove an entry whose mint transaction definitively failed on-chain. */
  clearFailed(key: string): void {
    delete this.entries[key];
    this.persist();
  }

  list(): Array<[string, ReplayEntry]> {
    return Object.entries(this.entries);
  }
}

export interface RedeemDeps {
  verifyVm: (vaaBytes: Buffer) => Promise<VerifiedVm>;
  mint: (recipient: string, amount: bigint) => Promise<{ txHash: string; wait: () => Promise<{ status: number | null }> }>;
  getReceipt: (txHash: string) => Promise<{ status: number | null } | null>;
  store: ReplayStore;
  config: RedeemConfig;
}

export function createRedeemService(deps: RedeemDeps) {
  // Serialize all redeems: replay checks and mints must not interleave.
  let queue: Promise<unknown> = Promise.resolve();
  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /** Reconcile a pre-existing entry; returns true if it is safely complete. */
  async function reconcileExisting(key: string): Promise<boolean> {
    const entry = deps.store.get(key);
    if (!entry) return false;
    if (entry.status === "complete") {
      throw new RedeemError("VAA already processed", 409);
    }
    if (entry.status === "submitted" && entry.txHash) {
      const receipt = await deps.getReceipt(entry.txHash);
      if (receipt && receipt.status === 1) {
        deps.store.recordComplete(key);
        throw new RedeemError("VAA already processed", 409);
      }
      if (receipt && receipt.status === 0) {
        // Mint definitively failed on-chain; safe to retry from scratch.
        deps.store.clearFailed(key);
        return false;
      }
      throw new RedeemError(
        "Previous mint for this VAA is unconfirmed; manual reconciliation required",
        409
      );
    }
    // Intent without a recorded tx hash: a crash may or may not have
    // broadcast the mint. Fail closed rather than risk a double mint.
    throw new RedeemError(
      "Previous attempt for this VAA did not record a transaction; manual reconciliation required",
      409
    );
  }

  async function redeemOnce(vaaBytes: Buffer) {
    const vm = await deps.verifyVm(vaaBytes); // throws on any invalid VM
    const { recipient, amount, key } = validateVerifiedVm(vm, deps.config);

    await reconcileExisting(key);
    deps.store.recordIntent(key, recipient, amount);

    const { txHash, wait } = await deps.mint(recipient, amount);
    deps.store.recordSubmitted(key, txHash);

    const receipt = await wait();
    if (receipt.status !== 1) {
      deps.store.clearFailed(key);
      throw new RedeemError("Mint transaction failed on-chain", 502);
    }
    deps.store.recordComplete(key);
    return { recipient, amount: amount.toString(), txHash };
  }

  return {
    redeem: (vaaBytes: Buffer) => serialized(() => redeemOnce(vaaBytes)),
    /** Reconcile submitted entries left by a previous process. */
    reconcileOnStartup: async () => {
      for (const [key, entry] of deps.store.list()) {
        if (entry.status === "submitted" && entry.txHash) {
          const receipt = await deps.getReceipt(entry.txHash);
          if (receipt && receipt.status === 1) deps.store.recordComplete(key);
          else if (receipt && receipt.status === 0) deps.store.clearFailed(key);
          // Pending/unknown receipts stay "submitted" and fail closed on use.
        }
      }
    },
  };
}

// --- On-chain verification via the Wormhole core bridge contract ---

const CORE_BRIDGE_ABI = [
  {
    type: "function",
    name: "parseAndVerifyVM",
    stateMutability: "view",
    inputs: [{ name: "encodedVM", type: "bytes" }],
    outputs: [
      {
        name: "vm",
        type: "tuple",
        components: [
          { name: "version", type: "uint8" },
          { name: "timestamp", type: "uint32" },
          { name: "nonce", type: "uint32" },
          { name: "emitterChainId", type: "uint16" },
          { name: "emitterAddress", type: "bytes32" },
          { name: "sequence", type: "uint64" },
          { name: "consistencyLevel", type: "uint8" },
          { name: "payload", type: "bytes" },
          { name: "guardianSetIndex", type: "uint32" },
          {
            name: "signatures",
            type: "tuple[]",
            components: [
              { name: "guardianIndex", type: "uint8" },
              { name: "r", type: "bytes32" },
              { name: "s", type: "bytes32" },
              { name: "v", type: "uint8" },
            ],
          },
          { name: "hash", type: "bytes32" },
        ],
      },
      { name: "valid", type: "bool" },
      { name: "reason", type: "string" },
    ],
  },
] as const;

const TOKEN_ABI = ["function mint(address to, uint256 amount) external"];

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} env required`);
  return value;
}

async function main() {
  dotenv.config();

  const port = process.env.REDEEM_PORT ? parseInt(process.env.REDEEM_PORT, 10) : 8080;
  const provider = new ethers.JsonRpcProvider(requiredEnv("POLYGON_RPC"));
  const wallet = new ethers.Wallet(requiredEnv("PRIVATE_KEY"), provider);
  const tokenAddress = requiredEnv("MIGRATED_TOKEN_ADDRESS");
  const coreBridgeAddress = requiredEnv("WORMHOLE_CORE_BRIDGE_ADDRESS");
  if (!ethers.isAddress(tokenAddress)) throw new Error("MIGRATED_TOKEN_ADDRESS invalid");
  if (!ethers.isAddress(coreBridgeAddress)) {
    throw new Error("WORMHOLE_CORE_BRIDGE_ADDRESS invalid");
  }

  const allowedEmitters = new Set(
    requiredEnv("ALLOWED_EMITTERS")
      .split(",")
      .map((e) => normalizeEmitter(e.trim()))
      .filter(Boolean)
  );
  if (allowedEmitters.size === 0) throw new Error("ALLOWED_EMITTERS must not be empty");

  const maxMintAmount = BigInt(requiredEnv("MAX_MINT_AMOUNT"));
  if (maxMintAmount <= 0n) throw new Error("MAX_MINT_AMOUNT must be > 0");

  const coreBridge = new ethers.Contract(coreBridgeAddress, CORE_BRIDGE_ABI, provider);
  const token = new ethers.Contract(tokenAddress, TOKEN_ABI, wallet);
  const store = new ReplayStore(process.env.REDEEM_STATE_FILE || "./redeem-state.json");

  const service = createRedeemService({
    verifyVm: async (vaaBytes) => {
      const [vm, valid, reason] = await coreBridge.parseAndVerifyVM(vaaBytes);
      if (!valid) {
        throw new RedeemError(`VAA verification failed: ${reason || "invalid VM"}`);
      }
      return {
        emitterChainId: Number(vm.emitterChainId),
        emitterAddress: vm.emitterAddress as string,
        payload: ethers.getBytes(vm.payload),
        hash: vm.hash as string,
      };
    },
    mint: async (recipient, amount) => {
      const tx = await token.mint(recipient, amount);
      return {
        txHash: tx.hash as string,
        wait: async () => {
          const receipt = await tx.wait();
          return { status: receipt ? receipt.status : null };
        },
      };
    },
    getReceipt: async (txHash) => {
      const receipt = await provider.getTransactionReceipt(txHash);
      return receipt ? { status: receipt.status } : null;
    },
    store,
    config: { allowedEmitters, maxMintAmount },
  });

  await service.reconcileOnStartup();

  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/redeem", async (req, res) => {
    try {
      const { vaa } = req.body as { vaa?: string };
      if (!vaa) return res.status(400).json({ error: "vaa required" });
      const result = await service.redeem(parseVaaInput(vaa));
      res.json({ ok: true, result });
    } catch (e) {
      if (e instanceof RedeemError) {
        return res.status(e.status).json({ ok: false, error: e.message });
      }
      console.error(e);
      res.status(500).json({ ok: false, error: "Internal error" });
    }
  });

  app.listen(port, () => {
    console.log("Redeem server listening on", port);
  });
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
