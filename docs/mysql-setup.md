# Connect MintPOS to MySQL on Windows

MySQL Server stores your data. MySQL Workbench connects to that server so you can import and inspect it. Laravel connects directly to the same server using the settings in `backend/.env`.

## Quick setup: the restaurant database (`resturant_db`)

From the project root, run this command in PowerShell. It asks for your MySQL password, which it never stores on the command line.

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-restaurant-db.ps1
```

The script does the following:

1. Creates the `resturant_db` schema with `utf8mb4`.
2. Points `backend/.env` at it. Your previous settings are kept in `backend/.env.before-mysql`.
3. Builds every table from the migrations and loads the restaurant demo data.
4. Writes `Resturant_DB_MySQL.sql`, an export you can open in Workbench.

If the script reports that `MySQL80` is stopped, open PowerShell as Administrator, run `Start-Service MySQL80`, and then run the script again. To use another account, add `-User mintpos_app`. To leave out the demo data, add `-NoSeed`.

Schema names cannot safely contain spaces in the Laravel connection settings. That is why the database is called `resturant_db` and not "resturant DB". When the script finishes, refresh **Schemas** in Workbench to see it.

The manual steps below are only needed if you import an existing SQL file instead.

## 1. Connect Workbench to MySQL Server

1. Open **MySQL Workbench** and select your local MySQL connection. If you need to add one, click **+** next to **MySQL Connections**.
2. Use **Standard TCP/IP**, hostname `127.0.0.1`, and port `3306` for a default local instance. Enter your MySQL username. Workbench will ask for that MySQL account’s password.
3. Click **Test Connection**, then open the connection. If Workbench cannot reach the server, open Windows **Services** and check that the MySQL service is running. Its name is commonly `MySQL80`.

## 2. Import the database file

1. Open a SQL tab in Workbench and run the following command using the lightning-bolt button. If `mintpos` already exists and contains tables, use a different unused schema name and use that name throughout this guide.

   ```sql
   CREATE DATABASE mintpos CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

2. Select **Server → Data Import** and choose **Import from Self-Contained File**.
3. Browse to `F:\WebPoint\Software\mobile pos app\MintPOS_MySQL.sql`.
4. Set **Default Target Schema** to `mintpos` and click **Start Import**. Wait for **Import Progress** to report completion.
5. Refresh **Schemas** in the sidebar. Expand `mintpos` → **Tables**. You should see `businesses`, `products`, `sales`, `users`, and the other MintPOS tables. Run these queries to check the imported rows.

   ```sql
   SELECT COUNT(*) AS product_count FROM mintpos.products;
   SELECT COUNT(*) AS sale_count FROM mintpos.sales;
   ```

The SQL file contains the schema and saved MintPOS records at the time of export, including account password hashes. Store it with your other database backups. Users sign in again after switching because the export starts with an empty access-token table. Any later changes made in SQLite must be transferred before switching if you want them in MySQL. [MySQL Workbench import documentation](https://dev.mysql.com/doc/workbench/en/wb-admin-export-import-management.html)

## 3. Choose the MySQL account Laravel will use

Use a MySQL account that already has access to `mintpos`, or create a separate application account. To create one, run this in Workbench while connected as a MySQL administrator. Replace the example password before running it.

```sql
CREATE USER 'mintpos_app'@'127.0.0.1' IDENTIFIED BY 'replace-with-your-own-password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
ON mintpos.* TO 'mintpos_app'@'127.0.0.1';
```

## 4. Point Laravel at MySQL

1. Open the live file `F:\WebPoint\Software\mobile pos app\backend\.env` in your editor. Replace the `DB_` connection settings with this block. Use the same host, port, schema name, username, and password as your MySQL connection.

   ```dotenv
   DB_CONNECTION=mysql
   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_DATABASE=mintpos
   DB_USERNAME=mintpos_app
   DB_PASSWORD="replace-with-your-own-password"
   ```

   The MySQL username and password are separate from your MintPOS email and password. Keep the existing `APP_KEY` and device lease settings. If `.env` already sets `DB_URL`, remove that entry to use the individual settings above. [Laravel database configuration](https://laravel.com/docs/12.x/database)

2. Use the following PowerShell commands to clear Laravel’s saved configuration and check the connection.

   ```powershell
   Set-Location -LiteralPath 'F:\WebPoint\Software\mobile pos app\backend'
   php artisan config:clear
   php artisan db:show
   php artisan migrate:status
   ```

   `db:show` should report the MySQL connection and the `mintpos` schema. `migrate:status` should mark the imported migrations as **Ran**. The launcher applies any newer migrations marked **Pending**. If you see an access error, test the same MySQL account in Workbench and confirm the schema privileges and password.

3. Use the Windows launcher to start or reopen MintPOS.

   ```powershell
   Set-Location -LiteralPath 'F:\WebPoint\Software\mobile pos app'
   powershell -ExecutionPolicy Bypass -File .\start-mintpos.ps1 -Open
   ```

4. Open the business workspace and sign in again with an account from the imported database. Check that the catalogue and sales history are present. For the demo owner, use `owner@mintpos.test` with the demo password `MintDemo2026!`. [Business workspace](http://127.0.0.1:5173/) · [Platform console](http://127.0.0.1:5173/platform)

To return to your SQLite data, set `DB_CONNECTION=sqlite`, remove the MySQL `DB_DATABASE` value, and run `php artisan config:clear` again. The SQLite file is `backend/database/database.sqlite`.
