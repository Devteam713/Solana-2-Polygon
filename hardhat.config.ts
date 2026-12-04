import { HardhatUserConfig } from "hardhat/types";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
dotenv.config();

const ALCHEMY = process.env.HARDHAT_POLYGON_API_KEY || "";
const PK = process.env.PRIVATE_KEY || "";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 }
    }
  },
  networks: {
    polygon: {
      url: ALCHEMY || "https://polygon-rpc.com",
      accounts: PK ? [PK] : []
    },
    matic: {
      url: ALCHEMY || "https://matic-mumbai.chainstacklabs.com",
      accounts: PK ? [PK] : []
    }
  }
};
export default config;
