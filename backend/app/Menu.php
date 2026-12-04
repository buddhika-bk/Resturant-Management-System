<?php

namespace App;

use DateTimeImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use stdClass;

/**
 * The restaurant menu, split into Food and Beverages.
 *
 * Food items are usually recipes: selling one portion deducts each ingredient by the recipe quantity, and the
 * portion cost is the sum of ingredient costs. Beverages can be bottled stock (bought from suppliers, received
 * through goods received notes) or made to order from a recipe (juices, coffee, cocktails).
 * The response also lists menu items whose ingredients are at or below their low-stock level.
 */
class Menu
{
    public const SECTIONS = ['food', 'beverage'];

    private const BEVERAGE_WORDS = '/drink|beverage|juice|smoothie|coffee|\btea\b|cocktail|mocktail|beer|wine|spirit|soda|water|shake|lassi|latte|espresso|cappuccino|mojito/i';

    private const FOOD_WORDS = '/food|meal|main|starter|side|dessert|bakery|bake|snack|rice|curry|kottu|hopper|noodle|biryani|grill|bite|soup|salad|sandwich|burger|pizza|pasta|fruit bowl|cookie|biscuit|cake|brownie|pastry|pudding|treacle/i';

    /** Tableware, equipment and packaged retail goods, which stay off the menu even when named after a drink. */
    private const NOT_MENU_WORDS = '/\b(mugs?|cups?|glass(es)?|tumblers?|flasks?|bottle opener|kettles?|grinders?|machines?|lifestyle|merchandise|gift)\b/i';

    /** Best guess for items created before menu sections existed. Stocked retail goods stay off the menu. */
    public static function guessSection(?string $category, string $type, ?string $name = null): ?string
    {
        $category = trim($category.' '.$name);
        if ($type !== 'recipe' && preg_match(self::NOT_MENU_WORDS, $category)) {
            return null;
        }
        if (preg_match(self::BEVERAGE_WORDS, $category)) {
            return 'beverage';
        }
        if ($type === 'recipe' || preg_match(self::FOOD_WORDS, $category)) {
            return 'food';
        }
        return null;
    }

    public function index(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['storeId' => 'sometimes|nullable|integer|min:1']);
        $store = Pos::store($request, $input['storeId'] ?? null);
        $canSeeCost = Access::can(Pos::user($request), 'catalogue.write');

        $stock = Pos::table('inventory_balances', $business->id)->where('store_id', $store->id)->pluck('quantity', 'product_id');
        $products = Pos::table('products', $business->id)->orderBy('name')->get()->keyBy('id');
        $items = $products->filter(fn (stdClass $product) => in_array($product->menu_section, self::SECTIONS, true) && ! $product->ingredient && $product->type !== 'service');
        $recipeLines = Pos::table('recipe_items', $business->id)->whereIn('product_id', $items->keys())->get()->groupBy('product_id');

        $since = Pos::date((new DateTimeImmutable('now'))->modify('-30 days')->format(DATE_ATOM));
        $sold = Pos::table('sale_items', $business->id)->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.store_id', $store->id)->where('sales.created_at', '>=', $since)->whereIn('sale_items.product_id', $items->keys())
            ->selectRaw('sale_items.product_id, SUM(sale_items.qty) AS qty')->groupBy('sale_items.product_id')->pluck('qty', 'product_id');
        $lastPurchases = $this->lastPurchases($business, $items->where('type', 'product')->keys()->all());

        $ingredientData = function (stdClass $ingredient) use ($stock, $canSeeCost): array {
            $onHand = (int) $stock->get($ingredient->id, 0);
            return [
                'id' => $ingredient->id, 'name' => $ingredient->name, 'unit' => $ingredient->unit ?? 'pcs', 'cost' => $canSeeCost ? (int) $ingredient->cost : null,
                'stock' => Pos::quantity($onHand), 'lowStock' => Pos::quantity((int) $ingredient->low_stock),
                'level' => $onHand <= 0 ? 'out' : ($onHand <= (int) $ingredient->low_stock ? 'low' : 'ok'),
            ];
        };

        $menu = ['food' => [], 'beverage' => []];
        $alerts = [];
        foreach ($items as $item) {
            $price = (int) $item->price;
            $data = [
                'id' => $item->id, 'name' => $item->name, 'sku' => $item->sku, 'category' => $item->category, 'section' => $item->menu_section,
                'type' => $item->type, 'kind' => $item->type === 'recipe' ? 'made' : 'stocked', 'unit' => $item->unit ?? 'pcs',
                'price' => $price, 'taxBps' => (int) $item->tax_bps, 'active' => (bool) $item->active, 'kitchen' => (bool) $item->kitchen,
                'sold30' => Pos::quantity((int) $sold->get($item->id, 0)),
            ];
            if ($item->type === 'recipe') {
                $lines = [];
                $portions = null;
                $cost = 0;
                foreach ($recipeLines->get($item->id, collect()) as $line) {
                    $ingredient = $products->get($line->ingredient_id);
                    if (! $ingredient) {
                        continue;
                    }
                    $lineCost = intdiv((int) $ingredient->cost * (int) $line->quantity + 500, 1000);
                    $cost += $lineCost;
                    $onHand = (int) $stock->get($ingredient->id, 0);
                    $canMake = intdiv(max(0, $onHand), max(1, (int) $line->quantity));
                    $portions = $portions === null ? $canMake : min($portions, $canMake);
                    $lines[] = $ingredientData($ingredient) + ['ingredientId' => $ingredient->id, 'qty' => Pos::quantity((int) $line->quantity),
                        'lineCost' => $canSeeCost ? $lineCost : null, 'portions' => $canMake];
                }
                usort($lines, fn (array $a, array $b) => strcmp($a['name'], $b['name']));
                $low = array_values(array_filter($lines, fn (array $line) => $line['level'] !== 'ok' || $line['portions'] < 5));
                $data += [
                    'recipe' => $lines, 'portions' => $portions, 'cost' => $canSeeCost ? $cost : null,
                    'status' => $portions === null ? 'no_recipe' : ($portions === 0 ? 'unavailable' : ($low ? 'low' : 'available')),
                ];
                if ($item->active && $low) {
                    $alerts[] = [
                        'productId' => $item->id, 'name' => $item->name, 'section' => $item->menu_section, 'portions' => $portions,
                        'ingredients' => array_map(fn (array $line) => array_intersect_key($line, array_flip(['ingredientId', 'name', 'unit', 'stock', 'lowStock', 'level', 'qty', 'portions'])), $low),
                    ];
                }
            } else {
                $onHand = (int) $stock->get($item->id, 0);
                $data += [
                    'cost' => $canSeeCost ? (int) $item->cost : null, 'stock' => Pos::quantity($onHand), 'lowStock' => Pos::quantity((int) $item->low_stock),
                    'stockValue' => $canSeeCost ? intdiv(max(0, $onHand) * (int) $item->cost + 500, 1000) : null,
                    'lastPurchase' => $canSeeCost ? ($lastPurchases[$item->id] ?? null) : null,
                    'status' => $onHand <= 0 ? 'out' : ($onHand <= (int) $item->low_stock ? 'low' : 'available'),
                ];
            }
            if ($canSeeCost) {
                $data['margin'] = $price - (int) $data['cost'];
                $data['costPercent'] = $price > 0 ? round($data['cost'] * 100 / $price, 1) : null;
            }
            $menu[$item->menu_section][] = $data;
        }
        usort($alerts, fn (array $a, array $b) => [$a['portions'] ?? 0, $a['name']] <=> [$b['portions'] ?? 0, $b['name']]);

        return Pos::data([
            'storeId' => $store->id, 'canSeeCost' => $canSeeCost,
            'food' => $menu['food'], 'beverages' => $menu['beverage'], 'alerts' => $alerts,
            'ingredients' => $products->filter(fn (stdClass $product) => $product->ingredient && $product->type === 'product' && $product->active)
                ->map($ingredientData)->values(),
        ]);
    }

    /** Latest goods received cost, date and supplier for stocked items. */
    private function lastPurchases(stdClass $business, array $productIds): array
    {
        if (! $productIds || ! \Illuminate\Support\Facades\Schema::hasTable('goods_receipt_lines')) {
            return [];
        }
        $rows = Pos::table('goods_receipt_lines', $business->id)
            ->join('goods_receipts', 'goods_receipts.id', '=', 'goods_receipt_lines.goods_receipt_id')
            ->leftJoin('accounting_suppliers', 'accounting_suppliers.id', '=', 'goods_receipts.supplier_id')
            ->whereIn('goods_receipt_lines.product_id', $productIds)
            ->orderByDesc('goods_receipts.date')->orderByDesc('goods_receipt_lines.id')
            ->get(['goods_receipt_lines.product_id', 'goods_receipt_lines.unit_cost', 'goods_receipt_lines.quantity', 'goods_receipts.date', 'goods_receipts.number', 'accounting_suppliers.name as supplier']);
        $result = [];
        foreach ($rows as $row) {
            $result[$row->product_id] ??= [
                'unitCost' => (int) $row->unit_cost, 'quantity' => Pos::quantity((int) $row->quantity), 'date' => $row->date,
                'grn' => $row->number, 'supplier' => $row->supplier,
            ];
        }
        return $result;
    }
}
