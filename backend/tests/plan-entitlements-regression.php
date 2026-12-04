<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;

$tiers = collect(request('GET', '/platform/plans', null, $newAdmin['token']))
    ->filter(fn ($plan) => in_array($plan['name'], ['Starter', 'Growth', 'Enterprise'], true))->keyBy('tier');
check($tiers->count() === 3, 'The seeded plan tiers have not been configured.');
$starterFeatures = $tiers['starter']['features'];
check($starterFeatures['finance'] && $starterFeatures['customerCredit'] && ! $starterFeatures['accounting'] && ! $starterFeatures['documents'], 'Starter includes the wrong features.');
check($tiers['growth']['features']['accounting'] && $tiers['growth']['features']['documents'] && ! $tiers['growth']['features']['loyalty'], 'Growth includes the wrong features.');
check($tiers['enterprise']['features']['advancedAccounting'] && $tiers['enterprise']['features']['loyalty'], 'Enterprise is missing advanced features.');

$retailBusinessId = $book['businessId'];
$currentFeatures = request('GET', '/tenant/me', null, $bookToken)['business']['features'];
check($currentFeatures['advancedAccounting'] && $currentFeatures['loyalty'], 'The active free trial is missing features.');
$planPath = "/platform/businesses/$retailBusinessId/subscription-plan";
DB::table('businesses')->where('id', $retailBusinessId)->update([
    'subscription_status' => 'active', 'trial_ends_at' => null, 'renews_at' => gmdate('Y-m-d\TH:i:s\Z', time() + 86400),
]);
request('PATCH', $planPath, ['planId' => $tiers['starter']['id'], 'reason' => 'Starter gating test'], $newAdmin['token']);
check(request('GET', '/tenant/me', null, $bookToken)['business']['features'] === $starterFeatures, 'The session did not receive the new Starter entitlements.');
check($starterFeatures['kitchen'] && ! $starterFeatures['suppliers'] && ! $starterFeatures['recipes'] && ! $starterFeatures['hr'] && ! $starterFeatures['loyalty']
    && $tiers['growth']['features']['suppliers'] && $tiers['growth']['features']['recipes'] && ! $tiers['growth']['features']['hr']
    && $tiers['enterprise']['features']['hr'] && $tiers['enterprise']['features']['loyalty'], 'Restaurant package features are split incorrectly.');
check($tiers['starter']['price'] === 499900 && $tiers['growth']['price'] === 999900 && $tiers['enterprise']['price'] === 1499900
    && $tiers['starter']['annualPrice'] === 4999800 && $tiers['growth']['annualPrice'] === 9999900 && $tiers['enterprise']['annualPrice'] === 14999900, 'Package prices are wrong.');
request('GET', '/tenant/suppliers', null, $bookToken, 403);
request('GET', '/tenant/hr/employees', null, $bookToken, 403);
request('GET', '/tenant/finance/summary', null, $bookToken);
request('GET', "$accounting/accounts", null, $bookToken, 403);
request('GET', "$accounting/documents?kind=invoice", null, $bookToken, 403);
request('POST', "$accounting/documents", $retailInput + ['kind' => 'estimate'], $bookToken, 403);
request('GET', "$accounting/documents/{$fromQuote['id']}", null, $bookToken, 403);

$starterCredit = request('POST', $creditPath, ['date' => $bookToday, 'amount' => 1000], $bookToken, 201);
$starterBalance = request('GET', $creditPath, null, $bookToken)['balance'];
$differentCustomer = request('POST', '/tenant/customers', ['name' => 'Different Credit Customer'], $bookToken, 201);
$starterPayment = ['date' => $bookToday, 'amount' => 400, 'paymentMethod' => 'cash'];
request('POST', "$accounting/customers/{$differentCustomer['id']}/credit/{$starterCredit['id']}/payments", $starterPayment, $bookToken, 404);
request('POST', "$creditPath/{$starterCredit['id']}/payments", $starterPayment, $bookToken, 201, 'starter-credit-collection');
request('POST', "$creditPath/{$starterCredit['id']}/payments", $starterPayment, $bookToken, 201, 'starter-credit-collection');
check(request('GET', $creditPath, null, $bookToken)['balance'] === $starterBalance - 400, 'Starter credit collection failed or posted twice.');

request('PATCH', $planPath, ['planId' => $tiers['growth']['id'], 'reason' => 'Growth gating test'], $newAdmin['token']);
request('GET', "$accounting/accounts", null, $bookToken);
request('GET', "$accounting/documents/{$fromQuote['id']}", null, $bookToken);
request('GET', "$accounting/reports/advanced", null, $bookToken, 403);
request('PATCH', $planPath, ['planId' => $tiers['enterprise']['id'], 'reason' => 'Enterprise gating test'], $newAdmin['token']);
request('GET', "$accounting/reports/advanced", null, $bookToken);
fwrite(STDOUT, "PASS: plan entitlements, tier changes, trial access, and Starter credit collection.\n");
