-- Accumulating cache of verified equivalent products. No personal data.
-- The app creates this itself on first use if its database user may create tables;
-- run this file manually instead if that user is restricted.
CREATE SCHEMA IF NOT EXISTS medicea_cache;
CREATE TABLE IF NOT EXISTS medicea_cache.equivalent_product(
  composition_key text NOT NULL,
  target_country  text NOT NULL,
  product_key     text NOT NULL,
  product         jsonb NOT NULL,
  first_seen      timestamptz NOT NULL DEFAULT now(),
  last_verified   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (composition_key, target_country, product_key)
);
