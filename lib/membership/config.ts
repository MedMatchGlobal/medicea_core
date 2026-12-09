// Where the membership system may run, and on which switch.
//
// Until 9 December 2026 these two functions tested the name of the environment, so accounts, the
// search limit, bundles and checkout were structurally impossible in Production: no setting could
// turn them on. Launching needs them on in Production, so the owner approved replacing that test
// with a deliberate switch.
//
// Production is still OFF unless MEDICEA_MEMBERSHIP_LIVE is exactly 'true'. Nothing about Preview or
// local development changes. Setting the switch is the owner's act, and it belongs near the end of
// the launch, after the live billing database, live Stripe prices and the production credentials are
// in place; see claude/medicea-production-switchover-2026-12-09.md.
//
// Live-mode payments are a separate layer and are NOT opened by this switch: the Stripe guards in
// lib/membership/stripe.ts and lib/membership/confirmations.ts still require livemode === false and
// will refuse a live charge. That decision has not been taken.
const LIVE_SWITCH = 'MEDICEA_MEMBERSHIP_LIVE';
function membershipLiveEnabled() {
  return process.env.VERCEL_ENV === 'production' && process.env[LIVE_SWITCH] === 'true';
}
function membershipTestEnvironment() {
  return process.env.VERCEL_ENV === 'preview' || (
    !process.env.VERCEL_ENV && process.env.NODE_ENV === 'development'
  );
}

export function membershipPageEnabled() {
  return membershipTestEnvironment() || membershipLiveEnabled();
}

export function membershipPreviewEnabled() {
  if (membershipLiveEnabled()) return true;
  return process.env.MEDICEA_MEMBERSHIP_PREVIEW === 'true' && membershipTestEnvironment();
}
// Enable only after the sandbox's tax category, registration and inclusive prices are verified.
export function stripeTaxPreviewEnabled() {
  return membershipPreviewEnabled() && process.env.MEDICEA_STRIPE_TAX_PREVIEW === 'true';
}
export function stripeProductTaxCode() {
  const code = process.env.STRIPE_PERSONAL_TAX_CODE || '';
  if (!/^txcd_[0-9]+$/.test(code)) throw Error('Confirmed product tax code missing');
  return code;
}
// Account sign-in can be tested without enabling paid search metering.
export function membershipAccountEnabled() {
  return membershipPreviewEnabled() || (
    membershipPageEnabled() && process.env.MEDICEA_ACCOUNT_PREVIEW === 'true'
  );
}
export const TRIAL = {days:7, successfulSearches:5} as const;
export const PERSONAL_PLANS = {
  pass7: {label:'7-day pass',amountMinor:149,currency:'GBP',kind:'pass',days:7,interval:null},
  pass14: {label:'14-day pass',amountMinor:199,currency:'GBP',kind:'pass',days:14,interval:null},
  pass30: {label:'30-day pass',amountMinor:299,currency:'GBP',kind:'pass',days:30,interval:null},
  monthly: {label:'Personal monthly',amountMinor:299,currency:'GBP',kind:'subscription',days:null,interval:'month'},
  annual: {label:'Personal annual',amountMinor:1999,currency:'GBP',kind:'subscription',days:null,interval:'year'},
} as const;
export type PersonalPlan = keyof typeof PERSONAL_PLANS;
export const BILLING_CURRENCIES = ['GBP', 'EUR', 'USD'] as const;
export type BillingCurrency = typeof BILLING_CURRENCIES[number];
export const PLAN_AMOUNTS: Record<BillingCurrency, Record<PersonalPlan, number>> = {
  GBP: {pass7:149, pass14:199, pass30:299, monthly:299, annual:1999},
  EUR: {pass7:179, pass14:249, pass30:359, monthly:359, annual:2399},
  USD: {pass7:199, pass14:279, pass30:399, monthly:399, annual:2649},
};
export function isBillingCurrency(value: unknown): value is BillingCurrency {
  return BILLING_CURRENCIES.some(currency => currency === value);
}
export function planAmount(plan: PersonalPlan, currency: BillingCurrency = 'GBP') {
  return PLAN_AMOUNTS[currency][plan];
}
export function isPersonalPlan(value:unknown):value is PersonalPlan {
  return typeof value==='string'&&Object.prototype.hasOwnProperty.call(PERSONAL_PLANS,value);
}
// Proposal only: no scheduled switch and no automatic customer repricing.
export const POSSIBLE_LATER_PRICES = {pass7:199,pass14:299,pass30:399,monthly:349,annual:1999} as const;
export function periodKey(now = new Date()) {
  return now.toISOString().slice(0, 7); // UTC calendar month, shared by every device
}
export function stripeTestKey() {
  const key = process.env.STRIPE_SECRET_KEY || '';
  if (!key.startsWith('sk_test_')) throw new Error('Stripe test mode is not configured');
  return key;
}
export function membershipOrigin() {
  const value = process.env.MEDICEA_MEMBERSHIP_ORIGIN;
  if (!value) throw new Error('Membership origin missing');
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid membership origin');
  return url.origin;
}
export function sameOrigin(req: Request) {
  return req.headers.get('origin') === membershipOrigin();
}
// Search bundles (owner decision, 6 December 2026): bought once, no subscription. One balance per account;
// every purchase moves the expiry of the whole balance to 12 months after that purchase (billing database).
// Prices in minor units, VAT included (owner's pricing model of 6 Dec 2026, 18:07).
export const SEARCH_BUNDLES = {
  bundle10: {searches:10},
  bundle50: {searches:50},
  bundle100: {searches:100},
} as const;
export type SearchBundle = keyof typeof SEARCH_BUNDLES;
export const BUNDLE_AMOUNTS: Record<BillingCurrency, Record<SearchBundle, number>> = {
  GBP: {bundle10:250, bundle50:1125, bundle100:2000},
  USD: {bundle10:369, bundle50:1639, bundle100:2899},
  EUR: {bundle10:329, bundle50:1449, bundle100:2579},
};
// Validity by bundle size (owner, 7 Dec 2026). The billing database applies it (medicea_billing.bundle_valid_months);
// a new purchase carries older bundles forward to its own expiry, once per bundle.
export const BUNDLE_VALID_MONTHS: Record<SearchBundle, number> = {bundle10:3, bundle50:6, bundle100:12};
export const BUNDLE_CARRY_FORWARDS = 1;
export function isSearchBundle(value:unknown):value is SearchBundle {
  return typeof value==='string'&&Object.prototype.hasOwnProperty.call(SEARCH_BUNDLES,value);
}
export function bundleAmount(bundle: SearchBundle, currency: BillingCurrency = 'GBP') {
  return BUNDLE_AMOUNTS[currency][bundle];
}
