import {redirect} from 'next/navigation';
import {membershipPreviewEnabled} from '@/lib/membership/config';
import {SITE_FEATURES} from '@/app/lib/site-features';
import LegacyTerms from './LegacyTerms';
import CoreTerms from './CoreTerms';
export const dynamic='force-dynamic';
export default function TermsPage(){
 if(SITE_FEATURES.coreLegal)return <CoreTerms/>;
 if(membershipPreviewEnabled())redirect('/membership/information#terms');
 return <LegacyTerms/>;
}
