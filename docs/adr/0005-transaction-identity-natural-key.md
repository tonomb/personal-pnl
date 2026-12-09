# Transaction identity is a natural key enforced by the database

Transaction ids used to be a hash of `date | description | amount [| occurrence]` computed in the browser, and ingestion dropped any row whose id already existed. The hash ignored the Account, so the same charge on two Accounts was silently dropped as a duplicate, and it hashed the parsed float rather than cents.

Identity is now the natural key `(account_id, date, description, amount_cents, occurrence)`, enforced by a unique index; `id` is an opaque UUID with no meaning. `occurrence` numbers identical rows within one Statement (two equal toll charges on one day are two Transactions), so re-uploading an overlapping Statement for the same Account still deduplicates. `@pnl/statement` decides `occurrence` (a rule about reading a Statement); the schema decides uniqueness (a rule about storage); `@pnl/db` inserts with `ON CONFLICT DO NOTHING` and reports the skipped rows as duplicates.

The migration backfills `occurrence` with `ROW_NUMBER()` over the key columns and leaves existing ids and `transaction_tags` links untouched.

Rejected: putting the Account into the hash and rewriting stored ids (a one-off JS script rewriting ids and tag links on the remote database), and accepting both old and new hashes during deduplication (two identity rules forever).
