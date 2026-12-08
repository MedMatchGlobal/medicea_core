import {BUNDLE_AMOUNTS,BILLING_CURRENCIES,SEARCH_BUNDLES,type BillingCurrency,type SearchBundle} from './config';
import {billingDb} from './store';

export type BundleAmounts = Record<BillingCurrency, Record<SearchBundle, number>>;

// Bundle prices live in the billing database (owner approved, 8 December 2026) so a euro or dollar
// price can change without a deployment. BUNDLE_AMOUNTS in config.ts stays as the fallback: if the
// table cannot be read, or holds anything unusable, the previous amounts are used, so a database
// problem never leaves a customer without a price. Read once and kept briefly, because the account
// page and the checkout route both ask for it within the same click.
const KEEP_MS=60_000;
let cached:{at:number;amounts:BundleAmounts}|null=null;

function usable(value:unknown):BundleAmounts|null{
 if(!value||typeof value!=='object')return null;
 const row=value as Record<string,unknown>;
 const out={} as BundleAmounts;
 for(const currency of BILLING_CURRENCIES){
  const amounts=row[currency];
  if(!amounts||typeof amounts!=='object')return null;
  const byBundle={} as Record<SearchBundle,number>;
  for(const bundle of Object.keys(SEARCH_BUNDLES) as SearchBundle[]){
   const amount=(amounts as Record<string,unknown>)[bundle];
   // A price must be a whole number of minor units and above zero. Anything else is not a price.
   if(typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<=0)return null;
   byBundle[bundle]=amount;
  }
  out[currency]=byBundle;
 }
 return out;
}

/** Every bundle price, in minor units, VAT included. Never throws. */
export async function bundleAmounts():Promise<BundleAmounts>{
 if(cached&&Date.now()-cached.at<KEEP_MS)return cached.amounts;
 try{
  const rows=await billingDb().$queryRaw<Array<{prices:unknown}>>`SELECT medicea_billing.bundle_prices() AS prices`;
  const raw=rows[0]?.prices;
  const amounts=usable(typeof raw==='string'?JSON.parse(raw):raw);
  if(!amounts){console.warn('[Bundle prices] table unusable; using the amounts in the code');return BUNDLE_AMOUNTS;}
  cached={at:Date.now(),amounts};
  return amounts;
 }catch(error:any){
  console.warn('[Bundle prices] read failed; using the amounts in the code',String(error?.message||error).slice(0,120));
  return BUNDLE_AMOUNTS;
 }
}

/** One bundle's price in one currency. Never throws. */
export async function currentBundleAmount(bundle:SearchBundle,currency:BillingCurrency='GBP'):Promise<number>{
 return (await bundleAmounts())[currency][bundle];
}

/** Only for tests and for a deliberate refresh after a price change. */
export function forgetBundleAmounts(){cached=null;}
