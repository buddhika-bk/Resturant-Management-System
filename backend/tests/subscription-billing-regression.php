<?php

declare(strict_types=1);

use App\Pos;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

$billingShop = request('POST', '/tenant/register', [
    'name' => 'Annual Billing Shop', 'ownerName' => 'Billing Owner', 'email' => 'annual-billing@example.test',
    'password' => 'MintDemo2026!', 'password_confirmation' => 'MintDemo2026!', 'currency' => 'LKR',
], null, 201, null, '192.0.2.95');
$billingToken = request('POST', '/tenant/login', ['email' => $billingShop['email'], 'password' => 'MintDemo2026!'], null, 200, null, '192.0.2.95')['token'];
$billingBusinessId = $billingShop['businessId'];
$billingPlatform = $newAdmin['token'];
$billingCutoff = gmdate('Y-m-d\TH:i:s\Z', time() - 60);
DB::table('businesses')->where('id', $billingBusinessId)->update(['trial_ends_at' => $billingCutoff, 'renews_at' => $billingCutoff]);
$billingPlans = request('GET', '/tenant/subscription', null, $billingToken)['plans'];
$annualPlan = collect($billingPlans)->firstWhere('name', 'Enterprise');
check($annualPlan['price'] === 1499900 && $annualPlan['annualPrice'] === 14999900 && $annualPlan['fixedAnnualPrice'] === true
    && $annualPlan['annualSaving'] === 1499900 * 12 - 14999900, 'The annual quote did not use the fixed annual package price.');
$annualOrder = ['planId' => $annualPlan['id'], 'billingPeriod' => 'annual'];
$monthlyOrder = ['planId' => $annualPlan['id'], 'billingPeriod' => 'monthly'];
$checkoutRoute = '/tenant/subscription/orders';
request('POST', $checkoutRoute, $annualOrder, $cashier['token'], 403);
request('POST', $checkoutRoute, array_replace($annualOrder, ['billingPeriod' => 'weekly']), $billingToken, 422);
$annualInvoice = request('POST', $checkoutRoute, $annualOrder + ['amount' => 1], $billingToken, 201);
$monthlyInvoice = request('POST', $checkoutRoute, $monthlyOrder, $billingToken, 201);
check($annualInvoice['amount'] === $annualPlan['annualPrice'] && $annualInvoice['baseAmount'] === $annualPlan['price'] * 12
    && $annualInvoice['discountAmount'] === $annualInvoice['baseAmount'] - $annualInvoice['amount']
    && $monthlyInvoice['amount'] === $annualPlan['price'] && $annualInvoice['id'] !== $monthlyInvoice['id'], 'Orders did not retain the selected period and server price.');
check(request('POST', $checkoutRoute, $annualOrder, $billingToken, 201)['id'] === $annualInvoice['id'], 'An existing annual order was duplicated.');
check(request('GET', '/tenant/me', null, $billingToken)['business']['trialLocked'], 'Opening checkout activated a free trial.');

$planSettingsRoute = '/platform/plans/'.$annualPlan['id'];
request('PATCH', $planSettingsRoute, ['annualDiscountPercent' => 100], $billingPlatform, 422);
$updatedBillingPlan = request('PATCH', $planSettingsRoute, ['annualPrice' => null, 'annualDiscountPercent' => 20], $billingPlatform);
check($updatedBillingPlan['fixedAnnualPrice'] === false && $updatedBillingPlan['annualPrice'] === intdiv($annualPlan['price'] * 12 * 80 + 50, 100), 'Clearing the fixed annual price did not fall back to the annual discount.');
check($updatedBillingPlan['annualPrice'] < $annualPlan['annualPrice']
    && request('POST', $checkoutRoute, $annualOrder, $billingToken, 201)['amount'] === $annualInvoice['amount'], 'Changing a plan discount repriced an existing order.');

$transferRoute = '/tenant/subscription/invoices/'.$annualInvoice['id'].'/bank-transfer';
$billingToday = CarbonImmutable::now('Asia/Colombo')->toDateString();
$transfer = ['reference' => 'QA-ANNUAL-BANK', 'transferredAt' => $billingToday];
request('POST', $transferRoute, $transfer, $trialToken, 404);
request('POST', $transferRoute, $transfer, $billingToken);
$annualInvoiceRoute = '/platform/invoices/'.$annualInvoice['id'];
$verifiedTransfer = ['status' => 'paid', 'paymentMethod' => 'bank_transfer', 'reference' => $transfer['reference'], 'paidAt' => $billingToday];
$expectedAnnualEnd = CarbonImmutable::now('Asia/Colombo')->addMonthsNoOverflow(12)->timestamp;
$annualPaid = request('PATCH', $annualInvoiceRoute, $verifiedTransfer, $billingPlatform);
$activeBilling = request('GET', '/tenant/subscription', null, $billingToken);
check($activeBilling['status'] === 'active' && $activeBilling['planName'] === $annualPlan['name'] && $activeBilling['billingPeriod'] === 'annual'
    && $activeBilling['renewsAt'] === $annualPaid['subscriptionPaidThrough'] && abs(strtotime($activeBilling['renewsAt']) - $expectedAnnualEnd) <= 5, 'Verified annual payment did not activate twelve calendar months.');
check(request('PATCH', $annualInvoiceRoute, $verifiedTransfer, $billingPlatform)['subscriptionPaidThrough'] === $annualPaid['subscriptionPaidThrough'], 'Replaying payment verification extended the subscription twice.');
request('PATCH', $annualInvoiceRoute, ['status' => 'void', 'reason' => 'QA reversal'], $billingPlatform, 422);

$januaryEnd = CarbonImmutable::now('Asia/Colombo')->addYears(2)->startOfYear()->endOfMonth()->setTime(17, 0);
DB::table('businesses')->where('id', $billingBusinessId)->update(['renews_at' => Pos::date($januaryEnd->toIso8601String())]);
$monthlyPaid = request('PATCH', '/platform/invoices/'.$monthlyInvoice['id'], array_replace($verifiedTransfer, ['reference' => 'QA-MONTHLY-BANK']), $billingPlatform);
check($monthlyPaid['subscriptionPaidThrough'] === Pos::date($januaryEnd->addMonthsNoOverflow(1)->toIso8601String())
    && request('GET', '/tenant/subscription', null, $billingToken)['billingPeriod'] === 'monthly', 'Monthly renewal lost prepaid time or overflowed February.');

$nextPlan = collect($billingPlans)->firstWhere('name', 'Growth');
$switchInvoice = request('POST', $checkoutRoute, ['planId' => $nextPlan['id'], 'billingPeriod' => 'monthly'], $billingToken, 201);
$expectedSwitchEnd = CarbonImmutable::now('Asia/Colombo')->addMonthsNoOverflow(1)->timestamp;
$switched = request('PATCH', '/platform/invoices/'.$switchInvoice['id'], array_replace($verifiedTransfer, ['reference' => 'QA-PLAN-SWITCH']), $billingPlatform);
check(abs(strtotime($switched['subscriptionPaidThrough']) - $expectedSwitchEnd) <= 5
    && request('GET', '/tenant/subscription', null, $billingToken)['planId'] === $nextPlan['id'], 'A different plan inherited the prior plan term.');

fwrite(STDOUT, "PASS: monthly and annual subscription quotes, bank transfer renewal, period persistence and calendar boundaries.\n");
