import * as fs from "fs";
import * as path from "path";
import { Address, Transaction } from "@multiversx/sdk-core";
import { Mnemonic, UserSigner } from "@multiversx/sdk-wallet";
import { ApiNetworkProvider } from "@multiversx/sdk-network-providers";
import { CONFIG } from "./config";
import axios from "axios";
import * as https from "https";

const httpsAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 100,
    rejectUnauthorized: !CONFIG.KEPLER_API_KEY, // Bypass SSL for Kepler BoN endpoint (525 fix)
});

// Build Kepler auth headers if key is available
const keplerHeaders: Record<string, string> = {};
if (CONFIG.KEPLER_API_KEY) {
    keplerHeaders["Api-Key"] = CONFIG.KEPLER_API_KEY;
}

const axiosClient = axios.create({ 
    httpsAgent,
    headers: keplerHeaders,
    timeout: 30000,
});

const WORKERS_FILE = path.join(CONFIG.WALLETS_DIR, "workers.json");
const FORWARDERS_FILE = path.join(CONFIG.WALLETS_DIR, "forwarders.json");

interface WorkerWallet {
    mnemonic: string;
    bech32: string;
    shard: number;
}

const WEGLD_HEX = Buffer.from(CONFIG.WEGLD_ID, "utf8").toString("hex");
// 0.001 WEGLD = 1,000,000,000,000,000 atoms (Allows 4000 txs per wallet with 4 WEGLD budget!)
const SWAP_AMOUNT_ATOMS = BigInt("1000000000000000");  

// Helper to pad hex string to even length
function padHex(hex: string) {
    return hex.length % 2 === 1 ? '0' + hex : hex;
}
const SWAP_AMOUNT_HEX = padHex(SWAP_AMOUNT_ATOMS.toString(16));

// We swap WEGLD -> USDC, min amount USDC = 1
const ENDPOINT_HEX = Buffer.from("swapTokensFixedInput", "utf8").toString("hex");
const USDC_HEX = Buffer.from(CONFIG.USDC_ID, "utf8").toString("hex");
const DEX_PAIR_HEX = Address.fromBech32(CONFIG.DEX_PAIR).hex();

const TRANSACTIONS_PER_WALLET = 10; // 10 * 0.001 = 0.01 WEGLD per wallet per round

function buildPayload(callType: string) {
    const callTypeHex = Buffer.from(callType, "utf8").toString("hex");
    return `ESDTTransfer@${WEGLD_HEX}@${SWAP_AMOUNT_HEX}@${callTypeHex}@${DEX_PAIR_HEX}@${ENDPOINT_HEX}@${USDC_HEX}@01`;
}

async function spray() {
    if (!fs.existsSync(WORKERS_FILE) || !fs.existsSync(FORWARDERS_FILE)) {
        throw new Error("Missing workers.json or forwarders.json");
    }

    const workers: WorkerWallet[] = JSON.parse(fs.readFileSync(WORKERS_FILE, "utf8"));
    const forwarders: Record<string, string> = JSON.parse(fs.readFileSync(FORWARDERS_FILE, "utf8"));

    const provider = new ApiNetworkProvider(CONFIG.API_URL, { 
        clientName: "gw4-spray",
        timeout: 30000
    });

    // Log which infrastructure we're using
    if (CONFIG.KEPLER_API_KEY) {
        console.log(`\n🚀 KEPLER PRIVATE NODE ACTIVE`);
        console.log(`   API: ${CONFIG.API_URL}`);
        console.log(`   Gateway: ${CONFIG.GATEWAY_URL}`);
        console.log(`   Key: ${CONFIG.KEPLER_API_KEY.slice(0, 8)}...\n`);
    } else {
        console.log(`\n⚠️  Using PUBLIC gateway (no Kepler key set). Set KEPLER_API_KEY in .env for private infra.\n`);
    }

    const txs: Transaction[] = [];

    console.log(`Starting Spray Setup. Generating ${TRANSACTIONS_PER_WALLET} txs per wallet.`);

    const RESULTS_DIR = "./results";
    if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR);

    const logState = {
        timestamp: new Date().toISOString(),
        totalSent: 0,
        totalOk: 0,
        totalFailed: 0,
        tps: {
            current: 0,       // TPS for the latest round
            peak: 0,          // Highest TPS across all rounds
            average: 0,       // Running average TPS
        },
        stats: {
            blindSync: { sent: 0, ok: 0 },
            blindAsyncV1: { sent: 0, ok: 0 },
            blindAsyncV2: { sent: 0, ok: 0 },
            blindTransfExec: { sent: 0, ok: 0 }
        }
    };
    const tpsHistory: number[] = [];
    const updateLog = () => fs.writeFileSync(path.join(RESULTS_DIR, "spray_log.json"), JSON.stringify(logState, null, 2));

    let round = 1;
    const localNonces = new Map<string, bigint>();

    while(true) {
        console.log(`\n=== STARTING SPRAY ROUND ${round} ===`);
        const txs: Transaction[] = [];
        let sh0_v1 = 0, sh0_v2 = 0, sh0_te = 0;
        let sh2_v1 = 0, sh2_v2 = 0, sh2_te = 0;

        const BATCH_SIZE = 15;
        for (let i = 0; i < workers.length; i += BATCH_SIZE) {
            const batch = workers.slice(i, i + BATCH_SIZE);
            
            await Promise.all(batch.map(async (worker) => {
                const mnemonic = Mnemonic.fromString(worker.mnemonic.trim());
                const secretKey = mnemonic.deriveKey(0);
                const signer = new UserSigner(secretKey);
                
                let crossShardTypes = ["blindAsyncV1", "blindAsyncV2", "blindTransfExec"];
                let crossShardIdx = 0;

                let currentNonce = localNonces.get(worker.bech32);
                if (currentNonce === undefined) {
                    try {
                        const res = await axiosClient.get(`${CONFIG.API_URL}/accounts/${worker.bech32}`);
                        currentNonce = BigInt(res.data.nonce || 0);
                    } catch (err: any) {
                        console.error(`Failed to fetch nonce for ${worker.bech32}, skipping: ${err.response?.data?.message || err.message}`);
                        return;
                    }
                }

                for (let t = 0; t < TRANSACTIONS_PER_WALLET; t++) {
                    const fShard = t % 3; // 0, 1, 2 across the 3 contracts
                    const forwarderAddress = forwarders[fShard.toString()];
                    
                    let callType = "";
                    if (fShard === worker.shard) {
                        callType = "blindSync"; // Same shard MUST be blindSync
                    } else {
                        callType = crossShardTypes[crossShardIdx % 3]; // Cross shard MUST be async or transfExec
                        crossShardIdx++;
                    }

                    const payloadBytes = Buffer.from(buildPayload(callType), "utf8");

                    const tx = new Transaction({
                        nonce: currentNonce!++,
                        sender: worker.bech32,
                        receiver: forwarderAddress,
                        value: "0",
                        gasLimit: 80000000n,
                        data: payloadBytes,
                        chainID: CONFIG.CHAIN_ID,
                    });
                    
                    (tx as any).__custom_type = callType;

                    const signature = await signer.sign(tx.serializeForSigning());
                    tx.applySignature(signature);
                    
                    txs.push(tx);
                }
                
                localNonces.set(worker.bech32, currentNonce!);
            }));
            console.log(`Prepared internal batch ${i} to ${i + batch.length} (${txs.length} txs total so far)`);
        }

        console.log(`\nAll ${txs.length} transactions signed! Broadcasting...`);
        
        const CHUNK_SIZE = 100;
        const sentTxHashes: { hash: string, type: string }[] = [];
        const broadcastStart = Date.now();
        
        for (let c = 0; c < txs.length; c += CHUNK_SIZE) {
            const chunk = txs.slice(c, c + CHUNK_SIZE);
            const payload = chunk.map(tx => tx.toSendable());
            
            try {
                const broadcastUrl = CONFIG.KEPLER_API_KEY 
                    ? `${CONFIG.GATEWAY_URL}/transaction/send-multiple`
                    : `${CONFIG.API_URL}/transaction/send-multiple`;
                const res = await axiosClient.post(broadcastUrl, payload);
                
                const returnedHashes = res.data?.data?.txsHashes;
                if (returnedHashes) {
                    const hashKeys = Object.keys(returnedHashes);
                    console.log(`Burst ${c}-${c + chunk.length} sent! Accepted ${hashKeys.length} hashes.`);
                    hashKeys.forEach((key, idx) => {
                        sentTxHashes.push({ hash: returnedHashes[key], type: (chunk[idx] as any).__custom_type });
                    });
                }
            } catch(err: any) {
                console.error(`Error bursting ${c}:`, err.response?.data?.error || err.message);
            }
            await new Promise(r => setTimeout(r, 50));
        }
        
        const broadcastDurationSec = (Date.now() - broadcastStart) / 1000;
        const roundTps = broadcastDurationSec > 0 ? sentTxHashes.length / broadcastDurationSec : 0;
        
        tpsHistory.push(roundTps);
        logState.tps.current = Math.round(roundTps * 100) / 100;
        logState.tps.peak = Math.round(Math.max(logState.tps.peak, roundTps) * 100) / 100;
        logState.tps.average = Math.round((tpsHistory.reduce((a, b) => a + b, 0) / tpsHistory.length) * 100) / 100;

        console.log(`\n⚡ Round ${round} TPS: ${logState.tps.current} tx/s | Peak: ${logState.tps.peak} tx/s | Avg: ${logState.tps.average} tx/s`);
        console.log(`All bursts fired! Sent ${sentTxHashes.length} in ${broadcastDurationSec.toFixed(1)}s. Now tracking status...`);

        logState.totalSent += sentTxHashes.length;
        sentTxHashes.forEach(sh => {
            logState.stats[sh.type as keyof typeof logState.stats].sent++;
        });
        updateLog();

        // === INLINE TRACKING: Wait for this batch before starting next round ===
        const pendingHashes = [...sentTxHashes];
        let ticks = 0;
        
        while(pendingHashes.length > 0 && ticks < 20) {
            console.log(`[Tracker] Polling ${pendingHashes.length} remaining transactions... (tick ${ticks}/20)`);
            const pChunk = pendingHashes.splice(0, 50);
            
            await Promise.all(pChunk.map(async (p) => {
                try {
                    // Fail fast on tracking so we don't freeze the engine
                    const res = await axiosClient.get(`${CONFIG.API_URL}/transactions/${p.hash}`, { timeout: 5000 });
                    const status = res.data?.status;
                    if (status === "success") {
                        logState.totalOk++;
                        logState.stats[p.type as keyof typeof logState.stats].ok++;
                    } else if (status === "fail" || status === "invalid") {
                        logState.totalFailed++;
                    } else {
                        pendingHashes.push(p);
                    }
                } catch {
                    pendingHashes.push(p);
                }
            }));
            
            updateLog();
            ticks++;
            await new Promise(r => setTimeout(r, 2000));
        }
        
        if (pendingHashes.length > 0) {
            console.log(`[Tracker] ${pendingHashes.length} txs still unresolved after 3 min — moving to next round.`);
        }
        
        console.log(`Round ${round} complete. Moving to next round...`);
        round++;
    }
}

spray().catch(err => {
    console.error("Fatal:", err);
    process.exit(1);
});
