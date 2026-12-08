import {isMembershipAdmin} from '@/lib/membership/complimentary';
import {membershipAccountEnabled} from '@/lib/membership/config';
import {membershipUser} from '@/lib/membership/auth';
import {membershipStatus} from '@/lib/membership/store';
import {membershipPlans} from '@/lib/membership/active-plans';
export async function GET(req:Request) {
 if(!membershipAccountEnabled())return new Response(null,{status:404});
 try {
  const user=await membershipUser();
  if(!user)return Response.json({signedIn:false},{headers:{'Cache-Control':'no-store'}});
  const status=await membershipStatus(user.id,user.email);
  // Billing management must remain available after a refund or payment failure.
  const details=await membershipPlans(user.id);
  const plans=(status.paidAccess??status.premium)?details:{activePlans:[],activePlayPlans:[],planSummaries:[],planDetailsUnavailable:false,canReserve:false,canManageStripe:details.canManageStripe,canManageGooglePlay:details.canManageGooglePlay};
  return Response.json({signedIn:true,email:user.email,homeCountry:user.homeCountry,canManageComplimentary:isMembershipAdmin(user),...status,...plans,bundleOffer:await bundleOffer(user.homeCountry,req)},{headers:{'Cache-Control':'no-store'}});
 } catch {return Response.json({error:'MEMBERSHIP_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
}

// Bundle prices in the member's currency, for the account page. Optional: the page works without it.
async function bundleOffer(homeCountry:unknown,req?:Request){
 try{const {homeCountryCurrency}=await import('@/lib/membership/home-country');const {bundleAmounts}=await import('@/lib/membership/bundle-prices');
  const currency=homeCountryCurrency(homeCountry,req?.headers.get('x-vercel-ip-country'));return {currency,amounts:(await bundleAmounts())[currency]};}
 catch{return null;}
}
