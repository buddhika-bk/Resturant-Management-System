<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;

$loyaltyBusinessId = $book['businessId'];
$loyaltyPlanId = DB::table('plans')->where('tier', 'enterprise')->value('id');
$loyaltyOriginalPlan = DB::table('businesses')->where('id', $loyaltyBusinessId)->value('plan_id');
DB::table('businesses')->where('id', $loyaltyBusinessId)->update(['plan_id' => $loyaltyPlanId]);
$loyaltyStoreId = request('GET', '/tenant/me', null, $bookToken)['stores'][0]['id'];
$loyaltyCustomer = request('POST', '/tenant/customers', ['name' => 'Loyalty customer'], $bookToken, 201);
$loyaltyCustomerId = $loyaltyCustomer['id'];
$loyaltyPath = "/tenant/loyalty/customers/$loyaltyCustomerId";
$loyaltyProduct = request('POST', '/tenant/products', [
    'name' => 'Loyalty test service', 'sku' => 'TEST-LOYALTY', 'type' => 'service', 'price' => 15000, 'taxBps' => 1000,
], $bookToken, 201);
$loyaltyProductId = $loyaltyProduct['id'];
request('PUT', '/tenant/loyalty', ['enabled' => true, 'earnStep' => 10000, 'redeemValue' => 500], $bookToken);
request('GET', '/tenant/loyalty/customers/1', null, $bookToken, 404);
request('POST', '/tenant/cash', ['storeId' => $loyaltyStoreId, 'opening' => 5000], $bookToken, 201);

$earnLoyalty = ['uuid' => 'earn-loyalty', 'storeId' => $loyaltyStoreId, 'customerId' => $loyaltyCustomerId,
    'items' => [['productId' => $loyaltyProductId, 'qty' => 3]], 'payments' => [['method' => 'cash', 'amount' => 49500]]];
$earnedSale = request('POST', '/tenant/sales', $earnLoyalty, $bookToken, 201);
check($earnedSale['loyaltyEarned'] === 4 && request('GET', $loyaltyPath, null, $bookToken)['balance'] === 4, 'Customer points were not earned on the pre-tax sale amount.');
request('POST', '/tenant/sales', $earnLoyalty, $bookToken, 201);
check(request('GET', $loyaltyPath, null, $bookToken)['balance'] === 4, 'A repeated sale awarded duplicate points.');

$redeemLoyalty = ['uuid' => 'redeem-loyalty', 'storeId' => $loyaltyStoreId, 'customerId' => $loyaltyCustomerId, 'loyaltyPoints' => 3,
    'items' => [['productId' => $loyaltyProductId, 'qty' => 2]], 'payments' => [['method' => 'cash', 'amount' => 31350]]];
request('POST', '/tenant/sales', array_replace($redeemLoyalty, ['loyaltyPoints' => 5]), $bookToken, 422);
request('POST', '/tenant/sales', array_replace($redeemLoyalty, ['customerId' => null]), $bookToken, 422);
$redeemedSale = request('POST', '/tenant/sales', $redeemLoyalty, $bookToken, 201);
check($redeemedSale['loyaltyDiscount'] === 1500 && $redeemedSale['total'] === 31350 && $redeemedSale['tax'] === 2850
    && $redeemedSale['loyaltyRedeemed'] === 3 && $redeemedSale['loyaltyEarned'] === 2, 'The points discount was not applied before tax.');

$refundLoyalty = ['items' => [['productId' => $loyaltyProductId, 'qty' => 1]], 'reason' => 'Testing a loyalty return'];
$refundLoyaltyPath = "/tenant/sales/{$redeemedSale['id']}/refunds";
request('POST', $refundLoyaltyPath, $refundLoyalty, $bookToken, 201, 'loyalty-refund-part-one');
$partialHistory = request('GET', "$loyaltyPath?history=1", null, $bookToken);
check($partialHistory['balance'] === 3 && $partialHistory['history'][0]['earned'] === -1 && $partialHistory['history'][0]['redeemed'] === -1,
    'A partial return did not proportionally reverse earned and redeemed points.');
request('POST', $refundLoyaltyPath, $refundLoyalty, $bookToken, 201, 'loyalty-refund-part-one');
request('POST', $refundLoyaltyPath, $refundLoyalty, $bookToken, 201, 'loyalty-refund-part-two');
check(request('GET', $loyaltyPath, null, $bookToken)['balance'] === 4, 'Fully refunding an order did not restore its prior points balance.');

$growthPlanId = DB::table('plans')->where('tier', 'growth')->value('id');
DB::table('businesses')->where('id', $loyaltyBusinessId)->update(['plan_id' => $growthPlanId]);
request('GET', $loyaltyPath, null, $bookToken, 403);
request('POST', '/tenant/sales', array_replace($redeemLoyalty, ['uuid' => 'loyalty-on-growth']), $bookToken, 403);
$refundAllEarned = ['items' => [['productId' => $loyaltyProductId, 'qty' => 3]], 'reason' => 'Return after changing the plan'];
request('POST', "/tenant/sales/{$earnedSale['id']}/refunds", $refundAllEarned, $bookToken, 201, 'loyalty-after-changing-plan');
DB::table('businesses')->where('id', $loyaltyBusinessId)->update(['plan_id' => $loyaltyPlanId]);
check(request('GET', $loyaltyPath, null, $bookToken)['balance'] === 0, 'Refund after a plan change failed to adjust the points ledger.');
DB::table('businesses')->where('id', $loyaltyBusinessId)->update(['plan_id' => $loyaltyOriginalPlan]);

fwrite(STDOUT, "PASS: loyalty earning, tax-aware redemption, plan gating, tenant isolation, and partial and full refunds.\n");
