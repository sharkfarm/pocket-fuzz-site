# Ticket cutoff deployment

1. Run supabase/04-ticket-sales-cutoff.sql in the Supabase SQL editor BEFORE deploying this version. It adds a nullable shows.ticket_sales_cutoff timestamp and a trigger rejecting new show orders when sales are unavailable or the cutoff has passed.
2. Deploy the Next.js application to the existing Vercel project. No new or changed environment variables are required. Keep existing Supabase, Venmo, Resend/receipt, Meta and PF-Com settings.
3. In the show editor, set Ticket Sales Status to On Sale and optionally enter the cutoff in Mountain Time. Blank removes the cutoff. Denver daylight saving rules apply; repeated/skipped transition times are rejected with an error.
4. Verify on a test show: before the deadline checkout works, at/after the deadline show and buy pages display Online Ticket Sales Closed, and submitting an old open form cannot create an order. Verify the mobile menu and checkout on a phone.

Existing shows receive a null cutoff and retain their sales-status setting. No cron job or Vercel timezone setting is needed. Client pages hide purchasing controls at the deadline; the server action and database insertion trigger enforce it independently. Venmo links/QR instructions on existing payment pages also disappear at cutoff. Customers who already sent payment can still submit their username, and admins can review orders and send receipts as before. An already-open external Venmo app cannot be revoked.

Merchandise-only orders (show_id = null) are unaffected. The migration does not alter order approval, ticket inventory, receipt emails or PF-Com integration.

Automated cutoff regression checks: node --test tests/ticket-sales.test.cjs.


# Show bookkeeping ledger

Apply supabase/05-show-ledger.sql before deploying this version. It creates an authenticated-only per-show cash activity table with immutable manual entries and reasoned voids. It follows the existing admin authorization model (authenticated admin users); no anonymous ledger access is allowed. No environment changes are required.

The ledger is in each show detail page. It reads approved show-linked Venmo orders, actual expense rows and paid member payouts live, so editing a source updates the ledger. Pending/declined/cancelled orders, projected ticket sales and unpaid member allocations are excluded. Ticket/merch totals and calculated band payout are reconciliation references, not extra ledger receipts. Merchandise orders with no show are excluded.

Manual entries support non-Venmo receipts, settlement receipts, other cash spending/fees/refunds, and internal deposits/transfers. A deposit between accounts is a transfer, not income. Manual entries do not change source ticket counts, merchandise quantities, show profit or assigned payouts: use the existing Expenses and Member Payouts sections for those. Do not duplicate an automatically linked record with a manual entry. Actual expense costs are not a guarantee of bank payment; recorded net is not a reconciled bank balance.

Source activity remains editable in the existing source sections; only manual ledger entries are immutable. Correct a manual entry by voiding it with a reason and posting a replacement. CSV export uses the visible filtered rows; running net retains full-show context. Dates use Mountain Time.

Deployment smoke checks: add a manual cash receipt, add a Venmo-to-checking transfer (net must not change), void the receipt, export CSV, update an expense/member payout, and approve a test Venmo order. Check that each source appears once and pending orders do not affect net. Verify external-ticket URL/note fields and standard ticket controls at phone and desktop widths.

# Band-wide checking register (replaces the per-show ledger UI)

Apply supabase/06-band-ledger.sql before deploying. Migration 05 is NOT required for a fresh install of the band register. No new environment variables or PF-Com endpoint are needed.

Open Admin → Band Ledger (/admin/ledger). The register columns are Date, Payee, Category, Show, Memo, Payment, Deposit, Balance. Show is optional; all shows share ONE running balance. The show choices read the same shows table used by the existing /api/pf-com/shows feed to PF-Com. Transactions preserve a show label if that show is later deleted.

Record exactly one positive payment OR deposit per transaction. To establish an opening balance, post an Opening balance entry dated before the first transaction: deposit for positive, payment for negative. Backdated entries recompute later balances. Entries on the same date use database posting sequence. Search and show/category filters do not recalculate or isolate the band balance. All history is fetched in pages to avoid Supabase's default row limit.

This is a register of actual money movements. It does not automatically post expected ticket income, unverified expense payments, member allocations or Venmo orders. Tag a show and put receipt/Venmo details in Memo when posting the actual transaction. Ticket counts, merch inventory, show profit and payouts stay managed through the existing show features. Transfers between funds already included in the band balance are not additional income.

If migration 05 was applied, migration 06 copies explicitly posted show-ledger receipts/payments once, including void history and show associations. Original IDs prevent duplicate imports. Internal transfers are not imported because they did not change the previous band-wide cash total; review those separately if this register is intended to track only a checking account rather than all band funds. The original show ledger table is retained; no old data is deleted. Automatically derived source activity is not copied as transactions. Legacy memo text over 2,000 characters is truncated in the copy; the full original remains in the old table.

The former show ledger widget is replaced with links to the global register and a show-tag filter. Posted transactions are immutable: void with a reason and post a correction. Duplicate submissions reuse the same entry ID and cannot create a second transaction.

Smoke checks: post an opening balance and general-band payment, post receipts for two shows, verify one running balance, filter by one show without resetting balances, backdate an entry, void an entry, export CSV, and verify phone/desktop layouts. Migration/data import and visual verification must be checked in the target environment.

# Approved Venmo catch-up import

The Band Ledger now has an Import Approved Venmo Payments button. No additional SQL migration or environment variables are needed. It imports approved positive-dollar orders, including merchandise orders with no show, as deposits. Source order IDs are reused as ledger entry IDs so the existing primary key prevents duplicates across retries, concurrent requests and voided imports. Manual transactions are not overwritten.

Payee uses customer name, category reflects ticket/merch/mixed orders, show links are preserved, and memo contains order number, Venmo username, items, and fee context. Date uses submitted_at (the customer's payment confirmation), then reviewed_at, then created_at, converted to America/Denver. Deposit is expected_amount: gross approved receipt including customer service fees. It is NOT verified net Venmo proceeds. Record actual processing fees separately. No orders are approved again, inventory is not changed, and receipt emails/PF-Com sync are not rerun.

The action scans all approved orders with pagination. It skips zero-dollar orders because no deposit occurred. The result reports imported count/total and skipped counts. Rerun the button later to import newly approved orders; future approval alone does not automatically post a ledger deposit.

For a controlled server-side catch-up with the existing configured service role, scripts/import-approved-venmo.cjs uses the same importer. Preview: node --env-file=.env.local scripts/import-approved-venmo.cjs. Apply: add --apply. It only selects an actor automatically when the installation has exactly one admin account; otherwise use the authenticated UI. Output includes aggregate counts/amounts only; never share environment credentials.

# Inline category editing and bottom-row entry

Apply supabase/07-ledger-category-editing.sql after migration 06 before deploying this update. It permits category-only updates on nonvoided entries and records old/new categories, actor and timestamp in band_ledger_category_changes. Amounts, dates, payees, show links and memo remain protected; void and replace a transaction to correct those. Voided transactions cannot be reclassified. No environment changes are needed.

Click a Category cell to choose another category; it saves immediately and reports errors without losing the old selection. A stale update cannot overwrite a newer category because the server checks the previous category. Categories do not affect payments, deposits or balances. The category audit table is readable by authenticated admins and writable only through the database trigger.

The former Add Transaction panel is replaced by a blank bottom row in the register. Each editable column has a corresponding input, with an optional Show and single-line Memo. Balance is calculated; choose Save or press Enter to post. A new blank row appears after saving. The register scrolls horizontally on narrow screens and retains compact single-line posted rows with expandable memos. Entry IDs continue to prevent duplicate submissions.

# Private band media

1. Apply `supabase/08-private-media.sql` in the Supabase SQL editor. It creates the media allowlist, albums, assets, and personal favorites. The app accesses these tables through its existing server-side Supabase service role.
2. Grant the initial media admin access to an existing trusted site administrator. Replace the example email before running this in the SQL editor.

   ```sql
   insert into public.media_members (user_id, role)
   select id, 'admin' from auth.users where lower(email) = lower('admin@example.com')
   on conflict (user_id) do update set role = excluded.role;
   ```

   The media role controls library operations only. For media-only accounts, complete the site administrator rollout below.
3. Confirm that the Vercel environment has the existing `SUPABASE_SERVICE_ROLE_KEY` and the server-only `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME`. Keep the R2 bucket private. Its CORS policy should allow the site's actual origin, `PUT`, and the `Content-Type` header, and expose `ETag` so multipart uploads can be finalized. [Cloudflare R2 CORS documentation](https://developers.cloudflare.com/r2/buckets/cors/)
4. After deploying, sign in and open `/band/media`. Verify a signed-out request cannot download an original and a signed-in account outside the media allowlist gets a 403 from the media API. Create a test album, upload a small image and a video over 64 MiB, then verify preview, original download, favorite, cancellation, and deletion. Browser codec support determines which originals play in the inline video player.
5. Keep the bucket's incomplete multipart upload lifecycle rule enabled so abandoned sessions eventually clear. Files are capped at 50 GiB. Multipart upload links are signed one part at a time so long uploads can continue beyond the lifetime of an individual link. Downloads use 15-minute R2 links. Treat them as private until they expire.

## Album folders

Apply `supabase/09-media-folders.sql` after migration 08 and before deploying the album-management update. Existing albums appear under **Unfiled**. Media admins can create folders, move albums, and delete empty albums. The database blocks album deletion while it contains uploaded files or unfinished upload records.

## Media-only band accounts

1. Review which existing Supabase Auth users should retain site administrator access. Migration `supabase/10-site-admin-access.sql` automatically grants it to the trusted accounts already marked `admin` in `media_members`. Apply the migration in Supabase SQL Editor after migrations 08 and 09. Apply it immediately before deploying the corresponding code because the older application calls the original payment approval and show deletion RPCs.
2. If you have trusted site administrators outside that list, grant their existing accounts the site admin flag. Replace the example email and confirm the returned account.

   ```sql
   update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
     || '{"pocket_fuzz_site_admin": true}'::jsonb
   where lower(email) = lower('existing-admin@example.com')
   returning email;
   ```

3. Deploy to the existing Vercel project. Verify that a site admin can still open the dashboard, access the ledger and payment pages, and manage media. Check that the public show list and shopping flow still load.
4. Create one test user in **Supabase Authentication → Users**. Grant media membership with the query below, replacing the example email. The existing admin metadata flag must be absent for a media-only account.

   ```sql
   insert into public.media_members (user_id, role)
   select id, 'member'
   from auth.users
   where lower(email) = lower('band-member@example.com')
     and raw_app_meta_data -> 'pocket_fuzz_site_admin' is distinct from 'true'::jsonb
   on conflict (user_id) do nothing
   returning user_id, role;
   ```

5. Sign in at `/band/media` in a private window as that user. Verify browsing, upload, and download access. Confirm that `/admin`, `/admin/ledger`, and `/admin/venmo` refuse access, the Supabase Data API does not return private ledger rows or allow modifying staff data, and the protected RPCs deny the media-only account. Once verified, repeat the account and media grant steps for each band member. Remove the corresponding row from `media_members` to revoke media access.

## Finance dashboard

Apply migration 11 after migration 10 on a staging Supabase project and deploy a Vercel preview pointed at that project. In Supabase Auth, grant each authorized bookkeeper the boolean app metadata flag `pocket_fuzz_finance` alongside `pocket_fuzz_site_admin`. Refresh the login session after changing claims. Keep access flags in administrator-controlled app metadata. The Finance dashboard link appears in the band ledger for these users.

Quicken files are previewed in browser memory. Save only relevant rows. Check the account, vendor, direction, allocation and classification before saving. Use Excluded to discard unwanted activity. Assign the member for out-of-pocket purchases. Select a saved transaction and use Review posting to approve a band cash movement or link it to existing ledger activity. Opening balances and transfers are excluded from operating results. Ambiguous historical cash movements are shown for review. Equipment, reimbursements and annualized recurring estimates are presented separately from operating results. Excel exports reflect the active period and the viewer’s authorized records.

Validate the existing ledger balance and outstanding show reimbursements before and after migration. Verify two distinct bookkeepers cannot access each other's individual records or receipts. Verify previewing a personal workbook produces no database writes and approving the same transaction twice creates one ledger link. Apply the reviewed migration to production before enabling the dashboard there.
