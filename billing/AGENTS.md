# Billing preparation
Keep all membership changes isolated and disabled in Production. Production is now gated on the
MEDICEA_MEMBERSHIP_LIVE switch rather than on the name of the environment (owner approved,
9 December 2026); it is off unless that variable is exactly 'true', and setting it is the owner's
act, not an agent's. Live-mode payments are a separate layer that switch does not open: the
livemode === false guards in lib/membership/stripe.ts and lib/membership/confirmations.ts stay,
and removing them needs its own explicit approval. Run tests/membership-production-switch.cjs
after any change to lib/membership/config.ts. Never use the vault database for billing migrations. Preserve refined medicine prompts, model settings and provider routing. Never mark this branch launch-ready until full route enforcement, Google Play Billing, sandbox lifecycle tests, fair-use/consumer terms and explicit launch approval are complete. Use test-mode payment credentials only; never commit credentials.
