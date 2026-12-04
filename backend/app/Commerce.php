<?php

namespace App;

use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use stdClass;

class Commerce
{
    public function sales(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate([
            'from' => 'sometimes|date', 'to' => 'sometimes|date', 'limit' => 'sometimes|integer|between:1,1000',
            'customerId' => 'sometimes|integer|min:1',
            'before' => 'required_with:beforeId|date', 'beforeId' => 'required_with:before|integer|min:1',
        ]);
        $sales = Pos::storeFilter($request, Pos::table('sales', $business->id))
            ->when($input['from'] ?? null, fn (Builder $query, string $from) => $query->where('created_at', '>=', Pos::date($from)))
            ->when($input['to'] ?? null, fn (Builder $query, string $to) => $query->where('created_at', '<', Pos::date($to)))
            ->when($input['customerId'] ?? null, fn (Builder $query, int $customerId) => $query->where('customer_id', $customerId))
            ->when($input['before'] ?? null, function (Builder $query, string $before) use ($input) {
                $at = Pos::date($before);
                $query->where(fn (Builder $page) => $page->where('created_at', '<', $at)->orWhere(
                    fn (Builder $tie) => $tie->where('created_at', $at)->where('id', '<', $input['beforeId']),
                ));
            })
            ->latest('created_at')->latest('id')->limit($input['limit'] ?? 500)->get();
        $ids = $sales->pluck('id');
        $items = Pos::table('sale_items', $business->id)->whereIn('sale_id', $ids)->get()->groupBy('sale_id');
        $payments = Pos::table('payments', $business->id)->whereIn('sale_id', $ids)->get()->groupBy('sale_id');
        $refunds = Pos::table('refunds', $business->id)->whereIn('sale_id', $ids)->get()->groupBy('sale_id');
        $refundItems = Pos::table('refund_items', $business->id)->whereIn('refund_id', $refunds->flatten(1)->pluck('id'))->get()->groupBy('sale_item_id');
        $cashiers = Pos::table('users', $business->id)->whereIn('id', $sales->pluck('user_id'))->pluck('name', 'id');
        $customers = Pos::table('customers', $business->id)->whereIn('id', $sales->pluck('customer_id')->filter())->pluck('name', 'id');

        return Pos::data($sales->map(fn (stdClass $sale) => $this->formatSale(
            $sale, $items->get($sale->id, collect()), $payments->get($sale->id, collect()), $refunds->get($sale->id, collect()),
            $refundItems, $cashiers->get($sale->user_id), $customers->get($sale->customer_id),
        )));
    }

    public function checkout(Request $request): JsonResponse
    {
        $sale = Pos::transaction($request, fn (stdClass $business) => $this->commitSale(
            $request, $business, $request->all(), Pos::device($request),
        ));
        return Pos::data($sale, 201);
    }

    public function commitSale(Request $request, stdClass $business, array $input, ?stdClass $device, ?array $lease = null): array
    {
        $presence = $lease ? 'required' : 'sometimes';
        $params = Validator::make($input, [
            'uuid' => 'required|string|max:100|regex:/^[A-Za-z0-9_-]+$/',
            'storeId' => 'required|integer|min:1', 'cashSessionId' => "$presence|nullable|integer|min:1",
            'customerId' => 'sometimes|nullable|integer|min:1', 'soldAt' => "$presence|date",
            'loyaltyPoints' => 'sometimes|integer|between:0,1000000',
            'items' => 'required|array|min:1|max:100', 'items.*.productId' => 'required|integer|min:1|distinct',
            'items.*.qty' => 'required|numeric|decimal:0,3|between:0.001,10000', 'items.*.discount' => 'sometimes|integer|min:0',
            'items.*.price' => "$presence|integer|between:0,1000000000", 'items.*.taxBps' => "$presence|integer|between:0,10000",
            'payments' => 'required|array|min:1|max:12', 'payments.*.method' => 'required|in:cash,card,bank',
            'payments.*.amount' => 'required|integer|between:0,1000000000000000', 'payments.*.reference' => 'sometimes|nullable|string|max:120',
            'orderType' => 'sometimes|in:dine_in,takeaway,delivery', 'tableLabel' => 'sometimes|nullable|string|max:40',
            'kitchenNote' => 'sometimes|nullable|string|max:250',
        ])->validate();
        $digest = hash('sha256', json_encode($params, JSON_THROW_ON_ERROR));
        $user = Pos::user($request);
        $store = Pos::store($request, $params['storeId'], ! $lease);

        $existing = Pos::table('sales', $business->id)->where('uuid', $params['uuid'])->first();
        if ($existing) {
            abort_if($existing->digest !== $digest || $existing->store_id !== $store->id
                || $existing->user_id !== $user->id || $existing->device_id !== $device?->id, 409, 'This sale identifier is already associated with a different sale.');
            return $this->loadSale($existing);
        }

        $soldAt = $lease ? Pos::date($params['soldAt']) : Pos::now();
        $session = $this->saleSession($request, $business, $store->id, $params['cashSessionId'] ?? null, $device, $soldAt);
        $customerId = $params['customerId'] ?? null;
        if ($customerId) {
            Pos::find('customers', $business->id, $customerId);
        }

        $points = (int) ($params['loyaltyPoints'] ?? 0);
        abort_if($points && $lease, 422, 'Connect the register before redeeming loyalty points.');
        $loyaltyProgram = $customerId && PlanFeatures::allows($business, 'loyalty') ? Loyalty::program($business) : null;
        $loyaltyDiscount = Loyalty::redemption($business, $customerId, $points, $loyaltyProgram);
        $remainingRedemption = $loyaltyDiscount;

        $lines = [];
        $products = [];
        $totals = ['subtotal' => 0, 'discount' => 0, 'tax' => 0, 'total' => 0];
        foreach ($params['items'] as $inputLine) {
            $product = Pos::find('products', $business->id, $inputLine['productId']);
            $snapshot = $lease ? $this->offlinePrice($product, $lease, $soldAt, $inputLine) : $product;
            abort_if(! $snapshot->active, 409, "{$product->name} is no longer available.");
            abort_if((bool) ($product->ingredient ?? false), 422, "{$product->name} is a kitchen ingredient and cannot be sold at the register.");
            $quantity = Pos::units($inputLine['qty']);
            $gross = intdiv($snapshot->price * $quantity + 500, 1000);
            $discount = (int) ($inputLine['discount'] ?? 0);
            abort_if($discount > $gross, 422, "Discount exceeds the line price for {$product->name}.");
            $lineRedemption = min($remainingRedemption, $gross - $discount);
            $remainingRedemption -= $lineRedemption;
            $discount += $lineRedemption;
            $tax = intdiv(($gross - $discount) * $snapshot->tax_bps + 5000, 10000);
            $lineTotal = $gross - $discount + $tax;
            // A menu item's cost of sale is the current cost of the ingredients in one portion.
            $unitCost = $product->type === 'recipe' ? Catalog::recipeCost($product) : $snapshot->cost;
            $lines[] = [
                'product_id' => $product->id, 'name' => $snapshot->name, 'type' => $product->type === 'recipe' ? 'recipe' : $snapshot->type, 'qty' => $quantity,
                'price' => $snapshot->price, 'cost' => $unitCost, 'discount' => $discount, 'tax' => $tax, 'total' => $lineTotal,
                'loyalty_discount' => $lineRedemption,
            ];
            $products[$product->id] = $product;
            $totals['subtotal'] += $gross;
            $totals['discount'] += $discount;
            $totals['tax'] += $tax;
            $totals['total'] += $lineTotal;
        }

        abort_if($remainingRedemption > 0, 422, 'Loyalty points exceed the sale subtotal after other discounts.');
        $earned = ! empty($loyaltyProgram['enabled']) ? intdiv($totals['subtotal'] - $totals['discount'], $loyaltyProgram['earnStep']) : 0;

        $paid = 0;
        $cash = 0;
        $allowedMethods = $lease ? ($lease['paymentMethods'] ?? []) : json_decode($business->payment_methods, true);
        foreach ($params['payments'] as $payment) {
            abort_unless(in_array($payment['method'], $allowedMethods, true), 422, 'This payment method is not enabled.');
            $paid += $payment['amount'];
            if ($payment['method'] === 'cash') {
                $cash += $payment['amount'];
            }
        }
        $change = $paid - $totals['total'];
        abort_if($change < 0, 422, 'Payment does not cover the sale total.');
        abort_if($change > $cash, 422, 'Non-cash payment exceeds the sale total.');
        $cashNet = $cash - $change;

        $saleId = DB::table('sales')->insertGetId([
            'business_id' => $business->id, 'store_id' => $store->id, 'user_id' => $user->id, 'device_id' => $device?->id,
            'cash_session_id' => $session->id, 'customer_id' => $customerId, 'uuid' => $params['uuid'], 'number' => '',
            'digest' => $digest, 'currency' => $business->currency, 'change' => $change, 'created_at' => $soldAt,
            'loyalty_earned' => $earned, 'loyalty_redeemed' => $points, 'loyalty_discount' => $loyaltyDiscount,
            'order_type' => $params['orderType'] ?? 'takeaway', 'table_label' => ($params['tableLabel'] ?? null) ?: null,
            'kitchen_note' => ($params['kitchenNote'] ?? null) ?: null,
        ] + $totals);
        $number = sprintf('POS-%05d', $saleId);
        Pos::table('sales', $business->id)->where('id', $saleId)->update(['number' => $number]);
        DB::table('sale_items')->insert(array_map(fn (array $line) => ['business_id' => $business->id, 'sale_id' => $saleId] + $line, $lines));
        foreach ($lines as $line) {
            if ($line['type'] === 'product') {
                Catalog::move($products[$line['product_id']], $store->id, -$line['qty'], $number, $user->id, $soldAt);
            } elseif ($line['type'] === 'recipe') {
                Catalog::consumeRecipe($products[$line['product_id']], $store->id, $line['qty'], $number, $user->id, $soldAt);
            }
        }
        Kitchen::createTicket($business, $store->id, $saleId, $number, $lines, $products, $user, $params, $soldAt);
        DB::table('payments')->insert(array_map(fn (array $payment) => [
            'business_id' => $business->id, 'sale_id' => $saleId, 'method' => $payment['method'],
            'amount' => $payment['amount'], 'reference' => $payment['reference'] ?? null,
        ], $params['payments']));
        if ($cashNet > 0) {
            $this->recordCash($session, $cashNet, 'sale', $number, $user->id, $soldAt);
        }
        $sale = Pos::find('sales', $business->id, $saleId);
        if ($loyaltyProgram && $loyaltyProgram['enabled']) {
            Loyalty::recordSale($business, $sale, $loyaltyProgram);
        }
        PosAccounting::sale($business, $sale);
        return $this->loadSale($sale);
    }

    private function offlinePrice(stdClass $product, array $lease, string $soldAt, array $input): stdClass
    {
        $issuedAt = gmdate('Y-m-d\TH:i:s\Z', $lease['iat']);
        $history = Pos::table('product_price_history', $product->business_id)->where('product_id', $product->id);
        $atIssuance = (clone $history)->where('effective_at', '<=', $issuedAt)->latest('effective_at')->latest('id')->first();
        if ($atIssuance && $atIssuance->price == $input['price'] && $atIssuance->tax_bps == $input['taxBps'] && $atIssuance->active) {
            return $atIssuance;
        }
        $price = $history->where('effective_at', '>', $issuedAt)->where('effective_at', '<=', $soldAt)
            ->where('price', $input['price'])->where('tax_bps', $input['taxBps'])->where('active', true)
            ->latest('effective_at')->latest('id')->first();
        abort_if(! $price, 409, "The offline price for {$product->name} requires review.");
        return $price;
    }

    private function saleSession(Request $request, stdClass $business, int $storeId, ?int $sessionId, ?stdClass $device, string $soldAt): stdClass
    {
        $query = Pos::table('cash_sessions', $business->id)->where('store_id', $storeId)->where('opened_at', '<=', $soldAt)
            ->whereNull('closed_at')->where('device_id', $device?->id);
        if (! $device) {
            $query->where('user_id', Pos::user($request)->id);
        }
        $session = $query->when($sessionId, fn (Builder $query) => $query->where('id', $sessionId))->first();
        abort_if(! $session, 409, 'Open an authorized cash session before completing this sale.');
        return $session;
    }

    public function refund(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'reason' => 'required|string|max:250', 'items' => 'required|array|min:1|max:100',
            'items.*.productId' => 'required|integer|min:1|distinct', 'items.*.qty' => 'required|numeric|decimal:0,3|between:0.001,10000',
        ]);
        $sale = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $sale = Pos::find('sales', $business->id, $id);
            $store = Pos::store($request, $sale->store_id, true);
            $actor = Pos::user($request);
            $saleLines = Pos::table('sale_items', $business->id)->where('sale_id', $sale->id)->get()->keyBy('product_id');
            $refunds = Pos::table('refunds', $business->id)->where('sale_id', $sale->id)->get();
            $previousItems = Pos::table('refund_items', $business->id)->whereIn('refund_id', $refunds->pluck('id'))->get()->groupBy('sale_item_id');
            $lines = [];
            $total = 0;
            $now = Pos::now();

            foreach ($input['items'] as $line) {
                $item = $saleLines->get($line['productId']);
                abort_if(! $item, 422, 'Refund item was not included in the sale.');
                $refunded = (int) $previousItems->get($item->id, collect())->sum('qty');
                $quantity = Pos::units($line['qty']);
                $nextQty = $refunded + $quantity;
                abort_if($nextQty > $item->qty, 422, 'Refund quantity exceeds the remaining sale quantity.');
                $amount = Pos::proportionalAmount($item->total, $nextQty, $item->qty)
                    - Pos::proportionalAmount($item->total, $refunded, $item->qty);
                $total += $amount;
                $lines[] = ['business_id' => $business->id, 'sale_item_id' => $item->id, 'qty' => $quantity, 'total' => $amount];
                if ($item->type === 'product') {
                    $product = Pos::find('products', $business->id, $item->product_id);
                    Catalog::move($product, $store->id, $quantity, 'Refund '.$sale->number, $actor->id, $now);
                }
            }

            $originalCash = Pos::table('payments', $business->id)->where('sale_id', $sale->id)->where('method', 'cash')->sum('amount') - $sale->change;
            $refundCash = min($total, max(0, $originalCash - $refunds->sum('cash')));
            if ($refundCash > 0) {
                $session = $this->saleSession($request, $business, $store->id, null, Pos::device($request), $now);
                $this->recordCash($session, -$refundCash, 'refund', $sale->number, $actor->id, $now);
            }
            $refundId = DB::table('refunds')->insertGetId([
                'business_id' => $business->id, 'sale_id' => $sale->id, 'user_id' => $actor->id,
                'reason' => $input['reason'], 'total' => $total, 'cash' => $refundCash, 'created_at' => $now,
            ]);
            DB::table('refund_items')->insert(array_map(fn (array $line) => $line + ['refund_id' => $refundId], $lines));
            Loyalty::recordRefund($business, $sale, $refundId, $saleLines, $previousItems, $lines);
            PosAccounting::refund($business, $sale, Pos::find('refunds', $business->id, $refundId));
            Pos::audit($request, 'sale.refunded', $sale->number, $business->id, $input['reason'], null, ['refundId' => $refundId, 'total' => $total, 'cash' => $refundCash]);
            return $this->loadSale($sale);
        });
        return Pos::data($sale, 201);
    }

    private function loadSale(stdClass $sale): array
    {
        $items = Pos::table('sale_items', $sale->business_id)->where('sale_id', $sale->id)->get();
        $payments = Pos::table('payments', $sale->business_id)->where('sale_id', $sale->id)->get();
        $refunds = Pos::table('refunds', $sale->business_id)->where('sale_id', $sale->id)->get();
        $refundItems = Pos::table('refund_items', $sale->business_id)->whereIn('refund_id', $refunds->pluck('id'))->get()->groupBy('sale_item_id');
        $cashier = Pos::find('users', $sale->business_id, $sale->user_id);
        $customer = $sale->customer_id ? Pos::find('customers', $sale->business_id, $sale->customer_id) : null;
        return $this->formatSale($sale, $items, $payments, $refunds, $refundItems, $cashier->name, $customer?->name)
            + ['kitchenOrder' => Kitchen::forSale($sale)];
    }

    private function formatSale(stdClass $sale, $items, $payments, $refunds, $refundItems, ?string $cashierName, ?string $customerName): array
    {
        $formattedItems = $items->map(fn (stdClass $item) => [
            'productId' => $item->product_id, 'name' => $item->name, 'qty' => Pos::quantity((int) $item->qty), 'price' => (int) $item->price,
            'discount' => (int) $item->discount, 'tax' => (int) $item->tax, 'total' => (int) $item->total, 'type' => $item->type,
            'refundedQty' => Pos::quantity((int) $refundItems->get($item->id, collect())->sum('qty')),
        ])->values();
        $refundQuantity = $formattedItems->sum(fn (array $item) => Pos::units($item['refundedQty']));
        $status = $refundQuantity === 0 ? 'completed' : ($refundQuantity === (int) $items->sum('qty') ? 'refunded' : 'partially_refunded');
        return [
            'id' => $sale->id, 'uuid' => $sale->uuid, 'number' => $sale->number, 'createdAt' => $sale->created_at,
            'total' => (int) $sale->total, 'subtotal' => (int) $sale->subtotal, 'discount' => (int) $sale->discount,
            'tax' => (int) $sale->tax, 'change' => (int) $sale->change, 'currency' => $sale->currency,
            'loyaltyEarned' => (int) $sale->loyalty_earned, 'loyaltyRedeemed' => (int) $sale->loyalty_redeemed, 'loyaltyDiscount' => (int) $sale->loyalty_discount,
            'customerId' => $sale->customer_id, 'customerName' => $customerName, 'cashierName' => $cashierName,
            'storeId' => $sale->store_id, 'cashSessionId' => $sale->cash_session_id, 'status' => $status,
            'orderType' => $sale->order_type ?? 'takeaway', 'tableLabel' => $sale->table_label ?? null, 'kitchenNote' => $sale->kitchen_note ?? null,
            'refundedTotal' => (int) $refunds->sum('total'), 'items' => $formattedItems,
            'payments' => $payments->map(fn (stdClass $row) => ['method' => $row->method, 'amount' => (int) $row->amount, 'reference' => $row->reference])->values(),
            'refunds' => $refunds->map(fn (stdClass $row) => ['id' => $row->id, 'total' => (int) $row->total, 'cash' => (int) $row->cash, 'reason' => $row->reason, 'createdAt' => $row->created_at])->values(),
        ];
    }

    public function sessions(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $user = Pos::user($request);
        $device = Pos::device($request);
        $query = Pos::storeFilter($request, Pos::table('cash_sessions', $business->id));
        if ($device) {
            $query->where('device_id', $device->id);
        } elseif (! Access::can($user, 'reports.read')) {
            $query->where('user_id', $user->id)->whereNull('device_id');
        }
        $sessions = $query->latest('id')->limit(300)->get();
        $movements = Pos::table('cash_movements', $business->id)->whereIn('cash_session_id', $sessions->pluck('id'))->get()->groupBy('cash_session_id');
        return Pos::data($sessions->map(fn (stdClass $session) => $this->sessionData($session, $movements->get($session->id, collect()))));
    }

    public function openSession(Request $request): JsonResponse
    {
        $input = $request->validate(['storeId' => 'required|integer|min:1', 'opening' => 'required|integer|between:0,1000000000000']);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            $user = Pos::user($request);
            $device = Pos::device($request);
            $store = Pos::store($request, $input['storeId'], true);
            $active = Pos::table('cash_sessions', $business->id)->where('store_id', $store->id)->whereNull('closed_at')->where('device_id', $device?->id);
            if (! $device) {
                $active->where('user_id', $user->id);
            }
            abort_if($active->exists(), 409, 'An active cash session already exists.');
            $id = DB::table('cash_sessions')->insertGetId([
                'business_id' => $business->id, 'store_id' => $store->id, 'device_id' => $device?->id, 'user_id' => $user->id,
                'opened_at' => Pos::now(), 'opening' => $input['opening'], 'expected' => $input['opening'],
            ]);
            $session = $this->loadSession(Pos::find('cash_sessions', $business->id, $id));
            Pos::audit($request, 'cash.opened', "Session #$id", $business->id, null, null, $session);
            return $session;
        });
        return Pos::data($data, 201);
    }

    public function cashMovement(Request $request, int $id): JsonResponse
    {
        $input = $request->validate(['amount' => 'required|integer|between:-1000000000000,1000000000000|not_in:0', 'reason' => 'required|string|max:250']);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $session = $this->authorizedSession($request, $business, $id);
            $this->recordCash($session, $input['amount'], $input['amount'] > 0 ? 'cash_in' : 'cash_out', $input['reason'], Pos::user($request)->id, Pos::now());
            $result = $this->loadSession(Pos::find('cash_sessions', $business->id, $id));
            Pos::audit($request, 'cash.movement', "Session #$id", $business->id, $input['reason'], $session->expected, $result['expected']);
            return $result;
        });
        return Pos::data($data, 201);
    }

    public function closeSession(Request $request, int $id): JsonResponse
    {
        $input = $request->validate(['counted' => 'required|integer|between:0,1000000000000000', 'reason' => 'sometimes|nullable|string|max:250']);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $session = $this->authorizedSession($request, $business, $id);
            $variance = (int) $input['counted'] - $session->expected;
            $reason = $input['reason'] ?? null;
            if (abs($variance) >= config('pos.cash_variance_minor') && ! $reason) {
                Pos::issue('reason', 'Enter a reason for the cash variance.');
            }
            Pos::table('cash_sessions', $business->id)->where('id', $id)->update([
                'closed_at' => Pos::now(), 'counted' => $input['counted'], 'variance' => $variance, 'close_reason' => $reason,
            ]);
            $result = $this->loadSession(Pos::find('cash_sessions', $business->id, $id));
            Pos::audit($request, 'cash.closed', "Session #$id", $business->id, $reason, null, $result);
            return $result;
        });
        return Pos::data($data);
    }

    private function authorizedSession(Request $request, stdClass $business, int $id): stdClass
    {
        $session = Pos::find('cash_sessions', $business->id, $id);
        Pos::store($request, $session->store_id);
        $device = Pos::device($request);
        $user = Pos::user($request);
        if ($device) {
            abort_if($device->id !== $session->device_id, 404, 'Cash session not found.');
        } elseif (! Access::can($user, 'reports.read')) {
            abort_if($session->user_id !== $user->id || $session->device_id, 404, 'Cash session not found.');
        }
        abort_if($session->closed_at, 409, 'This cash session is already closed.');
        return $session;
    }

    private function recordCash(stdClass $session, int $amount, string $kind, string $reason, int $actorId, string $createdAt): void
    {
        $expected = $session->expected + $amount;
        abort_if($expected < 0, 409, 'There is insufficient cash in this session.');
        DB::table('cash_movements')->insert([
            'business_id' => $session->business_id, 'cash_session_id' => $session->id, 'actor_id' => $actorId,
            'amount' => $amount, 'kind' => $kind, 'reason' => $reason, 'created_at' => $createdAt,
        ]);
        Pos::table('cash_sessions', $session->business_id)->where('id', $session->id)->update(['expected' => $expected]);
    }

    private function loadSession(stdClass $session): array
    {
        return $this->sessionData($session, Pos::table('cash_movements', $session->business_id)->where('cash_session_id', $session->id)->get());
    }

    private function sessionData(stdClass $session, $movements): array
    {
        return [
            'id' => $session->id, 'storeId' => $session->store_id, 'deviceId' => $session->device_id, 'userId' => $session->user_id,
            'openedAt' => $session->opened_at, 'closedAt' => $session->closed_at, 'opening' => (int) $session->opening,
            'expected' => (int) $session->expected, 'counted' => $session->counted === null ? null : (int) $session->counted,
            'variance' => $session->variance === null ? null : (int) $session->variance,
            'status' => $session->closed_at ? 'closed' : 'open', 'reason' => $session->close_reason,
            'movements' => $movements->map(fn (stdClass $row) => [
                'id' => $row->id, 'amount' => (int) $row->amount, 'reason' => $row->reason, 'kind' => $row->kind, 'createdAt' => $row->created_at,
            ])->values(),
        ];
    }
}
