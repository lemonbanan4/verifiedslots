# Operator feeds

Drop merchant/operator feeds here as `.csv` or `.json` (array, or `{"operators": [...]}`).

Recognised columns (aliases in `src/lib/feed/normalize.ts`): `slug`, `name`, `domain`,
`license_type` (ksa|mga|ukgc|dk), `license_number`, `affiliate_url` (https, no unexpanded
`{tokens}`), `bonus`, `wagering`, `min_deposit`, `payout_speed`, `rating` (0-10),
`restricted_countries`, `updated_at`.

- Run `npm run pipeline:sync -- --dry-run` to validate without writing.
- Machine output: `src/data/feed-operators.json`. Do not hand-edit.
- Editorial overrides: `src/content/overrides/<slug>.json` (never touched by ingestion), e.g.
  `{ "welcomeBonus": "...", "suppress": true }`. Overrides apply to operators that already exist
  from a review or feed.
- Rows lacking a licence number, a verification date (or older than 180 days), or at least two
  comparison metrics are excluded. A `/compare/<licence>` page is only generated with 3+ qualifying operators.
