-- Search bundles (owner decision, 6 December 2026). Test billing database first; the live database only with the owner's yes.
-- Rules:
--  * Bundles of 10, 50 or 100 searches, bought once (no subscription).
--  * One balance per account. Every purchase moves the expiry of the WHOLE balance to 12 months after that purchase.
--    A purchase made after the balance has expired starts a new balance; searches left in the expired one are lost.
--  * The 5 trial searches and the 30 free searches of the month are used first; bundle searches only after them.
--  * A refunded or disputed purchase is marked inactive by the Stripe reconciliation and no longer counts.
--  * Only successful searches (and live reservations) use the balance; a failed search gives the search back.
--  * Atlas searches and saved results never reach the meter, so they never use bundle searches.

CREATE TABLE IF NOT EXISTS medicea_billing.search_bundle (
 provider text NOT NULL CHECK (provider='stripe'),
 external_id text NOT NULL,
 member_id uuid NOT NULL,
 customer_id text NOT NULL,
 plan text NOT NULL CHECK (plan IN ('bundle10','bundle50','bundle100')),
 searches integer NOT NULL CHECK (searches IN (10,50,100)),
 currency text NOT NULL CHECK (currency IN ('GBP','EUR','USD')),
 amount_minor integer NOT NULL CHECK (amount_minor>0),
 purchased_at timestamptz NOT NULL,
 active boolean NOT NULL,
 PRIMARY KEY (provider, external_id)
);
CREATE INDEX IF NOT EXISTS search_bundle_member ON medicea_billing.search_bundle(member_id, purchased_at);
CREATE INDEX IF NOT EXISTS search_bundle_use ON medicea_billing.search(member_id, created_at) WHERE access_source='bundle';

ALTER TABLE medicea_billing.search DROP CONSTRAINT IF EXISTS search_access_source_check;
ALTER TABLE medicea_billing.search ADD CONSTRAINT search_access_source_check CHECK (access_source = ANY (ARRAY['free','trial','paid','complimentary','bundle']));
ALTER TABLE medicea_billing.checkout DROP CONSTRAINT IF EXISTS checkout_plan_check;
ALTER TABLE medicea_billing.checkout ADD CONSTRAINT checkout_plan_check CHECK (plan = ANY (ARRAY['pass7','pass14','pass30','monthly','annual','bundle10','bundle50','bundle100']));

-- The current balance: the purchases of the latest unbroken chain (each bought within 12 months of the one before),
-- minus the bundle searches used since that chain began.
CREATE OR REPLACE FUNCTION medicea_billing.bundle_balance(p_member uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r record; chain_start timestamptz; chain_end timestamptz; total integer:=0; used integer;
BEGIN
 FOR r IN SELECT purchased_at, searches FROM medicea_billing.search_bundle WHERE member_id=p_member AND active ORDER BY purchased_at, external_id LOOP
  IF chain_end IS NULL OR r.purchased_at>chain_end THEN chain_start:=r.purchased_at; total:=0; END IF;
  total:=total+r.searches; chain_end:=r.purchased_at+interval '12 months';
 END LOOP;
 IF chain_end IS NULL OR chain_end<=now() THEN RETURN jsonb_build_object('remaining',0,'expiresAt',NULL,'purchased',0,'used',0); END IF;
 SELECT count(*) INTO used FROM medicea_billing.search WHERE member_id=p_member AND access_source='bundle' AND created_at>=chain_start
  AND (state='succeeded' OR (state='reserved' AND expires_at>now()));
 RETURN jsonb_build_object('remaining',greatest(0,total-used),'expiresAt',chain_end,'purchased',total,'used',used);
END;
$$;

CREATE OR REPLACE FUNCTION medicea_billing.member_status(p_member uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object(
 'used',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='free' AND state='succeeded' AND period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM')),
 'reserved',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND state='reserved' AND expires_at>now()),
 'freeReserved',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='free' AND state='reserved' AND expires_at>now() AND period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM')),
 'trialReserved',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='trial' AND state='reserved' AND expires_at>now()),
 'trialUsed',(SELECT count(*) FROM medicea_billing.search WHERE member_id=p_member AND access_source='trial' AND state='succeeded'),
 'trialAvailable',NOT EXISTS(SELECT 1 FROM medicea_billing.trial WHERE member_id=p_member AND started_at+interval '7 days'<=now()),
 'trialEndsAt',(SELECT started_at+interval '7 days' FROM medicea_billing.trial WHERE member_id=p_member),
 'trialLimit',5,'limit',30,
 'premium',EXISTS(SELECT 1 FROM medicea_billing.entitlement WHERE member_id=p_member AND active AND valid_until>now()),
 'bundleRemaining',(medicea_billing.bundle_balance(p_member)->>'remaining')::int,
 'bundleExpiresAt',medicea_billing.bundle_balance(p_member)->'expiresAt',
 'resetsAt',date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'+interval '1 month');
$$;

CREATE OR REPLACE FUNCTION medicea_billing.reserve_search(p_member uuid, p_id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s jsonb; source text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_member::text,0));
 IF EXISTS(SELECT 1 FROM medicea_billing.search WHERE id=p_id) THEN RETURN jsonb_build_object('allowed',false,'reason','REQUEST_ALREADY_USED'); END IF;
 s:=medicea_billing.member_status(p_member);
 IF (s->>'reserved')::int>=3 THEN RETURN jsonb_build_object('allowed',false,'reason','TOO_MANY_CONCURRENT_REQUESTS'); END IF;
 IF (s->>'premium')::boolean THEN source:='paid';
 ELSIF (s->>'trialAvailable')::boolean AND (s->>'trialUsed')::int+(s->>'trialReserved')::int<5 THEN source:='trial';
 ELSIF (s->>'trialAvailable')::boolean AND (s->>'trialReserved')::int>0 THEN
  RETURN jsonb_build_object('allowed',false,'reason','TRIAL_REQUESTS_PENDING');
 ELSIF (s->>'used')::int+(s->>'freeReserved')::int<30 THEN source:='free';
 ELSIF (s->>'bundleRemaining')::int>0 THEN source:='bundle';
 ELSE RETURN jsonb_build_object('allowed',false,'reason','MONTHLY_LIMIT'); END IF;
 INSERT INTO medicea_billing.trial(member_id) VALUES(p_member) ON CONFLICT DO NOTHING;
 INSERT INTO medicea_billing.search(id,member_id,period,state,access_source) VALUES(p_id,p_member,to_char(now() AT TIME ZONE 'UTC','YYYY-MM'),'reserved',source);
 RETURN jsonb_build_object('allowed',true,'reason','RESERVED','id',p_id,'source',source);
END;
$$;
