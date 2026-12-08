# Worker Preview environment

The production Worker is deployed only from `main` by `.github/workflows/deploy-worker.yml`.
Do not deploy the production environment from a review branch or website Preview.

Wrangler environment `preview` defines a separate Worker named `slepamapa-analytics-preview`.
Its `SESSIONS` binding must point to a dedicated Preview KV namespace, and its rate-limit
namespace (1469166581) is separate from production (1469166580). Replace the placeholder allowed origin
with the actual Preview website origin before deployment.

The KV namespace ID is intentionally left as `REPLACE_WITH_PREVIEW_KV_NAMESPACE_ID` in
`wrangler.toml`. Create the namespace in Cloudflare and replace that value before running
`wrangler deploy --env preview`. Configure `ADMIN_TOKEN`, `IP_HASH_SECRET` and any email
secrets independently on the Preview Worker. Use a test-only email destination.

Never copy production KV data or secrets into Preview. Production deployment remains unchanged.
