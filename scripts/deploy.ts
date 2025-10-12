import { ethers } from "hardhat";
import * as dotenv from "dotenv";
dotenv.config();

/**
 * Deployment for ERC20Migrated (AccessControl + Permit version)
 * Env vars:
 * - MIGRATED_NAME
 * - MIGRATED_SYMBOL
 * - ADMIN_ADDRESS
 * - BRIDGE_OPERATOR
 * - INITIAL_MINT_AMOUNT (optional)
 * - MIGRATION_VAULT (optional)
 */

async function main() {
  const [deployer] = await ethers.getSigners();

  const name = process.env.MIGRATED_NAME || "MigratedToken";
  const symbol = process.env.MIGRATED_SYMBOL || "MIG";
  const admin = process.env.ADMIN_ADDRESS || deployer.address;
  const bridgeOperator = process.env.BRIDGE_OPERATOR;

  if (!bridgeOperator) {
    throw new Error("❌ BRIDGE_OPERATOR missing in .env");
  }

  console.log("🚀 Deploying ERC20Migrated...");
  console.log("Deployer:", deployer.address);
  console.log("Admin:", admin);
  console.log("Bridge Operator:", bridgeOperator);

  const ERC20Migrated = await ethers.getContractFactory("ERC20Migrated");
  const token = await ERC20Migrated.deploy(name, symbol, admin, bridgeOperator);
  await token.waitForDeployment();

  const tokenAddress = await token.getAddress();
  console.log("✅ ERC20Migrated deployed to:", tokenAddress);

  // Optional initial mint
  const vault = process.env.MIGRATION_VAULT;
  const mintAmount = process.env.INITIAL_MINT_AMOUNT;
  if (vault && mintAmount && mintAmount !== "0") {
    console.log(`Minting ${mintAmount} tokens to vault ${vault}...`);
    const tx = await token.connect(deployer).mint(
      vault,
      ethers.parseUnits(mintAmount, 18)
    );
    await tx.wait();
    console.log(`✅ Minted ${mintAmount} ${symbol} to vault ${vault}`);
  } else {
    console.log("ℹ️ No initial mint configured.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
