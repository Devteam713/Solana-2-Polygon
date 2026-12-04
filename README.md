# Solana-2-Polygon

Prototype tooling for migrating an SPL token from Solana to an ERC-20 token on
Polygon. **Status: prototype / testnet only. This code has not had an external
security audit and must not be used on mainnet until it does.**

There is no end-to-end CLI and no automated migration flow. The repository
contains three separate components that an operator runs manually:

## Components

### 1. Holder snapshot — `src/snapshotSolana.ts`

Exports a CSV/JSON list of SPL token holders for a given mint from a Solana
RPC endpoint. Read-only; it never signs or sends transactions.

```bash
SOLANA_RPC_URL=... SOLANA_MINT=... npm run snapshot
```

### 2. Migrated token deploy — `contracts/ERC20Migrated.sol`, `scripts/deploy.ts`

`ERC20Migrated` is an ERC-20 with EIP-2612 permit, AccessControl roles,
pausing, burning, configurable decimals (to match the SPL source token), and
an immutable supply cap. Only `BRIDGE_ROLE` can mint, and only up to the cap.

`scripts/deploy.ts` deploys it with Hardhat. The optional initial mint runs
only when the deployer is also the bridge operator (only `BRIDGE_ROLE` can
mint); otherwise the script stops before deploying with a clear error.

### 3. Redeem server — `src/redeemServer.ts`

An Express server exposing `POST /redeem { vaa }`. For each request it:

1. Verifies the Wormhole VAA **on-chain** through the Wormhole core bridge
   contract's `parseAndVerifyVM`. Unverified bytes are never minted from.
2. Requires `emitterChainId` = Solana (1) and an emitter address from the
   `ALLOWED_EMITTERS` allowlist.
3. Parses recipient + amount from the verified payload only (exactly
   52 bytes: 20-byte recipient, 32-byte big-endian amount), rejecting zero
   recipients, zero amounts, and amounts above `MAX_MINT_AMOUNT`.
4. Mints with a dedicated operator key holding `BRIDGE_ROLE`.

Replay protection is crash-safe: an intent record is persisted atomically
before minting, the transaction hash right after broadcast, and completion
after confirmation. Any ambiguous state fails closed for manual
reconciliation instead of risking a double mint.

### `contracts/Porkelon.sol`

A separate PORK token contract (staking, QuickSwap V3 liquidity, bridge
mint/airdrop). Bridge mints require ECDSA signatures from Gnosis Safe owners
meeting the Safe threshold, bound to the exact mint parameters and nonce.
Liquidity adds take a slippage tolerance in basis points and enforce nonzero
minimum amounts.

## Security model as implemented

- Mint authority is role-gated on-chain (`BRIDGE_ROLE` / `MINTER_ROLE`) and
  bounded by the ERC20Migrated supply cap and the redeem server's
  `MAX_MINT_AMOUNT`.
- VAA authenticity comes from the Wormhole core bridge contract's guardian
  verification, not from trusting the request body.
- Emitter allowlisting and payload binding prevent cross-program and
  cross-operation replay.
- No component asks for or handles a Solana private key. Keys are read from
  environment variables only; never commit `.env`.

## Setup

```bash
npm install
cp .env.example .env   # fill in; never commit .env
npm run compile
npm test
npm run build          # TypeScript check/build
```

## Environment variables

See `.env.example`. Highlights:

| Variable | Used by | Notes |
| --- | --- | --- |
| `SOLANA_RPC_URL`, `SOLANA_MINT` | snapshot | Read-only RPC access |
| `PRIVATE_KEY` | deploy, redeem server | Operator key; use a dedicated wallet |
| `BRIDGE_OPERATOR` | deploy | Holds `BRIDGE_ROLE` (only minter) |
| `SUPPLY_CAP`, `TOKEN_DECIMALS` | deploy | Whole-token cap; decimals must match the SPL source |
| `MIGRATED_TOKEN_ADDRESS` | redeem server | Deployed ERC20Migrated address |
| `WORMHOLE_CORE_BRIDGE_ADDRESS` | redeem server | Wormhole core bridge on the target network |
| `ALLOWED_EMITTERS` | redeem server | Comma-separated bytes32 emitter allowlist |
| `MAX_MINT_AMOUNT` | redeem server | Per-redemption cap in base units |

## Limitations

- Prototype: no external audit, no mainnet readiness claim.
- The redeem server is a single process with file-backed replay state; it is
  not horizontally scalable and its operator key is a hot wallet.
- Payload format (52 bytes) is defined by this repo; the Solana-side emitter
  program must produce exactly that format.
- Always test on testnets with small amounts first.

## License

MIT. See `LICENSE`. This software is provided as-is.
