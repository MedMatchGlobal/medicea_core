-- Owner decision, 7 December 2026: the 5 first-week trial searches are dropped. Every signed-in account has
-- 30 free searches a month; nobody searches without signing in. Trial rows already recorded stay as history.
CREATE OR REPLACE FUNCTION medicea_billing.member_status(p_member uuid)
 RETURNS jsonb
 LANGUAGE sql
AS $function$
 SELECT jsonb_build_object(
 'used',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='free' AND state='succeeded' AND period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM')),
 'reserved',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND state='reserved' AND expires_at>now()),
 'freeReserved',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='free' AND state='reserved' AND expires_at>now() AND period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM')),
 'trialReserved',0,
 'trialUsed',0,
 'trialAvailable',false,
 'trialEndsAt',NULL,
 'trialLimit',0,'limit',30,
 'premium',EXISTS(SELECT 1 FROM medicea_billing.entitlement WHERE member_id=p_member AND active AND valid_until>now()),
 'bundleRemaining',(medicea_billing.bundle_balance(p_member)->>'remaining')::int,
 'bundleExpiresAt',medicea_billing.bundle_balance(p_member)->'expiresAt',
 'resetsAt',date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'+interval '1 month');
$function$;
