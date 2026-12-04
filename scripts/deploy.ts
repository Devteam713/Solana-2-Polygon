import { ethers } from "hardhat";
import * as dotenv from "dotenv";
import { assertInitialMintAllowed } from "../src/deployGuards";

dotenv.config();

/**
 * Deployment for ERC20Migrated (AccessControl + Permit, capped supply).
 *
 * Env vars:
 * - MIGRATED_NAME        (default "MigratedToken")
 * - MIGRATED_SYMBOL      (default "MIG")
 * - ADMIN_ADDRESS        (default: deployer)
 * - BRIDGE_OPERATOR      (required; holds BRIDGE_ROLE, the only minter)
 * - SUPPLY_CAP           (required; maximum total supply in whole tokens)
 * - TOKEN_DECIMALS       (default 6; must match the SPL source token)
 * - INITIAL_MINT_AMOUNT  (optional; whole tokens minted to MIGRATION_VAULT.
 *                         Only works when the deployer is BRIDGE_OPERATOR.)
 * - MIGRATION_VAULT      (optional; recipient of the initial mint)
 */

function requireAddress(label: string, value: string): string {
  if (!ethers.isAddress(value)) {
    throw new Error(`${label} is not a valid address: ${value}`);
  }
  return value;
}

async function main() {
  const [deployer] = await ethers.getSigners();

  const name = process.env.MIGRATED_NAME || "MigratedToken";
  const symbol = process.env.MIGRATED_SYMBOL || "MIG";
  const admin = requireAddress(
    "ADMIN_ADDRESS",
    process.env.ADMIN_ADDRESS || deployer.address
  );
  const bridgeOperatorRaw = process.env.BRIDGE_OPERATOR;
  if (!bridgeOperatorRaw) {
    throw new Error("BRIDGE_OPERATOR missing in .env");
  }
  const bridgeOperator = requireAddress("BRIDGE_OPERATOR", bridgeOperatorRaw);

  const decimals = Number(process.env.TOKEN_DECIMALS ?? "6");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error(`TOKEN_DECIMALS must be an integer 0-18, got: ${process.env.TOKEN_DECIMALS}`);
  }

  const supplyCapRaw = process.env.SUPPLY_CAP;
  if (!supplyCapRaw) {
    throw new Error("SUPPLY_CAP missing in .env (maximum total supply, in whole tokens)");
  }
  const supplyCap = ethers.parseUnits(supplyCapRaw, decimals);
  if (supplyCap <= 0n) {
    throw new Error("SUPPLY_CAP must be > 0");
  }

  const vault = process.env.MIGRATION_VAULT;
  const mintAmountRaw = process.env.INITIAL_MINT_AMOUNT;
  const initialMintConfigured = Boolean(vault && mintAmountRaw && mintAmountRaw !== "0");
  // Fail before deploying: only BRIDGE_ROLE can mint, so an initial mint from
  // a deployer that is not the bridge operator would revert after deployment.
  assertInitialMintAllowed(deployer.address, bridgeOperator, initialMintConfigured);

  let initialMint = 0n;
  if (initialMintConfigured) {
    requireAddress("MIGRATION_VAULT", vault as string);
    initialMint = ethers.parseUnits(mintAmountRaw as string, decimals);
    if (initialMint > supplyCap) {
      throw new Error("INITIAL_MINT_AMOUNT exceeds SUPPLY_CAP");
    }
  }

  console.log("Deploying ERC20Migrated...");
  console.log("Deployer:", deployer.address);
  console.log("Admin:", admin);
  console.log("Bridge Operator:", bridgeOperator);
  console.log("Decimals:", decimals);
  console.log("Supply cap (base units):", supplyCap.toString());

  const ERC20Migrated = await ethers.getContractFactory("ERC20Migrated");
  const token = await ERC20Migrated.deploy(
    name,
    symbol,
    admin,
    bridgeOperator,
    supplyCap,
    decimals
  );
  await token.waitForDeployment();

  const tokenAddress = await token.getAddress();
  console.log("ERC20Migrated deployed to:", tokenAddress);

  if (initialMintConfigured) {
    console.log(`Minting ${mintAmountRaw} tokens to vault ${vault}...`);
    const tx = await token.getFunction("mint")(vault as string, initialMint);
    await tx.wait();
    console.log(`Minted ${mintAmountRaw} ${symbol} to vault ${vault}`);
  } else {
    console.log("No initial mint configured.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
