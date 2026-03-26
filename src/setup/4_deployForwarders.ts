import * as fs from "fs";
import * as path from "path";
import { Address, SmartContractTransactionsFactory, TransactionsFactoryConfig } from "@multiversx/sdk-core";
import { Mnemonic, UserSigner } from "@multiversx/sdk-wallet";
import { ApiNetworkProvider } from "@multiversx/sdk-network-providers";
import { CONFIG } from "../config";

const WORKERS_FILE = path.join(CONFIG.WALLETS_DIR, "workers.json");
const WASM_PATH = path.join(__dirname, "../../mx-sdk-rs/contracts/feature-tests/composability/forwarder-blind/dex-interactor/forwarder-blind-bon.wasm");
const FORWARDERS_CONF = path.join(CONFIG.WALLETS_DIR, "forwarders.json");

interface WorkerWallet {
    mnemonic: string;
    bech32: string;
    shard: number;
}
async function deployForwarders() {
    if (!fs.existsSync(WORKERS_FILE)) {
        throw new Error("workers.json not found.");
    }
    if (!fs.existsSync(WASM_PATH)) {
        throw new Error("WASM file not found. Make sure mx-sdk-rs is cloned correctly.");
    }

    const workers: WorkerWallet[] = JSON.parse(fs.readFileSync(WORKERS_FILE, "utf8"));
    
    // Pick first wallet of each shard
    const deployers = [
        workers.find(w => w.shard === 0),
        workers.find(w => w.shard === 1),
        workers.find(w => w.shard === 2),
    ];

    if (deployers.includes(undefined)) {
        throw new Error("Could not find a wallet for every shard 0, 1, 2");
    }

    const wasmBuffer = fs.readFileSync(WASM_PATH);
    const provider = new ApiNetworkProvider(CONFIG.API_URL, { clientName: "gw4-deploy" });

    const factoryConfig = new TransactionsFactoryConfig({ chainID: CONFIG.CHAIN_ID });
    const factory = new SmartContractTransactionsFactory({ config: factoryConfig });

    const forwarders: Record<string, string> = { "0": "", "1": "", "2": "" };

    for (const deployer of deployers) {
        if (!deployer) continue;

        console.log(`\nDeploying from Shard ${deployer.shard} deployer (${deployer.bech32})...`);
        const mnemonic = Mnemonic.fromString(deployer.mnemonic.trim());
        const secretKey = mnemonic.deriveKey(0);
        const signer = new UserSigner(secretKey);
        const account = await provider.getAccount(signer.getAddress());

        const tx = factory.createTransactionForDeploy({
            sender: Address.fromBech32(deployer.bech32),
            bytecode: wasmBuffer,
            gasLimit: 60000000n,
            arguments: [],
            isUpgradeable: true,
            isReadable: true,
            isPayable: true,
            isPayableBySmartContract: true,
        });
        tx.nonce = BigInt(account.nonce);

        const signature = await signer.sign(tx.serializeForSigning());
        tx.applySignature(signature);

        const txHash = await provider.sendTransaction(tx);
        console.log(`Sent deploy tx: ${txHash}`);
        
        // Wait for it
        let scAddress = "";
        let retries = 0;
        process.stdout.write("Waiting for SC address...");
        while (retries < 15) {
            try {
                const txData = await provider.getTransaction(txHash);
                if (txData.status.isExecuted() || txData.status.isSuccessful()) {
                    // Extract sc address from logs or use API response if present
                    if (txData.logs && txData.logs.events) {
                        const event = txData.logs.events.find((e: any) => e.identifier === "SCDeploy");
                        if (event) {
                            scAddress = event.address.bech32();
                            break;
                        }
                    }
                }
            } catch (e) {
                // ignore
            }
            await new Promise(r => setTimeout(r, 2000));
            process.stdout.write(".");
            retries++;
        }
        console.log("");

        if (!scAddress) {
            console.warn(`WARNING: Could not automatically resolve SC address for Shard ${deployer.shard}. Tx: ${txHash}`);
        } else {
            console.log(`Successfully deployed Forwarder on Shard ${deployer.shard} = ${scAddress}`);
            forwarders[deployer.shard.toString()] = scAddress;
        }
    }

    fs.writeFileSync(FORWARDERS_CONF, JSON.stringify(forwarders, null, 2));
    console.log(`\nDeployment finished. Saved to ${FORWARDERS_CONF}`);
}

deployForwarders().catch(console.error);
