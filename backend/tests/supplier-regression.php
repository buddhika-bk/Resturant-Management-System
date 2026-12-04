<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;

// Supplier management: directory, supplied items, purchase orders, goods received, moving-average cost,
// accounts payable bills, supplier payments, permissions and tenant isolation.
$options = request('GET', '/tenant/purchasing/options', null, $bookToken);
$today = $options['today'];
check($options['canPay'] === true && count($options['accounts']) > 0 && collect($options['products'])->contains('id', $rice['id'])
    && ! collect($options['products'])->contains('id', $biryani['id']), 'Purchasing options did not list stocked items and payment accounts.');

$supplier = request('POST', '/tenant/suppliers', ['name' => 'Lanka Fresh Produce', 'contactPerson' => 'Nuwan', 'category' => 'Dry goods',
    'phone' => '0771234567', 'paymentTerms' => 14], $bookToken, 201, 'supplier-create');
check(str_starts_with($supplier['code'], 'SUP-') && $supplier['paymentTerms'] === 14 && $supplier['contactPerson'] === 'Nuwan', 'The supplier was not saved: '.json_encode($supplier));
request('POST', '/tenant/suppliers', ['name' => 'Lanka Fresh Produce'], $bookToken, 422);
request('PATCH', "/tenant/suppliers/{$supplier['id']}", ['notes' => 'Delivers Monday and Thursday'], $bookToken);

$items = request('PUT', "/tenant/suppliers/{$supplier['id']}/products", ['items' => [
    ['productId' => $rice['id'], 'unitCost' => 58000, 'preferred' => true], ['productId' => $chicken['id'], 'unitCost' => 175000],
]], $bookToken);
check(count($items) === 2 && $items[0]['name'] === 'Basmati rice' && $items[0]['preferred'], 'Supplier items were not saved.');
request('PUT', "/tenant/suppliers/{$supplier['id']}/products", ['items' => [['productId' => $biryani['id'], 'unitCost' => 1]]], $bookToken, 422);

$order = request('POST', '/tenant/purchase-orders', ['supplierId' => $supplier['id'], 'storeId' => $restaurantStoreId, 'orderDate' => $today,
    'lines' => [['productId' => $rice['id'], 'quantity' => 10, 'unitCost' => 58000], ['productId' => $chicken['id'], 'quantity' => 5, 'unitCost' => 175000]]], $bookToken, 201, 'lpo-1');
check($order['status'] === 'draft' && $order['total'] === 1455000 && str_starts_with($order['number'], 'LPO-'), 'The purchase order was not created: '.json_encode($order));
[$riceLine, $chickenLine] = $order['lines'];
request('POST', "/tenant/purchase-orders/{$order['id']}/receive", ['date' => $today, 'lines' => [['lineId' => $riceLine['id'], 'quantity' => 1]]], $bookToken, 409);
check(request('POST', "/tenant/purchase-orders/{$order['id']}/send", [], $bookToken)['status'] === 'ordered', 'The purchase order was not sent.');

$apBefore = (int) DB::table('accounting_lines')->join('accounting_accounts', 'accounting_accounts.id', '=', 'accounting_lines.account_id')
    ->where('accounting_accounts.business_id', $restaurantBusinessId)->where('accounting_accounts.code', '2000')->sum(DB::raw('credit - debit'));
$receipt = request('POST', "/tenant/purchase-orders/{$order['id']}/receive", ['date' => $today, 'supplierInvoice' => 'INV-778',
    'lines' => [['lineId' => $riceLine['id'], 'quantity' => 10], ['lineId' => $chickenLine['id'], 'quantity' => 2]]], $bookToken, 201, 'grn-1');
check(str_starts_with($receipt['number'], 'GRN-') && $receipt['total'] === 930000 && $receipt['balance'] === 930000 && $receipt['billId'] > 0,
    'The goods received note was wrong: '.json_encode($receipt));
request('POST', "/tenant/purchase-orders/{$order['id']}/receive", ['date' => $today, 'lines' => [['lineId' => $chickenLine['id'], 'quantity' => 4]]], $bookToken, 422);
check(request('GET', "/tenant/purchase-orders/{$order['id']}", null, $bookToken)['status'] === 'partial', 'A partly received order was not marked partial.');

$stock = collect(request('GET', "/tenant/products?storeId=$restaurantStoreId", null, $bookToken))->keyBy('id');
$riceCost = (int) DB::table('products')->where('id', $rice['id'])->value('cost');
check($stock[$rice['id']]['stock'] === 19.25 && $stock[$chicken['id']]['stock'] === 2.9 && $riceCost === 58961,
    'Received stock or moving-average cost was wrong: '.$riceCost.' '.json_encode([$stock[$rice['id']]['stock'], $stock[$chicken['id']]['stock']]));
$apAfter = (int) DB::table('accounting_lines')->join('accounting_accounts', 'accounting_accounts.id', '=', 'accounting_lines.account_id')
    ->where('accounting_accounts.business_id', $restaurantBusinessId)->where('accounting_accounts.code', '2000')->sum(DB::raw('credit - debit'));
check($apAfter - $apBefore === 930000, 'The goods received note did not post to accounts payable.');
check(collect(request('GET', '/tenant/accounting/documents?kind=bill', null, $bookToken))->contains('id', $receipt['billId']), 'The supplier bill is missing from Accounting.');

$listed = collect(request('GET', '/tenant/suppliers', null, $bookToken))->firstWhere('id', $supplier['id']);
check($listed['balance'] === 930000 && $listed['openOrders'] === 1 && $listed['itemCount'] === 2 && $listed['purchases30'] === 930000, 'Supplier totals were wrong: '.json_encode($listed));

request('POST', "/tenant/suppliers/{$supplier['id']}/payments", ['date' => $today, 'amount' => 2000000, 'accountId' => $bank['id']], $bookToken, 422);
$payment = request('POST', "/tenant/suppliers/{$supplier['id']}/payments", ['date' => $today, 'amount' => 500000, 'accountId' => $bank['id'], 'reference' => 'CHQ 1001'], $bookToken, 201, 'pay-supplier-1');
check($payment['balance'] === 430000 && count($payment['allocations']) === 1, 'The supplier payment was not allocated.');
$replayed = request('POST', "/tenant/suppliers/{$supplier['id']}/payments", ['date' => $today, 'amount' => 500000, 'accountId' => $bank['id'], 'reference' => 'CHQ 1001'], $bookToken, 201, 'pay-supplier-1');
check($replayed['balance'] === 430000, 'Replaying a supplier payment paid twice.');

check(request('POST', "/tenant/purchase-orders/{$order['id']}/cancel", [], $bookToken)['status'] === 'received', 'Closing a partly received order failed.');
request('POST', "/tenant/purchase-orders/{$order['id']}/receive", ['date' => $today, 'lines' => [['lineId' => $chickenLine['id'], 'quantity' => 1]]], $bookToken, 409);

$market = request('POST', '/tenant/goods-receipts', ['supplierId' => $supplier['id'], 'storeId' => $restaurantStoreId, 'date' => $today,
    'paidFromAccountId' => $bank['id'], 'lines' => [['productId' => $rice['id'], 'quantity' => 1, 'unitCost' => 60000]]], $bookToken, 201, 'grn-direct');
check($market['purchaseOrderId'] === null && $market['paid'] === 60000 && $market['balance'] === 0, 'A paid direct purchase was not settled.');

$detail = request('GET', "/tenant/suppliers/{$supplier['id']}", null, $bookToken);
check($detail['balance'] === 430000 && count($detail['receipts']) === 2 && count($detail['bills']) === 1 && end($detail['statement'])['balance'] === 430000
    && min(array_column($detail['statement'], 'balance')) >= 0 && $detail['notes'] === 'Delivers Monday and Thursday', 'The supplier statement was wrong: '.json_encode($detail['statement']));

request('GET', '/tenant/suppliers', null, $chefToken, 403);
request('GET', "/tenant/suppliers/{$supplier['id']}", null, $demos['cafe']['token'], 404);
$trial = request('GET', '/tenant/accounting/reports', null, $bookToken)['trialBalance'];
check($trial['debit'] === $trial['credit'], 'The trial balance does not balance after supplier postings.');

fwrite(STDOUT, "PASS: supplier directory and items, purchase orders, partial goods receiving, moving-average cost, payables bills, supplier payments, permissions and isolation.\n");
