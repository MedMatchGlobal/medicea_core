import type {AccessModule} from './access-policy';
import { PrismaClient } from '@prisma/client';
// A separate billing database; never falls back to the medical-record database.
let client: PrismaClient | undefined;
export function billingDb() {
  let url = process.env.MEDICEA_BILLING_DATABASE_URL;
  if (!url) throw new Error('Billing database is not configured');
  // Supabase transaction pooling cannot reuse Prisma's named prepared statements.
  const connection = new URL(url);
  if (connection.hostname.endsWith('.pooler.supabase.com') && connection.port === '6543') {
    connection.searchParams.set('pgbouncer', 'true');
    url = connection.toString();
  }
  return client ||= new PrismaClient({datasources: {db: {url}}, log: ['error']});
}
export async function reserve(user: string, requestId: string, email?:string, module:Exclude<AccessModule,'portal'>='medicine') {
  const rows = await billingDb().$queryRaw<Array<{result: {allowed:boolean; reason:string; id?:string}}>>`
    SELECT medicea_billing.reserve_search(${user}::uuid, ${requestId}::uuid, ${email||null}::text, ${module}::text) AS result`;
  return rows[0].result;
}
export async function finish(user: string, requestId: string, success: boolean) {
  // PostgreSQL void is not a supported Prisma result type; return text instead.
  await billingDb().$queryRaw`SELECT medicea_billing.finish_search(${user}::uuid, ${requestId}::uuid, ${success}::boolean)::text AS result`;
}
export async function membershipStatus(user: string, email?:string, module:AccessModule='medicine') {
  const rows = await billingDb().$queryRaw<Array<{result: {used:number; reserved:number; freeReserved:number; trialReserved:number; limit:number; premium:boolean; paidAccess:boolean; complimentary:boolean; portalAccess:boolean; moduleGranted:boolean; moduleRemaining:number|null; moduleAccess:Array<{module:AccessModule;monthlyLimit:number|null;expiresAt:string|null;used:number;remaining:number|null}>; resetsAt:string; trialAvailable:boolean; trialEndsAt:string|null; trialUsed:number; trialLimit:number; bundleRemaining:number; bundleExpiresAt:string|null}}>>`
    SELECT medicea_billing.member_status(${user}::uuid, ${email||null}::text, ${module}::text) AS result`;
  return rows[0].result;
}
