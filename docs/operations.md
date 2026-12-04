# MintPOS operations

## Architecture and identities

React/Vite serves the web experience for each portal. Authentication tokens are scoped to either the provider or a business and expire server-side. Tenant and optional device identities determine which database records and stores each request may access. The Laravel modular monolith stores the audit, financial and stock records. A native register records permitted offline sales in SQLite and retries the same sale and batch identities against the API. Android Keystore protects locally retained authorizations and the register verifies an RSA-signed lease before offline checkout.

The local environment uses SQLite and synthetic data. Production deployments need PHP 8.3 or later with the `pdo_mysql` and OpenSSL extensions, a private MySQL 8 database, TLS termination, and writable Laravel storage. Use web and API routing on the same origin for the portals. Point `/api/` to Laravel's `public/index.php` and serve `web/dist/` with an `index.html` fallback for `/platform`, `/register`, and `/super-admin/login`. Configure `APP_ENV=production`, `APP_DEBUG=false`, `APP_URL`, a unique `APP_KEY`, the `DB_*` connection values, and `LEASE_PRIVATE_KEY_PATH` via the host's secret store. Store the lease signing key with read access limited to the API process and restrict mobile release builds to an HTTPS endpoint.

### Core records

```mermaid
erDiagram
    PLANS ||--o{ BUSINESSES : licenses
    BUSINESSES ||--o{ STORES : operates
    BUSINESSES ||--o{ USERS : employs
    BUSINESSES ||--o{ PRODUCTS : lists
    BUSINESSES ||--o{ CUSTOMERS : serves
    BUSINESSES ||--o{ INVOICES : receives
    STORES ||--o{ DEVICES : registers
    STORES ||--o{ CASH_SESSIONS : opens
    STORES ||--o{ INVENTORY_BALANCES : holds
    PRODUCTS ||--o{ INVENTORY_BALANCES : quantifies
    PRODUCTS ||--o{ STOCK_MOVEMENTS : tracks
    CASH_SESSIONS ||--o{ SALES : reconciles
    CASH_SESSIONS ||--o{ CASH_MOVEMENTS : records
    SALES ||--|{ SALE_ITEMS : contains
    SALES ||--|{ PAYMENTS : records
    SALES ||--o{ REFUNDS : corrects
    DEVICES ||--o{ SYNC_BATCHES : uploads
```

On a fresh production database run `composer install --no-dev --prefer-dist --optimize-autoloader`, `php artisan migrate --force`, and `php artisan mint:admin` to provision the first platform administrator. Create a signing key using `php artisan mint:lease-key` if provisioning has supplied a secured output location. Use a fresh signing key for each environment. Establish how devices refresh authorization before rotating a key. Demo seeding is restricted to local and test environments.

## Financial and subscription behavior

- Store money as integer minor units and track quantities to three decimal places. Checkout applies line discounts before calculating line-level tax and totals. Physical products affect stock and services have no stock movement.
- Dashboard net sales include tax and subtract refunded amounts from the date of the original sale. The payment mix shows gross tender collected, after cash change. Product performance shows line revenue before refunds. Dates and dashboard windows use the business timezone.
- Cash, card and bank transfer tender can be recorded at checkout. Automatic card capture, payment-provider reconciliation, automatic subscription collection, and market-specific tax or e-invoicing require provider and jurisdiction decisions.
- The current business roles have predefined permissions. Custom permission sets and a customer credit ledger are pending product decisions.
- Store access and subscription access are separate. The default grace period is seven days, and plans can configure shorter offline access independently. An active offline lease can allow checkout until it expires. Reconnect to receive the latest device and business state. Pending local transactions are preserved when access expires or is revoked.
- Newly registered businesses and new Super Admin-created trial workspaces have a single 14-day trial clock. Access enforcement uses the server clock on each request. Trial expiry has no grace period. Business operations pause at the deadline, while sign-in, subscription status for owners, and recovery of eligible offline sales remain available. Offline trial leases end by the trial deadline.
- Paid trial activation applies a confirmed invoice for the same business. Super Admins and Finance staff can verify a transfer and activate the workspace. Activation records the linked invoice and paid-through date and creates a platform audit entry.
- Subscription invoices use bank transfers. Super Admins configure the receiving account in **Finance**. Finance totals group invoices by currency. Owners can open checkout and order details and report transfers on their own unpaid invoices during trial recovery. A reported transfer stays pending until verified against bank records.
- Platform Managers can onboard businesses and manage their operational status. Super Admins manage Manager and Finance accounts. Staff role changes, account deactivation, and password resets revoke existing sessions for that staff member. A platform user who changes their own email or password keeps the current session.
- A Super Admin can assign an active plan from **Businesses → Change plan**. The change keeps the business status, trial deadline, renewal date, and invoice history. Trial access continues through the original deadline and paid activation still requires a confirmed payment. The audit log records the previous and new plans.
- The demo uses LKR, Asia/Colombo, example pricing and example product taxes. Confirm the operating currency, tax and receipt requirements, commercial plans, credit-sale policy, and hardware support before launch.

## Recovering a register or handling a sync exception

1. In the Android app, open the sync panel and record the sale UUID, status, and server message. Preserve the device and its local data until the case is resolved.
2. In the tenant console, use **Devices** to inspect the device and sync history. Compare the sale snapshot, product price and stock movement with the expected store records.
3. For a recoverable stock conflict, reconcile the actual stock with a reason and retry the pending transaction using its original identity. Escalate invalid price snapshots or authorization mismatches for review and retention. Never re-enter a pending receipt as a replacement sale while its cloud status is uncertain.
4. To retire a terminal, recover pending sales first, revoke the device in the tenant console, and reconcile the last cash session.

## Release and recovery acceptance

Before a controlled launch, verify MySQL migrations and financial reconciliation with production-like data, test Android on supported hardware through restart, disconnect, lease expiry and reconnect, and exercise the approved printer and scanner models. Run meaningful performance and tenant isolation checks. Restore an encrypted MySQL backup to staging and confirm sales, leases and stock reconcile. Configure monitored health checks, API errors, sync conflicts, billing errors and backup failures. Establish retention, payment and privacy requirements and obtain operational sign-off from platform administrators, owners and cashiers.

## Web visual assets

The web portals use Hugeicons Stroke Rounded through `@hugeicons/react` and `@hugeicons/core-free-icons`. The built-in ImageGen tool produced the source for `web/public/register-illustration.webp` with this prompt.

> Generate a premium 3D product illustration for the right-side banner of MintPOS, a retail operations dashboard. A single compact point-of-sale register with dark emerald touchscreen, a receipt paper gently curled out to the right, small retail shopping bag with mint handles and two stylized pale mint translucent discs. Eye-level isometric 3/4 composition, balanced silhouette, sophisticated product photography with soft shape bevels, hazy studio shadows, understated subtle visual depth. All objects fully inside central 62% of the horizontal canvas, no borders. Matte pale pistachio mint #ddf7eb seamless solid background and pale mint floor, emerald and white details. One or two abstract concentric mint rings in background, restrained. No logos, no text, no numbers, no people. Wide landscape crop with generous breathing room.
