import { expect } from "chai";
import { assertInitialMintAllowed } from "../src/deployGuards";

describe("assertInitialMintAllowed", function () {
  const deployer = "0x1111111111111111111111111111111111111111";
  const bridge = "0x2222222222222222222222222222222222222222";

  it("allows no initial mint regardless of accounts", function () {
    expect(() => assertInitialMintAllowed(deployer, bridge, false)).to.not.throw();
  });

  it("allows an initial mint when deployer is the bridge operator", function () {
    expect(() => assertInitialMintAllowed(bridge, bridge, true)).to.not.throw();
    // Case-insensitive address comparison.
    expect(() =>
      assertInitialMintAllowed(bridge.toUpperCase().replace("0X", "0x"), bridge, true)
    ).to.not.throw();
  });

  it("rejects an initial mint when deployer lacks BRIDGE_ROLE", function () {
    expect(() => assertInitialMintAllowed(deployer, bridge, true)).to.throw(
      /not BRIDGE_OPERATOR/
    );
  });
});
