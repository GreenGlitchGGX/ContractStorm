import * as fs from "fs";
import * as path from "path";
import { Mnemonic, UserSecretKey } from "@multiversx/sdk-wallet";
import { CONFIG, getShardOfAddress } from "../config";

async function createWallets() {
    if (!fs.existsSync(CONFIG.WALLETS_DIR)) {
        fs.mkdirSync(CONFIG.WALLETS_DIR, { recursive: true });
    }

    const TARGET_PER_SHARD = Math.floor(CONFIG.TOTAL_WALLETS / 3); // 33 logic

    const shardCounts = { 0: 0, 1: 0, 2: 0 };
    const generatedWallets: { mnemonic: string; bech32: string; shard: number }[] = [];

    console.log(`Generating ${CONFIG.TOTAL_WALLETS} wallets (${TARGET_PER_SHARD} per shard)...`);

    let attempts = 0;
    while (
        shardCounts[0] < TARGET_PER_SHARD ||
        shardCounts[1] < TARGET_PER_SHARD ||
        shardCounts[2] < TARGET_PER_SHARD
    ) {
        attempts++;
        // Generate a random mnemonic (24 words by default)
        const mnemonic = Mnemonic.generate();
        const secretKey = mnemonic.deriveKey(0);
        
        // Derive address directly from secret key
        const pubkey = secretKey.generatePublicKey();
        const addrObj = pubkey.toAddress();
        const address = addrObj.bech32();
        const pubkeyHex = addrObj.hex();

        const shard = getShardOfAddress(pubkeyHex);

        if (shardCounts[shard as keyof typeof shardCounts] < TARGET_PER_SHARD) {
            shardCounts[shard as keyof typeof shardCounts]++;
            generatedWallets.push({
                mnemonic: mnemonic.toString(),
                bech32: address,
                shard
            });
        }
    }

    console.log(`Successfully generated ${generatedWallets.length} wallets in ${attempts} attempts.`);
    console.log(`Shard distribution: ${JSON.stringify(shardCounts)}`);

    const outPath = path.join(CONFIG.WALLETS_DIR, "workers.json");
    fs.writeFileSync(outPath, JSON.stringify(generatedWallets, null, 2));

    console.log(`Saved wallets to ${outPath}`);
}

createWallets().catch(err => {
    console.error(err);
    process.exit(1);
});
