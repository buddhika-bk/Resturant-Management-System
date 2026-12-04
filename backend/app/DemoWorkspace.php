<?php

namespace App;

use Database\Seeders\RetailDemoCatalogue;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use stdClass;

final class DemoWorkspace
{
    private const ORIGINAL = 'mint-market';

    private const OWNER = 'owner@mintpos.test';

    public static function enabled(): bool
    {
        return app()->environment('local', 'testing') && (config('pos.demo_templates') ?? (config('database.default') === 'sqlite'));
    }

    public static function assertAccessible(stdClass $business): void
    {
        abort_if(($business->demo_template ?? null) && ! self::enabled(), 404, 'Demo workspaces are unavailable.');
    }

    public static function sessionTemplate(stdClass $business, stdClass $user): ?string
    {
        if (! self::enabled()) {
            return null;
        }
        if ($business->demo_template ?? null) {
            return $business->demo_template;
        }
        if (in_array($user->email, [self::OWNER, 'cashier@mintpos.test'], true) && self::seededDemoUser($user)) {
            return self::ORIGINAL;
        }
        return null;
    }

    public function templates(): JsonResponse
    {
        $this->demoOwner();
        $options = [];
        foreach (RetailDemoCatalogue::OPTIONS as $id => $option) {
            $options[] = ['id' => $id] + array_intersect_key($option, array_flip(['name', 'businessName', 'description']));
        }
        return Pos::data($options);
    }

    public function login(Request $request, Access $access): JsonResponse
    {
        $primary = $this->demoOwner();
        $slug = $request->validate([
            'template' => ['required', 'string', Rule::in(array_keys(RetailDemoCatalogue::OPTIONS))],
        ])['template'];

        [$business, $user] = DB::transaction(function () use ($primary, $slug) {
            $main = Pos::lockedBusiness($primary->business_id);
            abort_unless($main, 404, 'The original demo is unavailable.');
            $business = DB::table('businesses')->where('demo_template', $slug)->first();
            if (! $business) {
                return $this->provision($slug, $main);
            }

            $owner = Pos::table('users', $business->id)->where('scope', 'tenant')->where('role', 'owner')->where('active', true)->orderBy('id')->first();
            abort_unless($owner, 404, 'This demo workspace has no active owner.');
            return [$business, $owner];
        }, 3);

        return $access->demoLogin($request, $user, $business);
    }

    private function demoOwner(): stdClass
    {
        abort_unless(self::enabled(), 404, 'Restaurant demos are disabled.');
        $owner = DB::table('users')->where('scope', 'tenant')->where('role', 'owner')->where('email', self::OWNER)->first();
        abort_unless($owner && self::seededDemoUser($owner), 404, 'Restaurant demos require the original MintPOS demo seed.');
        return $owner;
    }

    private static function seededDemoUser(stdClass $user): bool
    {
        return $user->active && password_verify('MintDemo2026!', $user->password);
    }

    private function provision(string $slug, stdClass $main): array
    {
        $option = RetailDemoCatalogue::OPTIONS[$slug];
        $now = new DateTimeImmutable('now', new DateTimeZone('Asia/Colombo'));
        $createdAt = Pos::date($now->modify('-1 month')->format(DATE_ATOM));
        $email = 'owner-'.Str::lower(Str::random(16)).'@restaurant-demo.mintpos.test';
        $ownerName = 'Sam Perera';
        $businessId = DB::table('businesses')->insertGetId([
            'demo_template' => $slug, 'name' => $option['businessName'], 'owner_name' => $ownerName, 'email' => $email,
            'status' => 'active', 'plan_id' => $main->plan_id, 'subscription_status' => 'trial',
            'currency' => 'LKR', 'timezone' => 'Asia/Colombo', 'receipt_footer' => 'Thank you for dining with us!',
            'payment_methods' => json_encode(['cash', 'card', 'bank'], JSON_THROW_ON_ERROR), 'created_at' => $createdAt,
        ]);
        $storeId = DB::table('stores')->insertGetId(['business_id' => $businessId, 'name' => 'Main outlet']);
        $userId = DB::table('users')->insertGetId([
            'business_id' => $businessId, 'scope' => 'tenant', 'name' => $ownerName, 'email' => $email,
            'password' => password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT), 'role' => 'owner',
        ]);
        DB::table('devices')->insert([
            'business_id' => $businessId, 'store_id' => $storeId, 'uuid' => 'demo-'.$slug,
            'name' => 'Demo counter', 'status' => 'active', 'created_at' => $createdAt,
        ]);

        $customers = [];
        foreach (['Anika Jayasinghe', 'Ishan Silva', 'Nimali Fernando'] as $index => $name) {
            $customers[] = DB::table('customers')->insertGetId([
                'business_id' => $businessId, 'name' => $name, 'email' => 'shopper'.($index + 1).'@example.test',
            ]);
        }

        // Raw ingredients: stocked, hidden from the register, used by recipes.
        $ingredients = [];
        $stockTargets = [];
        $sequence = 0;
        foreach ($option['ingredients'] as [$key, $name, $unit, $cost, $stock, $low]) {
            $sku = sprintf('%s-ING-%02d', $option['prefix'], ++$sequence);
            $productId = DB::table('products')->insertGetId([
                'business_id' => $businessId, 'name' => $name, 'sku' => $sku, 'category' => 'Ingredients', 'type' => 'product',
                'price' => 0, 'cost' => (int) round($cost * 100), 'tax_bps' => 0, 'low_stock' => Pos::units($low),
                'unit' => $unit, 'ingredient' => true, 'kitchen' => false,
            ]);
            $item = Pos::find('products', $businessId, $productId);
            Catalog::savePriceSnapshot($item, $createdAt);
            Catalog::move($item, $storeId, Pos::units($stock * 3 + 5), 'Opening stock', $userId, $createdAt);
            $ingredients[$key] = $productId;
            $stockTargets[$productId] = Pos::units($stock);
        }

        // Menu items made from recipes. Each sale deducts the ingredients and sends a KOT to the kitchen.
        $menu = [];
        $sequence = 100;
        foreach ($option['menu'] as [$name, $category, $price, $recipe]) {
            $sku = sprintf('%s-%03d', $option['prefix'], ++$sequence);
            $productId = DB::table('products')->insertGetId([
                'business_id' => $businessId, 'name' => $name, 'sku' => $sku, 'barcode' => $sku, 'category' => $category, 'type' => 'recipe',
                'price' => $price * 100, 'cost' => 0, 'tax_bps' => 0, 'low_stock' => 0, 'unit' => 'portion', 'ingredient' => false, 'kitchen' => true, 'menu_section' => Menu::guessSection($category, 'recipe', $name) ?? 'food',
            ]);
            foreach ($recipe as $key => $quantity) {
                DB::table('recipe_items')->insert([
                    'business_id' => $businessId, 'product_id' => $productId, 'ingredient_id' => $ingredients[$key], 'quantity' => Pos::units($quantity),
                ]);
            }
            $item = Pos::find('products', $businessId, $productId);
            Catalog::savePriceSnapshot($item, $createdAt);
            $menu[] = $item;
        }

        // Ready-to-sell stock such as bottled drinks.
        $ready = [];
        $sequence = 500;
        foreach ($option['products'] as [$name, $category, $price, $cost, $stock]) {
            $sku = sprintf('%s-%03d', $option['prefix'], ++$sequence);
            $productId = DB::table('products')->insertGetId([
                'business_id' => $businessId, 'name' => $name, 'sku' => $sku, 'barcode' => $sku, 'category' => $category, 'type' => 'product',
                'price' => $price * 100, 'cost' => $cost * 100, 'tax_bps' => 0, 'low_stock' => Pos::units(6), 'unit' => 'pcs', 'ingredient' => false, 'kitchen' => false, 'menu_section' => Menu::guessSection($category, 'product', $name),
            ]);
            $item = Pos::find('products', $businessId, $productId);
            Catalog::savePriceSnapshot($item, $createdAt);
            Catalog::move($item, $storeId, Pos::units($stock + 40), 'Opening stock', $userId, $createdAt);
            $ready[] = $item;
            $stockTargets[$productId] = Pos::units($stock);
        }

        // Suppliers with the ingredients they provide, plus one purchase order awaiting delivery.
        foreach ($option['suppliers'] as $index => [$supplierName, $contact, $category, $phone, $terms, $keys]) {
            $supplierId = DB::table('accounting_suppliers')->insertGetId([
                'business_id' => $businessId, 'code' => sprintf('SUP-%03d', $index + 1), 'name' => $supplierName, 'contact_person' => $contact,
                'category' => $category, 'phone' => $phone, 'payment_terms' => $terms, 'active' => true, 'created_at' => $createdAt,
            ]);
            $lines = [];
            foreach ($keys as $key) {
                $ingredient = Pos::find('products', $businessId, $ingredients[$key]);
                DB::table('supplier_products')->insert([
                    'business_id' => $businessId, 'supplier_id' => $supplierId, 'product_id' => $ingredient->id,
                    'unit_cost' => $ingredient->cost, 'preferred' => true, 'lead_days' => $terms === 0 ? 1 : 2,
                ]);
                if (count($lines) < 3) {
                    $lines[] = ['product_id' => $ingredient->id, 'name' => $ingredient->name, 'unit' => $ingredient->unit, 'quantity' => Pos::units(10), 'unit_cost' => $ingredient->cost];
                }
            }
            if ($index === 0 && $lines) {
                $orderId = DB::table('purchase_orders')->insertGetId([
                    'business_id' => $businessId, 'supplier_id' => $supplierId, 'store_id' => $storeId, 'number' => '', 'status' => 'ordered',
                    'order_date' => $now->format('Y-m-d'), 'expected_date' => $now->modify('+1 day')->format('Y-m-d'),
                    'total' => array_sum(array_map(fn (array $line) => intdiv($line['quantity'] * $line['unit_cost'] + 500, 1000), $lines)),
                    'created_by' => $userId, 'created_at' => Pos::now(), 'ordered_at' => Pos::now(),
                ]);
                DB::table('purchase_orders')->where('id', $orderId)->update(['number' => sprintf('LPO-%05d', $orderId)]);
                DB::table('purchase_order_lines')->insert(array_map(fn (array $line) => ['business_id' => $businessId, 'purchase_order_id' => $orderId] + $line, $lines));
            }
        }

        $names = ['Kasun Perera', 'Dilani Fernando', 'Ruwan Jayasuriya', 'Tharushi Silva', 'Chamara Bandara'];
        foreach ($option['employees'] as $index => [$designation, $department, $basic]) {
            DB::table('employees')->insert([
                'business_id' => $businessId, 'store_id' => $storeId, 'code' => sprintf('EMP-%03d', $index + 1), 'name' => $names[$index],
                'designation' => $designation, 'department' => $department, 'basic_salary' => $basic * 100,
                'allowances' => (int) round($basic * 10), 'joined_on' => $now->modify('-6 months')->format('Y-m-d'),
            ]);
        }

        $owner = Pos::find('users', $businessId, $userId);
        $this->seedSales($now, DB::table('businesses')->find($businessId), $storeId, $owner, $menu, $ready, $customers, $option['service']);
        foreach ($stockTargets as $productId => $target) {
            $item = Pos::find('products', $businessId, $productId);
            $adjustment = $target - Catalog::stock($item, $storeId);
            if ($adjustment !== 0) {
                Catalog::move($item, $storeId, $adjustment, 'Demo stock count', $userId);
            }
        }

        return [DB::table('businesses')->find($businessId), $owner];
    }

    /** Nine days of orders with kitchen tickets; today's latest orders stay open on the kitchen display. */
    private function seedSales(DateTimeImmutable $now, stdClass $business, int $storeId, stdClass $user, array $menu, array $ready, array $customers, string $service): void
    {
        $businessId = $business->id;
        $order = 0;
        for ($day = 8; $day >= 0; $day--) {
            $date = $now->modify("-$day days");
            $opened = Pos::date($date->setTime(0, 0)->format(DATE_ATOM));
            $opening = 1000000;
            $cash = $opening;
            $sessionId = DB::table('cash_sessions')->insertGetId([
                'business_id' => $businessId, 'store_id' => $storeId, 'user_id' => $user->id,
                'opened_at' => $opened, 'opening' => $opening, 'expected' => $opening,
            ]);
            $count = 3 + $day % 3;
            if ($day === 0) {
                $count = 4;
            }
            for ($index = 0; $index < $count; $index++, $order++) {
                $picks = [[$menu[$order % count($menu)], 1 + ($order % 4 === 0 ? 1 : 0)]];
                if ($order % 2 === 0) {
                    $picks[] = [$menu[($order * 3 + 2) % count($menu)], 1];
                }
                if ($ready && $order % 3 !== 1) {
                    $picks[] = [$ready[$order % count($ready)], 1 + $order % 2];
                }
                $orderType = $order % 3 === 2 ? ($service === 'dine_in' ? 'takeaway' : 'dine_in') : ($order % 11 === 5 ? 'delivery' : $service);
                $table = $orderType === 'dine_in' ? 'T'.(1 + $order % 8) : null;
                $method = ['cash', 'card', 'cash', 'bank'][($day + $index) % 4];
                $at = $day === 0 ? $now->modify('-'.(($count - $index) * 7).' minutes') : $date->setTime(11 + $index * 2, 10 + $index * 5);
                $soldAt = max($opened, Pos::date($at->format(DATE_ATOM)));

                $merged = [];
                foreach ($picks as [$product, $qty]) {
                    $merged[$product->id] = [$product, ($merged[$product->id][1] ?? 0) + $qty];
                }
                $lines = [];
                $total = 0;
                foreach ($merged as [$product, $qty]) {
                    $lineTotal = $product->price * $qty;
                    $total += $lineTotal;
                    $lines[] = [
                        'product_id' => $product->id, 'name' => $product->name, 'type' => $product->type, 'qty' => Pos::units($qty),
                        'price' => $product->price, 'cost' => $product->type === 'recipe' ? Catalog::recipeCost($product) : $product->cost,
                        'total' => $lineTotal, 'product' => $product,
                    ];
                }
                $saleId = DB::table('sales')->insertGetId([
                    'business_id' => $businessId, 'store_id' => $storeId, 'user_id' => $user->id, 'cash_session_id' => $sessionId,
                    'customer_id' => $order % 4 === 1 ? $customers[$order % count($customers)] : null, 'uuid' => (string) Str::uuid(), 'number' => '',
                    'digest' => str_repeat('0', 64), 'currency' => 'LKR', 'subtotal' => $total, 'total' => $total,
                    'discount' => 0, 'tax' => 0, 'change' => 0, 'created_at' => $soldAt,
                    'order_type' => $orderType, 'table_label' => $table, 'kitchen_note' => $order % 5 === 3 ? 'Less spicy, no onions' : null,
                ]);
                $number = sprintf('POS-%05d', $saleId);
                Pos::table('sales', $businessId)->where('id', $saleId)->update(['number' => $number]);
                foreach ($lines as $line) {
                    DB::table('sale_items')->insert([
                        'business_id' => $businessId, 'sale_id' => $saleId, 'product_id' => $line['product_id'], 'name' => $line['name'],
                        'type' => $line['type'], 'qty' => $line['qty'], 'price' => $line['price'], 'cost' => $line['cost'],
                        'discount' => 0, 'tax' => 0, 'total' => $line['total'],
                    ]);
                    if ($line['type'] === 'recipe') {
                        Catalog::consumeRecipe($line['product'], $storeId, $line['qty'], $number, $user->id, $soldAt);
                    } else {
                        Catalog::move($line['product'], $storeId, -$line['qty'], $number, $user->id, $soldAt);
                    }
                }
                DB::table('payments')->insert([
                    'business_id' => $businessId, 'sale_id' => $saleId, 'method' => $method, 'amount' => $total,
                    'reference' => $method === 'cash' ? null : 'DEMO-'.$saleId,
                ]);
                if ($method === 'cash') {
                    $cash += $total;
                    DB::table('cash_movements')->insert([
                        'business_id' => $businessId, 'cash_session_id' => $sessionId, 'actor_id' => $user->id,
                        'amount' => $total, 'kind' => 'sale', 'reason' => $number, 'created_at' => $soldAt,
                    ]);
                }

                $products = [];
                foreach ($lines as $line) {
                    $products[$line['product_id']] = $line['product'];
                }
                Kitchen::createTicket($business, $storeId, $saleId, $number, $lines, $products, $user,
                    ['orderType' => $orderType, 'tableLabel' => $table, 'kitchenNote' => $order % 5 === 3 ? 'Less spicy, no onions' : null], $soldAt);
                // Older tickets are served; today's last three wait as ready, preparing and new on the kitchen display.
                $status = $day > 0 ? 'served' : ([0 => 'served', 1 => 'ready', 2 => 'preparing'][$index] ?? 'new');
                $base = new DateTimeImmutable($soldAt);
                $times = [
                    'started_at' => $status === 'new' ? null : Pos::date($base->modify('+2 minutes')->format(DATE_ATOM)),
                    'ready_at' => in_array($status, ['ready', 'served'], true) ? Pos::date($base->modify('+'.(9 + $order % 6).' minutes')->format(DATE_ATOM)) : null,
                    'served_at' => $status === 'served' ? Pos::date($base->modify('+'.(12 + $order % 6).' minutes')->format(DATE_ATOM)) : null,
                ];
                Pos::table('kitchen_orders', $businessId)->where('sale_id', $saleId)->update(['status' => $status] + $times);
            }

            Pos::table('cash_sessions', $businessId)->where('id', $sessionId)->update([
                'expected' => $cash, 'counted' => $day > 0 ? $cash : null, 'variance' => $day > 0 ? 0 : null,
                'closed_at' => $day > 0 ? Pos::date($date->setTime(23, 59)->format(DATE_ATOM)) : null,
            ]);
        }
    }
}
