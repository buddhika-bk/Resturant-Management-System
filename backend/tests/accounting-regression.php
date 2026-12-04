<?php

use App\AccountingLedger;
use App\Pos;
use Illuminate\Support\Facades\DB;

$accounting = '/tenant/accounting';
$bookEmail = 'books@example.test';
$bookPassword = 'MintDemo2026!';
$book = request('POST', '/tenant/register', ['name' => 'Accounting regression books', 'ownerName' => 'Finance Owner',
    'email' => $bookEmail, 'password' => $bookPassword, 'password_confirmation' => $bookPassword, 'currency' => 'LKR'], null, 201, null, '192.0.2.91');
$bookToken = request('POST', '/tenant/login', ['email' => $bookEmail, 'password' => $bookPassword], null, 200, null, '192.0.2.91')['token'];
$posOwnerToken = request('POST', '/tenant/login', ['email' => 'owner@mintpos.test', 'password' => 'MintDemo2026!'], null, 200, null, '192.0.2.92')['token'];
$bookBusiness = DB::table('businesses')->find($book['businessId']);
$bookToday = AccountingLedger::localDate($bookBusiness);
$bank = request('GET', "$accounting/accounts", null, $bookToken);
$codes = collect($bank)->keyBy('code');
$bankId = $codes['1010']['id'];
$cashId = $codes['1000']['id'];
$equityId = $codes['3100']['id'];
$expense = request('POST', "$accounting/accounts", ['code' => '6050', 'name' => 'Rent', 'type' => 'expense'], $bookToken, 201);
request('GET', "$accounting/accounts", null, $cashier['token'], 403);

$opening = ['date' => $bookToday, 'memo' => 'Opening balance', 'lines' => [['accountId' => $bankId, 'debit' => 500000], ['accountId' => $equityId, 'credit' => 500000]]];
$unbalanced = $opening;
$unbalanced['lines'][1]['credit']--;
request('POST', "$accounting/journals", $unbalanced, $bookToken, 422);
$openingEntry = request('POST', "$accounting/journals", $opening, $bookToken, 201, 'ledger-opening');
check(request('POST', "$accounting/journals", $opening, $bookToken, 201, 'ledger-opening') === $openingEntry, 'Opening balance was posted twice.');
request('PATCH', '/tenant/settings', ['currency' => 'USD'], $bookToken, 422);

$customer = request('POST', '/tenant/customers', ['name' => 'Accounts Customer'], $bookToken, 201);
$supplier = request('POST', "$accounting/suppliers", ['name' => 'Rent Supplier'], $bookToken, 201);
$estimate = request('POST', "$accounting/documents", ['kind' => 'estimate', 'date' => $bookToday, 'customerId' => $customer['id'],
    'lines' => [['accountId' => $codes['4000']['id'], 'description' => 'Service', 'amount' => 10000, 'taxAmount' => 1000]]], $bookToken, 201);
check($estimate['journalId'] === null, 'An estimate was posted to the ledger before conversion.');
$invoice = request('POST', "$accounting/documents/{$estimate['id']}/convert", ['date' => $bookToday], $bookToken, 201);
check($invoice['balance'] === 11000 && $invoice['convertedFromId'] === $estimate['id'], 'Estimate conversion produced the wrong invoice.');
request('GET', "$accounting/documents/{$invoice['id']}", null, $posOwnerToken, 404);
$payment = ['date' => $bookToday, 'amount' => 5000, 'bankAccountId' => $bankId];
$part = request('POST', "$accounting/documents/{$invoice['id']}/payments", $payment, $bookToken, 201, 'credit-receipt');
check($part['balance'] === 6000 && $part['status'] === 'partial', 'Partial payment did not update the invoice.');
check(request('POST', "$accounting/documents/{$invoice['id']}/payments", $payment, $bookToken, 201, 'credit-receipt') === $part, 'Retried receipt was duplicated.');
request('POST', "$accounting/documents/{$invoice['id']}/payments", array_replace($payment, ['amount' => 6001]), $bookToken, 422);

$purchase = request('POST', "$accounting/documents", ['kind' => 'purchase_order', 'date' => $bookToday, 'supplierId' => $supplier['id'],
    'lines' => [['accountId' => $expense['id'], 'description' => 'Rent', 'amount' => 2000]]], $bookToken, 201);
$bill = request('POST', "$accounting/documents/{$purchase['id']}/convert", ['date' => $bookToday], $bookToken, 201);
$paidBill = request('POST', "$accounting/documents/{$bill['id']}/payments", array_replace($payment, ['amount' => 1000]), $bookToken, 201);
check($paidBill['balance'] === 1000, 'Supplier payment did not reduce bill balance.');
$expenseDoc = request('POST', "$accounting/documents", ['kind' => 'expense', 'date' => $bookToday, 'bankAccountId' => $bankId,
    'lines' => [['accountId' => $expense['id'], 'description' => 'Direct purchase', 'amount' => 500]]], $bookToken, 201);
check($expenseDoc['status'] === 'paid', 'Direct purchase should be recorded as paid.');

$aged = request('GET', "$accounting/aging?asOf=$bookToday", null, $bookToken);
check($aged['receivables']['total'] === 6000 && $aged['payables']['total'] === 1000, 'Aging does not agree with unpaid documents.');
$statements = request('GET', "$accounting/reports?from=$bookToday&to=$bookToday", null, $bookToken);
check($statements['trialBalance']['debit'] === $statements['trialBalance']['credit'] &&
    $statements['balanceSheet']['assets'] === $statements['balanceSheet']['liabilitiesAndEquity'] &&
    $statements['profitAndLoss']['netIncome'] === 7500, 'The financial statements do not balance or misstate net income.');

request('POST', "$accounting/bank/transfers", ['date' => $bookToday, 'fromAccountId' => $bankId, 'toAccountId' => $cashId, 'amount' => 1000], $bookToken, 201);
$bankRegister = request('GET', "$accounting/bank/register?accountId=$bankId&from=$bookToday&to=$bookToday", null, $bookToken);
check($bankRegister['closing'] === 502500, 'Bank register includes an incorrect transfer or document payment total.');
$candidate = request('GET', "$accounting/bank/reconciliations?accountId=$bankId&statementDate=$bookToday", null, $bookToken);
$statementInput = ['accountId' => $bankId, 'statementDate' => $bookToday, 'endingBalance' => $bankRegister['closing'], 'lineIds' => array_column($candidate['unreconciledEntries'], 'id')];
request('POST', "$accounting/bank/reconciliations", array_replace($statementInput, ['endingBalance' => 1]), $bookToken, 422);
request('POST', "$accounting/bank/reconciliations", $statementInput, $bookToken, 201);
check(request('GET', "$accounting/bank/reconciliations?accountId=$bankId", null, $bookToken)['unreconciledEntries'] === [], 'Statement reconciliation left selected entries uncleared.');

$updated = request('POST', "$accounting/documents/{$invoice['id']}/payments/{$part['payments'][0]['id']}/reverse", ['date' => $bookToday, 'reason' => 'Reverse test receipt'], $bookToken);
check($updated['balance'] === 11000, 'Receipt reversal did not restore the outstanding amount.');
$voided = request('POST', "$accounting/documents/{$invoice['id']}/void", ['date' => $bookToday, 'reason' => 'Void test invoice'], $bookToken);
check($voided['status'] === 'void', 'Document reversal did not void the invoice.');

$ownerBooks = DB::table('businesses')->find($owner['business']['id']);
$ownerToday = AccountingLedger::localDate($ownerBooks);
$posJournals = request('GET', "$accounting/journals?from=$ownerToday&to=$ownerToday", null, $posOwnerToken);
check(collect($posJournals)->contains('source', 'pos_sale') && collect($posJournals)->contains('source', 'pos_refund'), 'POS sales and refunds did not post to the ledger.');
$posImport = ['from' => $ownerToday, 'to' => $ownerToday];
request('POST', "$accounting/import-pos", $posImport, $posOwnerToken, 403);
DB::table('businesses')->where('id', $ownerBooks->id)->update(['subscription_status' => 'active', 'renews_at' => gmdate('Y-m-d\TH:i:s\Z', time() + 86400)]);
request('POST', "$accounting/import-pos", $posImport, $posOwnerToken);
check(request('POST', "$accounting/import-pos", $posImport, $posOwnerToken)['posted'] === 0, 'Reimporting the same POS records duplicated ledger postings.');

request('POST', '/tenant/users', ['name' => 'Bookkeeper', 'email' => 'bookkeeper@example.test', 'role' => 'accountant', 'password' => $bookPassword], $bookToken, 201);
$bookkeeper = request('POST', '/tenant/login', ['email' => 'bookkeeper@example.test', 'password' => $bookPassword], null, 200, null, '192.0.2.93');
request('GET', "$accounting/reports", null, $bookkeeper['token']);
request('POST', "$accounting/accounts", ['code' => '6090', 'name' => 'Fees', 'type' => 'expense'], $bookkeeper['token'], 201);
request('POST', '/tenant/users', ['name' => 'Read only', 'email' => 'read-books@example.test', 'role' => 'viewer', 'password' => $bookPassword], $bookToken, 201);
$readBooks = request('POST', '/tenant/login', ['email' => 'read-books@example.test', 'password' => $bookPassword], null, 200, null, '192.0.2.94');
request('GET', "$accounting/reports", null, $readBooks['token']);
request('POST', "$accounting/accounts", ['code' => '6091', 'name' => 'Blocked', 'type' => 'expense'], $readBooks['token'], 403);

$retailProduct = request('POST', '/tenant/products', [
    'name' => 'Receipt printer', 'sku' => 'RECEIPT-QA', 'type' => 'product', 'price' => 9999, 'taxBps' => 1500, 'stock' => 12,
], $bookToken, 201);
$documentProducts = request('GET', "$accounting/products", null, $bookToken);
check(collect($documentProducts)->contains('id', $retailProduct['id']), 'The retail product was missing from the quotation catalogue.');
$retailInput = ['date' => $bookToday, 'customerId' => $customer['id'], 'lines' => [[
    'productId' => $retailProduct['id'], 'quantity' => 1.25, 'unitPrice' => 9999, 'discount' => 499, 'warranty' => '12 months',
]]];
$retailQuote = request('POST', "$accounting/documents", $retailInput + ['kind' => 'estimate', 'paymentMethod' => 'card'], $bookToken, 201);
check($retailQuote['subtotal'] === 12000 && $retailQuote['tax'] === 1800 && $retailQuote['total'] === 13800
    && $retailQuote['journalId'] === null && $retailQuote['payments'] === [] && $retailQuote['paymentMethod'] === 'card', 'A quotation did not retain product totals or the preferred tender.');

$invalidDiscount = $retailInput;
$invalidDiscount['lines'][0]['discount'] = 12500;
request('POST', "$accounting/documents", $invalidDiscount + ['kind' => 'invoice'], $bookToken, 422);
$crossTenantProduct = request('GET', '/tenant/products', null, $posOwnerToken)[0];
$foreignProduct = $retailInput;
$foreignProduct['lines'][0]['productId'] = $crossTenantProduct['id'];
request('POST', "$accounting/documents", $foreignProduct + ['kind' => 'invoice'], $bookToken, 422);
request('PATCH', "/tenant/products/{$retailProduct['id']}", ['name' => 'Repriced model', 'price' => 30000, 'taxBps' => 0], $bookToken);
$fromQuote = request('POST', "$accounting/documents/{$retailQuote['id']}/convert", ['date' => $bookToday, 'paymentMethod' => 'credit'], $bookToken, 201);
$snapshot = $fromQuote['lines'][0];
check($fromQuote['balance'] === 13800 && $fromQuote['journalId'] && $snapshot['productName'] === 'Receipt printer'
    && $snapshot['sku'] === 'RECEIPT-QA' && (float) $snapshot['quantity'] === 1.25 && $snapshot['unitPrice'] === 9999
    && $snapshot['discount'] === 499 && $snapshot['warranty'] === '12 months', 'Conversion changed the quoted product terms.');

foreach (['cash' => '1000', 'card' => '1020', 'bank_transfer' => '1010'] as $method => $accountCode) {
    $paidInvoiceInput = $retailInput + ['kind' => 'invoice', 'paymentMethod' => $method, 'paymentReference' => 'PAY-REF'];
    $paidInvoice = request('POST', "$accounting/documents", $paidInvoiceInput, $bookToken, 201, "retail-$method");
    check($paidInvoice['status'] === 'paid' && $paidInvoice['balance'] === 0 && count($paidInvoice['payments']) === 1
        && $paidInvoice['payments'][0]['bankAccountId'] === $codes[$accountCode]['id'] && $paidInvoice['payments'][0]['paymentMethod'] === $method
        && $paidInvoice['payments'][0]['reference'] === 'PAY-REF', 'A paid invoice did not record its payment in the matching account.');
    check(request('POST', "$accounting/documents", $paidInvoiceInput, $bookToken, 201, "retail-$method") === $paidInvoice, 'Retrying a paid invoice duplicated the invoice or its payment.');
}
check(request('GET', '/tenant/products', null, $bookToken)[0]['stock'] === $retailProduct['stock'], 'Accounting invoices changed POS stock.');

$creditPath = "$accounting/customers/{$customer['id']}/credit";
$creditEntry = ['date' => $bookToday, 'amount' => 2500, 'reference' => 'PRIOR-BALANCE'];
request('POST', $creditPath, $creditEntry, $readBooks['token'], 403);
request('GET', $creditPath, null, $cashier['token'], 403);
request('GET', $creditPath, null, $posOwnerToken, 404);
$openingCredit = request('POST', $creditPath, $creditEntry, $bookToken, 201, 'prior-customer-debt');
check($openingCredit['balance'] === 2500 && $openingCredit['lines'][0]['accountId'] === $equityId && $openingCredit['paymentMethod'] === 'credit', 'Opening credit was posted to the wrong account.');
check(request('POST', $creditPath, $creditEntry, $bookToken, 201, 'prior-customer-debt') === $openingCredit, 'Retrying the opening credit duplicated the balance.');
$creditSummary = request('GET', $creditPath, null, $readBooks['token']);
check($creditSummary['balance'] === 16300 && count($creditSummary['invoices']) === 2, 'The customer balance includes the wrong invoices.');
$openingPaymentPath = "$accounting/documents/{$openingCredit['id']}/payments";
$alternateBank = request('POST', "$accounting/accounts", ['code' => '1015', 'name' => 'Second bank', 'type' => 'asset', 'banking' => true], $bookToken, 201);
$openingPaid = request('POST', $openingPaymentPath, [
    'date' => $bookToday, 'amount' => 2500, 'paymentMethod' => 'bank_transfer', 'bankAccountId' => $alternateBank['id'],
], $bookToken, 201);
check($openingPaid['payments'][0]['bankAccountId'] === $alternateBank['id'], 'The bank transfer was posted to the wrong deposit account.');
check(request('GET', $creditPath, null, $bookToken)['balance'] === 13800, 'Payment did not reduce the customer balance.');
request('POST', "$openingPaymentPath/{$openingPaid['payments'][0]['id']}/reverse", ['date' => $bookToday, 'reason' => 'Reversed test transfer'], $bookToken);
check(request('GET', $creditPath, null, $bookToken)['balance'] === 16300, 'Reversing a payment did not restore the customer balance.');
request('POST', "$accounting/documents/{$openingCredit['id']}/void", ['date' => $bookToday, 'reason' => 'Void test opening balance'], $bookToken);
check(request('GET', $creditPath, null, $bookToken)['balance'] === 13800, 'Voided credit stayed on the customer balance.');

fwrite(STDOUT, "PASS: double-entry accounting, estimate and purchase order conversion, AR/AP payments, statements, bank reconciliation, POS posting, reversals and idempotency.\n");
fwrite(STDOUT, "PASS: product quotations, invoice settlement methods, and individual customer credit.\n");
