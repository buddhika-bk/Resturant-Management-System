<?php

namespace App;

use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

class Catalog
{
    public function products(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['storeId' => 'sometimes|nullable|integer|min:1']);
        $store = Pos::store($request, $input['storeId'] ?? null);
        $canSeeCost = Access::can(Pos::user($request), 'catalogue.write');
        $rows = Pos::table('products', $business->id)
            ->leftJoin('inventory_balances', fn ($join) => $join->on('inventory_balances.product_id', '=', 'products.id')
                ->on('inventory_balances.business_id', '=', 'products.business_id')->where('inventory_balances.store_id', $store->id))
            ->when(! $canSeeCost, fn (Builder $query) => $query->where('products.active', true))
            ->select('products.*', 'inventory_balances.quantity as stock')->orderBy('products.name')->get();
        $recipes = self::recipes($business->id, $rows->where('type', 'recipe')->pluck('id')->all(), $store->id);
        return Pos::data($rows->map(fn (stdClass $item) => $this->productData($item, $canSeeCost, $recipes->get($item->id))));
    }

    public function createProduct(Request $request): JsonResponse
    {
        return $this->saveProduct($request);
    }

    public function updateProduct(Request $request, int $id): JsonResponse
    {
        return $this->saveProduct($request, $id);
    }

    private function saveProduct(Request $request, ?int $id = null): JsonResponse
    {
        $data = Pos::transaction($request, function (stdClass $business) use ($request, $id) {
            $existing = $id === null ? null : Pos::find('products', $business->id, $id);
            $presence = $existing ? 'sometimes' : 'required';
            $unique = fn (string $field) => Rule::unique('products', $field)->where('business_id', $business->id)->ignore($id);
            $input = $request->validate([
                'name' => "$presence|required|string|max:160",
                'sku' => [$presence, 'required', 'string', 'max:64', $unique('sku')],
                'barcode' => ['sometimes', 'nullable', 'string', 'max:80', $unique('barcode')],
                'category' => 'sometimes|required|string|max:100', 'type' => [$presence, Rule::in(['product', 'service', 'recipe'])],
                'unit' => 'sometimes|required|string|max:16', 'ingredient' => 'sometimes|boolean', 'kitchen' => 'sometimes|boolean',
                'menuSection' => ['sometimes', 'nullable', Rule::in(Menu::SECTIONS)],
                'recipe' => 'sometimes|array|max:50', 'recipe.*.ingredientId' => 'required|integer|min:1|distinct',
                'recipe.*.qty' => 'required|numeric|decimal:0,3|between:0.001,100000',
                'price' => "$presence|required|integer|between:0,1000000000", 'cost' => 'sometimes|integer|between:0,1000000000',
                'taxBps' => 'sometimes|integer|between:0,10000', 'lowStock' => 'sometimes|numeric|decimal:0,3|between:0,1000000',
                'active' => 'sometimes|boolean', 'stock' => 'sometimes|numeric|decimal:0,3|between:0,1000000',
                'storeId' => 'sometimes|nullable|integer|min:1',
            ]);
            if ($existing && isset($input['type']) && $input['type'] !== $existing->type) {
                Pos::issue('type', 'Create a new item to change between stock and service types.');
            }
            if ($existing && isset($input['stock'])) {
                Pos::issue('stock', 'Use inventory adjustments to change stock.');
            }
            $type = $input['type'] ?? $existing?->type;
            $recipe = $input['recipe'] ?? null;
            if ($recipe !== null) {
                abort_if($type !== 'recipe', 422, 'Only menu items can have a recipe.');
                abort_if($recipe !== [] && ! PlanFeatures::allows($business, 'recipes'), 403, 'Your subscription plan does not include recipe-based stock.');
            }
            abort_if(! empty($input['ingredient']) && $type !== 'product', 422, 'Only stocked products can be ingredients.');
            $stock = Pos::units($input['stock'] ?? 0);
            $store = Pos::store($request, $input['storeId'] ?? null, true);
            unset($input['stock'], $input['storeId'], $input['recipe']);
            if (! $existing && $type === 'recipe' && ! array_key_exists('kitchen', $input)) {
                $input['kitchen'] = true;
            }
            $fields = Pos::clean($input, ['taxBps' => 'tax_bps', 'lowStock' => 'low_stock', 'menuSection' => 'menu_section']);
            $ingredient = $fields['ingredient'] ?? (bool) ($existing?->ingredient ?? false);
            if ($ingredient || $type === 'service') {
                $fields['menu_section'] = null;
            } elseif (! $existing && ! array_key_exists('menu_section', $fields)) {
                $fields['menu_section'] = Menu::guessSection($fields['category'] ?? null, $type, $fields['name'] ?? null);
            }
            if (isset($fields['low_stock'])) {
                $fields['low_stock'] = Pos::units($fields['low_stock']);
            }

            if ((! $existing && ($fields['active'] ?? true)) || $existing && ! $existing->active && ! empty($fields['active'])) {
                TenantAdmin::assertCapacity($business, 'products');
            }
            if ($existing) {
                if ($fields !== []) {
                    Pos::table('products', $business->id)->where('id', $id)->update($fields);
                }
            } else {
                $id = DB::table('products')->insertGetId(['business_id' => $business->id] + $fields + [
                    'category' => 'Uncategorized', 'cost' => 0, 'tax_bps' => $business->tax_bps, 'low_stock' => 5000,
                ]);
            }
            $product = Pos::find('products', $business->id, $id);
            if ($recipe !== null) {
                self::saveRecipe($product, $recipe);
            }
            if (! $existing || array_intersect_key($fields, array_flip(['name', 'price', 'cost', 'tax_bps', 'active']))) {
                $this->savePriceSnapshot($product);
            }
            if (! $existing && $stock > 0) {
                abort_if($product->type !== 'product', 422, $product->type === 'recipe' ? 'A menu item takes its stock from its ingredients.' : 'A service cannot have stock.');
                self::move($product, $store->id, $stock, 'Opening stock', Pos::user($request)->id);
            }
            $product->stock = self::stock($product, $store->id);
            $data = $this->productData($product, true, self::recipes($business->id, [$product->id], $store->id)->get($product->id));
            Pos::audit($request, $existing ? 'product.updated' : 'product.created', $product->name, $business->id, null, $existing ? $this->productData($existing, true) : null, $data);
            return $data;
        });
        return Pos::data($data, $id === null ? 201 : 200);
    }

    private function productData(stdClass $item, bool $canSeeCost, $recipe = null): array
    {
        $data = [
            'id' => $item->id, 'name' => $item->name, 'sku' => $item->sku, 'barcode' => $item->barcode,
            'category' => $item->category, 'type' => $item->type, 'price' => (int) $item->price,
            'cost' => $canSeeCost ? (int) $item->cost : null, 'taxBps' => (int) $item->tax_bps,
            'stock' => Pos::quantity((int) ($item->stock ?? 0)), 'lowStock' => Pos::quantity((int) $item->low_stock), 'active' => (bool) $item->active,
            'unit' => $item->unit ?? 'pcs', 'ingredient' => (bool) ($item->ingredient ?? false), 'kitchen' => (bool) ($item->kitchen ?? false),
            'menuSection' => $item->menu_section ?? null,
        ];
        if ($item->type === 'recipe') {
            $lines = collect($recipe ?? []);
            // Whole portions the current ingredient stock can make; null when the menu item has no recipe yet.
            $data['stock'] = $lines->isEmpty() ? null : (int) $lines->min(fn (stdClass $line) => intdiv(max(0, (int) $line->stock), max(1, (int) $line->quantity)));
            $data['recipe'] = $lines->map(fn (stdClass $line) => [
                'ingredientId' => $line->ingredient_id, 'name' => $line->name, 'unit' => $line->unit,
                'qty' => Pos::quantity((int) $line->quantity), 'stock' => Pos::quantity((int) $line->stock),
            ])->values();
            if ($canSeeCost) {
                $data['recipeCost'] = $lines->sum(fn (stdClass $line) => intdiv((int) $line->cost * (int) $line->quantity + 500, 1000));
            }
        }
        return $data;
    }

    /** Recipe lines for menu items, with each ingredient's stock at the store, grouped by menu item id. */
    public static function recipes(int $businessId, array $productIds, int $storeId)
    {
        if (! $productIds) {
            return collect();
        }
        return DB::table('recipe_items')->where('recipe_items.business_id', $businessId)->whereIn('recipe_items.product_id', $productIds)
            ->join('products', 'products.id', '=', 'recipe_items.ingredient_id')
            ->leftJoin('inventory_balances', fn ($join) => $join->on('inventory_balances.product_id', '=', 'recipe_items.ingredient_id')
                ->on('inventory_balances.business_id', '=', 'recipe_items.business_id')->where('inventory_balances.store_id', $storeId))
            ->select('recipe_items.product_id', 'recipe_items.ingredient_id', 'recipe_items.quantity', 'products.name', 'products.unit', 'products.cost',
                DB::raw('COALESCE(inventory_balances.quantity, 0) as stock'))
            ->orderBy('products.name')->get()->groupBy('product_id');
    }

    private static function saveRecipe(stdClass $product, array $recipe): void
    {
        $rows = [];
        foreach ($recipe as $line) {
            $ingredient = Pos::find('products', $product->business_id, $line['ingredientId']);
            abort_if($ingredient->id === $product->id || $ingredient->type !== 'product', 422, "{$ingredient->name} cannot be used as an ingredient. Choose a stocked product.");
            $rows[] = ['business_id' => $product->business_id, 'product_id' => $product->id, 'ingredient_id' => $ingredient->id, 'quantity' => Pos::units($line['qty'])];
        }
        Pos::table('recipe_items', $product->business_id)->where('product_id', $product->id)->delete();
        if ($rows) {
            DB::table('recipe_items')->insert($rows);
        }
    }

    /** Ingredient cost of one portion of a menu item, in minor units. */
    public static function recipeCost(stdClass $product): int
    {
        return (int) Pos::table('recipe_items', $product->business_id)->where('recipe_items.product_id', $product->id)
            ->join('products', 'products.id', '=', 'recipe_items.ingredient_id')->get(['products.cost', 'recipe_items.quantity'])
            ->sum(fn (stdClass $line) => intdiv((int) $line->cost * (int) $line->quantity + 500, 1000));
    }

    /** Deduct the ingredients used for $quantity (thousandths) portions of a menu item from store stock. */
    public static function consumeRecipe(stdClass $product, int $storeId, int $quantity, string $reason, int $actorId, string $createdAt): void
    {
        $lines = Pos::table('recipe_items', $product->business_id)->where('product_id', $product->id)->orderBy('ingredient_id')->get();
        foreach ($lines as $line) {
            $ingredient = Pos::find('products', $product->business_id, $line->ingredient_id);
            $used = intdiv($quantity * (int) $line->quantity + 500, 1000);
            if ($used > 0) {
                self::move($ingredient, $storeId, -$used, $reason.' · '.$product->name, $actorId, $createdAt);
            }
        }
    }

    public static function savePriceSnapshot(stdClass $product, ?string $effectiveAt = null): void
    {
        DB::table('product_price_history')->insert([
            'business_id' => $product->business_id, 'product_id' => $product->id, 'name' => $product->name,
            'type' => $product->type, 'price' => $product->price, 'cost' => $product->cost,
            'tax_bps' => $product->tax_bps, 'active' => $product->active, 'effective_at' => $effectiveAt ?? Pos::now(),
        ]);
    }

    public function inventory(Request $request): JsonResponse
    {
        $query = Pos::table('stock_movements', Pos::business($request)->id)
            ->join('products', fn ($join) => $join->on('products.id', '=', 'stock_movements.product_id')->on('products.business_id', '=', 'stock_movements.business_id'))
            ->select('stock_movements.*', 'products.name as product_name');
        return Pos::data(Pos::storeFilter($request, $query, 'stock_movements.store_id')
            ->latest('stock_movements.id')->limit(500)->get()->map(fn (stdClass $row) => $this->movementData($row)));
    }

    public function adjust(Request $request): JsonResponse
    {
        $input = $request->validate([
            'storeId' => 'required|integer|min:1', 'productId' => 'required|integer|min:1',
            'quantity' => 'required|numeric|decimal:0,3|between:-1000000,1000000', 'reason' => 'required|string|max:250',
            'expectedStock' => 'sometimes|numeric|decimal:0,3|between:0,2147483.647',
        ]);
        $row = Pos::transaction($request, function (stdClass $business) use ($request, $input) {
            $store = Pos::store($request, $input['storeId'], true);
            $product = Pos::find('products', $business->id, $input['productId']);
            abort_if(isset($input['expectedStock']) && Pos::units($input['expectedStock']) !== self::stock($product, $store->id), 409, 'Stock changed while counting. Refresh the current quantity and try again.');
            $quantity = Pos::units($input['quantity']);
            abort_if($quantity === 0, 422, 'Stock movement quantity must be nonzero.');
            $movement = self::move($product, $store->id, $quantity, $input['reason'], Pos::user($request)->id);
            $writeOff = intdiv((int) $product->cost * -$quantity + 500, 1000);
            if ($quantity < 0 && $writeOff > 0) {
                // Stock written off (wastage, spoilage or a short count) moves from Inventory to Food wastage and spoilage.
                AccountingLedger::post($business, AccountingLedger::localDate($business), 'stock_writeoff', (string) $movement->id,
                    'Stock write-off: '.$product->name.' · '.$input['reason'], [['code' => '5100', 'debit' => $writeOff], ['code' => '1200', 'credit' => $writeOff]]);
            }
            Pos::audit($request, 'stock.adjusted', $product->name, $business->id, $input['reason'], null, $this->movementData($movement));
            return $movement;
        });
        return Pos::data($this->movementData($row), 201);
    }

    public function transfer(Request $request): JsonResponse
    {
        $input = $request->validate([
            'fromStoreId' => 'required|integer|min:1|different:toStoreId', 'toStoreId' => 'required|integer|min:1',
            'productId' => 'required|integer|min:1', 'quantity' => 'required|numeric|decimal:0,3|between:0.001,1000000',
            'reason' => 'required|string|max:200',
        ]);
        $results = Pos::transaction($request, function (stdClass $business) use ($request, $input) {
            $from = Pos::store($request, $input['fromStoreId'], true);
            $to = Pos::store($request, $input['toStoreId'], true);
            $product = Pos::find('products', $business->id, $input['productId']);
            $actor = Pos::user($request)->id;
            $quantity = Pos::units($input['quantity']);
            $out = self::move($product, $from->id, -$quantity, 'Transfer out: '.$input['reason'], $actor);
            $in = self::move($product, $to->id, $quantity, 'Transfer in: '.$input['reason'], $actor);
            $result = [$this->movementData($out), $this->movementData($in)];
            Pos::audit($request, 'stock.transferred', $product->name, $business->id, $input['reason'], null, $result);
            return $result;
        });
        return Pos::data($results, 201);
    }

    private function movementData(stdClass $row): array
    {
        return [
            'id' => $row->id, 'productId' => $row->product_id, 'productName' => $row->product_name,
            'quantity' => Pos::quantity((int) $row->quantity), 'reason' => $row->reason, 'createdAt' => $row->created_at,
            'storeId' => $row->store_id,
        ];
    }

    public static function stock(stdClass $product, int $storeId): int
    {
        return (int) Pos::table('inventory_balances', $product->business_id)->where('product_id', $product->id)
            ->where('store_id', $storeId)->value('quantity');
    }

    public static function move(stdClass $product, int $storeId, int $quantity, string $reason, int $actorId, ?string $createdAt = null): stdClass
    {
        abort_if($product->type !== 'product', 422, 'A service cannot have stock movements.');
        $stock = self::stock($product, $storeId) + $quantity;
        abort_if($stock < 0, 409, "Insufficient stock for {$product->name}.");
        abort_if($stock > 2147483647, 422, 'Stock quantity exceeds the maximum.');
        $fields = ['business_id' => $product->business_id, 'product_id' => $product->id, 'store_id' => $storeId];
        DB::table('inventory_balances')->updateOrInsert($fields, ['quantity' => $stock]);
        $movementFields = $fields + [
            'actor_id' => $actorId, 'quantity' => $quantity, 'reason' => $reason, 'created_at' => $createdAt ?? Pos::now(),
        ];
        $id = DB::table('stock_movements')->insertGetId($movementFields);
        return (object) (['id' => $id, 'product_name' => $product->name] + $movementFields);
    }
}
