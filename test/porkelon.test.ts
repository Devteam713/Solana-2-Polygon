import { expect } from "chai";
import { ethers } from "hardhat";

describe("Porkelon bridge signature verification", function () {
  async function deploy() {
    const [owner1, owner2, owner3, minter, user, outsider] =
      await ethers.getSigners();

    const safeFactory = await ethers.getContractFactory("MockSafe");
    const safe = await safeFactory.deploy(
      [owner1.address, owner2.address, owner3.address],
      2
    );
    await safe.waitForDeployment();
    const safeAddress = await safe.getAddress();

    const factory = await ethers.getContractFactory("Porkelon");
    const token = await factory.deploy(safeAddress, "ipfs://test");
    await token.waitForDeployment();
    const tokenAddress = await token.getAddress();

    // Grant MINTER_ROLE to an EOA minter, executed as the Safe (admin).
    const minterRole = await token.MINTER_ROLE();
    const grantData = token.interface.encodeFunctionData("grantRole", [
      minterRole,
      minter.address,
    ]);
    await safe.exec(tokenAddress, grantData);

    return { token, tokenAddress, safe, owner1, owner2, owner3, minter, user, outsider };
  }

  async function signPayload(
    tokenAddress: string,
    payloadHash: string,
    signers: Array<{ address: string; signMessage: (m: Uint8Array) => Promise<string> }>
  ): Promise<string[]> {
    const { chainId } = await ethers.provider.getNetwork();
    const inner = ethers.solidityPackedKeccak256(
      ["address", "uint256", "bytes32"],
      [tokenAddress, chainId, payloadHash]
    );
    const sorted = [...signers].sort((a, b) =>
      a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1
    );
    const sigs: string[] = [];
    for (const s of sorted) {
      sigs.push(await s.signMessage(ethers.getBytes(inner)));
    }
    return sigs;
  }

  function mintPayload(to: string, amount: bigint, nonce: string): string {
    return ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "uint256", "bytes32"],
        [to, amount, nonce]
      )
    );
  }

  it("mints with threshold Safe-owner signatures bound to the payload", async function () {
    const { token, tokenAddress, owner1, owner2, minter, user } = await deploy();
    const nonce = ethers.hexlify(ethers.randomBytes(32));
    const payloadHash = mintPayload(user.address, 500n, nonce);
    const sigs = await signPayload(tokenAddress, payloadHash, [owner1, owner2]);

    await token.connect(minter).mint(user.address, 500n, payloadHash, sigs, nonce);
    expect(await token.balanceOf(user.address)).to.equal(500n);
  });

  it("rejects junk signatures (old stub accepted any two)", async function () {
    const { token, minter, user } = await deploy();
    const nonce = ethers.hexlify(ethers.randomBytes(32));
    const payloadHash = mintPayload(user.address, 500n, nonce);
    const junk = ["0x" + "11".repeat(65), "0x" + "22".repeat(65)];
    await expect(
      token.connect(minter).mint(user.address, 500n, payloadHash, junk, nonce)
    ).to.be.revertedWith("Invalid signatures");
  });

  it("rejects signatures from non-owners and below-threshold sets", async function () {
    const { token, tokenAddress, owner1, minter, user, outsider } = await deploy();
    const nonce = ethers.hexlify(ethers.randomBytes(32));
    const payloadHash = mintPayload(user.address, 500n, nonce);

    const oneOwner = await signPayload(tokenAddress, payloadHash, [owner1]);
    await expect(
      token.connect(minter).mint(user.address, 500n, payloadHash, oneOwner, nonce)
    ).to.be.revertedWith("Invalid signatures");

    const withOutsider = await signPayload(tokenAddress, payloadHash, [owner1, outsider]);
    await expect(
      token.connect(minter).mint(user.address, 500n, payloadHash, withOutsider, nonce)
    ).to.be.revertedWith("Invalid signatures");
  });

  it("rejects a payload hash that does not match the mint parameters", async function () {
    const { token, tokenAddress, owner1, owner2, minter, user } = await deploy();
    const nonce = ethers.hexlify(ethers.randomBytes(32));
    const wrongHash = mintPayload(user.address, 999n, nonce);
    const sigs = await signPayload(tokenAddress, wrongHash, [owner1, owner2]);
    await expect(
      token.connect(minter).mint(user.address, 500n, wrongHash, sigs, nonce)
    ).to.be.revertedWith("Payload hash mismatch");
  });

  it("rejects nonce reuse", async function () {
    const { token, tokenAddress, owner1, owner2, minter, user } = await deploy();
    const nonce = ethers.hexlify(ethers.randomBytes(32));
    const payloadHash = mintPayload(user.address, 500n, nonce);
    const sigs = await signPayload(tokenAddress, payloadHash, [owner1, owner2]);
    await token.connect(minter).mint(user.address, 500n, payloadHash, sigs, nonce);
    await expect(
      token.connect(minter).mint(user.address, 500n, payloadHash, sigs, nonce)
    ).to.be.revertedWith("Nonce already used");
  });

  it("slippageMin derives nonzero minimums and rejects >=100% tolerance", async function () {
    const { token } = await deploy();
    expect(await token.slippageMin(10_000n, 50n)).to.equal(9_950n); // 0.5%
    expect(await token.slippageMin(10_000n, 0n)).to.equal(10_000n);
    await expect(token.slippageMin(10_000n, 10_000n)).to.be.revertedWith(
      "Slippage tolerance too high"
    );
  });
});
