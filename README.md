# MintPOS

MintPOS is a smart navy-blue restaurant and retail workspace, platform administration console, and Android register based on the attached multi-tenant SaaS specification. The React web app serves shop sign-in at `/` and Super Admin sign-in at `/super-admin/login`. Both use the Laravel `/api/v1` API. The Android register uses React Native, native SQLite storage, Android Keystore-backed credential storage, and signed offline authorization.

## Start the Windows demo

Install Node.js 22, PHP 8.2 or later with PDO SQLite and OpenSSL, and Composer. From the project root run the following command.

```powershell
powershell -ExecutionPolicy Bypass -File .\start-mintpos.ps1 -Open
```

The launcher migrates the local SQLite database, seeds an empty database, and starts both services on the loopback interface. It prints the **Business workspace**, **Super Admin sign-in**, and **MintPOS API** addresses. If the default web or API port is occupied, the launcher picks available ports and connects the web app to the MintPOS API. Use the addresses printed by the launcher. The links in this guide use the default port `5173`.

If npm reports `EPERM` on `esbuild.exe`, rerun the launcher. When web dependencies are missing, the launcher stops the MintPOS web build process before reinstalling them. If Windows still reports a lock, close any MintPOS development terminal or restart Windows and run the launcher again.

All accounts in this table use the synthetic demo password `MintDemo2026!`.

| Account | Sign-in email | Workspace |
|---|---|---|
| Business owner | `owner@mintpos.test` | Mint Market |
| Cashier | `cashier@mintpos.test` | Colombo Flagship |
| Kitchen staff | `kitchen@mintpos.test` | Kitchen display, Colombo Flagship |
| Super Admin | `admin@mintpos.test` | Platform console |

In the local Android app use `http://10.0.2.2:8000` on a standard emulator, or `http://127.0.0.1:8000` after `adb reverse tcp:8000 tcp:8000` on a connected Android phone. If the launcher prints a different API port, replace the emulator port or the second `tcp:8000` in the `adb reverse` command with that port. Sign in with the cashier account and register ID `mint-register-01`. See [Android setup](mobile/README.md) for the native build and offline flow.

### Try a demo restaurant

1. On the shop sign-in page, choose **Try the demo**.
2. Choose **Restaurant**, **Bar and restaurant**, **Juice bar**, or **Café or coffee shop**.
3. The selected restaurant opens on its sample dashboard. Each type has its own menu built from recipes, ingredient stock, bottled drinks, staff, nine days of orders, and open tickets on **Kitchen display**. Try **Point of sale** to place an order and print the bill and KOT. Use **Demo restaurants** in the demo sidebar to switch types. Changes you make stay in the selected demo workspace.

The picker is available in local development with the original demo seed. For a local MySQL copy of the demo, set `POS_DEMO_TEMPLATES=true` in `backend/.env`, clear the Laravel config cache, and rerun the launcher to apply migrations. Set `POS_DEMO_TEMPLATES=false` to disable the templates in local development.

## Register a business and manage its free trial

1. Open [Business registration](http://127.0.0.1:5173/register). Enter the business and owner details, then choose **Create trial workspace**.
2. The business gets a default store and 14 days of feature access. Staff added to the business share the same end date. The workspace displays the deadline in the business timezone.
3. When the trial ends, the workspace pauses automatically. After sign-in, the business sees how to regain access. Products, sales, and settings are preserved.

## Compare plans and pay for a subscription

| Package | Monthly | Annual | What it includes |
| --- | --- | --- | --- |
| Starter | LKR 4,999 | LKR 49,998 | POS billing for dine in, takeaway and delivery; bill and KOT printing; kitchen display; Food menu and Beverages menu; products and stock; customers and customer credit; sales reports; cash finance summary. 1 outlet, 5 staff logins. |
| Growth | LKR 9,999 | LKR 99,999 | Everything in Starter, plus recipes with automatic ingredient deduction, food cost and low-ingredient alerts, suppliers with purchase orders, goods received, bills and payments, full accounting with the chart of accounts, and invoices and quotations. 5 outlets, 25 staff logins. |
| Enterprise | LKR 14,999 | LKR 149,999 | Everything in Growth, plus HR and payroll (EPF/ETF), customer loyalty points, and advanced tax and finance reports. 25 outlets, 100 staff logins. |

Pages and buttons for features outside a shop's package are hidden, and the server refuses them. During the 14-day trial a shop can use every feature. The shop's **Subscription** page shows each package's feature list and a **Compare packages** table.

1. In [Super Admin → Finance](http://127.0.0.1:5173/platform#billing), choose **Set up bank transfer** and save your receiving account. In **Plans**, set each plan’s **Feature tier**, monthly price and **Annual price**. If **Annual price** is blank, the annual price is 12 monthly payments less the **Annual discount (%)**.
2. In the shop’s **Subscription** page, choose **Monthly** or **Annual**, select a plan, and open **Checkout**. After transferring the displayed amount, submit the reference and transfer date. An expired trial can open the same checkout from the paused workspace screen.
3. In **Super Admin → Finance**, verify the transfer against the bank statement and select **Record bank transfer**. The shop receives the selected paid plan for the purchased term. A renewal on the same plan adds the purchased term after the existing paid-through date. A different plan starts on payment confirmation.
4. For a manually created invoice for a trial shop, use **Activate paid** after recording payment. Choose the invoice, plan, and paid-through date. The owner can select **Check access** to reopen the workspace.

The registration form starts a real trial workspace, while the demo store picker opens sample data.

To assign a different plan, sign in as Super Admin and open **Businesses → Change plan** for the shop. Select an active plan and save. The change appears in the platform **Audit log**. The shop keeps its existing trial or paid status and renewal date. A trial shop still uses **Activate paid** after a payment is recorded.

## Manage platform accounts

- Open [**Profile**](http://127.0.0.1:5173/platform#profile) to edit your name, sign-in email, or password. Email and password changes require your current password and sign you out of other sessions.
- As Super Admin, open [**Platform staff**](http://127.0.0.1:5173/platform#platform-staff), select **Add user**, and choose **Platform Manager** or **Finance**. The new user signs in at the platform console. Use **Edit** to update details, reset a password, or disable sign-in.
- Platform Managers onboard shops and manage business status. Finance staff manage subscription invoices, verify bank transfers, and activate paid access. Super Admins control staff access, bank account settings, and manual plan assignments.
- Use the sun or moon button to switch between light and dark mode on the web. The Android register also offers a light/dark switch. The choice is saved on the current browser or device.

## Personalize a shop

Sign in as a business owner or admin, then open **Settings → Shop branding**.

1. Select **Choose logo**, select a PNG, JPEG, or WebP image, then **Save logo**. The limit is 512 KiB and 2048 × 2048 pixels. Trial shops can upload, replace, or remove their logo.
2. Once the shop has an active paid plan, choose **Solid** or **Gradient** under **Theme colors**. Pick colors visually or enter a six-digit HEX value or RGB values from 0 to 255. The preview updates as you type. Select **Apply theme** to save the workspace colors.
3. Select **Restore default colors** to return to the default navy palette while keeping the uploaded logo. The workspace footer shows WebPoint attribution.

The shop logo and business name appear together at the top left of the workspace. Branding belongs to the shop and appears for its staff after they refresh or sign in. The Android register uses the same branding after syncing.

## Business workflows

- Use **Cash sessions** to open a drawer, record cash in or out, and reconcile counted cash on close.
- Use **Point of sale** to search or scan a product, add a customer or line discount, record split tender, and print the receipt. The server calculates the prices, taxes and cash change before committing a web sale.
- Use **Sales** to find completed transactions and issue authorized full or partial refunds. The original sale stays available for reconciliation.
- Use **Products** for merchandise, services, prices, costs and tax rates. Use **Inventory** for store-level stock, adjustments, counts, transfers, and movement history.
- Use **Customers**, **Team**, **Stores**, **Devices**, **Reports**, and **Settings** to manage operations. Device diagnostics show sync conflicts and rejection details.
- In the **Platform console**, onboard a business, manage plans and entitlements, record billing events, change account access with a reason, and review the audit log.

## Shop finance and accounting

Starter shops can open **Finance summary** to review cash activity and profit and loss for a date range. In **Customers → View customer**, use **Add credit balance** to record a prior balance and **Receive payment** to record partial or full settlement.

Growth and Enterprise shops can open [**Accounting**](http://127.0.0.1:5173/#accounting). Owners, business admins and Accountant users can post transactions. Business-wide Viewer users can review reports. To add an accountant, open **Team** and choose **Accountant** with all-store access.

1. Review **Accounts** and add any accounts your business needs. In **General ledger**, enter your reviewed opening cash, bank, inventory and other balances using balanced journal entries. Use **Import POS history** for existing sales and refunds in date ranges of up to 31 days. Choose opening balances and an import cutoff together to avoid counting the same activity twice.
2. Open **Workspace → Invoices** or **Workspace → Quotations** and select products from the catalogue. Set quantities, unit prices, line discounts, and warranty terms. Quotations retain those terms when converted to an invoice. Open a document and choose **Download PDF** to save a branded A4 copy. Use the POS register for sales that should update stock.
3. For an invoice, use **Cash**, **Card**, or **Bank transfer** to record a payment already received. Choose **Credit** when the customer will pay later. Open **Workspace → Customers → View customer** to see what each customer owes and add an opening balance for prior debt. Use **Receive payment** on an outstanding invoice to record full or partial payments.
4. Add suppliers in Accounting before entering bills or purchase orders. Convert a purchase order to a bill or record a paid expense from Accounting. Use **Banking** to record transfers and reconcile each account against a statement.
5. Use **Reports** for profit and loss, balance sheet, trial balance, receivables aging and payables aging. Export reports as CSV. Open documents for printing. Use a reversal to correct posted transactions and keep their history.
6. Enterprise shops can use **Accounting → Reports** to review detailed cash flow and sales tax liability, record tax payments, and export the reports.

New POS sales, including offline sales after sync, post to the ledger automatically. Card tender goes to Card clearing, and noncash refunds go to POS refunds payable until settled. The ledger uses the cost saved on each sale for cost of goods sold. Record opening inventory value and vendor purchases to make stock values meaningful. To receive or count stock quantities, use the Inventory workspace.

Super Admin **Finance** also shows monthly subscription collections and overdue balances by currency.

## Restaurant operations

To keep data in MySQL, run `powershell -ExecutionPolicy Bypass -File .\setup-restaurant-db.ps1` once before the launcher. The script creates the `resturant_db` schema and builds all of its tables. See [MySQL setup](docs/mysql-setup.md).

- **Recipes and ingredient stock (Growth and above).** In **Products**, add raw materials with type **Product**. Tick **Ingredient** and set a unit such as kg, l or pcs. Ingredients are hidden from the register. Then add a menu item with type **Recipe** and list the quantity of each ingredient used in one portion. Each recipe sale deducts those quantities from the outlet's stock. Its cost of goods sold comes from the ingredient costs. The register shows how many portions the current stock can make. A negative stock adjustment, such as spoilage, posts to **5100 Food wastage and spoilage**.
- **Point of sale and KOT.** At the register, choose **Dine in**, **Takeaway** or **Delivery**. Add a table number and a kitchen note if needed. Completing the sale prints the customer bill and the KOT (kitchen order ticket) together on 80 mm paper. You can reprint either one from the receipt.
- **Kitchen display.** Each sale that contains a recipe or kitchen item creates a KOT ticket on **Kitchen display**. To show the board on a separate kitchen screen, open [/kitchen-display](http://127.0.0.1:5173/kitchen-display) and sign in with the kitchen account. Tickets move through **New → Preparing → Ready → Served**. The board refreshes every 5 seconds, plays a chime for new orders, and highlights tickets older than 10 or 20 minutes.
- **Suppliers.** Open **Suppliers** to keep each supplier's contact person, phone, VAT/TIN number and payment terms. Under **Edit items**, list what the supplier provides and the agreed price, and mark one preferred supplier per item.
  1. **Purchase orders.** Choose **New purchase order**, pick the supplier, outlet and items, and save it as a draft or mark it as sent. Choose **Print** for an A4 copy to hand or send to the supplier.
  2. **Goods received.** When the delivery arrives, choose **Receive** on the order and enter the quantities delivered. Part deliveries are allowed. Use **Receive goods** for a purchase with no order, such as a market purchase, which can also be paid on the spot. Each goods received note (GRN) adds the stock to the outlet, updates the item's average cost so recipe costs follow purchase prices, and creates a supplier bill (Dr 1200 Inventory, Cr 2000 Accounts payable). The bill also appears in Accounting payables.
  3. **Payments.** Open a supplier and choose **Pay supplier**. The payment settles the oldest bills first (Dr 2000 Accounts payable, Cr the cash or bank account you choose). The supplier page shows open bills, overdue amounts and a statement you can export.
  4. **Reorder.** The **Reorder** tab lists items at or below their low-stock level at an outlet, grouped by preferred supplier. Choose **Create purchase order** to order the suggested quantities.

  Owners, admins, managers and inventory staff can order and receive goods. Supplier payments need an owner, admin or accountant with access to all stores. Supplier management is included in the Growth and Enterprise packages.
- **Menu: Food menu and Beverages.** Open **Menu**. It has two tabs:
  - **Food menu** lists each dish with its ingredients and the amount used per portion. It also shows the food cost (the sum of the ingredient costs), the sell price, the profit, the cost %, how many portions the current stock can make, and sales over the last 30 days.
  - **Beverages** lists bottled drinks and made-to-order drinks. For each drink it shows the buy price, the last goods received (supplier, date and cost), the sell price, the profit, stock on hand, the low-stock level and the status. Drinks received from a supplier on a GRN are added to stock automatically, and their buy price updates to the moving average.

  To add an item, choose **Add food item**, **Add bottled beverage** or **Add made-to-order drink**. For a dish or a made-to-order drink, add each ingredient and the amount used. The form shows the total cost, profit and cost % while you type. Each sale deducts those amounts from ingredient stock. When an ingredient is at or below its low-stock level, or fewer than 5 portions are left, the **Menu** page shows an alert that the ingredients needed to make those items are low in stock. The bell in the header shows the same alert. **Order ingredients** opens the supplier reorder list.
- **Chart of accounts.** **Accounting → Chart of accounts** lists the standard chart grouped by section and group, with balances: Assets 1000–1590, Liabilities 2000–2500, Equity 3000–3300, Income 4000–4900 and Expenses 5000–6900. POS sales, ingredient usage, write-offs and payroll all post into it.
- **HR and payroll (Enterprise).** **HR & payroll** keeps employee records. **Run payroll** posts a monthly journal using basic salary plus allowances, EPF at 8% employee and 12% employer, and ETF at 3%. **Mark paid** settles salaries payable from a bank account.

## Customer loyalty

On Enterprise or during the trial, open **Workspace → Loyalty** to view a customer’s points and transaction history. A business owner or admin can set the amount spent to earn a point and the value of each point redeemed. Attach a customer at the POS register to earn points. A cashier can redeem available points on an online sale. Returns adjust the points from the original sale.

## Manual development

On the first run from `backend/`, install dependencies with `composer install`, copy `.env.example` to `.env`, and create the empty file `database/database.sqlite`. Run `php artisan key:generate`, `php artisan migrate --seed` and `php artisan mint:lease-key`. With XAMPP on Windows, the signing-key command may need `--openssl-config=C:/xampp/php/extras/ssl/openssl.cnf`.

```sh
# Terminal 1, backend/
php -S 127.0.0.1:8000 -t public public/index.php

# Terminal 2, web/
npm ci
npm run dev
```

The web app detects demo shop availability from the API. `MINTPOS_API_ORIGIN` overrides the Vite development proxy target. Run `npm run build` in `web/` to produce static assets in `web/dist/`, and `npm run typecheck` in `mobile/` to check the register source.

Run `php tests/regression.php` in `backend/` to exercise tenant isolation, payments and refunds, stock counts, cash variance, subscription access, and signed offline synchronization against an isolated SQLite database.

## Integration and deployment

- [MySQL import and setup](docs/mysql-setup.md) explains how to import `MintPOS_MySQL.sql` in MySQL Workbench and connect Laravel to that schema.
- [OpenAPI contract](docs/openapi.yaml) describes the API, including idempotent sales and signed Android sync.
- [Operations notes](docs/operations.md) document commercial assumptions, the MySQL deployment path, reconciliation, and production acceptance work.
