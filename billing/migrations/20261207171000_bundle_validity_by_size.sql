-- Search bundle validity (owner decisions, 7 December 2026). Test billing database first; live only with the owner's yes.
-- Replaces the 6 December rule (one balance, 12 months from the latest purchase).
--  * Each purchase is its own bundle with its own expiry: 10 searches = 3 months, 50 = 6 months, 100 = 12 months.
--  * Bundle searches are taken from the bundle that expires soonest.
--  * When a new bundle is bought, every older bundle that still has searches moves to the later of its own expiry and
--    the new bundle's expiry ("Option A"). A bundle can be carried forward like this ONCE only; after that it expires
--    on its own date and its unused searches drop. A purchase never shortens any expiry.
--  * A refunded or disputed purchase (active=false) is left out, and the balance is recomputed without it.
--  * The balance is recomputed from the purchases and the bundle searches each time (nothing stored to drift).
CREATE OR REPLACE FUNCTION medicea_billing.bundle_valid_months(p_searches integer) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE p_searches WHEN 10 THEN 3 WHEN 50 THEN 6 WHEN 100 THEN 12 ELSE 0 END;
$$;

DROP FUNCTION IF EXISTS medicea_billing.bundle_balance(uuid);
CREATE OR REPLACE FUNCTION medicea_billing.bundle_balance(p_member uuid, p_at timestamptz DEFAULT now()) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
 e record; i integer; best integer; new_expiry timestamptz;
 lot_left integer[]:='{}'; lot_expiry timestamptz[]:='{}'; lot_carried boolean[]:='{}'; lot_bought timestamptz[]:='{}';
 remaining integer:=0; lots jsonb:='[]'; soonest timestamptz; latest timestamptz;
BEGIN
 FOR e IN
  SELECT purchased_at AS at, 0 AS kind, searches FROM medicea_billing.search_bundle WHERE member_id=p_member AND active AND purchased_at<=p_at
  UNION ALL
  SELECT created_at, 1, 1 FROM medicea_billing.search WHERE member_id=p_member AND access_source='bundle' AND created_at<=p_at
   AND (state='succeeded' OR (state='reserved' AND expires_at>p_at))
  ORDER BY 1, 2
 LOOP
  IF e.kind=0 THEN
   new_expiry:=e.at+make_interval(months=>medicea_billing.bundle_valid_months(e.searches));
   FOR i IN 1..coalesce(array_length(lot_left,1),0) LOOP
    IF lot_left[i]>0 AND lot_expiry[i]>e.at AND NOT lot_carried[i] AND lot_expiry[i]<new_expiry THEN
     lot_expiry[i]:=new_expiry; lot_carried[i]:=true;
    END IF;
   END LOOP;
   lot_left:=lot_left||e.searches; lot_expiry:=lot_expiry||new_expiry; lot_carried:=lot_carried||false; lot_bought:=lot_bought||e.at;
  ELSE
   best:=NULL;
   FOR i IN 1..coalesce(array_length(lot_left,1),0) LOOP
    IF lot_left[i]>0 AND lot_expiry[i]>e.at AND (best IS NULL OR lot_expiry[i]<lot_expiry[best]) THEN best:=i; END IF;
   END LOOP;
   IF best IS NOT NULL THEN lot_left[best]:=lot_left[best]-1; END IF;
  END IF;
 END LOOP;
 FOR i IN 1..coalesce(array_length(lot_left,1),0) LOOP
  IF lot_left[i]>0 AND lot_expiry[i]>p_at THEN
   remaining:=remaining+lot_left[i];
   lots:=lots||jsonb_build_object('remaining',lot_left[i],'expiresAt',lot_expiry[i],'carried',lot_carried[i],'purchasedAt',lot_bought[i]);
   soonest:=least(coalesce(soonest,lot_expiry[i]),lot_expiry[i]); latest:=greatest(coalesce(latest,lot_expiry[i]),lot_expiry[i]);
  END IF;
 END LOOP;
 RETURN jsonb_build_object('remaining',remaining,'expiresAt',soonest,'latestExpiresAt',latest,
  'lots',(SELECT coalesce(jsonb_agg(l ORDER BY (l->>'expiresAt')::timestamptz),'[]') FROM jsonb_array_elements(lots) l));
END;
$$;

CREATE OR REPLACE FUNCTION medicea_billing.member_status(p_member uuid)
 RETURNS jsonb
 LANGUAGE sql
AS $function$
 SELECT jsonb_build_object(
 'used',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='free' AND state='succeeded' AND period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM')),
 'reserved',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND state='reserved' AND expires_at>now()),
 'freeReserved',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='free' AND state='reserved' AND expires_at>now() AND period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM')),
 'trialReserved',0,'trialUsed',0,'trialAvailable',false,'trialEndsAt',NULL,'trialLimit',0,
 'limit',30,
 'premium',EXISTS(SELECT 1 FROM medicea_billing.entitlement WHERE member_id=p_member AND active AND valid_until>now()),
 'bundleRemaining',(b.v->>'remaining')::int,
 'bundleExpiresAt',b.v->'expiresAt',
 'bundleLots',b.v->'lots',
 'resetsAt',date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'+interval '1 month')
 FROM (SELECT medicea_billing.bundle_balance(p_member) AS v) b;
$function$;
