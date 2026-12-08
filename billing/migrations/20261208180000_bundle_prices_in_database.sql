-- Bundle prices held in the billing database (owner approved, 8 December 2026).
-- Until now the amounts lived only in lib/membership/config.ts, so changing a euro or dollar price
-- needed a code deployment. That is why the agreed quarterly USD/EUR review could not be automated.
-- The amounts now live here, in minor units and VAT-inclusive, exactly as the code constants had them.
-- The code keeps those constants as a fallback: if this table cannot be read, the previous amounts are
-- used, so a database problem can never leave a customer without a price.
-- Changing a price here is not enough on its own: a Stripe price carrying the same lookup key and the
-- new amount must exist, or checkout refuses the purchase. Test billing database first; live only with
-- the owner's yes.
CREATE TABLE IF NOT EXISTS medicea_billing.bundle_price(
 bundle text NOT NULL,
 currency text NOT NULL,
 unit_amount integer NOT NULL CHECK (unit_amount > 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 note text,
 PRIMARY KEY (bundle, currency),
 CHECK (bundle IN ('bundle10','bundle50','bundle100')),
 CHECK (currency IN ('GBP','USD','EUR'))
);

INSERT INTO medicea_billing.bundle_price(bundle,currency,unit_amount,note) VALUES
 ('bundle10','GBP',250,'Owner pricing model, 6 December 2026'),
 ('bundle50','GBP',1125,'Owner pricing model, 6 December 2026'),
 ('bundle100','GBP',2000,'Owner pricing model, 6 December 2026'),
 ('bundle10','USD',369,'Owner pricing model, 6 December 2026'),
 ('bundle50','USD',1639,'Owner pricing model, 6 December 2026'),
 ('bundle100','USD',2899,'Owner pricing model, 6 December 2026'),
 ('bundle10','EUR',329,'Owner pricing model, 6 December 2026'),
 ('bundle50','EUR',1449,'Owner pricing model, 6 December 2026'),
 ('bundle100','EUR',2579,'Owner pricing model, 6 December 2026')
ON CONFLICT (bundle,currency) DO NOTHING;

-- Every amount for one read, so a page never issues nine queries.
CREATE OR REPLACE FUNCTION medicea_billing.bundle_prices() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(jsonb_object_agg(currency, amounts), '{}'::jsonb) FROM (
  SELECT currency, jsonb_object_agg(bundle, unit_amount) AS amounts
  FROM medicea_billing.bundle_price GROUP BY currency) c;
$$;
