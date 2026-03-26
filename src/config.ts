import { config as dotenvConfig } from "dotenv";

// Load environment variables
dotenvConfig();

export const NUM_SHARDS = 3;

// Bitmask algorithm for MultiversX address sharding
const SHARD_N = Math.ceil(Math.log2(NUM_SHARDS));
const SHARD_MASK_HI = (1 << SHARD_N) - 1;
const SHARD_MASK_LO = (1 << (SHARD_N - 1)) - 1;

export function getShardOfAddress(pubkeyHex: string): number {
    const lastByte = parseInt(pubkeyHex.slice(-2), 16);
    let shard = lastByte & SHARD_MASK_HI;
    if (shard > NUM_SHARDS - 1) {
        shard = lastByte & SHARD_MASK_LO;
    }
    return shard;
}

export const CONFIG = {
    // Endpoints — Public fallback
    API_URL: process.env.KEPLER_API_URL || "https://api.battleofnodes.com",
    GATEWAY_URL: process.env.KEPLER_GATEWAY_URL || "https://gateway.battleofnodes.com",
    KEPLER_API_KEY: process.env.KEPLER_API_KEY || "",
    CHAIN_ID: "B", // Battle of Nodes Shadowfork
    
    // Wallets & Keys
    MASTER_SEED: process.env.MASTER_SEED || "",
    WALLETS_DIR: "./wallets",
    TOTAL_WALLETS: 99, // 33 per shard
    
    // Contracts & Tokens
    DEX_PAIR: "erd1qqqqqqqqqqqqqpgqeel2kumf0r8ffyhth7pqdujjat9nx0862jpsg2pqaq",
    WEGLD_WRAP_CONTRACT: "erd1qqqqqqqqqqqqqpgqmuk0q2saj0mgutxm4teywre6dl8wqf58xamqdrukln",
    WEGLD_ID: "WEGLD-bd4d79",
    USDC_ID: "USDC-c76f1f",

    // Gas & Budgets
    // Budget is 500 EGLD total for 99 wallets max.
    // 500 / 99 = ~5.05 EGLD per wallet.
    EGLD_PER_WALLET: BigInt("5000000000000000000"), // 5 EGLD each
};
