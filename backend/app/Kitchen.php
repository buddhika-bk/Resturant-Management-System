<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use stdClass;

/** Kitchen order tickets (KOT): created with each register sale and worked through on the kitchen display. */
class Kitchen
{
    public const STATUSES = ['new', 'preparing', 'ready', 'served'];

    /** Call inside the sale transaction. Sends menu items and products marked for the kitchen to a new ticket. */
    public static function createTicket(stdClass $business, int $storeId, int $saleId, string $saleNumber, array $lines, array $products, stdClass $user, array $params, string $at): void
    {
        $items = array_values(array_filter($lines, fn (array $line) => $line['type'] === 'recipe' || ! empty($products[$line['product_id']]->kitchen)));
        if (! $items) {
            return;
        }
        $id = DB::table('kitchen_orders')->insertGetId([
            'business_id' => $business->id, 'store_id' => $storeId, 'sale_id' => $saleId, 'number' => '',
            'order_type' => $params['orderType'] ?? 'takeaway', 'table_label' => ($params['tableLabel'] ?? null) ?: null,
            'note' => ($params['kitchenNote'] ?? null) ?: null, 'cashier' => $user->name, 'status' => 'new', 'created_at' => $at,
        ]);
        DB::table('kitchen_orders')->where('id', $id)->update(['number' => sprintf('KOT-%05d', $id)]);
        DB::table('kitchen_order_items')->insert(array_map(fn (array $line) => [
            'business_id' => $business->id, 'kitchen_order_id' => $id, 'product_id' => $line['product_id'],
            'name' => $line['name'], 'qty' => $line['qty'],
        ], $items));
    }

    public static function forSale(stdClass $sale): ?array
    {
        $order = Pos::table('kitchen_orders', $sale->business_id)->where('sale_id', $sale->id)->first();
        return $order ? self::data($order, Pos::table('kitchen_order_items', $sale->business_id)->where('kitchen_order_id', $order->id)->get(), $sale->number) : null;
    }

    public function index(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['status' => 'sometimes|in:active,served,all', 'limit' => 'sometimes|integer|between:1,300']);
        $status = $input['status'] ?? 'active';
        $orders = Pos::storeFilter($request, Pos::table('kitchen_orders', $business->id))
            ->when($status === 'active', fn ($query) => $query->whereIn('status', ['new', 'preparing', 'ready']))
            ->when($status === 'served', fn ($query) => $query->where('status', 'served'))
            ->orderBy($status === 'active' ? 'id' : 'served_at', $status === 'active' ? 'asc' : 'desc')
            ->limit($input['limit'] ?? 150)->get();
        $items = Pos::table('kitchen_order_items', $business->id)->whereIn('kitchen_order_id', $orders->pluck('id'))->orderBy('id')->get()->groupBy('kitchen_order_id');
        $sales = Pos::table('sales', $business->id)->whereIn('id', $orders->pluck('sale_id'))->pluck('number', 'id');
        return Pos::data([
            'serverTime' => Pos::now(),
            'orders' => $orders->map(fn (stdClass $order) => self::data($order, $items->get($order->id, collect()), $sales->get($order->sale_id)))->values(),
        ]);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $input = $request->validate(['status' => 'required|in:'.implode(',', self::STATUSES)]);
        $data = Pos::transaction($request, function (stdClass $business) use ($request, $id, $input) {
            $order = Pos::find('kitchen_orders', $business->id, $id);
            Pos::store($request, $order->store_id);
            $now = Pos::now();
            $fields = ['status' => $input['status']];
            $stamp = ['preparing' => 'started_at', 'ready' => 'ready_at', 'served' => 'served_at'][$input['status']] ?? null;
            if ($stamp && ! $order->{$stamp}) {
                $fields[$stamp] = $now;
            }
            if ($input['status'] === 'new') {
                $fields += ['started_at' => null, 'ready_at' => null, 'served_at' => null];
            }
            Pos::table('kitchen_orders', $business->id)->where('id', $id)->update($fields);
            $order = Pos::find('kitchen_orders', $business->id, $id);
            $sale = Pos::find('sales', $business->id, $order->sale_id);
            Pos::audit($request, 'kitchen.'.$input['status'], $order->number, $business->id);
            return self::data($order, Pos::table('kitchen_order_items', $business->id)->where('kitchen_order_id', $id)->get(), $sale->number);
        });
        return Pos::data($data);
    }

    private static function data(stdClass $order, $items, ?string $saleNumber): array
    {
        return [
            'id' => $order->id, 'number' => $order->number, 'saleId' => $order->sale_id, 'saleNumber' => $saleNumber,
            'storeId' => $order->store_id, 'orderType' => $order->order_type, 'tableLabel' => $order->table_label,
            'note' => $order->note, 'cashier' => $order->cashier, 'status' => $order->status, 'createdAt' => $order->created_at,
            'startedAt' => $order->started_at, 'readyAt' => $order->ready_at, 'servedAt' => $order->served_at,
            'items' => collect($items)->map(fn (stdClass $item) => [
                'productId' => $item->product_id, 'name' => $item->name, 'qty' => Pos::quantity((int) $item->qty),
            ])->values(),
        ];
    }
}
