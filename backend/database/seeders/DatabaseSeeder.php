<?php

namespace Database\Seeders;

use App\Catalog;
use App\Pos;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        if (! app()->environment('local', 'testing')) {
            throw new \RuntimeException('Demo data can only be seeded in a local or testing environment.');
        }
        if (DB::table('businesses')->exists() || DB::table('users')->exists()) {
            $this->command?->warn('Demo seeding skipped because the database already contains accounts.');
            return;
        }

        DB::transaction(function () {
            $now = new DateTimeImmutable('now', new DateTimeZone('Asia/Colombo'));
            $createdAt = Pos::date($now->modify('-2 months')->format(DATE_ATOM));
            $renewsAt = Pos::date($now->modify('+21 days')->format(DATE_ATOM));
            $password = password_hash('MintDemo2026!', PASSWORD_DEFAULT);
            foreach ([
                ['Starter', 499900, 1, 1, 5, 2, 500], ['Growth', 999900, 3, 5, 25, 10, 5000],
                ['Enterprise', 1499900, 7, 25, 100, 50, 30000],
            ] as [$name, $price, $days, $stores, $users, $devices, $products]) {
                DB::table('plans')->insert([
                    'name' => $name, 'price' => $price, 'currency' => 'LKR', 'offline_days' => $days, 'max_stores' => $stores,
                    'tier' => strtolower($name),
                    'annual_price' => ['Starter' => 4999800, 'Growth' => 9999900, 'Enterprise' => 14999900][$name],
                    'max_users' => $users, 'max_devices' => $devices, 'max_products' => $products,
                ]);
            }
            $ownerEmail = 'owner@mintpos.test';
            $demo = [
                ['Mint Market', 'Nethmi Perera', $ownerEmail, 'active', 2, 'active'],
                ['Ceylon Corner', 'Kavisha Silva', 'owner@ceylon.example', 'active', 1, 'trial'],
                ['Harbor Goods', 'Dilan Jayasinghe', 'owner@harbor.example', 'active', 2, 'active'],
                ['Palm & Co.', 'Amara Fernando', 'owner@palm.example', 'suspended', 1, 'past_due'],
                ['Hilltop Grocery', 'Ruwan Dias', 'owner@hilltop.example', 'pending', 3, 'trial'],
            ];
            foreach ($demo as [$name, $owner, $email, $status, $plan, $subscription]) {
                $id = DB::table('businesses')->insertGetId([
                    'name' => $name, 'owner_name' => $owner, 'email' => $email, 'phone' => '+94 11 555 0148',
                    'status' => $status, 'plan_id' => $plan, 'subscription_status' => $subscription, 'renews_at' => $renewsAt,
                    'currency' => 'LKR', 'timezone' => 'Asia/Colombo', 'tax_bps' => 0, 'receipt_footer' => 'Thank you for shopping with us!',
                    'payment_methods' => json_encode(['cash', 'card', 'bank'], JSON_THROW_ON_ERROR), 'created_at' => $createdAt,
                ]);
                DB::table('stores')->insert([
                    'business_id' => $id, 'name' => $id === 1 ? 'Colombo Flagship' : 'Main Store',
                    'address' => $id === 1 ? '48 Galle Road, Colombo 03' : '',
                ]);
                DB::table('users')->insert([
                    'business_id' => $id, 'scope' => 'tenant', 'name' => $owner, 'email' => $email, 'password' => $password, 'role' => 'owner',
                ]);
            }
            $mainStore = Pos::table('stores', 1)->first();
            $secondStore = DB::table('stores')->insertGetId(['business_id' => 1, 'name' => 'Kandy Branch', 'address' => '16 Peradeniya Road, Kandy']);
            $owner = Pos::table('users', 1)->where('role', 'owner')->first();
            $cashier = DB::table('users')->insertGetId([
                'business_id' => 1, 'store_id' => $mainStore->id, 'scope' => 'tenant', 'name' => 'Sahan Wickrama',
                'email' => 'cashier@mintpos.test', 'password' => $password, 'role' => 'cashier',
            ]);
            $admin = DB::table('users')->insertGetId([
                'scope' => 'platform', 'name' => 'Avery Morgan', 'email' => 'admin@mintpos.test', 'password' => $password, 'role' => 'super_admin',
            ]);
            DB::table('devices')->insert([
                ['business_id' => 1, 'store_id' => $mainStore->id, 'uuid' => 'mint-register-01', 'name' => 'Front Register', 'status' => 'active', 'created_at' => $createdAt],
                ['business_id' => 1, 'store_id' => $secondStore, 'uuid' => 'mint-register-02', 'name' => 'Kandy Register', 'status' => 'active', 'created_at' => $createdAt],
            ]);

            foreach ([
                ['Ayesha Fernando', 'ayesha@example.test', '+94 77 555 0195', 'Loyalty customer'],
                ['Nimal Jayasinghe', 'nimal@example.test', '+94 71 555 0173', ''],
                ['Priya Perera', 'priya@example.test', '+94 76 555 0110', 'Prefers digital receipts'],
                ['Heshan Silva', 'heshan@example.test', '+94 75 555 0147', ''],
            ] as [$name, $email, $phone, $notes]) {
                DB::table('customers')->insert(['business_id' => 1, 'name' => $name, 'email' => $email, 'phone' => $phone, 'notes' => $notes]);
            }

            $products = [
                ['Cold Brew Coffee', 'BEV-101', 'Beverages', 95000, 41000, 0, 52, 8, 'product'],
                ['Ceremonial Matcha', 'BEV-102', 'Beverages', 169000, 76000, 0, 19, 6, 'product'],
                ['Ceylon Black Tea', 'PAN-201', 'Pantry', 145000, 65000, 0, 88, 8, 'product'],
                ['Oat Milk', 'PAN-202', 'Pantry', 119000, 75000, 0, 12, 12, 'product'],
                ['Almond Granola', 'PAN-203', 'Pantry', 182000, 98000, 0, 8, 8, 'product'],
                ['Sea Salt Dark Chocolate', 'SNA-301', 'Snacks', 79000, 35000, 0, 43, 8, 'product'],
                ['Coconut Chips', 'SNA-302', 'Snacks', 63000, 26000, 0, 9, 9, 'product'],
                ['Sourdough Loaf', 'BAK-401', 'Bakery', 120000, 61000, 0, 16, 6, 'product'],
                ['Butter Croissant', 'BAK-402', 'Bakery', 55000, 25000, 0, 55, 10, 'product'],
                ['Reusable Canvas Tote', 'LIF-501', 'Lifestyle', 195000, 80000, 1800, 9, 10, 'product'],
                ['Ceramic Coffee Mug', 'LIF-502', 'Lifestyle', 225000, 112000, 1800, 24, 5, 'product'],
                ['Gift Wrapping', 'SRV-601', 'Services', 45000, 11500, 0, 0, 0, 'service'],
            ];
            $catalogue = [];
            foreach ($products as $index => [$name, $sku, $category, $price, $cost, $tax, $stock, $low, $type]) {
                $id = DB::table('products')->insertGetId([
                    'business_id' => 1, 'name' => $name, 'sku' => $sku, 'barcode' => '479000000'.str_pad((string) ($index + 1), 4, '0', STR_PAD_LEFT),
                    'category' => $category, 'type' => $type, 'price' => $price, 'cost' => $cost, 'tax_bps' => $tax, 'low_stock' => Pos::units($low),
                ]);
                $product = Pos::find('products', 1, $id);
                Catalog::savePriceSnapshot($product, $createdAt);
                if ($type === 'product') {
                    Catalog::move($product, $mainStore->id, Pos::units($stock + 100), 'Opening stock', $owner->id, $createdAt);
                    Catalog::move($product, $secondStore, Pos::units($stock + 60), 'Opening stock', $owner->id, $createdAt);
                }
                $catalogue[] = $product;
            }
            DB::table('products')->insert([
                'business_id' => 2, 'name' => 'Ceylon Corner Filter Coffee', 'sku' => 'CC-101', 'category' => 'Beverages',
                'type' => 'product', 'price' => 95000, 'cost' => 40000, 'tax_bps' => 0, 'low_stock' => 5000,
            ]);

            for ($offset = 13; $offset >= 0; $offset--) {
                $day = $now->modify("-$offset days");
                $opened = Pos::date($day->setTime(0, 0)->format(DATE_ATOM));
                $closed = Pos::date($day->setTime(23, 0)->format(DATE_ATOM));
                foreach ([$mainStore->id, $secondStore] as $storeId) {
                    $operator = $storeId === $mainStore->id ? $cashier : $owner->id;
                    $opening = 1000000;
                    $expected = $opening;
                    $sessionId = DB::table('cash_sessions')->insertGetId([
                        'business_id' => 1, 'store_id' => $storeId, 'user_id' => $operator,
                        'opened_at' => $opened, 'opening' => $opening, 'expected' => $opening,
                    ]);
                    $count = $storeId === $mainStore->id ? (4 + (($offset * 17) % 7)) : 4;
                    for ($saleIndex = 0; $saleIndex < $count; $saleIndex++) {
                        $at = $offset === 0
                            ? $day->modify('-'.(10 + $saleIndex * 5).' minutes')
                            : $day->setTime(9 + $saleIndex, ($saleIndex * 13) % 60);
                        $soldAt = max($opened, Pos::date($at->format(DATE_ATOM)));
                        $method = ['cash', 'card', 'cash', 'bank'][($saleIndex + $offset) % 4];
                        $sequence = ($saleIndex * 17 + $offset * 13 + $storeId);
                        $chosen = [$catalogue[$sequence % count($catalogue)], $catalogue[($sequence + 5) % count($catalogue)]];
                        $lines = [];
                        $subtotal = $tax = $discount = $total = 0;
                        foreach ($chosen as $lineIndex => $item) {
                            $quantity = 1 + (($sequence + $lineIndex) % 3);
                            $gross = $item->price * $quantity;
                            $lineDiscount = ($sequence + $lineIndex) % 9 === 0 ? 10000 : 0;
                            $lineTax = intdiv(($gross - $lineDiscount) * $item->tax_bps + 5000, 10000);
                            $lineTotal = $gross - $lineDiscount + $lineTax;
                            $subtotal += $gross;
                            $tax += $lineTax;
                            $discount += $lineDiscount;
                            $total += $lineTotal;
                            $lines[] = [
                                'business_id' => 1, 'product_id' => $item->id, 'name' => $item->name, 'type' => $item->type,
                                'qty' => Pos::units($quantity), 'price' => $item->price, 'cost' => $item->cost, 'discount' => $lineDiscount,
                                'tax' => $lineTax, 'total' => $lineTotal,
                            ];
                        }
                        $id = DB::table('sales')->insertGetId([
                            'business_id' => 1, 'store_id' => $storeId, 'user_id' => $operator, 'cash_session_id' => $sessionId,
                            'customer_id' => $saleIndex % 3 === 0 ? ($sequence % 4 + 1) : null, 'uuid' => (string) Str::uuid(),
                            'number' => '', 'digest' => str_repeat('0', 64), 'currency' => 'LKR', 'subtotal' => $subtotal,
                            'discount' => $discount, 'tax' => $tax, 'total' => $total, 'change' => 0, 'created_at' => $soldAt,
                        ]);
                        $number = sprintf('POS-%05d', $id);
                        DB::table('sales')->where('id', $id)->update(['number' => $number]);
                        DB::table('sale_items')->insert(array_map(fn (array $line) => $line + ['sale_id' => $id], $lines));
                        DB::table('payments')->insert([
                            'business_id' => 1, 'sale_id' => $id, 'method' => $method, 'amount' => $total,
                            'reference' => $method === 'cash' ? null : strtoupper($method).'-'.$id,
                        ]);
                        foreach ($chosen as $lineIndex => $item) {
                            if ($item->type === 'product') {
                                Catalog::move($item, $storeId, -$lines[$lineIndex]['qty'], $number, $operator, $soldAt);
                            }
                        }
                        if ($method === 'cash') {
                            DB::table('cash_movements')->insert([
                                'business_id' => 1, 'cash_session_id' => $sessionId, 'actor_id' => $operator,
                                'amount' => $total, 'kind' => 'sale', 'reason' => $number, 'created_at' => $soldAt,
                            ]);
                            $expected += $total;
                        }
                    }
                    DB::table('cash_sessions')->where('id', $sessionId)->update([
                        'expected' => $expected, 'counted' => $offset > 0 ? $expected : null, 'variance' => $offset > 0 ? 0 : null,
                        'closed_at' => $offset > 0 ? $closed : null,
                    ]);
                }
            }
            foreach ($catalogue as $index => $item) {
                if ($item->type === 'product') {
                    $target = Pos::units($products[$index][6]);
                    $remaining = Catalog::stock($item, $mainStore->id);
                    if ($remaining !== $target) {
                        Catalog::move($item, $mainStore->id, $target - $remaining, 'Closing stock count', $owner->id);
                    }
                }
            }
            DB::table('cash_sessions')->insert([
                'business_id' => 1, 'store_id' => $mainStore->id, 'user_id' => $owner->id, 'opened_at' => Pos::now(), 'opening' => 500000, 'expected' => 500000,
            ]);
            foreach ([
                [1, 'INV-1201', 599900, 'paid'], [2, 'INV-1202', 249900, 'open'],
                [3, 'INV-1203', 599900, 'paid'], [4, 'INV-1204', 249900, 'overdue'],
            ] as [$businessId, $number, $amount, $status]) {
                DB::table('invoices')->insert([
                    'business_id' => $businessId, 'number' => $number, 'amount' => $amount, 'currency' => 'LKR', 'status' => $status,
                    'due_at' => $status === 'overdue' ? $createdAt : $renewsAt, 'paid_at' => $status === 'paid' ? Pos::now() : null,
                ]);
            }
            DB::table('audit_logs')->insert([
                ['business_id' => 1, 'actor_id' => $admin, 'scope' => 'platform', 'action' => 'business.created', 'target' => 'Mint Market', 'reason' => 'Initial onboarding', 'created_at' => $createdAt],
                ['business_id' => 4, 'actor_id' => $admin, 'scope' => 'platform', 'action' => 'business.updated', 'target' => 'Palm & Co.', 'reason' => 'Awaiting renewal payment', 'created_at' => Pos::now()],
                ['business_id' => 1, 'actor_id' => $owner->id, 'scope' => 'tenant', 'action' => 'devices.created', 'target' => 'Front Register', 'reason' => 'Store launch', 'created_at' => $createdAt],
            ]);
        });
        if (! app()->environment('testing')) {
            $this->call(RestaurantDemoSeeder::class);
        }
    }
}
