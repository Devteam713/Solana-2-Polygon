/**
 * Guards shared by the deploy script and its tests.
 */

/**
 * The optional initial mint is executed by the deployer signer. ERC20Migrated
 * only allows BRIDGE_ROLE to mint, so an initial mint is only possible when
 * the deployer is also the bridge operator. Fail before deploying instead of
 * reverting mid-script after the token already exists.
 */
export function assertInitialMintAllowed(
  deployerAddress: string,
  bridgeOperator: string,
  initialMintConfigured: boolean
): void {
  if (!initialMintConfigured) return;
  if (deployerAddress.toLowerCase() !== bridgeOperator.toLowerCase()) {
    throw new Error(
      "INITIAL_MINT_AMOUNT is set but the deployer is not BRIDGE_OPERATOR. " +
        "Only BRIDGE_ROLE can mint, so the initial mint would revert. " +
        "Either deploy from the bridge operator account, or unset " +
        "INITIAL_MINT_AMOUNT/MIGRATION_VAULT and mint later from the bridge operator."
    );
  }
}
