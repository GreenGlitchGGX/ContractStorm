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

async function fundWallets() {
    if (!CONFIG.MASTER_SEED) {
        throw new Error("MASTER_SEED is not set in .env");
    }

    if (!fs.existsSync(WORKERS_FILE)) {
        throw new Error("workers.json not found. Run createWallets first.");
    }

    const workers: WorkerWallet[] = JSON.parse(fs.readFileSync(WORKERS_FILE, "utf8"));
    if (workers.length === 0) {
        throw new Error("No workers to fund.");
    }

    const mnemonic = Mnemonic.fromString(CONFIG.MASTER_SEED.trim());
    const secretKey = mnemonic.deriveKey(0);
    const signer = new UserSigner(secretKey);
    const masterAddressStr = secretKey.generatePublicKey().toAddress().bech32();

    console.log(`Master Wallet: ${masterAddressStr}`);
    const EGLD = Number(CONFIG.EGLD_PER_WALLET) / 1e18;
    console.log(`Funding ${workers.length} wallets with ${EGLD} EGLD each`);

    const provider = new ApiNetworkProvider(CONFIG.API_URL, { clientName: "guildwars4-setup" });
    const networkConfig = await provider.getNetworkConfig();
    const accountOnNetwork = await provider.getAccount(signer.getAddress());
    
    let nonce = accountOnNetwork.nonce;
    const BigNumber = require("bignumber.js");
    const balance = BigInt(new BigNumber(accountOnNetwork.balance.toString()).toFixed(0));
    const totalNeeded = CONFIG.EGLD_PER_WALLET * BigInt(workers.length);

    console.log(`Master Balance: ${Number(balance) / 1e18} EGLD`);
    if (balance < totalNeeded) {
        throw new Error(`Insufficient funds. Need ${Number(totalNeeded) / 1e18} EGLD, have ${Number(balance) / 1e18} EGLD`);
    }

    const txs: Transaction[] = [];

    for (const worker of workers) {
        const tx = new Transaction({
            nonce: BigInt(nonce++),
            sender: masterAddressStr,
            receiver: worker.bech32,
            value: CONFIG.EGLD_PER_WALLET.toString(),
            gasLimit: 50000n,
            chainID: CONFIG.CHAIN_ID,
        });

        const signature = await signer.sign(tx.serializeForSigning());
        tx.applySignature(signature);
        txs.push(tx);
    }

    console.log(`Broadcasting ${txs.length} funding transactions...`);
    const BATCH_SIZE = 50;
    
    for (let i = 0; i < txs.length; i += BATCH_SIZE) {
        const batch = txs.slice(i, i + BATCH_SIZE);
        try {
            const hashes = await provider.sendTransactions(batch);
            console.log(`Sent batch ${i} to ${i + batch.length}. First hash: ${hashes[0]}`);
            await new Promise(r => setTimeout(r, 1000));
        } catch (err: any) {
            console.error(`Error sending batch ${i}:`, err.message || err);
        }
    }

    console.log("Funding broadcast complete. Wait a few seconds for blockchain to process.");
}

fundWallets().catch(err => {
    console.error("Fatal:", err);
    process.exit(1);
});
