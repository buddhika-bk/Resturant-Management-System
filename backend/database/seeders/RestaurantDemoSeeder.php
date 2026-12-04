<?php

namespace Database\Seeders;

use App\Catalog;
use App\Pos;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/** Sample restaurant data for the local demo business: ingredients, recipe menu items, a kitchen login and employees. */
class RestaurantDemoSeeder extends Seeder
{
    public function run(): void
    {
        $business = DB::table('businesses')->where('email', 'owner@mintpos.test')->first();
        if (! $business) {
            return;
        }
        if (Pos::table('products', $business->id)->where('sku', 'ING-RICE')->exists()) {
            $this->seedSuppliers($business);
            return;
        }
        DB::transaction(function () use ($business) {
            $id = $business->id;
            $at = Pos::now();
            // Show every restaurant package feature (kitchen, recipes, HR) in the local demo.
            if ($enterprise = DB::table('plans')->where('tier', 'enterprise')->value('id')) {
                DB::table('businesses')->where('id', $id)->update(['plan_id' => $enterprise]);
            }
            $stores = Pos::table('stores', $id)->orderBy('id')->pluck('id')->all();
            $owner = Pos::table('users', $id)->where('role', 'owner')->first();

            $ingredients = [];
            foreach ([
                ['ING-RICE', 'Basmati rice', 'kg', 60000, 50, 10], ['ING-CHICKEN', 'Chicken', 'kg', 180000, 25, 5],
                ['ING-EGG', 'Eggs', 'pcs', 5000, 240, 30], ['ING-OIL', 'Cooking oil', 'l', 90000, 20, 4],
                ['ING-ONION', 'Big onions', 'kg', 40000, 15, 3], ['ING-FLOUR', 'Wheat flour', 'kg', 25000, 30, 5],
                ['ING-COCONUT', 'Coconut milk', 'l', 70000, 12, 3], ['ING-MILK', 'Fresh milk', 'l', 45000, 15, 3],
                ['ING-TEA', 'Ceylon tea leaves', 'kg', 150000, 3, .5], ['ING-SUGAR', 'Sugar', 'kg', 30000, 10, 2],
                ['ING-VEG', 'Mixed vegetables', 'kg', 50000, 15, 3],
            ] as [$sku, $name, $unit, $cost, $stock, $low]) {
                $productId = DB::table('products')->insertGetId([
                    'business_id' => $id, 'name' => $name, 'sku' => $sku, 'category' => 'Ingredients', 'type' => 'product',
                    'price' => 0, 'cost' => $cost, 'tax_bps' => 0, 'low_stock' => Pos::units($low), 'unit' => $unit, 'ingredient' => true,
                ]);
                $product = Pos::find('products', $id, $productId);
                Catalog::savePriceSnapshot($product);
                foreach ($stores as $storeId) {
                    Catalog::move($product, $storeId, Pos::units($stock), 'Opening stock', $owner->id, $at);
                }
                $ingredients[$sku] = $productId;
            }

            foreach ([
                ['MENU-101', 'Chicken biryani', 'Rice', 150000, ['ING-RICE' => .25, 'ING-CHICKEN' => .2, 'ING-OIL' => .03, 'ING-ONION' => .05]],
                ['MENU-102', 'Egg fried rice', 'Rice', 90000, ['ING-RICE' => .25, 'ING-EGG' => 2, 'ING-OIL' => .03, 'ING-VEG' => .08]],
                ['MENU-103', 'Chicken curry and rice', 'Rice', 110000, ['ING-RICE' => .2, 'ING-CHICKEN' => .15, 'ING-COCONUT' => .1, 'ING-ONION' => .03]],
                ['MENU-201', 'Chicken kottu', 'Kottu', 120000, ['ING-FLOUR' => .15, 'ING-CHICKEN' => .15, 'ING-EGG' => 1, 'ING-OIL' => .03, 'ING-VEG' => .1]],
                ['MENU-202', 'Vegetable kottu', 'Kottu', 85000, ['ING-FLOUR' => .15, 'ING-EGG' => 1, 'ING-OIL' => .03, 'ING-VEG' => .15]],
                ['MENU-301', 'Egg hoppers (set of 3)', 'Hoppers', 45000, ['ING-FLOUR' => .12, 'ING-COCONUT' => .1, 'ING-EGG' => 3]],
                ['MENU-401', 'Milk tea', 'Beverages', 25000, ['ING-MILK' => .15, 'ING-TEA' => .005, 'ING-SUGAR' => .015]],
            ] as [$sku, $name, $category, $price, $recipe]) {
                $productId = DB::table('products')->insertGetId([
                    'business_id' => $id, 'name' => $name, 'sku' => $sku, 'category' => $category, 'type' => 'recipe',
                    'price' => $price, 'cost' => 0, 'tax_bps' => 0, 'low_stock' => 0, 'unit' => 'portion', 'kitchen' => true, 'menu_section' => \App\Menu::guessSection($category, 'recipe', $name) ?? 'food',
                ]);
                Catalog::savePriceSnapshot(Pos::find('products', $id, $productId));
                foreach ($recipe as $ingredient => $quantity) {
                    DB::table('recipe_items')->insert(['business_id' => $id, 'product_id' => $productId,
                        'ingredient_id' => $ingredients[$ingredient], 'quantity' => Pos::units($quantity)]);
                }
            }

            DB::table('users')->insert([
                'business_id' => $id, 'store_id' => $stores[0], 'scope' => 'tenant', 'name' => 'Chef Pradeep',
                'email' => 'kitchen@mintpos.test', 'password' => password_hash('MintDemo2026!', PASSWORD_DEFAULT), 'role' => 'kitchen',
            ]);

            foreach ([
                ['EMP-001', 'Pradeep Kumara', 'Head chef', 'Kitchen', 12000000, 1500000],
                ['EMP-002', 'Nimal Perera', 'Cook', 'Kitchen', 6500000, 800000],
                ['EMP-003', 'Kamala Silva', 'Steward', 'Service', 4500000, 500000],
                ['EMP-004', 'Sahan Wickrama', 'Cashier', 'Front office', 5000000, 500000],
                ['EMP-005', 'Ishara Bandara', 'Kitchen helper', 'Kitchen', 3800000, 300000],
            ] as [$code, $name, $designation, $department, $basic, $allowances]) {
                DB::table('employees')->insert([
                    'business_id' => $id, 'store_id' => $stores[0], 'code' => $code, 'name' => $name, 'designation' => $designation,
                    'department' => $department, 'basic_salary' => $basic, 'allowances' => $allowances, 'joined_on' => '2026-01-01',
                ]);
            }
        });
        $this->seedSuppliers($business);
    }

    /** Suppliers and the ingredients each one provides, with one purchase order awaiting delivery. Safe to run again. */
    private function seedSuppliers(object $business): void
    {
        $id = $business->id;
        if (! \Illuminate\Support\Facades\Schema::hasTable('supplier_products') || Pos::table('supplier_products', $id)->exists()) {
            return;
        }
        $ingredients = Pos::table('products', $id)->where('sku', 'like', 'ING-%')->pluck('id', 'sku')->all();
        $stores = Pos::table('stores', $id)->orderBy('id')->pluck('id')->all();
        $owner = Pos::table('users', $id)->where('role', 'owner')->first();
        if (! $stores || ! $owner || ! isset($ingredients['ING-RICE'])) {
            return;
        }
        $at = Pos::now();
        DB::transaction(function () use ($id, $ingredients, $stores, $owner, $at) {
                // Suppliers and the ingredients each one provides, with one purchase order awaiting delivery.
                foreach ([
                    ['Ceylon Rice Mills', 'Sunil Rathnayake', 'Dry goods', '0112 456 781', 30, ['ING-RICE', 'ING-FLOUR', 'ING-SUGAR', 'ING-TEA']],
                    ['Fresh Catch Seafood', 'Mahesh Fernando', 'Meat and fish', '0773 210 455', 7, ['ING-CHICKEN', 'ING-EGG']],
                    ['Green Valley Vegetables', 'Ruwani Perera', 'Vegetables', '0714 889 012', 0, ['ING-VEG', 'ING-ONION', 'ING-COCONUT', 'ING-OIL']],
                    ['Highland Dairy', 'Nadeesha Wickramasinghe', 'Dairy', '0812 233 901', 14, ['ING-MILK']],
                ] as $index => [$supplierName, $contact, $category, $phone, $terms, $skus]) {
                    $existing = DB::table('accounting_suppliers')->where('business_id', $id)->where('name', $supplierName)->value('id');
                    $supplierId = $existing ?: DB::table('accounting_suppliers')->insertGetId([
                        'business_id' => $id, 'code' => sprintf('SUP-%03d', 101 + $index), 'name' => $supplierName, 'contact_person' => $contact,
                        'category' => $category, 'phone' => $phone, 'payment_terms' => $terms, 'active' => true, 'created_at' => $at,
                    ]);
                    $lines = [];
                    foreach ($skus as $sku) {
                        $ingredient = Pos::find('products', $id, $ingredients[$sku]);
                        DB::table('supplier_products')->insert([
                            'business_id' => $id, 'supplier_id' => $supplierId, 'product_id' => $ingredient->id, 'unit_cost' => $ingredient->cost,
                            'preferred' => true, 'lead_days' => $terms === 0 ? 1 : 2,
                        ]);
                        $lines[] = ['product_id' => $ingredient->id, 'name' => $ingredient->name, 'unit' => $ingredient->unit, 'quantity' => Pos::units(10), 'unit_cost' => $ingredient->cost];
                    }
                    if ($index === 0) {
                        $orderId = DB::table('purchase_orders')->insertGetId([
                            'business_id' => $id, 'supplier_id' => $supplierId, 'store_id' => $stores[0], 'number' => '', 'status' => 'ordered',
                            'order_date' => substr($at, 0, 10), 'total' => array_sum(array_map(fn (array $line) => intdiv($line['quantity'] * $line['unit_cost'] + 500, 1000), $lines)),
                            'created_by' => $owner->id, 'created_at' => $at, 'ordered_at' => $at,
                        ]);
                        DB::table('purchase_orders')->where('id', $orderId)->update(['number' => sprintf('LPO-%05d', $orderId)]);
                        DB::table('purchase_order_lines')->insert(array_map(fn (array $line) => ['business_id' => $id, 'purchase_order_id' => $orderId] + $line, $lines));
                    }
                }

        });
    }
}
