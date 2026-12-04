<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;

// Restaurant operations: recipe-based ingredient stock, kitchen order tickets, chart of accounts, write-offs and payroll.
$restaurantBusinessId = $book['businessId'];
$restaurantOriginalPlan = DB::table('businesses')->where('id', $restaurantBusinessId)->value('plan_id');
DB::table('businesses')->where('id', $restaurantBusinessId)->update(['plan_id' => DB::table('plans')->where('tier', 'enterprise')->value('id')]);
$restaurantStoreId = request('GET', '/tenant/me', null, $bookToken)['stores'][0]['id'];

$rice = request('POST', '/tenant/products', ['name' => 'Basmati rice', 'sku' => 'ING-RICE', 'type' => 'product', 'unit' => 'kg',
    'ingredient' => true, 'price' => 0, 'cost' => 60000, 'taxBps' => 0, 'stock' => 10, 'storeId' => $restaurantStoreId], $bookToken, 201);
$chicken = request('POST', '/tenant/products', ['name' => 'Chicken', 'sku' => 'ING-CHICKEN', 'type' => 'product', 'unit' => 'kg',
    'ingredient' => true, 'price' => 0, 'cost' => 180000, 'taxBps' => 0, 'stock' => 2, 'storeId' => $restaurantStoreId], $bookToken, 201);
check($rice['ingredient'] === true && $rice['unit'] === 'kg' && $rice['stock'] === 10, 'Ingredient fields were not saved.');
request('POST', '/tenant/products', ['name' => 'Bad recipe', 'sku' => 'BAD-1', 'type' => 'service', 'price' => 100,
    'recipe' => [['ingredientId' => $rice['id'], 'qty' => 1]]], $bookToken, 422);

$biryani = request('POST', '/tenant/products', ['name' => 'Chicken biryani', 'sku' => 'MENU-BIRYANI', 'type' => 'recipe', 'category' => 'Rice',
    'price' => 150000, 'taxBps' => 0, 'recipe' => [['ingredientId' => $rice['id'], 'qty' => 0.25], ['ingredientId' => $chicken['id'], 'qty' => 0.2]]], $bookToken, 201);
check($biryani['kitchen'] === true && count($biryani['recipe']) === 2 && $biryani['stock'] === 10 && $biryani['recipeCost'] === 51000,
    'Menu item portions or recipe cost were wrong: '.json_encode($biryani));
request('POST', '/tenant/products', ['name' => 'Self recipe', 'sku' => 'MENU-SELF', 'type' => 'recipe', 'price' => 100,
    'recipe' => [['ingredientId' => $biryani['id'], 'qty' => 1]]], $bookToken, 422);

$openDrawer = collect(request('GET', "/tenant/cash?storeId=$restaurantStoreId", null, $bookToken))->first(fn ($session) => $session['status'] === 'open');
if (! $openDrawer) {
    request('POST', '/tenant/cash', ['storeId' => $restaurantStoreId, 'opening' => 0], $bookToken, 201);
}
request('POST', '/tenant/sales', ['uuid' => 'sell-ingredient', 'storeId' => $restaurantStoreId,
    'items' => [['productId' => $rice['id'], 'qty' => 1]], 'payments' => [['method' => 'cash', 'amount' => 0]]], $bookToken, 422);

$journalCount = DB::table('accounting_journals')->where('business_id', $restaurantBusinessId)->where('source', 'pos_sale')->count();
$dinner = request('POST', '/tenant/sales', ['uuid' => 'restaurant-dinner', 'storeId' => $restaurantStoreId, 'orderType' => 'dine_in',
    'tableLabel' => 'T4', 'kitchenNote' => 'Less spicy', 'items' => [['productId' => $biryani['id'], 'qty' => 3]],
    'payments' => [['method' => 'cash', 'amount' => 450000]]], $bookToken, 201);
check($dinner['orderType'] === 'dine_in' && $dinner['tableLabel'] === 'T4' && $dinner['kitchenOrder']['status'] === 'new'
    && $dinner['kitchenOrder']['items'][0]['qty'] === 3 && $dinner['kitchenOrder']['note'] === 'Less spicy'
    && str_starts_with($dinner['kitchenOrder']['number'], 'KOT-'), 'The sale did not create a kitchen order ticket: '.json_encode($dinner));
$stockAfter = collect(request('GET', "/tenant/products?storeId=$restaurantStoreId", null, $bookToken))->keyBy('id');
check($stockAfter[$rice['id']]['stock'] === 9.25 && $stockAfter[$chicken['id']]['stock'] === 1.4 && $stockAfter[$biryani['id']]['stock'] === 7,
    'Ingredients were not deducted by recipe quantity.');
$saleJournal = DB::table('accounting_journals')->where('business_id', $restaurantBusinessId)->where('source', 'pos_sale')->where('source_id', (string) $dinner['id'])->first();
$cogs = DB::table('accounting_lines')->join('accounting_accounts', 'accounting_accounts.id', '=', 'accounting_lines.account_id')
    ->where('journal_id', $saleJournal->id)->where('accounting_accounts.code', '5000')->value('debit');
check((int) $cogs === 153000 && DB::table('accounting_journals')->where('business_id', $restaurantBusinessId)->where('source', 'pos_sale')->count() === $journalCount + 1,
    'Menu item cost of sales did not use ingredient costs.');
request('POST', '/tenant/sales', ['uuid' => 'too-much-chicken', 'storeId' => $restaurantStoreId,
    'items' => [['productId' => $biryani['id'], 'qty' => 8]], 'payments' => [['method' => 'cash', 'amount' => 1200000]]], $bookToken, 409);

$kitchenEmail = 'kitchen-'.bin2hex(random_bytes(3)).'@example.com';
request('POST', '/tenant/users', ['name' => 'Head chef', 'email' => $kitchenEmail, 'role' => 'kitchen', 'password' => 'KitchenPass2026!',
    'storeId' => $restaurantStoreId], $bookToken, 201);
$chefToken = request('POST', '/tenant/login', ['email' => $kitchenEmail, 'password' => 'KitchenPass2026!'])['token'];
$board = request('GET', '/tenant/kitchen/orders', null, $chefToken);
check(collect($board['orders'])->contains('id', $dinner['kitchenOrder']['id']), 'The kitchen display did not show the new ticket.');
request('GET', '/tenant/products', null, $chefToken, 403);
request('PATCH', "/tenant/kitchen/orders/{$dinner['kitchenOrder']['id']}", ['status' => 'cooking'], $chefToken, 422);
$preparing = request('PATCH', "/tenant/kitchen/orders/{$dinner['kitchenOrder']['id']}", ['status' => 'preparing'], $chefToken);
$ready = request('PATCH', "/tenant/kitchen/orders/{$dinner['kitchenOrder']['id']}", ['status' => 'ready'], $chefToken);
check($preparing['startedAt'] !== null && $ready['readyAt'] !== null && $ready['status'] === 'ready', 'Kitchen status timestamps were not recorded.');
request('PATCH', "/tenant/kitchen/orders/{$dinner['kitchenOrder']['id']}", ['status' => 'served'], $chefToken);
check(! collect(request('GET', '/tenant/kitchen/orders', null, $chefToken)['orders'])->contains('id', $dinner['kitchenOrder']['id'])
    && collect(request('GET', '/tenant/kitchen/orders?status=served', null, $chefToken)['orders'])->contains('id', $dinner['kitchenOrder']['id']),
    'Served tickets should leave the active kitchen board.');
check(request('GET', '/tenant/kitchen/orders?status=all', null, $other['token'])['orders'] === [], 'Kitchen tickets leaked to another business.');

request('POST', '/tenant/inventory', ['storeId' => $restaurantStoreId, 'productId' => $chicken['id'], 'quantity' => -0.5, 'reason' => 'Spoiled'], $bookToken, 201);
$chart = request('GET', '/tenant/accounting/chart', null, $bookToken);
$chartAccounts = collect($chart['sections'])->flatMap(fn ($section) => collect($section['groups'])->flatMap(fn ($group) => collect($group['accounts'])->map(fn ($account) => $account + ['group' => $group['name']])))->keyBy('code');
check(count($chart['sections']) === 5 && $chartAccounts['1200']['group'] === 'Current assets' && $chartAccounts['1500']['group'] === 'Non-current assets'
    && $chartAccounts['5100']['balance'] === 90000 && $chartAccounts['5000']['group'] === 'Cost of sales', 'Chart of accounts grouping or write-off balance was wrong.');
request('POST', '/tenant/accounting/accounts', ['code' => '6950', 'name' => 'Linen hire', 'type' => 'expense', 'category' => 'Current assets'], $bookToken, 422);
$linen = request('POST', '/tenant/accounting/accounts', ['code' => '6950', 'name' => 'Linen hire', 'type' => 'expense', 'category' => 'Operating expenses'], $bookToken, 201);
check($linen['category'] === 'Operating expenses', 'A custom account did not keep its chart group.');

request('POST', '/tenant/hr/payroll', ['period' => '2026-11', 'date' => '2026-11-30'], $bookToken, 422);
$cook = request('POST', '/tenant/hr/employees', ['code' => 'EMP-001', 'name' => 'Nimal Perera', 'designation' => 'Cook', 'department' => 'Kitchen',
    'basicSalary' => 6000000, 'allowances' => 1000000, 'joinedOn' => '2026-01-15'], $bookToken, 201);
request('POST', '/tenant/hr/employees', ['code' => 'EMP-001', 'name' => 'Duplicate', 'basicSalary' => 100], $bookToken, 422);
request('POST', '/tenant/hr/employees', ['code' => 'EMP-002', 'name' => 'Kamala Silva', 'designation' => 'Steward', 'basicSalary' => 4000000], $bookToken, 201);
request('GET', '/tenant/hr/employees', null, $cashier['token'], 403);
$run = request('POST', '/tenant/hr/payroll', ['period' => '2026-11', 'date' => '2026-11-30',
    'adjustments' => [['employeeId' => $cook['id'], 'overtime' => 500000, 'deductions' => 200000]]], $bookToken, 201, 'payroll-2026-11');
check($run['gross'] === 11500000 && $run['epf_employee'] === 880000 && $run['epf_employer'] === 1320000 && $run['etf'] === 330000
    && $run['net'] === 11500000 - 880000 - 200000, 'Payroll EPF, ETF or net pay was miscalculated: '.json_encode($run));
request('POST', '/tenant/hr/payroll', ['period' => '2026-11', 'date' => '2026-11-30'], $bookToken, 409);
$bank = collect(request('GET', '/tenant/accounting/accounts', null, $bookToken))->firstWhere('code', '1010');
request('POST', "/tenant/hr/payroll/{$run['id']}/pay", ['date' => '2026-11-30', 'accountId' => $bank['id']], $bookToken);
request('POST', "/tenant/hr/payroll/{$run['id']}/pay", ['date' => '2026-11-30', 'accountId' => $bank['id']], $bookToken, 409);
$payroll = request('GET', '/tenant/hr/payroll', null, $bookToken);
check($payroll['runs'][0]['status'] === 'paid' && count($payroll['runs'][0]['lines']) === 2, 'Payroll payment status was not saved.');
$afterPayroll = collect(collect(request('GET', '/tenant/accounting/chart', null, $bookToken)['sections'])
    ->flatMap(fn ($section) => collect($section['groups'])->flatMap(fn ($group) => $group['accounts'])))->keyBy('code');
check($afterPayroll['6100']['balance'] === 11500000 && $afterPayroll['2300']['balance'] === 0 && $afterPayroll['2310']['balance'] === 2200000
    && $afterPayroll['2320']['balance'] === 330000 && $afterPayroll['1310']['balance'] === -200000, 'Payroll was not reflected in the chart of accounts.');
$trial = request('GET', '/tenant/accounting/reports', null, $bookToken)['trialBalance'];
check($trial['debit'] === $trial['credit'], 'The trial balance does not balance after restaurant postings.');

DB::table('businesses')->where('id', $restaurantBusinessId)->update(['plan_id' => $restaurantOriginalPlan]);
fwrite(STDOUT, "PASS: recipe ingredient deduction, menu cost of sales, kitchen order tickets and kitchen display, chart of accounts groups, stock write-offs, and payroll posting.\n");
