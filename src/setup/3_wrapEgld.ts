import * as fs from "fs";
import * as path from "path";
import { Transaction } from "@multiversx/sdk-core";
import { Mnemonic, UserSigner } from "@multiversx/sdk-wallet";
import { ApiNetworkProvider } from "@multiversx/sdk-network-providers";
import { CONFIG } from "../config";

const WORKERS_FILE = path.join(CONFIG.WALLETS_DIR, "workers.json");

interface WorkerWallet {
    mnemonic: string;
    bech32: string;
    shard: number;
}

async function wrapEgld() {
    if (!fs.existsSync(WORKERS_FILE)) {
        throw new Error("workers.json not found. Run createWallets first.");
    }

    const workers: WorkerWallet[] = JSON.parse(fs.readFileSync(WORKERS_FILE, "utf8"));
    if (workers.length === 0) {
        throw new Error("No workers found.");
    }

    // Amount to wrap: 4 EGLD. We leave ~1 EGLD for gas fees covering ~20k txs.
    const WRAP_AMOUNT = "4000000000000000000"; 
    console.log(`Wrapping 4 EGLD into WEGLD for ${workers.length} wallets`);

    const provider = new ApiNetworkProvider(CONFIG.API_URL, { clientName: "guildwars4-setup" });
    const txs: Transaction[] = [];

    const BATCH_SIZE = 25; // Fetch nonces in chunks
    for (let i = 0; i < workers.length; i += BATCH_SIZE) {
        const batch = workers.slice(i, i + BATCH_SIZE);
        const batchTxs = await Promise.all(batch.map(async (worker) => {
            const mnemonic = Mnemonic.fromString(worker.mnemonic.trim());
            const secretKey = mnemonic.deriveKey(0);
            const signer = new UserSigner(secretKey);
            
            // Re-fetch individual nonces to guarantee no overlaps from funding phase
            const account = await provider.getAccount(signer.getAddress());
            
            const tx = new Transaction({
                nonce: BigInt(account.nonce),
                sender: worker.bech32,
                receiver: CONFIG.WEGLD_WRAP_CONTRACT,
                value: WRAP_AMOUNT,
                gasLimit: 10000000n, // 10M gas limit for wrapEgld
                data: Buffer.from("wrapEgld"),
                chainID: CONFIG.CHAIN_ID,
            });

            const signature = await signer.sign(tx.serializeForSigning());
            tx.applySignature(signature);
            return tx;
        }));
        
        txs.push(...batchTxs);
        console.log(`Prepared ${txs.length}/${workers.length} wrapping transactions`);
    }

    console.log(`Broadcasting ${txs.length} wrap transactions...`);
    for (let i = 0; i < txs.length; i += BATCH_SIZE) {
        const batch = txs.slice(i, i + BATCH_SIZE);
        try {
            const hashes = await provider.sendTransactions(batch);
            console.log(`Sent wrap batch ${i} to ${i + batch.length}. First hash: ${hashes[0]}`);
            await new Promise(r => setTimeout(r, 1000));
        } catch (err: any) {
            console.error(`Error sending batch ${i}:`, err.message || err);
        }
    }

    console.log("Wrapping broadcast complete.");
}

wrapEgld().catch(err => {
    console.error("Fatal:", err);
    process.exit(1);
});
