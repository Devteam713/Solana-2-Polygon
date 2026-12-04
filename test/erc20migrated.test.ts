import { expect } from "chai";
import { ethers } from "hardhat";

describe("ERC20Migrated", function () {
  async function deploy(cap = 1_000_000n, decimals = 6) {
    const [admin, bridge, user, other] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("ERC20Migrated");
    const token = await factory.deploy(
      "MigratedToken",
      "MIG",
      admin.address,
      bridge.address,
      cap,
      decimals
    );
    await token.waitForDeployment();
    return { token, admin, bridge, user, other };
  }

  it("reports configured decimals and supply cap", async function () {
    const { token } = await deploy();
    expect(await token.decimals()).to.equal(6);
    expect(await token.supplyCap()).to.equal(1_000_000n);
  });

  it("rejects a zero supply cap", async function () {
    const [admin, bridge] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("ERC20Migrated");
    await expect(
      factory.deploy("MigratedToken", "MIG", admin.address, bridge.address, 0n, 6)
    ).to.be.revertedWith("Supply cap must be > 0");
  });

  it("lets BRIDGE_ROLE mint and enforces the cap", async function () {
    const { token, bridge, user } = await deploy(1_000n);
    await token.connect(bridge).mint(user.address, 1_000n);
    expect(await token.balanceOf(user.address)).to.equal(1_000n);
    await expect(token.connect(bridge).mint(user.address, 1n)).to.be.revertedWith(
      "Supply cap exceeded"
    );
  });

  it("rejects minting from non-bridge accounts", async function () {
    const { token, other, user } = await deploy();
    await expect(token.connect(other).mint(user.address, 1n)).to.be.reverted;
  });

  it("pause blocks transfers and minting; unpause restores them", async function () {
    const { token, admin, bridge, user, other } = await deploy();
    await token.connect(bridge).mint(user.address, 100n);

    await token.connect(admin).pause();
    await expect(token.connect(user).transfer(other.address, 1n)).to.be.revertedWith(
      "Token paused"
    );
    await expect(token.connect(bridge).mint(user.address, 1n)).to.be.reverted;

    await token.connect(admin).unpause();
    await token.connect(user).transfer(other.address, 1n);
    expect(await token.balanceOf(other.address)).to.equal(1n);
  });

  it("only ADMIN_ROLE can pause", async function () {
    const { token, other } = await deploy();
    await expect(token.connect(other).pause()).to.be.reverted;
  });

  it("burning reduces supply and frees cap headroom", async function () {
    const { token, bridge, user } = await deploy(100n);
    await token.connect(bridge).mint(user.address, 100n);
    await token.connect(user).burn(40n);
    await token.connect(bridge).mint(user.address, 40n);
    expect(await token.totalSupply()).to.equal(100n);
  });
});
