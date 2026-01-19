import { ClobClient } from "@polymarket/clob-client";
import { Wallet } from "ethers";
import { CONFIG, isLiveTrading } from "./config";

export async function createClient(): Promise<ClobClient> {
  if (!isLiveTrading()) {
    return new ClobClient(CONFIG.CLOB_HOST, CONFIG.CHAIN_ID);
  }

  if (!CONFIG.PRIVATE_KEY || !CONFIG.FUNDER_ADDRESS) {
    throw new Error("LIVE mode requires PRIVATE_KEY and FUNDER_ADDRESS in .env");
  }

  const signer = new Wallet(CONFIG.PRIVATE_KEY);
  const temp = new ClobClient(CONFIG.CLOB_HOST, CONFIG.CHAIN_ID, signer);
  const apiCreds = await (temp as any).createOrDeriveApiKey();

  return new ClobClient(
    CONFIG.CLOB_HOST,
    CONFIG.CHAIN_ID,
    signer,
    apiCreds,
    CONFIG.SIGNATURE_TYPE,
    CONFIG.FUNDER_ADDRESS
  );
}
