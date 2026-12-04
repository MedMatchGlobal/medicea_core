import {redirect} from 'next/navigation';
import {SITE_FEATURES} from '@/app/lib/site-features';
// Meds 4 Pets is switched off, not deleted (owner brief, 4 December 2026).
export default function PetsPage() { if(!SITE_FEATURES.pets)redirect('/'); return null; }
