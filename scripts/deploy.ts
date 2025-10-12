import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  const bridge = "0xYourBridgeOperator"; // e.g. your redemption server wallet
  const ERC20Migrated = await ethers.getContractFactory("ERC20Migrated");
  const token = await ERC20Migrated.deploy("YourToken", "YTK", bridge);
  await token.waitForDeployment();
  console.log("Deployed:", await token.getAddress());
}

main().catch(console.error);
import { ethers } from "hardhat";
import * as dotenv from "dotenv";
dotenv.config();

async function main() {
  const name = process.env.MIGRATED_NAME || "MigratedToken";
  const symbol = process.env.MIGRATED_SYMBOL || "MIG";
  const migrationVault = process.env.MIGRATION_VAULT;
  const ERC = await ethers.getContractFactory("ERC20Migrated");
  const token = await ERC.deploy(name, symbol);
  await token.deployed();
  console.log("ERC20Migrated deployed to:", token.address);

  if (migrationVault) {
    const totalMint = process.env.INITIAL_MINT_AMOUNT || "0";
    if (totalMint !== "0") {
      const amt = ethers.parseUnits(totalMint, 18);
      const tx = await token.mint(migrationVault, amt);
      await tx.wait();
      console.log("Minted", totalMint, "to vault", migrationVault);
    } else {
      console.log("No initial mint performed; keep token mintable.");
    }
  } else {
    console.log("No MIGRATION_VAULT set; token is deployed but no initial mint.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
// scripts/deploy.ts
import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  const admin = deployer.address;
  const bridgeOperator = "0xYourBridgeOperator"; // your redemption service wallet

  const ERC20Migrated = await ethers.getContractFactory("ERC20Migrated");
  const token = await ERC20Migrated.deploy(
    "YourMigratedToken",
    "YMT",
    admin,
    bridgeOperator
  );
  await token.waitForDeployment();
  console.log("✅ ERC20Migrated deployed to:", await token.getAddress());
}

main().catch(console.error);
