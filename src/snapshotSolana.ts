#!/usr/bin/env ts-node
/**
 * File: src/snapshotSolana.ts
 * Purpose: Export CSV of SPL token holders given a mint.
 * Usage: `SOLANA_RPC_URL=... SOLANA_MINT=... ts-node src/snapshotSolana.ts`
 */
import { Connection, PublicKey } from "@solana/web3.js";

const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
import * as fs from "fs";
import * as path from "path";
import { createObjectCsvWriter } from "csv-writer";
import dotenv from "dotenv";

dotenv.config();

const RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const MINT = process.env.SOLANA_MINT;
if (!MINT) throw new Error("SOLANA_MINT required in env");

async function snapshot() {
  const conn = new Connection(RPC, "confirmed");
  const mintPubkey = new PublicKey(MINT as string);

  console.log("Fetching token accounts for mint:", MINT);
  // SPL token accounts are 165 bytes with the mint at offset 0.
  const accounts = await conn.getProgramAccounts(TOKEN_PROGRAM_ID, {
    commitment: "confirmed",
    filters: [
      { dataSize: 165 },
      { memcmp: { offset: 0, bytes: mintPubkey.toBase58() } },
    ],
  });
  console.log("Found accounts:", accounts.length);

  const rows: Array<{ owner: string; amount_ui: string; amount_raw: string; account: string }> = [];

  for (const acc of accounts) {
    const pub = acc.pubkey.toBase58();
    try {
      const parsedAcc = await conn.getParsedAccountInfo(acc.pubkey, "confirmed");
      const info: any = (parsedAcc.value?.data as any)?.parsed?.info;
      if (!info) {
        console.warn("No parsed info for", pub);
        continue;
      }
      const owner = info.owner;
      const raw = info.tokenAmount?.amount ?? "0";
      const ui = info.tokenAmount?.uiAmountString ?? "0";
      if (parseFloat(ui) === 0) continue;
      rows.push({ owner, amount_ui: ui, amount_raw: raw, account: pub });
    } catch (e) {
      console.error("Error parsing account", pub, String(e));
    }
  }

  const outDir = path.resolve(process.cwd(), "snapshots");
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);
  const csvPath = path.join(outDir, `${MINT}_holders.csv`);
  const jsonPath = path.join(outDir, `${MINT}_holders.json`);

  const csvWriter = createObjectCsvWriter({
    path: csvPath,
    header: [
      { id: "owner", title: "owner" },
      { id: "amount_ui", title: "amount_ui" },
      { id: "amount_raw", title: "amount_raw" },
      { id: "account", title: "token_account" }
    ]
  });

  await csvWriter.writeRecords(rows);
  fs.writeFileSync(jsonPath, JSON.stringify(rows, null, 2));
  console.log("Wrote CSV:", csvPath);
  console.log("Wrote JSON:", jsonPath);
}

snapshot().catch(err => {
  console.error(err);
  process.exit(1);
});
