// Search bundle checkout (owner decision, 6 December 2026). Test mode only; one-off payment, no subscription.
// Same safeguards as the pass checkout: signed-in member, same origin, one open checkout per member,
// the currency the member was shown, and a price checked against the agreed amount before Stripe is called.
import {membershipPreviewEnabled,stripeTaxPreviewEnabled,membershipOrigin,sameOrigin,isSearchBundle,isBillingCurrency} from '@/lib/membership/config';
import {currentBundleAmount} from '@/lib/membership/bundle-prices';
import {membershipUser} from '@/lib/membership/auth';
import {billingDb} from '@/lib/membership/store';
import {stripeRequest,validateBundlePrice} from '@/lib/membership/stripe';
import {homeCountryCurrency} from '@/lib/membership/home-country';
export const maxDuration=60;
export async function POST(req:Request) {
 if(!membershipPreviewEnabled())return new Response(null,{status:404});
 try {
  if(!sameOrigin(req))return Response.json({error:'INVALID_ORIGIN'},{status:403});
  const user=await membershipUser();if(!user)return Response.json({error:'SIGN_IN_REQUIRED'},{status:401});
  const body=await req.json();const bundle:unknown=body?.bundle;if(!isSearchBundle(bundle))return Response.json({error:'INVALID_BUNDLE'},{status:400});
  // Digital content supplied at once: the customer must ask for immediate supply and acknowledge losing the 14-day
  // right to cancel (Consumer Contracts Regulations 2013, reg. 37). Recorded on the Stripe session.
  if(body?.consent!==true)return Response.json({error:'CONSENT_REQUIRED'},{status:400});
  const consentAt=new Date().toISOString();
  // The language the buyer was reading when they agreed, so the confirmation is written in it. Their choice is
  // kept on their device, not in the account, so the checkout is the only place it can be captured.
  const lang=typeof body?.lang==='string'&&/^[a-z]{2}$/.test(body.lang.toLowerCase().split('-')[0])?body.lang.toLowerCase().split('-')[0]:'en';
  if(body?.currency!==undefined&&!isBillingCurrency(body.currency))return Response.json({error:'INVALID_CURRENCY'},{status:400});
  const currency=homeCountryCurrency(user.homeCountry,req.headers.get('x-vercel-ip-country'));
  // Do not silently charge a different currency from the one the customer saw.
  if(body?.currency!==undefined&&body.currency!==currency)return Response.json({error:'CURRENCY_CHANGED'},{status:409});
  const taxed=stripeTaxPreviewEnabled(),taxPolicy=taxed?'inclusive-v1':'legacy';
  const price=await validateBundlePrice(bundle,currency,taxed);
  // The price the customer is being charged, as the billing database holds it: an open checkout is
  // only reused when it still carries that amount, so a price change starts a fresh checkout.
  const expectedAmount=await currentBundleAmount(bundle,currency);
  const url=await billingDb().$transaction(async tx=>{
   await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${user.id}::text,0))::text AS result`;
   const active=await tx.$queryRaw<Array<{url:string;plan:string;session_id:string}>>`SELECT url,plan,session_id FROM medicea_billing.checkout WHERE member_id=${user.id}::uuid AND expires_at>now()`;
   if(active.length){
    const previous=await stripeRequest('/checkout/sessions/'+encodeURIComponent(active[0].session_id));
    if(previous.status==='open'&&active[0].plan===bundle&&previous.currency===currency.toLowerCase()&&previous.amount_total===expectedAmount&&(previous.metadata?.tax_policy??'legacy')===taxPolicy&&previous.automatic_tax?.enabled===taxed)return active[0].url;
    if(previous.status==='open')await stripeRequest('/checkout/sessions/'+encodeURIComponent(active[0].session_id)+'/expire',new URLSearchParams());
   }
   let customers=await tx.$queryRaw<Array<{customer_id:string}>>`SELECT customer_id FROM medicea_billing.stripe_customer WHERE member_id=${user.id}::uuid`;
   if(!customers.length){
    const params=new URLSearchParams({'metadata[member_id]':user.id});if(user.email)params.set('email',user.email);
    const customer=await stripeRequest('/customers',params,'member-customer-'+user.id);
    if(customer.livemode!==false||!/^cus_[a-zA-Z0-9]+$/.test(customer.id))throw new Error('Unexpected customer');
    await tx.$executeRaw`INSERT INTO medicea_billing.stripe_customer(member_id,customer_id) VALUES(${user.id}::uuid,${customer.id})`;
    customers=[{customer_id:customer.id}];
   }
   const origin=membershipOrigin();
   const bucket=Math.floor(Date.now()/1800000);
   const params=new URLSearchParams({mode:'payment',customer:customers[0].customer_id,'line_items[0][price]':price,'line_items[0][quantity]':'1',client_reference_id:user.id,'metadata[member_id]':user.id,'metadata[plan]':bundle,'metadata[currency]':currency,'metadata[tax_policy]':taxPolicy,'metadata[purchase_kind]':'search-bundle-v1','metadata[consent_immediate_supply]':consentAt,'metadata[consent_text]':'bundles-2026-12-07','metadata[lang]':lang,'allowed_payment_method_types[0]':'card','automatic_tax[enabled]':String(taxed),success_url:origin+'/membership?checkout=returned',cancel_url:origin+'/membership?checkout=cancelled',expires_at:String((bucket+2)*1800)});
   if(taxed){params.set('billing_address_collection','required');params.set('customer_update[address]','auto');}
   const session=await stripeRequest('/checkout/sessions',params,'bundle-checkout-v1-'+taxPolicy+'-'+user.id+'-'+bundle+'-'+currency+'-'+bucket+'-'+(active[0]?.session_id??'new'),15000,'2026-11-18.endive');
   const checkout=new URL(session.url);
   if(session.livemode!==false||checkout.protocol!=='https:'||checkout.hostname!=='checkout.stripe.com')throw new Error('Unexpected checkout');
   await tx.$executeRaw`INSERT INTO medicea_billing.checkout(member_id,session_id,plan,url,expires_at) VALUES(${user.id}::uuid,${session.id},${bundle},${session.url},${new Date(session.expires_at*1000)}) ON CONFLICT(member_id) DO UPDATE SET session_id=excluded.session_id,plan=excluded.plan,url=excluded.url,expires_at=excluded.expires_at`;
   return session.url;
  },{timeout:60000});
  return Response.json({url},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'TEST_CHECKOUT_UNAVAILABLE'},{status:503});}
}
