<?php

declare(strict_types=1);

use App\Pos;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Http\Kernel as HttpKernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

require dirname(__DIR__).'/vendor/autoload.php';
$app = require dirname(__DIR__).'/bootstrap/app.php';
$console = $app->make(ConsoleKernel::class);
$console->bootstrap();
$app->detectEnvironment(fn () => 'testing');
config([
    'app.env' => 'testing', 'app.debug' => (bool) getenv('REGRESSION_DEBUG'), 'database.default' => 'sqlite',
    'database.connections.sqlite.database' => ':memory:', 'cache.default' => 'array',
]);

function check(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

function request(string $method, string $uri, ?array $body = null, ?string $token = null, int $expected = 200, ?string $idempotencyKey = null, ?string $ip = null): mixed
{
    global $app;
    $server = ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json'];
    if ($ip !== null) {
        $server['REMOTE_ADDR'] = $ip;
    }
    if ($token) {
        $server['HTTP_AUTHORIZATION'] = 'Bearer '.$token;
    }
    if ($idempotencyKey) {
        $server['HTTP_IDEMPOTENCY_KEY'] = $idempotencyKey;
    }
    $request = Request::create('/api/v1'.$uri, $method, [], [], [], $server, $body ? json_encode($body, JSON_THROW_ON_ERROR) : null);
    $result = $app->make(HttpKernel::class)->handle($request);
    $payload = json_decode($result->getContent(), true);
    check($result->getStatusCode() === $expected, "$method $uri expected $expected, received {$result->getStatusCode()}: ".$result->getContent());
    return array_key_exists('data', $payload ?? []) ? $payload['data'] : $payload;
}

function login(string $email, string $scope = 'tenant', ?string $deviceUuid = null): array
{
    return request('POST', "/$scope/login", array_filter(['email' => $email, 'password' => 'MintDemo2026!', 'deviceUuid' => $deviceUuid]));
}

check($console->call('migrate', ['--force' => true, '--seed' => true]) === 0, 'migrate --seed failed.');
$testKey = tempnam(sys_get_temp_dir(), 'mintpos-test-key-');
check($testKey !== false, 'Could not create a temporary test key.');
unlink($testKey);
config(['pos.lease_key_path' => $testKey]);
$opensslConfig = getenv('OPENSSL_CONF');
if (! $opensslConfig && DIRECTORY_SEPARATOR === '\\' && is_file('C:/xampp/php/extras/ssl/openssl.cnf')) {
    $opensslConfig = 'C:/xampp/php/extras/ssl/openssl.cnf';
}
check($console->call('mint:lease-key', $opensslConfig ? ['--openssl-config' => $opensslConfig] : []) === 0, 'Could not generate offline test key.');
register_shutdown_function(fn () => is_file($testKey) && unlink($testKey));

request('GET', '/health');
$owner = login('owner@mintpos.test');
$cashier = login('cashier@mintpos.test');
$platform = login('admin@mintpos.test', 'platform');
$other = login('owner@ceylon.example');
$ownerToken = $owner['token'];
$platformToken = $platform['token'];
$storeId = $owner['stores'][0]['id'];

$brandRoute = '/tenant/branding';
$brandLogo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPBkAAAAASUVORK5CYII=';
$brandTheme = ['mode' => 'gradient', 'primary' => '#Aa106F', 'secondary' => '#19d7b1'];
check($owner['business']['branding'] === ['logo' => null, 'theme' => null, 'canCustomizeTheme' => true], 'New paid branding defaults were incorrect.');
request('PATCH', $brandRoute, ['logo' => $brandLogo], null, 401);
request('PATCH', $brandRoute, ['logo' => $brandLogo], $cashier['token'], 403);
request('PATCH', $brandRoute, ['logo' => 'https://example.test/remote.png'], $ownerToken, 422);
request('PATCH', $brandRoute, ['logo' => str_replace('image/png', 'image/jpeg', $brandLogo)], $ownerToken, 422);
request('PATCH', $brandRoute, ['logo' => 'data:image/webp;base64,'.str_repeat('A', 700000)], $ownerToken, 422);
$png = base64_decode(explode(',', $brandLogo, 2)[1], true);
request('PATCH', $brandRoute, ['logo' => 'data:image/png;base64,'.base64_encode(substr_replace($png, pack('N', 2049), 16, 4))], $ownerToken, 422);
request('PATCH', $brandRoute, ['theme' => ['mode' => 'solid', 'primary' => '#123456']], $ownerToken, 422);
request('PATCH', $brandRoute, ['theme' => ['mode' => 'gradient', 'primary' => '#fff;invalid', 'secondary' => '#123456']], $ownerToken, 422);
$paidBranding = request('PATCH', $brandRoute, ['logo' => $brandLogo, 'theme' => $brandTheme], $ownerToken);
check($paidBranding === ['logo' => $brandLogo, 'theme' => ['mode' => 'gradient', 'primary' => '#AA106F', 'secondary' => '#19D7B1'], 'canCustomizeTheme' => true], 'Paid branding was not saved or normalized.');
check(request('GET', $brandRoute, null, $other['token']) === ['logo' => null, 'theme' => null, 'canCustomizeTheme' => false], 'Branding crossed tenant boundaries.');
check(request('GET', '/tenant/settings', null, $cashier['token'])['branding'] === $paidBranding, 'Native settings lost the branding configuration.');
check(request('GET', '/tenant/me', null, $cashier['token'])['business']['branding'] === $paidBranding, 'Session did not include the tenant branding.');
$brandAudit = request('GET', '/tenant/audit', null, $ownerToken)[0];
check($brandAudit['action'] === 'branding.updated' && $brandAudit['newValue']['hasLogo'] && ! isset($brandAudit['newValue']['logo']), 'Branding audit leaked the image data or failed to record the update.');
check(request('PATCH', $brandRoute, ['theme' => null], $ownerToken)['logo'] === $brandLogo, 'Resetting the paid colors removed the logo.');

check($owner['demoTemplate'] === 'mint-market', 'The original demo owner could not open the demo picker.');
check(!isset($other['demoTemplate']), 'A different tenant was marked as a demo.');
$retailTemplates = ['family-restaurant', 'bar-restaurant', 'juice-bar', 'cafe'];
$demoList = request('GET', '/tenant/demo/templates');
check(array_column($demoList, 'id') === $retailTemplates, 'Available demo templates do not match the listed industries.');
request('POST', '/tenant/demo/login', ['template' => 'real-tenant'], null, 422);
$demos = [];
foreach ($retailTemplates as $template) {
    $demo = request('POST', '/tenant/demo/login', ['template' => $template]);
    $demos[$template] = $demo;
    check($demo['demoTemplate'] === $template && $demo['business']['id'] !== $owner['business']['id'], 'The selected template did not open its own workspace.');
    $demoProducts = request('GET', '/tenant/products', null, $demo['token']);
    $menu = array_values(array_filter($demoProducts, fn ($product) => $product['type'] === 'recipe'));
    check(count($menu) === 9 && count(array_filter($demoProducts, fn ($product) => $product['ingredient'])) >= 12, 'The demo menu and ingredients were not loaded.');
    check(count($menu[0]['recipe']) > 0 && $menu[0]['stock'] !== null && $menu[0]['kitchen'], 'Demo menu items are missing their recipes.');
    $demoKitchen = request('GET', '/tenant/kitchen/orders', null, $demo['token'])['orders'];
    check(array_column($demoKitchen, 'status') === ['ready', 'preparing', 'new'], 'The demo kitchen display does not show open tickets.');
    check(count(request('GET', '/tenant/hr/employees', null, $demo['token'])) >= 2, 'The demo employees were not loaded.');
    check(count(request('GET', '/tenant/suppliers', null, $demo['token'])) === 3 && count(request('GET', '/tenant/purchase-orders?status=open', null, $demo['token'])) === 1, 'The demo suppliers were not loaded.');
    check(count(request('GET', '/tenant/sales', null, $demo['token'])) > 0, 'The demo history was not loaded.');
    check(count(request('GET', '/tenant/customers', null, $demo['token'])) === 3, 'The demo customers were not loaded.');
}
$market = $demos['family-restaurant'];
$item = request('GET', '/tenant/products', null, $market['token'])[0];
request('PATCH', '/tenant/products/'.$item['id'], ['name' => 'My sample product'], $market['token']);
request('PATCH', '/tenant/products/'.$item['id'], ['name' => 'Wrong tenant'], $demos['cafe']['token'], 404);
$reopened = request('POST', '/tenant/demo/login', ['template' => 'family-restaurant']);
check($reopened['business']['id'] === $market['business']['id'], 'Switching reopened a different demo business.');
check(in_array('My sample product', array_column(request('GET', '/tenant/products', null, $reopened['token']), 'name'), true), 'Reopening a demo reset its data.');
check(request('GET', '/tenant/me', null, $reopened['token'])['demoTemplate'] === 'family-restaurant', 'The demo selection did not persist in the session.');
request('POST', '/tenant/demo/login', ['template' => 'mint-market'], null, 422);
config(['pos.demo_templates' => false]);
request('GET', '/tenant/demo/templates', null, null, 404);
request('GET', '/tenant/me', null, $reopened['token'], 404);
config(['pos.demo_templates' => true]);
$app->detectEnvironment(fn () => 'production');
request('POST', '/tenant/demo/login', ['template' => 'family-restaurant'], null, 404);
$app->detectEnvironment(fn () => 'testing');

request('GET', '/platform/businesses', null, $ownerToken, 401);
foreach (['products', 'sales', 'customers', 'devices', 'audit', 'settings', 'subscription', 'cash', 'inventory', 'stores', 'users', 'sync/batches'] as $resource) {
    request('GET', "/tenant/$resource", null, $ownerToken);
}
foreach (['businesses', 'plans', 'invoices', 'audit'] as $resource) {
    request('GET', "/platform/$resource", null, $platformToken);
}

$product = request('GET', "/tenant/products?storeId=$storeId", null, $ownerToken)[0];
$productId = $product['id'];
request('PATCH', "/tenant/products/$productId", ['name' => 'Invalid cross-tenant edit'], $other['token'], 404);
request('GET', "/tenant/sales?storeId=$storeId", null, $other['token'], 404);
request('GET', "/tenant/inventory?storeId=$storeId", null, $other['token'], 404);
request('PATCH', '/tenant/settings', ['currency' => 'USD'], $ownerToken, 422);
request('POST', '/tenant/inventory', [
    'storeId' => $storeId, 'productId' => $productId, 'quantity' => 1, 'expectedStock' => $product['stock'] + 1, 'reason' => 'Count',
], $ownerToken, 409);
$before = DB::table('inventory_balances')->where('store_id', $storeId)->where('product_id', $productId)->value('quantity');
$discount = 17;
$base = 2 * $product['price'] - $discount;
$tax = intdiv($base * $product['taxBps'] + 5000, 10000);
$uuid = (string) Str::uuid();
$checkout = [
    'uuid' => $uuid, 'storeId' => $storeId, 'items' => [['productId' => $productId, 'qty' => 2, 'discount' => $discount]],
    'payments' => [['method' => 'cash', 'amount' => $base + $tax + 90]],
];
$sale = request('POST', '/tenant/sales', $checkout, $ownerToken, 201);
$duplicate = request('POST', '/tenant/sales', $checkout, $ownerToken, 201);
check($sale['id'] === $duplicate['id'] && $sale['total'] === $base + $tax && $sale['change'] === 90, 'Checkout totals or idempotency failed.');
check(DB::table('inventory_balances')->where('store_id', $storeId)->where('product_id', $productId)->value('quantity') === $before - Pos::units(2), 'Checkout stock did not decrement atomically.');
request('POST', "/tenant/sales/{$sale['id']}/refunds", ['items' => [['productId' => $productId, 'qty' => 1]], 'reason' => 'Test return'], $cashier['token'], 403);
request('POST', "/tenant/sales/{$sale['id']}/refunds", ['items' => [['productId' => $productId, 'qty' => 3]], 'reason' => 'Test return'], $ownerToken, 422);
$refunded = request('POST', "/tenant/sales/{$sale['id']}/refunds", ['items' => [['productId' => $productId, 'qty' => 1]], 'reason' => 'Test return'], $ownerToken, 201);
check($refunded['status'] === 'partially_refunded' && $refunded['items'][0]['refundedQty'] === 1, 'Partial refund accounting failed.');
$fractional = request('POST', '/tenant/inventory', [
    'storeId' => $storeId, 'productId' => $productId, 'quantity' => 0.125,
    'expectedStock' => Pos::quantity($before - Pos::units(1)), 'reason' => 'Fractional stock count',
], $ownerToken, 201);
check($fractional['quantity'] === 0.125, 'Fractional adjustment did not round-trip.');

$page = request('GET', '/tenant/sales?limit=1', null, $ownerToken)[0];
$nextPage = request('GET', '/tenant/sales?limit=1&beforeId='.$page['id'].'&before='.urlencode($page['createdAt']), null, $ownerToken)[0];
check($page['id'] !== $nextPage['id'] && $nextPage['createdAt'] <= $page['createdAt'], 'Keyset sales pagination repeated a sale.');

$deviceUuid = 'mint-register-01';
$native = login('cashier@mintpos.test', 'tenant', $deviceUuid);
$nativeToken = $native['token'];
$deviceSession = request('POST', '/tenant/cash', ['storeId' => $storeId, 'opening' => 1000], $nativeToken, 201);
$movementKey = (string) Str::uuid();
$movement = ['amount' => 250, 'reason' => 'Float adjustment'];
$movementRoute = "/tenant/cash/{$deviceSession['id']}/movements";
$movementResult = request('POST', $movementRoute, $movement, $nativeToken, 201, $movementKey);
$replayedMovement = request('POST', $movementRoute, $movement, $nativeToken, 201, $movementKey);
check($movementResult['expected'] === 1250 && $movementResult === $replayedMovement, 'Cash movement replay changed the cash balance.');
request('POST', $movementRoute, ['amount' => 500, 'reason' => 'Float adjustment'], $nativeToken, 409, $movementKey);
$lease = request('POST', '/tenant/devices/lease', ['deviceUuid' => $deviceUuid], $nativeToken);
$parts = explode('.', $lease['token']);
check(count($parts) === 3 && openssl_verify($parts[0].'.'.$parts[1], base64_decode(strtr($parts[2], '-_', '+/')), $lease['publicKey'], OPENSSL_ALGO_SHA256) === 1, 'RSA offline lease signature verification failed.');

$product = collect(request('GET', "/tenant/products?storeId=$storeId", null, $nativeToken))->firstWhere('type', 'service');
$syncUuid = (string) Str::uuid();
$payload = [
    'uuid' => $syncUuid, 'storeId' => $storeId, 'cashSessionId' => $deviceSession['id'], 'soldAt' => Pos::now(),
    'items' => [['productId' => $product['id'], 'qty' => 1, 'price' => $product['price'], 'taxBps' => $product['taxBps']]],
    'payments' => [['method' => 'cash', 'amount' => $product['price'] + intdiv($product['price'] * $product['taxBps'] + 5000, 10000)]],
];
$batch = ['batchUuid' => (string) Str::uuid(), 'deviceUuid' => $deviceUuid, 'lease' => $lease['token'], 'records' => [['uuid' => $syncUuid, 'payload' => $payload]]];
$businessId = $owner['business']['id'];
request('PATCH', "/platform/businesses/$businessId", ['status' => 'blocked', 'reason' => 'Test suspension'], $platformToken);
request('GET', '/tenant/products', null, $nativeToken, 403);
request('POST', '/tenant/devices/lease', ['deviceUuid' => $deviceUuid], $nativeToken, 403);
$ack = request('POST', '/tenant/sync/batches', $batch, $nativeToken);
$repeatedAck = request('POST', '/tenant/sync/batches', $batch, $nativeToken);
check($ack['results'][0]['status'] === 'accepted' && $ack['results'] === $repeatedAck['results'], 'Blocked-device recovery or duplicate batch handling failed.');
check(DB::table('sales')->where('uuid', $syncUuid)->count() === 1, 'Sync created a duplicate sale.');
check(DB::table('stock_movements')->where('product_id', $product['id'])->doesntExist(), 'A service sale changed stock.');

request('PATCH', "/platform/businesses/$businessId", ['status' => 'active', 'reason' => 'Test reactivation'], $platformToken);
$cashSession = request('GET', "/tenant/cash?storeId=$storeId", null, $nativeToken)[0];
$counted = $cashSession['expected'] + 1100;
request('POST', "/tenant/cash/{$deviceSession['id']}/close", ['counted' => $counted], $nativeToken, 422);
$closed = request('POST', "/tenant/cash/{$deviceSession['id']}/close", ['counted' => $counted, 'reason' => 'Test variance'], $nativeToken);
check($closed['status'] === 'closed' && $closed['variance'] === 1100, 'Cash reconciliation failed.');

request('PATCH', "/platform/businesses/$businessId", ['subscriptionStatus' => 'expired', 'reason' => 'Test expiration'], $platformToken);
request('GET', '/tenant/products', null, $ownerToken);
request('POST', '/tenant/cash', ['storeId' => $storeId, 'opening' => 0], $nativeToken, 403);
DB::table('access_tokens')->where('digest', hash('sha256', $ownerToken))->update(['expires_at' => '2000-01-01T00:00:00Z']);
request('GET', '/tenant/products', null, $ownerToken, 401);

$trialRegistration = [
    'name' => 'Trial Corner Shop', 'ownerName' => 'Trial Owner', 'email' => 'public-trial@mintpos.test',
    'currency' => 'LKR', 'password' => 'MintDemo2026!', 'password_confirmation' => 'MintDemo2026!',
];
$newTrial = request('POST', '/tenant/register', $trialRegistration, null, 201);
$trialId = $newTrial['businessId'];
$trialRow = DB::table('businesses')->find($trialId);
check(strtotime($newTrial['trialEndsAt']) - strtotime($trialRow->created_at) === 14 * 86400, 'Trial length was not exactly 14 days.');
request('POST', '/tenant/register', [...$trialRegistration, 'email' => strtoupper($trialRegistration['email'])], null, 422);
$trialOwner = login($newTrial['email']);
$trialToken = $trialOwner['token'];
$trialStore = $trialOwner['stores'][0]['id'];
check($trialOwner['business']['subscriptionStatus'] === 'trial' && ! $trialOwner['business']['trialLocked'], 'A new trial is already restricted.');
$trialBranding = request('PATCH', $brandRoute, ['logo' => $brandLogo], $trialToken);
check($trialBranding === ['logo' => $brandLogo, 'theme' => null, 'canCustomizeTheme' => false], 'A trial owner could not set a logo without theme access.');
request('PATCH', $brandRoute, ['logo' => null, 'theme' => $brandTheme], $trialToken, 403);
request('PATCH', $brandRoute, ['theme' => null], $trialToken, 403);
check(request('GET', $brandRoute, null, $trialToken) === $trialBranding, 'A forbidden trial theme request changed the logo.');
DB::table('plans')->where('id', $trialRow->plan_id)->update(['max_products' => 0, 'offline_days' => 0]);
$trialProduct = request('POST', '/tenant/products', ['name' => 'Trial test stock', 'sku' => 'TRY-001', 'type' => 'product', 'price' => 2000, 'stock' => 2], $trialToken, 201);
request('POST', '/tenant/devices', ['name' => 'Trial POS', 'uuid' => 'trial-register', 'storeId' => $trialStore], $trialToken, 201);
$trialDeviceToken = login($newTrial['email'], 'tenant', 'trial-register')['token'];
$trialLease = request('POST', '/tenant/devices/lease', ['deviceUuid' => 'trial-register'], $trialDeviceToken);
check($trialLease['expiresAt'] === $newTrial['trialEndsAt'], 'An offline trial lease did not end with the trial.');
request('POST', '/tenant/users', ['name' => 'Trial Cashier', 'email' => 'trial-cashier@mintpos.test', 'role' => 'cashier', 'password' => 'MintDemo2026!', 'storeId' => $trialStore], $trialToken, 201);
$trialCashierToken = login('trial-cashier@mintpos.test')['token'];

$businessRoute = "/platform/businesses/$trialId";
$planRoute = "$businessRoute/subscription-plan";
$paidPlans = collect(request('GET', '/platform/plans', null, $platformToken))->filter(fn ($plan) => $plan['price'] > 0 && $plan['currency'] === 'LKR' && $plan['active']);
$paidPlan = $paidPlans->first();
$alternatePlan = $paidPlans->first(fn ($plan) => $plan['id'] !== $paidPlan['id']);
DB::table('users')->insert([
    'scope' => 'platform', 'name' => 'Test support', 'email' => 'support@mintpos.test', 'role' => 'support',
    'password' => password_hash('MintDemo2026!', PASSWORD_DEFAULT),
]);
$supportToken = login('support@mintpos.test', 'platform')['token'];
$planChange = ['planId' => $paidPlan['id'], 'reason' => 'Shop requested Starter'];
request('PATCH', $planRoute, $planChange, $trialToken, 401);
request('PATCH', $planRoute, $planChange, $supportToken, 403);
request('PATCH', $businessRoute, $planChange, $platformToken, 422);
$activeTrial = request('PATCH', $planRoute, $planChange, $platformToken);
check($activeTrial['planId'] === $paidPlan['id'] && $activeTrial['subscriptionStatus'] === 'trial' && $activeTrial['trialEndsAt'] === $trialRow->trial_ends_at, 'Plan assignment changed an active trial.');
check(request('GET', '/tenant/subscription', null, $trialToken)['limits'] === ['offlineDays' => 14], 'Plan assignment changed trial allowances.');
request('PATCH', $planRoute, $planChange, $platformToken);
$planAudit = collect(request('GET', '/platform/audit', null, $platformToken))->where('action', 'business.plan_changed');
$auditEntry = $planAudit->first();
check($planAudit->count() === 1 && $auditEntry['reason'] === $planChange['reason'] && $auditEntry['oldValue']['planId'] === $trialRow->plan_id && $auditEntry['newValue']['planId'] === $paidPlan['id'], 'Plan assignment audit was incorrect or duplicated.');

$cutoff = gmdate('Y-m-d\TH:i:s\Z', time() - 1);
DB::table('businesses')->where('id', $trialId)->update(['trial_ends_at' => $cutoff, 'renews_at' => $cutoff]);
check(request('GET', '/tenant/products', null, $trialToken, 403)['code'] === 'trial_expired', 'Trial expiry did not block an existing session.');
request('GET', '/tenant/sales', null, $trialCashierToken, 403);
request('POST', '/tenant/devices/lease', ['deviceUuid' => 'trial-register'], $trialDeviceToken, 403);
check(login($newTrial['email'])['business']['trialLocked'], 'A new sign-in bypassed the expired trial.');
check(request('GET', '/tenant/subscription', null, $trialToken)['status'] === 'expired', 'The owner could not see trial status after expiry.');

$expiredTrial = request('PATCH', $planRoute, ['planId' => $alternatePlan['id']], $platformToken);
check($expiredTrial['planId'] === $alternatePlan['id'] && $expiredTrial['trialLocked'] && $expiredTrial['trialPaidInvoiceId'] === null && $expiredTrial['renewsAt'] === $cutoff && $expiredTrial['trialEndsAt'] === $cutoff, 'Plan assignment unlocked or renewed an expired trial.');
check(DB::table('invoices')->where('business_id', $trialId)->doesntExist(), 'Changing plans created an invoice.');
$activationRoute = "$businessRoute/activate-paid";
request('PATCH', $businessRoute, ['subscriptionStatus' => 'active', 'reason' => 'Tried to bypass payment'], $platformToken, 422);
$invoice = request('POST', '/platform/invoices', [
    'businessId' => $trialId, 'amount' => $paidPlan['price'], 'currency' => 'LKR', 'dueAt' => gmdate('Y-m-d\TH:i:s\Z', time() - 3600),
], $platformToken, 201);
$activation = ['invoiceId' => $invoice['id'], 'planId' => $paidPlan['id'], 'paidThrough' => gmdate('Y-m-d', time() + 30 * 86400)];
request('POST', $activationRoute, $activation, $trialToken, 401);
request('POST', $activationRoute, $activation, $platformToken, 422);
$invoiceRoute = '/platform/invoices/'.$invoice['id'];

$accountRoute = '/platform/bank-transfer';
$reportRoute = '/tenant/subscription/invoices/'.$invoice['id'].'/bank-transfer';
$bankAccount = [
    'bankName' => 'Test Bank', 'accountName' => 'MintPOS Test', 'accountNumber' => '0000912345',
    'branch' => 'Test Branch', 'instructions' => 'Use the invoice number in the bank transfer memo.',
];
$today = new DateTimeImmutable('today', new DateTimeZone($trialRow->timezone));
$report = ['reference' => 'TEST-TRANSFER-001', 'transferredAt' => $today->format('Y-m-d')];
check(request('GET', $accountRoute, null, $platformToken) === null, 'A fresh database exposed a default bank account.');
request('GET', $accountRoute, null, $supportToken, 403);
request('PUT', $accountRoute, $bankAccount, $trialToken, 401);
request('PUT', $accountRoute, $bankAccount, $supportToken, 403);
request('POST', $reportRoute, $report, $trialToken, 409);
request('PUT', $accountRoute, ['bankName' => $bankAccount['bankName']], $platformToken, 422);
check(request('PUT', $accountRoute, $bankAccount, $platformToken) === $bankAccount, 'The bank account details were not saved exactly.');
check(request('GET', $accountRoute, null, $platformToken) === $bankAccount, 'The platform could not read the bank account details.');
check(request('GET', '/tenant/subscription', null, $trialToken)['bankTransfer'] === $bankAccount, 'The expired trial owner could not see the bank transfer details.');
$accountAudit = collect(request('GET', '/platform/audit', null, $platformToken))->firstWhere('action', 'subscription.bank_transfer_updated');
check($accountAudit !== null && $accountAudit['oldValue'] === null && $accountAudit['newValue'] === null, 'The bank account audit was absent or contained account details.');

request('POST', $reportRoute, $report, $other['token'], 404);
request('POST', $reportRoute, $report, $trialCashierToken, 403);
request('POST', $reportRoute, [...$report, 'transferredAt' => $today->modify('+1 day')->format('Y-m-d')], $trialToken, 422);
$reportedInvoice = request('POST', $reportRoute, $report, $trialToken);
check($reportedInvoice['transferReport'] === $report && $reportedInvoice['status'] === 'overdue' && $reportedInvoice['paymentMethod'] === null && $reportedInvoice['paidAt'] === null,
    'Reporting a transfer did not leave the subscription invoice awaiting verification.');
request('POST', $reportRoute, $report, $trialToken);
$correctedReport = [...$report, 'reference' => 'TEST-TRANSFER-CORRECTED'];
request('POST', $reportRoute, $correctedReport, $trialToken);
check(DB::table('audit_logs')->where('business_id', $trialId)->where('action', 'invoice.bank_transfer_reported')->count() === 2, 'Transfer corrections or retries produced the wrong number of audit entries.');
$platformInvoices = collect(request('GET', '/platform/invoices', null, $platformToken));
check($platformInvoices->firstWhere('id', $invoice['id'])['transferReport'] === $correctedReport, 'Finance did not receive the latest transfer report.');
check($platformInvoices->firstWhere('status', 'paid')['paymentMethod'] === null, 'A historical payment was relabeled as a verified bank transfer.');

request('POST', $activationRoute, $activation, $platformToken, 422);
request('PATCH', $invoiceRoute, ['status' => 'paid', 'paymentMethod' => 'card', 'reference' => $correctedReport['reference']], $platformToken, 422);
request('PATCH', $invoiceRoute, ['status' => 'paid'], $platformToken, 422);
$verifiedInvoice = request('PATCH', $invoiceRoute, [
    'status' => 'paid', 'paymentMethod' => 'bank_transfer', 'reference' => $correctedReport['reference'], 'paidAt' => $report['transferredAt'],
], $platformToken);
check($verifiedInvoice['status'] === 'paid' && $verifiedInvoice['paymentMethod'] === 'bank_transfer' && $verifiedInvoice['paidAt'] === Pos::date($today->format(DATE_ATOM)),
    'Verifying a transfer did not record the method and payment date.');
request('POST', $reportRoute, $report, $trialToken, 409);
check(request('GET', '/tenant/me', null, $trialToken)['business']['trialLocked'], 'Recording payment alone unlocked the business.');
$converted = request('POST', $activationRoute, $activation, $platformToken);
check($converted['trialPaidInvoiceId'] === $invoice['id'] && ! $converted['trialLocked'] && $converted['subscriptionStatus'] === 'active', 'Paid activation did not restore the business.');
DB::table('plans')->where('id', $alternatePlan['id'])->update(['active' => false]);
request('PATCH', $planRoute, ['planId' => $alternatePlan['id']], $platformToken, 422);
DB::table('plans')->where('id', $alternatePlan['id'])->update(['active' => true]);
$updatedPaid = request('PATCH', $planRoute, ['planId' => $alternatePlan['id']], $platformToken);
check($updatedPaid === array_replace($converted, ['planId' => $alternatePlan['id'], 'planName' => $alternatePlan['name']]), 'Changing a paid plan changed its billing or business status.');
check(request('GET', '/tenant/subscription', null, $trialToken)['limits'] === $alternatePlan['limits'], 'The tenant did not receive the updated plan allowances.');
request('POST', $activationRoute, $activation, $platformToken, 409);
request('PATCH', $invoiceRoute, ['status' => 'void', 'reason' => 'Try to reverse active payment'], $platformToken, 422);
check(request('GET', '/tenant/products', null, $trialCashierToken)[0]['id'] === $trialProduct['id'], 'The original trial stock was lost after activation.');
$convertedBranding = request('PATCH', $brandRoute, ['theme' => [...$brandTheme, 'mode' => 'solid']], $trialToken);
check($convertedBranding['logo'] === $brandLogo && $convertedBranding['theme']['mode'] === 'solid' && $convertedBranding['canCustomizeTheme'], 'Paid activation did not unlock colors or retain the trial logo.');
request('PATCH', $businessRoute, ['subscriptionStatus' => 'trial', 'reason' => 'Test trial branding downgrade'], $platformToken);
check(request('GET', $brandRoute, null, $trialToken) === $trialBranding, 'A tenant changed to trial could still use the custom colors.');
check(request('PATCH', $brandRoute, ['logo' => null], $trialToken)['logo'] === null, 'A trial tenant could not remove its logo.');
request('PATCH', $businessRoute, ['subscriptionStatus' => 'active', 'reason' => 'Test restoring paid branding'], $platformToken);
check(request('GET', $brandRoute, null, $trialToken)['theme'] === $convertedBranding['theme'], 'A trial transition discarded the saved colors.');

$staffRoute = '/platform/staff';
$profileRoute = '/platform/profile';
request('GET', $staffRoute, null, $ownerToken, 401);
request('GET', $staffRoute, null, $supportToken, 403);
check(request('GET', $staffRoute, null, $platformToken) === [], 'The platform staff list included privileged or tenant users.');
$managerInput = ['name' => 'Platform Test Manager', 'email' => 'MANAGER@mintpos.test', 'role' => 'platform_manager', 'password' => 'MintTestStaff2026!'];
request('POST', $staffRoute, [...$managerInput, 'role' => 'super_admin'], $platformToken, 422);
$manager = request('POST', $staffRoute, $managerInput, $platformToken, 201);
check($manager['email'] === 'manager@mintpos.test' && $manager['active'] && ! isset($manager['password']), 'Staff creation returned an invalid or sensitive account record.');
request('POST', $staffRoute, $managerInput, $platformToken, 422);
request('PATCH', $staffRoute.'/'.$platform['user']['id'], ['name' => 'Unexpected admin change'], $platformToken, 404);
request('PATCH', $staffRoute.'/'.$manager['id'], ['role' => 'super_admin'], $platformToken, 422);
$financeInput = [...$managerInput, 'name' => 'Platform Test Finance', 'email' => 'finance@mintpos.test', 'role' => 'finance'];
$finance = request('POST', $staffRoute, $financeInput, $platformToken, 201);
check(count(request('GET', $staffRoute, null, $platformToken)) === 2 && $finance['role'] === 'finance', 'Super Admin could not list the newly created staff.');

$staffLogin = fn (string $email, string $password, int $expected = 200) => request('POST', '/platform/login', ['email' => $email, 'password' => $password], expected: $expected, ip: '192.0.2.40');
$managerToken = $staffLogin($manager['email'], $managerInput['password'])['token'];
$financeToken = $staffLogin($finance['email'], $financeInput['password'])['token'];
request('GET', '/platform/businesses', null, $managerToken);
request('GET', '/platform/invoices', null, $supportToken);
request('GET', '/platform/invoices', null, $managerToken, 403);
request('GET', $staffRoute, null, $managerToken, 403);
request('POST', $staffRoute, $managerInput, $financeToken, 403);
request('GET', $accountRoute, null, $financeToken, 403);
request('PUT', $accountRoute, $bankAccount, $financeToken, 403);
request('PATCH', $planRoute, $planChange, $financeToken, 403);
request('PATCH', $planRoute, $planChange, $managerToken, 403);

$managerShop = ['name' => 'Manager Test Market', 'ownerName' => 'Market Owner', 'email' => 'market@mintpos.test',
    'currency' => 'LKR', 'planId' => $paidPlan['id'], 'password' => $managerInput['password']];
request('POST', '/platform/businesses', [...$managerShop, 'subscriptionStatus' => 'active'], $managerToken, 403);
$managed = request('POST', '/platform/businesses', $managerShop, $managerToken, 201);
check($managed['subscriptionStatus'] === 'trial', 'Manager onboarding skipped the trial.');
$managedRoute = '/platform/businesses/'.$managed['id'];
request('PATCH', $managedRoute, ['subscriptionStatus' => 'active', 'reason' => 'Attempted direct activation'], $managerToken, 403);
request('PATCH', $managedRoute, ['status' => 'suspended', 'reason' => 'Operational test'], $financeToken, 403);
$managedSuspension = request('PATCH', $managedRoute, ['status' => 'suspended', 'reason' => 'Operational test'], $managerToken);
check($managedSuspension['status'] === 'suspended' && $managedSuspension['subscriptionStatus'] === 'trial', 'Manager could not update operational status safely.');
request('PATCH', $managedRoute, ['status' => 'active', 'reason' => 'Resume operations'], $managerToken);

$financeInvoice = request('POST', '/platform/invoices', ['businessId' => $managed['id'], 'amount' => $paidPlan['price'],
    'currency' => 'LKR', 'dueAt' => $cutoff], $financeToken, 201);
$financeActivation = [...$activation, 'invoiceId' => $financeInvoice['id']];
request('POST', "$managedRoute/activate-paid", $financeActivation, $managerToken, 403);
request('POST', "$managedRoute/activate-paid", $financeActivation, $financeToken, 422);
request('PATCH', '/platform/invoices/'.$financeInvoice['id'], ['status' => 'paid', 'paymentMethod' => 'bank_transfer', 'reference' => 'TEST-FINANCE-01'], $financeToken);
$financeActivated = request('POST', "$managedRoute/activate-paid", $financeActivation, $financeToken);
check($financeActivated['subscriptionStatus'] === 'active', 'Finance could not activate a verified subscription.');

$staffEdit = request('PATCH', $staffRoute.'/'.$manager['id'], ['role' => 'finance', 'active' => false], $platformToken);
check($staffEdit['role'] === 'finance' && ! $staffEdit['active'], 'The staff role or active status was not saved.');
request('GET', '/platform/me', null, $managerToken, 401);
$staffLogin($manager['email'], $managerInput['password'], 401);
$staffReset = 'MintTestStaffReset2026!';
request('PATCH', $staffRoute.'/'.$manager['id'], ['active' => true, 'password' => $staffReset], $platformToken);
$reactivated = $staffLogin($manager['email'], $staffReset);
check($reactivated['user']['role'] === 'finance', 'The re-enabled account did not receive its reassigned platform role.');

request('PATCH', $profileRoute, ['name' => 'Unexpected admin change'], $ownerToken, 401);
$otherAdminSession = $staffLogin($platform['user']['email'], 'MintDemo2026!')['token'];
$updatedName = request('PATCH', $profileRoute, ['name' => 'Updated MintPOS Admin'], $platformToken);
check($updatedName['name'] === 'Updated MintPOS Admin' && $updatedName['role'] === 'super_admin', 'Profile name edit did not preserve access.');
request('GET', '/platform/me', null, $otherAdminSession);
request('PATCH', $profileRoute, ['email' => $finance['email'], 'currentPassword' => 'MintDemo2026!'], $platformToken, 422);
request('PATCH', $profileRoute, ['email' => 'new-admin@mintpos.test'], $platformToken, 422);
request('PATCH', $profileRoute, ['password' => 'Replacement2026!', 'currentPassword' => 'Incorrect password'], $platformToken, 422);
$replacement = ' New Platform Password 2026! ';
$updatedProfile = request('PATCH', $profileRoute, ['email' => 'NEW-ADMIN@mintpos.test', 'password' => $replacement, 'currentPassword' => 'MintDemo2026!'], $platformToken);
check($updatedProfile['email'] === 'new-admin@mintpos.test' && ! isset($updatedProfile['password']), 'Credential change exposed a password or did not normalize the email.');
check(request('GET', '/platform/me', null, $platformToken)['user'] === $updatedProfile, 'Saving the profile did not refresh the current session identity.');
request('GET', '/platform/me', null, $otherAdminSession, 401);
$staffLogin($platform['user']['email'], 'MintDemo2026!', 401);
$newAdmin = $staffLogin($updatedProfile['email'], $replacement);
request('PATCH', $profileRoute, ['email' => 'verified-admin@mintpos.test', 'currentPassword' => $replacement], $newAdmin['token']);
$accountAudit = json_encode(request('GET', '/platform/audit', null, $newAdmin['token']), JSON_THROW_ON_ERROR);
check(str_contains($accountAudit, 'platform.profile_updated') && str_contains($accountAudit, 'platform.staff_updated') &&
    ! str_contains($accountAudit, $replacement) && ! str_contains($accountAudit, $staffReset), 'Account audit entries were missing or exposed credentials.');

fwrite(STDOUT, "PASS: platform profile and staff permissions, shop branding, 14-day trial, paid activation, manual plan changes, subscription bank transfers, demo templates, tenant isolation, catalogue, checkout, refunds, cash reconciliation, offline recovery, signed leases, idempotency and subscription enforcement.\n");
require __DIR__.'/accounting-regression.php';
require __DIR__.'/plan-entitlements-regression.php';
require __DIR__.'/loyalty-regression.php';
require __DIR__.'/subscription-billing-regression.php';
require __DIR__.'/restaurant-regression.php';
require __DIR__.'/supplier-regression.php';
require __DIR__.'/menu-regression.php';
