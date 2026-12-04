<?php

namespace App;

use DateTimeImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

/**
 * Supplier management.
 *
 * - Supplier directory with contact details, payment terms and the items each supplier provides.
 * - Purchase orders (LPO): draft -> ordered -> partially received -> received, or cancelled.
 * - Goods received notes (GRN), against a purchase order or as a direct purchase. A GRN adds the stock to the
 *   outlet, updates the item's moving-average cost (so recipe costs follow purchase prices), and creates a supplier
 *   bill in accounts payable: Dr 1200 Inventory / Cr 2000 Accounts payable.
 * - Supplier payments settle the oldest open bills first: Dr 2000 Accounts payable / Cr the chosen cash or bank account.
 *
 * Supplier bills are ordinary accounting documents, so they also appear in Accounting payables and aging.
 */
class Suppliers
{
    private const ORDER_STATUSES = ['draft', 'ordered', 'partial', 'received', 'cancelled'];

    // ---------------------------------------------------------------- Suppliers

    public function index(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $suppliers = Pos::table('accounting_suppliers', $business->id)->orderBy('name')->get();
        $balances = $this->balances($business);
        $since = (new DateTimeImmutable(AccountingLedger::localDate($business)))->modify('-30 days')->format('Y-m-d');
        $purchases = Pos::table('goods_receipts', $business->id)->where('date', '>=', $since)
            ->selectRaw('supplier_id, SUM(total) AS total')->groupBy('supplier_id')->pluck('total', 'supplier_id');
        $openOrders = Pos::table('purchase_orders', $business->id)->whereIn('status', ['draft', 'ordered', 'partial'])
            ->selectRaw('supplier_id, COUNT(*) AS orders')->groupBy('supplier_id')->pluck('orders', 'supplier_id');
        $items = Pos::table('supplier_products', $business->id)->selectRaw('supplier_id, COUNT(*) AS items')->groupBy('supplier_id')->pluck('items', 'supplier_id');
        return Pos::data($suppliers->map(fn (stdClass $supplier) => self::supplierData($supplier) + [
            'balance' => $balances[$supplier->id]['balance'] ?? 0, 'overdue' => $balances[$supplier->id]['overdue'] ?? 0,
            'purchases30' => (int) $purchases->get($supplier->id, 0), 'openOrders' => (int) $openOrders->get($supplier->id, 0),
            'itemCount' => (int) $items->get($supplier->id, 0),
        ])->values());
    }

    public function show(Request $request, int $id): JsonResponse
    {
        $business = Pos::business($request);
        $supplier = Pos::find('accounting_suppliers', $business->id, $id);
        $orders = Pos::table('purchase_orders', $business->id)->where('supplier_id', $id)->orderByDesc('id')->limit(50)->get();
        $receipts = Pos::table('goods_receipts', $business->id)->where('supplier_id', $id)->orderByDesc('id')->limit(50)->get();
        $balance = $this->balances($business, $id)[$id] ?? ['balance' => 0, 'overdue' => 0];
        return Pos::data(self::supplierData($supplier) + $balance + [
            'products' => $this->supplierProducts($business, $id),
            'orders' => $this->ordersData($business, $orders),
            'receipts' => $this->receiptsData($business, $receipts),
            'bills' => $this->openBills($business, $id)->map(fn (stdClass $bill) => [
                'id' => $bill->id, 'number' => $bill->number, 'date' => $bill->date, 'dueDate' => $bill->due_date, 'reference' => $bill->reference,
                'total' => (int) $bill->total, 'paid' => (int) $bill->paid, 'balance' => (int) $bill->total - (int) $bill->paid,
                'overdue' => $bill->due_date < AccountingLedger::localDate($business),
            ])->values(),
            'statement' => $this->statement($business, $id),
        ]);
    }

    public function create(Request $request): JsonResponse
    {
        return $this->save($request);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        return $this->save($request, $id);
    }

    private function save(Request $request, ?int $id = null): JsonResponse
    {
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id) {
            $existing = $id === null ? null : Pos::find('accounting_suppliers', $business->id, $id);
            $presence = $existing ? 'sometimes' : 'required';
            $input = $request->validate([
                'name' => [$presence, 'required', 'string', 'max:160', Rule::unique('accounting_suppliers', 'name')->where('business_id', $business->id)->ignore($id)],
                'code' => ['sometimes', 'nullable', 'string', 'max:20', Rule::unique('accounting_suppliers', 'code')->where('business_id', $business->id)->ignore($id)],
                'contactPerson' => 'sometimes|nullable|string|max:120', 'category' => 'sometimes|nullable|string|max:80',
                'phone' => 'sometimes|nullable|string|max:40', 'email' => 'sometimes|nullable|email|max:254',
                'address' => 'sometimes|nullable|string|max:500', 'taxNumber' => 'sometimes|nullable|string|max:40',
                'paymentTerms' => 'sometimes|integer|between:0,365', 'notes' => 'sometimes|nullable|string|max:1000',
                'active' => 'sometimes|boolean',
            ]);
            $fields = Pos::clean($input, ['contactPerson' => 'contact_person', 'taxNumber' => 'tax_number', 'paymentTerms' => 'payment_terms']);
            foreach ($fields as $key => $value) {
                if (is_string($value)) {
                    $fields[$key] = trim($value) === '' ? null : trim($value);
                }
            }
            abort_if(array_key_exists('name', $fields) && ! $fields['name'], 422, 'Enter the supplier name.');
            if ($existing) {
                if ($fields) {
                    Pos::table('accounting_suppliers', $business->id)->where('id', $id)->update($fields);
                }
            } else {
                $fields['code'] ??= $this->nextCode($business);
                $id = DB::table('accounting_suppliers')->insertGetId(['business_id' => $business->id, 'created_at' => Pos::now()] + $fields);
            }
            $after = self::supplierData(Pos::find('accounting_suppliers', $business->id, $id));
            Pos::audit($request, $existing ? 'suppliers.updated' : 'suppliers.created', $after['name'], $business->id, null, $existing ? self::supplierData($existing) : null, $after);
            return $after;
        });
        return Pos::data($data, $id === null ? 201 : 200);
    }

    /** Replace the list of items a supplier provides, with their agreed cost. */
    public function saveProducts(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'items' => 'present|array|max:500', 'items.*.productId' => 'required|integer|min:1|distinct',
            'items.*.unitCost' => 'required|integer|between:0,100000000000', 'items.*.supplierSku' => 'sometimes|nullable|string|max:64',
            'items.*.leadDays' => 'sometimes|nullable|integer|between:0,365', 'items.*.preferred' => 'sometimes|boolean',
        ]);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $supplier = Pos::find('accounting_suppliers', $business->id, $id);
            $rows = [];
            foreach ($input['items'] as $item) {
                $product = $this->stockedProduct($business, $item['productId']);
                $rows[] = [
                    'business_id' => $business->id, 'supplier_id' => $id, 'product_id' => $product->id, 'unit_cost' => $item['unitCost'],
                    'supplier_sku' => ($item['supplierSku'] ?? null) ?: null, 'lead_days' => $item['leadDays'] ?? null, 'preferred' => (bool) ($item['preferred'] ?? false),
                ];
            }
            Pos::table('supplier_products', $business->id)->where('supplier_id', $id)->delete();
            foreach ($rows as $row) {
                if ($row['preferred']) {
                    // One preferred supplier per item.
                    Pos::table('supplier_products', $business->id)->where('product_id', $row['product_id'])->update(['preferred' => false]);
                }
            }
            if ($rows) {
                DB::table('supplier_products')->insert($rows);
            }
            Pos::audit($request, 'suppliers.items_saved', $supplier->name, $business->id, null, null, ['items' => count($rows)]);
            return $this->supplierProducts($business, $id);
        });
        return Pos::data($data);
    }

    /** Pay a supplier. The amount settles open bills oldest first. */
    public function pay(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'date' => 'required|date_format:Y-m-d', 'amount' => 'required|integer|between:1,200000000000000',
            'accountId' => 'required|integer|min:1', 'reference' => 'sometimes|nullable|string|max:120',
        ]);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $supplier = Pos::find('accounting_suppliers', $business->id, $id);
            abort_if($input['date'] > AccountingLedger::localDate($business), 422, 'The payment date cannot be in the future.');
            $bank = AccountingBanking::bankAccount($business, $input['accountId']);
            $bills = $this->openBills($business, $id)->filter(fn (stdClass $bill) => $bill->date <= $input['date']);
            $outstanding = $bills->sum(fn (stdClass $bill) => (int) $bill->total - (int) $bill->paid);
            abort_if($outstanding <= 0, 422, 'This supplier has no open bills dated on or before the payment date.');
            abort_if($input['amount'] > $outstanding, 422, 'The payment is more than the outstanding balance of '.number_format($outstanding / 100, 2).'.');
            $remaining = (int) $input['amount'];
            $allocations = [];
            foreach ($bills as $bill) {
                if ($remaining <= 0) {
                    break;
                }
                $amount = min($remaining, (int) $bill->total - (int) $bill->paid);
                $remaining -= $amount;
                $paymentId = DB::table('accounting_document_payments')->insertGetId([
                    'business_id' => $business->id, 'document_id' => $bill->id, 'bank_account_id' => $bank->id,
                    'date' => $input['date'], 'amount' => $amount, 'reference' => ($input['reference'] ?? null) ?: null,
                ]);
                $journal = AccountingLedger::post($business, $input['date'], 'supplier_payment', (string) $paymentId, 'Payment to '.$supplier->name.' for '.$bill->number, [
                    ['code' => '2000', 'debit' => $amount], ['accountId' => $bank->id, 'credit' => $amount],
                ]);
                Pos::table('accounting_document_payments', $business->id)->where('id', $paymentId)->update(['journal_id' => $journal->id]);
                $allocations[] = ['billId' => $bill->id, 'number' => $bill->number, 'amount' => $amount, 'journalId' => $journal->id];
            }
            Pos::audit($request, 'suppliers.payment_recorded', $supplier->name, $business->id, null, null, [
                'amount' => (int) $input['amount'], 'accountId' => $bank->id, 'allocations' => $allocations,
            ]);
            return ['supplierId' => $id, 'amount' => (int) $input['amount'], 'allocations' => $allocations]
                + ($this->balances($business, $id)[$id] ?? ['balance' => 0, 'overdue' => 0]);
        });
        return Pos::data($data, 201);
    }

    /** Stores, purchasable items and payment accounts used by the supplier screens. */
    public function options(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $user = Pos::user($request);
        $products = Pos::table('products', $business->id)->where('type', 'product')->where('active', true)->orderBy('category')->orderBy('name')
            ->get(['id', 'name', 'sku', 'category', 'unit', 'cost', 'ingredient', 'low_stock']);
        $links = Pos::table('supplier_products', $business->id)->get()->groupBy('product_id');
        $canPay = Access::can($user, 'suppliers.pay') && ! $user->store_id;
        return Pos::data([
            'stores' => Pos::stores($request)->where('active', true)->orderBy('id')->get(['id', 'name']),
            'products' => $products->map(fn (stdClass $product) => [
                'id' => $product->id, 'name' => $product->name, 'sku' => $product->sku, 'category' => $product->category,
                'unit' => $product->unit ?? 'pcs', 'cost' => (int) $product->cost, 'ingredient' => (bool) $product->ingredient,
                'lowStock' => Pos::quantity((int) $product->low_stock),
                'suppliers' => $links->get($product->id, collect())->map(fn (stdClass $link) => [
                    'supplierId' => $link->supplier_id, 'unitCost' => (int) $link->unit_cost, 'preferred' => (bool) $link->preferred,
                ])->values(),
            ])->values(),
            'accounts' => $canPay ? AccountingLedger::accounts($business)->filter(fn (stdClass $account) => $account->banking && $account->active)
                ->map(fn (stdClass $account) => ['id' => $account->id, 'code' => $account->code, 'name' => $account->name])->values() : [],
            'canPay' => $canPay,
            'today' => AccountingLedger::localDate($business),
        ]);
    }

    /** Items at or below their low-stock level at an outlet, grouped by preferred supplier. */
    public function reorder(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['storeId' => 'sometimes|nullable|integer|min:1']);
        $store = Pos::store($request, $input['storeId'] ?? null, true);
        $products = Pos::table('products', $business->id)->where('type', 'product')->where('active', true)->where('low_stock', '>', 0)->orderBy('name')->get();
        $stock = Pos::table('inventory_balances', $business->id)->where('store_id', $store->id)->pluck('quantity', 'product_id');
        $links = Pos::table('supplier_products', $business->id)->orderByDesc('preferred')->orderBy('unit_cost')->get()->groupBy('product_id');
        $onOrder = Pos::table('purchase_order_lines', $business->id)
            ->join('purchase_orders', 'purchase_orders.id', '=', 'purchase_order_lines.purchase_order_id')
            ->where('purchase_orders.store_id', $store->id)->whereIn('purchase_orders.status', ['draft', 'ordered', 'partial'])
            ->selectRaw('purchase_order_lines.product_id, SUM(purchase_order_lines.quantity - purchase_order_lines.received) AS pending')
            ->groupBy('purchase_order_lines.product_id')->pluck('pending', 'product_id');
        $suppliers = Pos::table('accounting_suppliers', $business->id)->pluck('name', 'id');
        $items = [];
        foreach ($products as $product) {
            $onHand = (int) $stock->get($product->id, 0);
            if ($onHand > (int) $product->low_stock) {
                continue;
            }
            $link = $links->get($product->id)?->first();
            $pending = (int) $onOrder->get($product->id, 0);
            $suggested = max((int) $product->low_stock * 3 - $onHand - $pending, 0);
            $items[] = [
                'productId' => $product->id, 'name' => $product->name, 'sku' => $product->sku, 'unit' => $product->unit ?? 'pcs',
                'ingredient' => (bool) $product->ingredient, 'stock' => Pos::quantity($onHand), 'lowStock' => Pos::quantity((int) $product->low_stock),
                'onOrder' => Pos::quantity($pending), 'suggested' => Pos::quantity((int) (ceil($suggested / 1000) * 1000)),
                'supplierId' => $link?->supplier_id, 'supplierName' => $link ? $suppliers->get($link->supplier_id) : null,
                'unitCost' => $link ? (int) $link->unit_cost : (int) $product->cost,
            ];
        }
        return Pos::data(['storeId' => $store->id, 'items' => $items]);
    }

    // ---------------------------------------------------------------- Purchase orders

    public function orders(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['status' => ['sometimes', Rule::in([...self::ORDER_STATUSES, 'open'])], 'supplierId' => 'sometimes|integer|min:1']);
        $orders = Pos::storeFilter($request, Pos::table('purchase_orders', $business->id))
            ->when(($input['status'] ?? null) === 'open', fn ($query) => $query->whereIn('status', ['draft', 'ordered', 'partial']))
            ->when(isset($input['status']) && $input['status'] !== 'open', fn ($query) => $query->where('status', $input['status']))
            ->when(isset($input['supplierId']), fn ($query) => $query->where('supplier_id', $input['supplierId']))
            ->orderByDesc('id')->limit(300)->get();
        return Pos::data($this->ordersData($business, $orders));
    }

    public function order(Request $request, int $id): JsonResponse
    {
        $business = Pos::business($request);
        $order = $this->scopedOrder($request, $business, $id);
        return Pos::data($this->ordersData($business, collect([$order]))[0] + [
            'receipts' => $this->receiptsData($business, Pos::table('goods_receipts', $business->id)->where('purchase_order_id', $id)->orderBy('id')->get()),
        ]);
    }

    public function createOrder(Request $request): JsonResponse
    {
        $input = $request->validate([
            'supplierId' => 'required|integer|min:1', 'storeId' => 'required|integer|min:1',
            'orderDate' => 'required|date_format:Y-m-d', 'expectedDate' => 'sometimes|nullable|date_format:Y-m-d|after_or_equal:orderDate',
            'notes' => 'sometimes|nullable|string|max:1000', 'send' => 'sometimes|boolean',
            'lines' => 'required|array|min:1|max:200', 'lines.*.productId' => 'required|integer|min:1|distinct',
            'lines.*.quantity' => 'required|numeric|decimal:0,3|between:0.001,1000000', 'lines.*.unitCost' => 'required|integer|between:0,100000000000',
        ]);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            $supplier = $this->activeSupplier($business, $input['supplierId']);
            $store = Pos::store($request, $input['storeId'], true);
            $lines = [];
            $total = 0;
            foreach ($input['lines'] as $line) {
                $product = $this->stockedProduct($business, $line['productId']);
                $quantity = Pos::units($line['quantity']);
                $total += intdiv($quantity * $line['unitCost'] + 500, 1000);
                $lines[] = ['product_id' => $product->id, 'name' => $product->name, 'unit' => $product->unit ?? 'pcs', 'quantity' => $quantity, 'unit_cost' => $line['unitCost']];
            }
            $send = (bool) ($input['send'] ?? false);
            $now = Pos::now();
            $id = DB::table('purchase_orders')->insertGetId([
                'business_id' => $business->id, 'supplier_id' => $supplier->id, 'store_id' => $store->id, 'number' => '',
                'status' => $send ? 'ordered' : 'draft', 'order_date' => $input['orderDate'], 'expected_date' => $input['expectedDate'] ?? null,
                'notes' => ($input['notes'] ?? null) ?: null, 'total' => $total, 'created_by' => Pos::user($request)->id,
                'created_at' => $now, 'ordered_at' => $send ? $now : null,
            ]);
            $number = sprintf('LPO-%05d', $id);
            Pos::table('purchase_orders', $business->id)->where('id', $id)->update(['number' => $number]);
            DB::table('purchase_order_lines')->insert(array_map(fn (array $line) => ['business_id' => $business->id, 'purchase_order_id' => $id] + $line, $lines));
            Pos::audit($request, 'suppliers.order_created', $number, $business->id, null, null, ['supplier' => $supplier->name, 'total' => $total, 'status' => $send ? 'ordered' : 'draft']);
            return $this->ordersData($business, collect([Pos::find('purchase_orders', $business->id, $id)]))[0];
        });
        return Pos::data($data, 201);
    }

    /** Mark a draft order as sent to the supplier. */
    public function sendOrder(Request $request, int $id): JsonResponse
    {
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id) {
            $order = $this->scopedOrder($request, $business, $id);
            abort_unless($order->status === 'draft', 409, 'Only a draft purchase order can be sent.');
            $this->activeSupplier($business, $order->supplier_id);
            Pos::table('purchase_orders', $business->id)->where('id', $id)->update(['status' => 'ordered', 'ordered_at' => Pos::now()]);
            Pos::audit($request, 'suppliers.order_sent', $order->number, $business->id);
            return $this->ordersData($business, collect([Pos::find('purchase_orders', $business->id, $id)]))[0];
        });
        return Pos::data($data);
    }

    /** Cancel an order. A partly received order is closed: the remaining quantity is no longer expected. */
    public function cancelOrder(Request $request, int $id): JsonResponse
    {
        $input = $request->validate(['reason' => 'sometimes|nullable|string|max:300']);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $order = $this->scopedOrder($request, $business, $id);
            abort_unless(in_array($order->status, ['draft', 'ordered', 'partial'], true), 409, 'This purchase order is already closed.');
            $status = $order->status === 'partial' ? 'received' : 'cancelled';
            Pos::table('purchase_orders', $business->id)->where('id', $id)->update(['status' => $status, 'closed_at' => Pos::now()]);
            Pos::audit($request, $status === 'received' ? 'suppliers.order_closed' : 'suppliers.order_cancelled', $order->number, $business->id, $input['reason'] ?? null);
            return $this->ordersData($business, collect([Pos::find('purchase_orders', $business->id, $id)]))[0];
        });
        return Pos::data($data);
    }

    /** Receive goods against a purchase order (all or part of each line). */
    public function receiveOrder(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'date' => 'required|date_format:Y-m-d', 'supplierInvoice' => 'sometimes|nullable|string|max:80', 'note' => 'sometimes|nullable|string|max:500',
            'lines' => 'required|array|min:1|max:200', 'lines.*.lineId' => 'required|integer|min:1|distinct',
            'lines.*.quantity' => 'required|numeric|decimal:0,3|between:0,1000000', 'lines.*.unitCost' => 'sometimes|integer|between:0,100000000000',
        ]);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $order = $this->scopedOrder($request, $business, $id);
            abort_unless(in_array($order->status, ['ordered', 'partial'], true), 409, $order->status === 'draft' ? 'Send the purchase order before receiving goods.' : 'This purchase order is closed.');
            abort_if($input['date'] < $order->order_date, 422, 'The receiving date cannot be before the order date.');
            $orderLines = Pos::table('purchase_order_lines', $business->id)->where('purchase_order_id', $id)->get()->keyBy('id');
            $lines = [];
            foreach ($input['lines'] as $line) {
                $orderLine = $orderLines->get($line['lineId']);
                abort_unless($orderLine, 422, 'A receiving line does not belong to this purchase order.');
                $quantity = Pos::units($line['quantity']);
                if ($quantity === 0) {
                    continue;
                }
                $remaining = (int) $orderLine->quantity - (int) $orderLine->received;
                abort_if($quantity > $remaining, 422, "You can receive at most ".Pos::quantity($remaining)." {$orderLine->unit} of {$orderLine->name}.");
                $lines[] = [
                    'product' => Pos::find('products', $business->id, $orderLine->product_id), 'quantity' => $quantity,
                    'unitCost' => $line['unitCost'] ?? (int) $orderLine->unit_cost, 'orderLineId' => $orderLine->id,
                ];
            }
            abort_unless($lines, 422, 'Enter the quantity received for at least one item.');
            $supplier = Pos::find('accounting_suppliers', $business->id, $order->supplier_id);
            $receipt = $this->receive($request, $business, $supplier, $order->store_id, $order, $input, $lines);
            foreach ($lines as $line) {
                Pos::table('purchase_order_lines', $business->id)->where('id', $line['orderLineId'])->increment('received', $line['quantity']);
            }
            $complete = ! Pos::table('purchase_order_lines', $business->id)->where('purchase_order_id', $id)->whereColumn('received', '<', 'quantity')->exists();
            Pos::table('purchase_orders', $business->id)->where('id', $id)->update(['status' => $complete ? 'received' : 'partial', 'closed_at' => $complete ? Pos::now() : null]);
            return $receipt;
        });
        return Pos::data($data, 201);
    }

    // ---------------------------------------------------------------- Goods received

    public function receipts(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['supplierId' => 'sometimes|integer|min:1']);
        $rows = Pos::storeFilter($request, Pos::table('goods_receipts', $business->id))
            ->when(isset($input['supplierId']), fn ($query) => $query->where('supplier_id', $input['supplierId']))
            ->orderByDesc('id')->limit(300)->get();
        return Pos::data($this->receiptsData($business, $rows));
    }

    /** A direct purchase without a purchase order, for example market purchases. Optionally paid at once. */
    public function createReceipt(Request $request): JsonResponse
    {
        $input = $request->validate([
            'supplierId' => 'required|integer|min:1', 'storeId' => 'required|integer|min:1', 'date' => 'required|date_format:Y-m-d',
            'supplierInvoice' => 'sometimes|nullable|string|max:80', 'note' => 'sometimes|nullable|string|max:500',
            'paidFromAccountId' => 'sometimes|nullable|integer|min:1',
            'lines' => 'required|array|min:1|max:200', 'lines.*.productId' => 'required|integer|min:1|distinct',
            'lines.*.quantity' => 'required|numeric|decimal:0,3|between:0.001,1000000', 'lines.*.unitCost' => 'required|integer|between:0,100000000000',
        ]);
        $data = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            $supplier = $this->activeSupplier($business, $input['supplierId']);
            $store = Pos::store($request, $input['storeId'], true);
            $user = Pos::user($request);
            $paidFrom = null;
            if (! empty($input['paidFromAccountId'])) {
                abort_unless(Access::can($user, 'suppliers.pay') && ! $user->store_id, 403, 'You do not have permission to pay suppliers.');
                $paidFrom = AccountingBanking::bankAccount($business, $input['paidFromAccountId']);
            }
            $lines = array_map(fn (array $line) => [
                'product' => $this->stockedProduct($business, $line['productId']), 'quantity' => Pos::units($line['quantity']),
                'unitCost' => $line['unitCost'], 'orderLineId' => null,
            ], $input['lines']);
            $receipt = $this->receive($request, $business, $supplier, $store->id, null, $input, $lines);
            if ($paidFrom && $receipt['total'] > 0) {
                $bill = Pos::find('accounting_documents', $business->id, $receipt['billId']);
                $paymentId = DB::table('accounting_document_payments')->insertGetId([
                    'business_id' => $business->id, 'document_id' => $bill->id, 'bank_account_id' => $paidFrom->id,
                    'date' => $input['date'], 'amount' => $receipt['total'], 'reference' => ($input['supplierInvoice'] ?? null) ?: null,
                ]);
                $journal = AccountingLedger::post($business, $input['date'], 'supplier_payment', (string) $paymentId, 'Payment to '.$supplier->name.' for '.$bill->number, [
                    ['code' => '2000', 'debit' => $receipt['total']], ['accountId' => $paidFrom->id, 'credit' => $receipt['total']],
                ]);
                Pos::table('accounting_document_payments', $business->id)->where('id', $paymentId)->update(['journal_id' => $journal->id]);
                $receipt['paid'] = $receipt['total'];
                $receipt['balance'] = 0;
            }
            return $receipt;
        });
        return Pos::data($data, 201);
    }

    /**
     * Post a goods received note: stock in, moving-average cost, and the supplier bill.
     *
     * @param  array<int, array{product: stdClass, quantity: int, unitCost: int, orderLineId: ?int}>  $lines
     */
    private function receive(Request $request, stdClass $business, stdClass $supplier, int $storeId, ?stdClass $order, array $input, array $lines): array
    {
        $date = $input['date'];
        abort_if($date > AccountingLedger::localDate($business), 422, 'The receiving date cannot be in the future.');
        $user = Pos::user($request);
        $now = Pos::now();
        $total = 0;
        foreach ($lines as $index => $line) {
            $lines[$index]['total'] = intdiv($line['quantity'] * $line['unitCost'] + 500, 1000);
            $total += $lines[$index]['total'];
        }
        $receiptId = DB::table('goods_receipts')->insertGetId([
            'business_id' => $business->id, 'supplier_id' => $supplier->id, 'store_id' => $storeId, 'purchase_order_id' => $order?->id,
            'number' => '', 'date' => $date, 'supplier_invoice' => ($input['supplierInvoice'] ?? null) ?: null, 'note' => ($input['note'] ?? null) ?: null,
            'total' => $total, 'received_by' => $user->id, 'created_at' => $now,
        ]);
        $number = sprintf('GRN-%05d', $receiptId);
        foreach ($lines as $line) {
            $product = $line['product'];
            // Moving-average cost across all outlets, so recipe and sale costs follow purchase prices.
            $onHand = max((int) Pos::table('inventory_balances', $business->id)->where('product_id', $product->id)->sum('quantity'), 0);
            $cost = $onHand > 0 ? intdiv((int) $product->cost * $onHand + $line['unitCost'] * $line['quantity'] + intdiv($onHand + $line['quantity'], 2), $onHand + $line['quantity']) : $line['unitCost'];
            Catalog::move($product, $storeId, $line['quantity'], $number.' · '.$supplier->name, $user->id, $now);
            if ($cost !== (int) $product->cost) {
                Pos::table('products', $business->id)->where('id', $product->id)->update(['cost' => $cost]);
                Catalog::savePriceSnapshot(Pos::find('products', $business->id, $product->id));
            }
            DB::table('goods_receipt_lines')->insert([
                'business_id' => $business->id, 'goods_receipt_id' => $receiptId, 'purchase_order_line_id' => $line['orderLineId'],
                'product_id' => $product->id, 'name' => $product->name, 'unit' => $product->unit ?? 'pcs',
                'quantity' => $line['quantity'], 'unit_cost' => $line['unitCost'], 'total' => $line['total'],
            ]);
        }

        $billId = null;
        if ($total > 0) {
            $inventory = AccountingLedger::accounts($business)->firstWhere('code', '1200');
            abort_unless($inventory && $inventory->active, 422, 'Activate account 1200 Inventory before receiving goods.');
            $dueDate = (new DateTimeImmutable($date))->modify('+'.(int) $supplier->payment_terms.' days')->format('Y-m-d');
            $billNumber = 'BILL-'.$number;
            $billId = DB::table('accounting_documents')->insertGetId([
                'business_id' => $business->id, 'kind' => 'bill', 'number' => $billNumber, 'supplier_id' => $supplier->id, 'contact_name' => $supplier->name,
                'currency' => $business->currency, 'date' => $date, 'due_date' => $dueDate,
                'reference' => ($input['supplierInvoice'] ?? null) ?: $number, 'memo' => 'Goods received '.$number.($order ? ' for '.$order->number : ''),
                'subtotal' => $total, 'tax' => 0, 'total' => $total, 'created_at' => $now,
            ]);
            DB::table('accounting_document_lines')->insert(array_values(array_filter(array_map(fn (array $line) => $line['total'] > 0 ? [
                'business_id' => $business->id, 'document_id' => $billId, 'account_id' => $inventory->id,
                'description' => mb_substr($line['product']->name.' · '.Pos::quantity($line['quantity']).' '.($line['product']->unit ?? 'pcs'), 0, 250),
                'amount' => $line['total'], 'tax_amount' => 0, 'product_id' => $line['product']->id, 'product_name' => $line['product']->name,
                'sku' => $line['product']->sku, 'quantity' => $line['quantity'], 'unit_price' => $line['unitCost'],
            ] : null, $lines))));
            $journal = AccountingLedger::post($business, $date, 'bill', (string) $billId, $billNumber.' · '.$supplier->name, [
                ['code' => '1200', 'debit' => $total, 'memo' => 'Goods received '.$number], ['code' => '2000', 'credit' => $total],
            ]);
            Pos::table('accounting_documents', $business->id)->where('id', $billId)->update(['journal_id' => $journal->id]);
        }
        Pos::table('goods_receipts', $business->id)->where('id', $receiptId)->update(['number' => $number, 'document_id' => $billId]);
        Pos::audit($request, 'suppliers.goods_received', $number, $business->id, null, null, [
            'supplier' => $supplier->name, 'purchaseOrder' => $order?->number, 'total' => $total, 'lines' => count($lines),
        ]);
        return $this->receiptsData($business, collect([Pos::find('goods_receipts', $business->id, $receiptId)]))[0];
    }

    // ---------------------------------------------------------------- Helpers

    public static function supplierData(stdClass $supplier): array
    {
        return [
            'id' => $supplier->id, 'code' => $supplier->code ?? null, 'name' => $supplier->name, 'contactPerson' => $supplier->contact_person ?? null,
            'category' => $supplier->category ?? null, 'phone' => $supplier->phone, 'email' => $supplier->email, 'address' => $supplier->address,
            'taxNumber' => $supplier->tax_number ?? null, 'paymentTerms' => (int) ($supplier->payment_terms ?? 30), 'notes' => $supplier->notes ?? null,
            'active' => (bool) $supplier->active,
        ];
    }

    private function nextCode(stdClass $business): string
    {
        $sequence = Pos::table('accounting_suppliers', $business->id)->count() + 1;
        while (Pos::table('accounting_suppliers', $business->id)->where('code', sprintf('SUP-%03d', $sequence))->exists()) {
            $sequence++;
        }
        return sprintf('SUP-%03d', $sequence);
    }

    private function activeSupplier(stdClass $business, int $id): stdClass
    {
        $supplier = Pos::find('accounting_suppliers', $business->id, $id);
        abort_unless($supplier->active, 422, 'Choose an active supplier.');
        return $supplier;
    }

    private function stockedProduct(stdClass $business, int $id): stdClass
    {
        $product = Pos::find('products', $business->id, $id);
        abort_unless($product->type === 'product', 422, "{$product->name} is not a stocked item. Buy its ingredients instead.");
        return $product;
    }

    private function scopedOrder(Request $request, stdClass $business, int $id): stdClass
    {
        $order = Pos::find('purchase_orders', $business->id, $id);
        Pos::store($request, $order->store_id);
        return $order;
    }

    /** Open supplier bills with the amount already paid, oldest first. */
    private function openBills(stdClass $business, ?int $supplierId = null): Collection
    {
        $paid = DB::table('accounting_document_payments')->where('business_id', $business->id)->whereNull('reversed_date')
            ->selectRaw('document_id, SUM(amount) AS paid')->groupBy('document_id');
        return Pos::table('accounting_documents', $business->id)->where('kind', 'bill')->whereNull('void_date')->whereNotNull('supplier_id')
            ->when($supplierId, fn ($query) => $query->where('supplier_id', $supplierId))
            ->leftJoinSub($paid, 'paid_totals', 'paid_totals.document_id', '=', 'accounting_documents.id')
            ->select('accounting_documents.*', DB::raw('COALESCE(paid_totals.paid, 0) AS paid'))
            ->orderBy('date')->orderBy('accounting_documents.id')->get()
            ->filter(fn (stdClass $bill) => (int) $bill->total > (int) $bill->paid)->values();
    }

    /** @return array<int, array{balance: int, overdue: int}> */
    private function balances(stdClass $business, ?int $supplierId = null): array
    {
        $today = AccountingLedger::localDate($business);
        $result = [];
        foreach ($this->openBills($business, $supplierId) as $bill) {
            $open = (int) $bill->total - (int) $bill->paid;
            $result[$bill->supplier_id] ??= ['balance' => 0, 'overdue' => 0];
            $result[$bill->supplier_id]['balance'] += $open;
            if ($bill->due_date < $today) {
                $result[$bill->supplier_id]['overdue'] += $open;
            }
        }
        return $result;
    }

    /** Bills and payments with a running balance. */
    private function statement(stdClass $business, int $supplierId): array
    {
        $bills = Pos::table('accounting_documents', $business->id)->where('kind', 'bill')->where('supplier_id', $supplierId)->whereNull('void_date')->get();
        $payments = Pos::table('accounting_document_payments', $business->id)->whereIn('document_id', $bills->pluck('id'))->whereNull('reversed_date')->get();
        $numbers = $bills->pluck('number', 'id');
        $entries = $bills->map(fn (stdClass $bill) => ['date' => $bill->date, 'type' => 'bill', 'reference' => $bill->number, 'detail' => $bill->reference, 'amount' => (int) $bill->total, 'rank' => 0, 'order' => $bill->id])
            ->concat($payments->map(fn (stdClass $payment) => ['date' => $payment->date, 'type' => 'payment', 'reference' => 'Payment · '.$numbers->get($payment->document_id), 'detail' => $payment->reference, 'amount' => -(int) $payment->amount, 'rank' => 1, 'order' => $payment->id]))
            ->sortBy([['date', 'asc'], ['rank', 'asc'], ['order', 'asc']])->values();
        $running = 0;
        return $entries->map(function (array $entry) use (&$running) {
            $running += $entry['amount'];
            unset($entry['order'], $entry['rank']);
            return $entry + ['balance' => $running];
        })->all();
    }

    private function supplierProducts(stdClass $business, int $supplierId): array
    {
        $stock = Pos::table('inventory_balances', $business->id)->selectRaw('product_id, SUM(quantity) AS quantity')->groupBy('product_id')->pluck('quantity', 'product_id');
        return Pos::table('supplier_products', $business->id)->where('supplier_id', $supplierId)
            ->join('products', 'products.id', '=', 'supplier_products.product_id')
            ->select('supplier_products.*', 'products.name', 'products.sku', 'products.unit', 'products.cost', 'products.ingredient')
            ->orderBy('products.name')->get()->map(fn (stdClass $row) => [
                'productId' => $row->product_id, 'name' => $row->name, 'sku' => $row->sku, 'unit' => $row->unit ?? 'pcs',
                'ingredient' => (bool) $row->ingredient, 'unitCost' => (int) $row->unit_cost, 'currentCost' => (int) $row->cost,
                'supplierSku' => $row->supplier_sku, 'leadDays' => $row->lead_days, 'preferred' => (bool) $row->preferred,
                'stock' => Pos::quantity((int) $stock->get($row->product_id, 0)),
            ])->all();
    }

    private function ordersData(stdClass $business, Collection $orders): array
    {
        $lines = Pos::table('purchase_order_lines', $business->id)->whereIn('purchase_order_id', $orders->pluck('id'))->orderBy('id')->get()->groupBy('purchase_order_id');
        $suppliers = Pos::table('accounting_suppliers', $business->id)->whereIn('id', $orders->pluck('supplier_id'))->pluck('name', 'id');
        $stores = Pos::table('stores', $business->id)->pluck('name', 'id');
        return $orders->map(function (stdClass $order) use ($lines, $suppliers, $stores) {
            $items = $lines->get($order->id, collect());
            $ordered = $items->sum('quantity');
            $received = $items->sum('received');
            return [
                'id' => $order->id, 'number' => $order->number, 'status' => $order->status, 'supplierId' => $order->supplier_id,
                'supplierName' => $suppliers->get($order->supplier_id), 'storeId' => $order->store_id, 'storeName' => $stores->get($order->store_id),
                'orderDate' => $order->order_date, 'expectedDate' => $order->expected_date, 'notes' => $order->notes, 'total' => (int) $order->total,
                'receivedPercent' => $ordered > 0 ? (int) floor($received * 100 / $ordered) : 0,
                'createdAt' => $order->created_at, 'orderedAt' => $order->ordered_at, 'closedAt' => $order->closed_at,
                'lines' => $items->map(fn (stdClass $line) => [
                    'id' => $line->id, 'productId' => $line->product_id, 'name' => $line->name, 'unit' => $line->unit,
                    'quantity' => Pos::quantity((int) $line->quantity), 'received' => Pos::quantity((int) $line->received),
                    'unitCost' => (int) $line->unit_cost, 'total' => intdiv((int) $line->quantity * (int) $line->unit_cost + 500, 1000),
                ])->values()->all(),
            ];
        })->values()->all();
    }

    private function receiptsData(stdClass $business, Collection $receipts): array
    {
        $lines = Pos::table('goods_receipt_lines', $business->id)->whereIn('goods_receipt_id', $receipts->pluck('id'))->orderBy('id')->get()->groupBy('goods_receipt_id');
        $suppliers = Pos::table('accounting_suppliers', $business->id)->whereIn('id', $receipts->pluck('supplier_id'))->pluck('name', 'id');
        $stores = Pos::table('stores', $business->id)->pluck('name', 'id');
        $orders = Pos::table('purchase_orders', $business->id)->whereIn('id', $receipts->pluck('purchase_order_id')->filter())->pluck('number', 'id');
        $paid = Pos::table('accounting_document_payments', $business->id)->whereIn('document_id', $receipts->pluck('document_id')->filter())->whereNull('reversed_date')
            ->selectRaw('document_id, SUM(amount) AS paid')->groupBy('document_id')->pluck('paid', 'document_id');
        $users = DB::table('users')->whereIn('id', $receipts->pluck('received_by')->filter())->pluck('name', 'id');
        return $receipts->map(function (stdClass $receipt) use ($lines, $suppliers, $stores, $orders, $paid, $users) {
            $settled = $receipt->document_id ? (int) $paid->get($receipt->document_id, 0) : (int) $receipt->total;
            return [
                'id' => $receipt->id, 'number' => $receipt->number, 'date' => $receipt->date, 'supplierId' => $receipt->supplier_id,
                'supplierName' => $suppliers->get($receipt->supplier_id), 'storeId' => $receipt->store_id, 'storeName' => $stores->get($receipt->store_id),
                'purchaseOrderId' => $receipt->purchase_order_id, 'purchaseOrderNumber' => $orders->get($receipt->purchase_order_id),
                'supplierInvoice' => $receipt->supplier_invoice, 'note' => $receipt->note, 'total' => (int) $receipt->total,
                'billId' => $receipt->document_id, 'paid' => $settled, 'balance' => (int) $receipt->total - $settled,
                'receivedBy' => $users->get($receipt->received_by), 'createdAt' => $receipt->created_at,
                'lines' => $lines->get($receipt->id, collect())->map(fn (stdClass $line) => [
                    'productId' => $line->product_id, 'name' => $line->name, 'unit' => $line->unit, 'quantity' => Pos::quantity((int) $line->quantity),
                    'unitCost' => (int) $line->unit_cost, 'total' => (int) $line->total,
                ])->values()->all(),
            ];
        })->values()->all();
    }
}
