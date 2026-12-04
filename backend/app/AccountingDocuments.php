<?php

namespace App;

use DateTimeImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

class AccountingDocuments
{
    private const PREFIX = ['invoice' => 'INV', 'bill' => 'BILL', 'expense' => 'EXP', 'estimate' => 'QUO', 'purchase_order' => 'PO'];

    private const PAYMENT_ACCOUNTS = ['cash' => '1000', 'card' => '1020', 'bank_transfer' => '1010'];

    private const PRODUCT_FIELDS = [
        'product_id' => null, 'product_name' => null, 'sku' => null, 'quantity' => null,
        'unit_price' => null, 'discount' => 0, 'tax_bps' => null, 'warranty' => null,
    ];

    public function products(Request $request): JsonResponse
    {
        $products = Pos::table('products', Pos::business($request)->id)->where('active', true)->orderBy('name')
            ->get(['id', 'name', 'sku', 'price', 'tax_bps']);

        return Pos::data($products->map(fn ($product) => [
            'id' => $product->id, 'name' => $product->name, 'sku' => $product->sku,
            'price' => (int) $product->price, 'taxBps' => (int) $product->tax_bps,
        ]));
    }

    public function customers(Request $request): JsonResponse
    {
        return Pos::data(Pos::table('customers', Pos::business($request)->id)->orderBy('name')->get(['id', 'name', 'email']));
    }

    public function suppliers(Request $request): JsonResponse
    {
        return Pos::data(Pos::table('accounting_suppliers', Pos::business($request)->id)->orderBy('name')->get()->map($this->supplierData(...)));
    }

    public function saveSupplier(Request $request, ?int $id = null): JsonResponse
    {
        $input = $request->validate([
            'name' => ($id === null ? 'required' : 'sometimes|required').'|string|max:160',
            'email' => 'sometimes|nullable|email|max:254', 'phone' => 'sometimes|nullable|string|max:40',
            'address' => 'sometimes|nullable|string|max:500', 'active' => 'sometimes|boolean',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input, $id) {
            $before = $id === null ? null : Pos::find('accounting_suppliers', $business->id, $id);
            if (isset($input['name']) && Pos::table('accounting_suppliers', $business->id)->where('name', $input['name'])->when($id, fn ($query) => $query->where('id', '<>', $id))->exists()) {
                Pos::issue('name', 'This supplier name is already in use.');
            }
            if ($before) {
                if ($input) {
                    Pos::table('accounting_suppliers', $business->id)->where('id', $id)->update($input);
                }
            } else {
                $id = DB::table('accounting_suppliers')->insertGetId(['business_id' => $business->id] + $input);
            }
            $after = $this->supplierData(Pos::find('accounting_suppliers', $business->id, $id));
            Pos::audit($request, 'accounting.supplier_saved', $after['name'], $business->id, null, $before ? $this->supplierData($before) : null, $after);
            return $after;
        });
        return Pos::data($result, $id === null ? 201 : 200);
    }

    private function supplierData(stdClass $supplier): array
    {
        return ['id' => $supplier->id, 'name' => $supplier->name, 'email' => $supplier->email, 'phone' => $supplier->phone,
            'address' => $supplier->address, 'active' => (bool) $supplier->active];
    }

    public function index(Request $request): JsonResponse
    {
        $input = $request->validate([
            'kind' => ['sometimes', Rule::in(array_keys(self::PREFIX))], 'page' => 'sometimes|integer|min:1|max:10000',
        ]);
        $business = Pos::business($request);
        $rows = Pos::table('accounting_documents', $business->id)->when(isset($input['kind']), fn ($query) => $query->where('kind', $input['kind']))
            ->orderByDesc('date')->orderByDesc('id')->forPage($input['page'] ?? 1, 100)->get();
        $payments = $this->paidTotals($business, $rows->pluck('id'));
        $converted = Pos::table('accounting_documents', $business->id)->whereIn('converted_from_id', $rows->pluck('id'))->pluck('id', 'converted_from_id');
        $today = AccountingLedger::localDate($business);
        return Pos::data($rows->map(fn ($row) => $this->data($row, (int) $payments->get($row->id, 0), $converted->get($row->id), $today)));
    }

    public function show(Request $request, int $id): JsonResponse
    {
        $business = Pos::business($request);
        return Pos::data($this->detail($business, Pos::find('accounting_documents', $business->id, $id)));
    }

    public function create(Request $request): JsonResponse
    {
        $input = $request->validate([
            'kind' => ['required', Rule::in(array_keys(self::PREFIX))],
            ...$this->documentPaymentRules(),
            'customerId' => 'sometimes|nullable|integer|min:1', 'supplierId' => 'sometimes|nullable|integer|min:1',
            'bankAccountId' => 'sometimes|nullable|integer|min:1', 'date' => 'required|date_format:Y-m-d',
            'dueDate' => 'sometimes|nullable|date_format:Y-m-d', 'reference' => 'sometimes|nullable|string|max:120',
            'memo' => 'sometimes|nullable|string|max:500', 'lines' => 'required|array|min:1|max:100', 'lines.*' => 'required|array',
            'lines.*.productId' => 'sometimes|integer|min:1',
            'lines.*.quantity' => 'required_with:lines.*.productId|numeric|decimal:0,3|between:0.001,10000',
            'lines.*.unitPrice' => 'sometimes|integer|between:0,1000000000',
            'lines.*.discount' => 'sometimes|integer|between:0,1000000000000', 'lines.*.warranty' => 'sometimes|nullable|string|max:160',
            'lines.*.accountId' => 'required_without:lines.*.productId|integer|min:1',
            'lines.*.description' => 'required_without:lines.*.productId|nullable|string|max:250',
            'lines.*.amount' => 'required_without:lines.*.productId|integer|between:1,1000000000000',
            'lines.*.taxAmount' => 'sometimes|integer|between:0,1000000000000',
        ]);
        $result = Pos::financialCommand($request, fn (stdClass $business) => $this->saveDocument($request, $business, $input));
        return Pos::data($result, 201);
    }

    public function openCredit(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'date' => 'required|date_format:Y-m-d', 'amount' => 'required|integer|between:1,1000000000000',
            'reference' => 'sometimes|nullable|string|max:120', 'memo' => 'sometimes|nullable|string|max:500',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $account = AccountingLedger::accounts($business)->firstWhere('code', '3100');
            abort_unless($account, 422, 'The opening balance account is unavailable.');
            return $this->saveDocument($request, $business, $input + [
                'kind' => 'invoice', 'customerId' => $id, 'paymentMethod' => 'credit',
                'lines' => [['accountId' => $account->id, 'description' => 'Opening credit balance', 'amount' => $input['amount']]],
            ], openingCredit: true);
        });
        return Pos::data($result, 201);
    }

    private function documentPaymentRules(): array
    {
        return [
            'paymentMethod' => ['sometimes', 'nullable', Rule::in(['credit', ...array_keys(self::PAYMENT_ACCOUNTS)])],
            'paymentReference' => 'sometimes|nullable|string|max:120',
        ];
    }

    private function saveDocument(Request $request, stdClass $business, array $input, ?stdClass $from = null, bool $openingCredit = false): array
    {
        $kind = $input['kind'];
        $receivable = in_array($kind, ['invoice', 'estimate'], true);
        $expense = $kind === 'expense';
        $paymentMethod = $input['paymentMethod'] ?? ($kind === 'invoice' ? 'credit' : null);
        abort_if(! $receivable && $paymentMethod !== null, 422, 'Choose a payment method for a customer document.');
        $date = $input['date'];
        $dueDate = $expense ? null : ($input['dueDate'] ?? $date);
        $this->validateDate($business, $date, $from?->date);
        abort_if($dueDate && $dueDate < $date, 422, 'The due date must be on or after the document date.');
        abort_if($receivable && empty($input['customerId']), 422, 'Choose a customer.');
        abort_if(! $receivable && ! $expense && empty($input['supplierId']), 422, 'Choose a supplier.');
        $customer = $receivable ? Pos::find('customers', $business->id, $input['customerId']) : null;
        $supplier = ! $receivable && ! empty($input['supplierId']) ? Pos::find('accounting_suppliers', $business->id, $input['supplierId']) : null;
        abort_if($supplier && ! $supplier->active, 422, 'Choose an active supplier.');
        $bank = $expense ? AccountingBanking::bankAccount($business, $input['bankAccountId'] ?? 0) : null;
        $accounts = AccountingLedger::accounts($business)->keyBy('id');
        $salesAccountId = $accounts->firstWhere('code', '4000')?->id;
        $lines = $from ? $this->copiedLines($business, $from) : $this->documentLines($business, $input['lines'], $receivable, $salesAccountId);
        $journal = [];
        foreach ($lines as $line) {
            $account = $accounts->get($line['account_id']);
            $valid = $account && $account->active && match (true) {
                $openingCredit => $account->code === '3100',
                $receivable => $account->type === 'income',
                default => in_array($account->type, ['asset', 'expense'], true) && ! $account->banking && $account->code !== '1100',
            };
            abort_unless($valid, 422, 'Choose an active account appropriate for each line.');
            $journal[] = ['accountId' => $account->id, 'memo' => $line['description']]
                + ($receivable ? ['credit' => $line['amount']] : ['debit' => $line['amount'] + $line['tax_amount']]);
        }
        $subtotal = array_sum(array_column($lines, 'amount'));
        $tax = array_sum(array_column($lines, 'tax_amount'));
        $total = $subtotal + $tax;
        abort_if($total <= 0, 422, 'The document total must be greater than zero.');
        $number = self::PREFIX[$kind].'-'.strtoupper(bin2hex(random_bytes(6)));
        $id = DB::table('accounting_documents')->insertGetId([
            'business_id' => $business->id, 'kind' => $kind, 'number' => $number,
            'customer_id' => $customer?->id, 'supplier_id' => $supplier?->id, 'contact_name' => $customer?->name ?? $supplier?->name,
            'currency' => $business->currency, 'date' => $date, 'due_date' => $dueDate,
            'reference' => $input['reference'] ?? null, 'memo' => $input['memo'] ?? null,
            'subtotal' => $subtotal, 'tax' => $tax, 'total' => $total, 'bank_account_id' => $bank?->id, 'payment_method' => $paymentMethod,
            'converted_from_id' => $from?->id, 'created_at' => Pos::now(),
        ]);
        DB::table('accounting_document_lines')->insert(array_map(fn (array $line) => ['business_id' => $business->id, 'document_id' => $id] + $line, $lines));
        if ($kind === 'invoice') {
            $journal[] = ['code' => '1100', 'debit' => $total];
            $journal[] = ['code' => '2100', 'credit' => $tax];
        } elseif ($kind === 'bill') {
            $journal[] = ['code' => '2000', 'credit' => $total];
        } elseif ($expense) {
            $journal[] = ['accountId' => $bank->id, 'credit' => $total];
        }
        if (in_array($kind, ['invoice', 'bill', 'expense'], true)) {
            $posted = AccountingLedger::post($business, $date, $kind, (string) $id, $number, $journal);
            Pos::table('accounting_documents', $business->id)->where('id', $id)->update(['journal_id' => $posted->id]);
        }
        $document = Pos::find('accounting_documents', $business->id, $id);
        if ($kind === 'invoice' && isset(self::PAYMENT_ACCOUNTS[$paymentMethod])) {
            $this->recordPayment($request, $business, $document, [
                'date' => $date, 'amount' => $total, 'paymentMethod' => $paymentMethod, 'reference' => $input['paymentReference'] ?? null,
            ]);
        }
        Pos::audit($request, $openingCredit ? 'accounting.customer_credit_added' : 'accounting.document_created', $number, $business->id, null, null, [
            'total' => $total, 'kind' => $kind, 'paymentMethod' => $paymentMethod, 'convertedFromId' => $from?->id,
        ]);
        return $this->detail($business, $document);
    }

    private function documentLines(stdClass $business, array $lines, bool $receivable, ?int $salesAccountId): array
    {
        $productIds = array_column($lines, 'productId');
        abort_if($productIds !== [] && ! $receivable, 422, 'Product lines are available for invoices and quotations.');
        $products = $productIds === [] ? collect() : Pos::table('products', $business->id)->where('active', true)
            ->whereIn('id', array_unique($productIds))->get()->keyBy('id');

        return array_map(function (array $line) use ($products, $salesAccountId) {
            if (isset($line['productId'])) {
                $product = $products->get($line['productId']);
                abort_unless($product, 422, 'Choose an active product from your catalogue.');

                return $this->productLine($line, $product, $salesAccountId);
            }

            return [
                'account_id' => $line['accountId'], 'description' => $line['description'],
                'amount' => (int) $line['amount'], 'tax_amount' => (int) ($line['taxAmount'] ?? 0),
            ] + self::PRODUCT_FIELDS;
        }, $lines);
    }

    private function productLine(array $line, stdClass $product, ?int $salesAccountId): array
    {
        $quantity = Pos::units($line['quantity']);
        $price = (int) ($line['unitPrice'] ?? $product->price);
        $gross = intdiv($price * $quantity + 500, 1000);
        $discount = (int) ($line['discount'] ?? 0);
        abort_if($gross > 1000000000000, 422, "The line price for {$product->name} is too high.");
        abort_if($discount > $gross, 422, "Discount exceeds the line price for {$product->name}.");
        $amount = $gross - $discount;
        $tax = intdiv($amount * $product->tax_bps + 5000, 10000);

        return [
            'account_id' => $salesAccountId, 'description' => $line['description'] ?? $product->name,
            'amount' => $amount, 'tax_amount' => $tax, 'product_id' => $product->id,
            'product_name' => $product->name, 'sku' => $product->sku, 'quantity' => $quantity,
            'unit_price' => $price, 'discount' => $discount, 'tax_bps' => $product->tax_bps, 'warranty' => $line['warranty'] ?? null,
        ];
    }

    private function copiedLines(stdClass $business, stdClass $document): array
    {
        return Pos::table('accounting_document_lines', $business->id)->where('document_id', $document->id)->orderBy('id')
            ->get(['account_id', 'description', 'amount', 'tax_amount', ...array_keys(self::PRODUCT_FIELDS)])
            ->map(fn ($line) => (array) $line)->all();
    }

    public function convert(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'date' => 'required|date_format:Y-m-d', 'dueDate' => 'sometimes|nullable|date_format:Y-m-d', ...$this->documentPaymentRules(),
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input, $id) {
            $document = Pos::find('accounting_documents', $business->id, $id);
            abort_unless(in_array($document->kind, ['estimate', 'purchase_order'], true) && ! $document->void_date, 409, 'This document cannot be converted.');
            abort_if(Pos::table('accounting_documents', $business->id)->where('converted_from_id', $id)->exists(), 409, 'This document has already been converted.');
            return $this->saveDocument($request, $business, $input + [
                'kind' => $document->kind === 'estimate' ? 'invoice' : 'bill', 'customerId' => $document->customer_id,
                'supplierId' => $document->supplier_id, 'reference' => $document->number, 'memo' => $document->memo,
            ], $document);
        });
        return Pos::data($result, 201);
    }

    public function payment(Request $request, int $id): JsonResponse
    {
        return $this->submitPayment($request, $id);
    }

    public function creditPayment(Request $request, int $id, int $document): JsonResponse
    {
        return $this->submitPayment($request, $document, $id);
    }

    private function submitPayment(Request $request, int $id, ?int $customerId = null): JsonResponse
    {
        $input = $request->validate([
            'date' => 'required|date_format:Y-m-d', 'amount' => 'required|integer|between:1,200000000000000',
            'bankAccountId' => 'required_without:paymentMethod|nullable|integer|min:1',
            'paymentMethod' => ['sometimes', 'nullable', Rule::in(array_keys(self::PAYMENT_ACCOUNTS))],
            'reference' => 'sometimes|nullable|string|max:120',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input, $id, $customerId) {
            $document = Pos::find('accounting_documents', $business->id, $id);
            abort_if($customerId !== null && ($document->kind !== 'invoice' || (int) $document->customer_id !== $customerId), 404, 'Customer credit entry not found.');
            $this->recordPayment($request, $business, $document, $input);
            return $customerId === null ? $this->detail($business, $document) : ['id' => $document->id];
        });
        return Pos::data($result, 201);
    }

    private function recordPayment(Request $request, stdClass $business, stdClass $document, array $input): void
    {
        abort_unless(in_array($document->kind, ['invoice', 'bill'], true) && ! $document->void_date, 409, 'This document does not accept payments.');
        $this->validateDate($business, $input['date'], $document->date);
        $paid = (int) $this->paidTotals($business, collect([$document->id]))->get($document->id, 0);
        $amount = (int) $input['amount'];
        abort_if($amount > (int) $document->total - $paid, 422, 'The payment exceeds the outstanding balance.');
        $method = $input['paymentMethod'] ?? null;
        $receipt = $document->kind === 'invoice';
        abort_if($method !== null && ! $receipt, 422, 'Choose the account to pay this supplier bill from.');
        if ($method === 'bank_transfer' && isset($input['bankAccountId'])) {
            $bank = AccountingBanking::bankAccount($business, $input['bankAccountId']);
            abort_if(in_array($bank->code, ['1000', '1020'], true), 422, 'Choose a bank account for this transfer.');
        } elseif ($method !== null) {
            $bank = AccountingLedger::accounts($business)->firstWhere('code', self::PAYMENT_ACCOUNTS[$method]);
            abort_unless($bank && $bank->active && $bank->banking, 422, 'The payment account for this method is unavailable.');
            abort_if(isset($input['bankAccountId']) && (int) $input['bankAccountId'] !== (int) $bank->id, 422, 'The account does not match this payment method.');
        } else {
            $bank = AccountingBanking::bankAccount($business, $input['bankAccountId']);
        }
        $paymentId = DB::table('accounting_document_payments')->insertGetId([
            'business_id' => $business->id, 'document_id' => $document->id, 'bank_account_id' => $bank->id,
            'date' => $input['date'], 'amount' => $amount, 'reference' => $input['reference'] ?? null, 'payment_method' => $method,
        ]);
        $journal = AccountingLedger::post($business, $input['date'], $receipt ? 'customer_receipt' : 'supplier_payment', (string) $paymentId, 'Payment for '.$document->number, $receipt ? [
            ['accountId' => $bank->id, 'debit' => $amount], ['code' => '1100', 'credit' => $amount],
        ] : [
            ['code' => '2000', 'debit' => $amount], ['accountId' => $bank->id, 'credit' => $amount],
        ]);
        Pos::table('accounting_document_payments', $business->id)->where('id', $paymentId)->update(['journal_id' => $journal->id]);
        Pos::audit($request, 'accounting.payment_recorded', $document->number, $business->id, null, null, [
            'amount' => $amount, 'paymentMethod' => $method, 'journalId' => $journal->id,
        ]);
    }

    public function reversePayment(Request $request, int $id, int $paymentId): JsonResponse
    {
        $input = $request->validate(['date' => 'required|date_format:Y-m-d', 'reason' => 'required|string|max:250']);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $paymentId, $input) {
            $document = Pos::find('accounting_documents', $business->id, $id);
            $payment = Pos::find('accounting_document_payments', $business->id, $paymentId);
            abort_unless((int) $payment->document_id === $id, 404, 'Payment not found.');
            abort_if($payment->reversed_date || $document->void_date, 409, 'This payment cannot be reversed.');
            $this->validateDate($business, $input['date'], $payment->date);
            $journal = AccountingLedger::reverse($business, $payment->journal_id, $input['date'], $input['reason']);
            Pos::table('accounting_document_payments', $business->id)->where('id', $paymentId)->update(['reversed_date' => $input['date'], 'reversal_journal_id' => $journal->id]);
            Pos::audit($request, 'accounting.payment_reversed', $document->number, $business->id, $input['reason']);
            return $this->detail($business, $document);
        });
        return Pos::data($result);
    }

    public function void(Request $request, int $id): JsonResponse
    {
        $input = $request->validate(['date' => 'required|date_format:Y-m-d', 'reason' => 'required|string|max:250']);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $document = Pos::find('accounting_documents', $business->id, $id);
            abort_if($document->void_date || Pos::table('accounting_documents', $business->id)->where('converted_from_id', $id)->exists(), 409, 'This document cannot be voided.');
            $payments = Pos::table('accounting_document_payments', $business->id)->where('document_id', $id);
            abort_if((clone $payments)->whereNull('reversed_date')->exists(), 409, 'Reverse the recorded payments before voiding this document.');
            $this->validateDate($business, $input['date'], $payments->max('reversed_date') ?? $document->date);
            $journal = $document->journal_id ? AccountingLedger::reverse($business, $document->journal_id, $input['date'], $input['reason']) : null;
            Pos::table('accounting_documents', $business->id)->where('id', $id)->update(['void_date' => $input['date'], 'reversal_journal_id' => $journal?->id]);
            Pos::audit($request, 'accounting.document_voided', $document->number, $business->id, $input['reason']);
            return $this->detail($business, Pos::find('accounting_documents', $business->id, $id));
        });
        return Pos::data($result);
    }

    public function aging(Request $request): JsonResponse
    {
        $input = $request->validate(['asOf' => 'sometimes|date_format:Y-m-d']);
        $business = Pos::business($request);
        $asOf = $input['asOf'] ?? AccountingLedger::localDate($business);
        $rows = Pos::table('accounting_documents', $business->id)->whereIn('kind', ['invoice', 'bill'])->where('date', '<=', $asOf)
            ->where(fn ($query) => $query->whereNull('void_date')->orWhere('void_date', '>', $asOf))->orderBy('due_date')->get();
        $paid = $this->paidTotals($business, $rows->pluck('id'), $asOf);
        $groups = [];
        foreach (['invoice' => 'receivables', 'bill' => 'payables'] as $kind => $group) {
            $summary = ['current' => 0, 'days1to30' => 0, 'days31to60' => 0, 'days61to90' => 0, 'over90' => 0, 'total' => 0, 'rows' => []];
            foreach ($rows->where('kind', $kind) as $row) {
                $balance = (int) $row->total - (int) $paid->get($row->id, 0);
                if ($balance <= 0) {
                    continue;
                }
                $days = (int) (new DateTimeImmutable($row->due_date))->diff(new DateTimeImmutable($asOf))->format('%r%a');
                $bucket = match (true) { $days <= 0 => 'current', $days <= 30 => 'days1to30', $days <= 60 => 'days31to60', $days <= 90 => 'days61to90', default => 'over90' };
                $summary[$bucket] += $balance;
                $summary['total'] += $balance;
                $summary['rows'][] = ['id' => $row->id, 'number' => $row->number, 'contactName' => $row->contact_name, 'dueDate' => $row->due_date, 'balance' => $balance, 'bucket' => $bucket];
            }
            $groups[$group] = $summary;
        }
        return Pos::data(['asOf' => $asOf, 'currency' => $business->currency] + $groups);
    }

    private function paidTotals(stdClass $business, Collection $ids, ?string $asOf = null): Collection
    {
        return Pos::table('accounting_document_payments', $business->id)->whereIn('document_id', $ids)
            ->when($asOf, fn ($query) => $query->where('date', '<=', $asOf)->where(fn ($query) => $query->whereNull('reversed_date')->orWhere('reversed_date', '>', $asOf)), fn ($query) => $query->whereNull('reversed_date'))
            ->selectRaw('document_id, SUM(amount) AS paid')->groupBy('document_id')->pluck('paid', 'document_id');
    }

    private function data(stdClass $row, int $paid, ?int $conversion, string $today): array
    {
        $paymentDocument = in_array($row->kind, ['invoice', 'bill'], true);
        $paid = $row->void_date ? 0 : ($row->kind === 'expense' ? (int) $row->total : $paid);
        $balance = ! $row->void_date && $paymentDocument ? (int) $row->total - $paid : 0;
        $status = match (true) {
            (bool) $row->void_date => 'void', (bool) $conversion => 'converted', $row->kind === 'expense' => 'paid',
            $paymentDocument && $balance === 0 => 'paid',
            $paymentDocument && $row->due_date < $today => 'overdue', $paid > 0 => 'partial', default => 'open',
        };
        return [
            'id' => $row->id, 'kind' => $row->kind, 'number' => $row->number, 'status' => $status,
            'contactName' => $row->contact_name, 'customerId' => $row->customer_id, 'supplierId' => $row->supplier_id,
            'date' => $row->date, 'dueDate' => $row->due_date, 'currency' => $row->currency,
            'reference' => $row->reference, 'memo' => $row->memo, 'subtotal' => (int) $row->subtotal, 'tax' => (int) $row->tax,
            'total' => (int) $row->total, 'paid' => $paid, 'balance' => $balance, 'bankAccountId' => $row->bank_account_id,
            'paymentMethod' => $row->payment_method,
            'journalId' => $row->journal_id, 'convertedFromId' => $row->converted_from_id, 'convertedToId' => $conversion,
            'voidDate' => $row->void_date, 'reversalJournalId' => $row->reversal_journal_id,
        ];
    }

    private function detail(stdClass $business, stdClass $document): array
    {
        $payments = Pos::table('accounting_document_payments', $business->id)->where('document_id', $document->id)->orderBy('date')->orderBy('id')->get();
        $conversion = Pos::table('accounting_documents', $business->id)->where('converted_from_id', $document->id)->value('id');
        $customerContact = null;
        $shopAddress = null;
        if (in_array($document->kind, ['invoice', 'estimate'], true)) {
            if ($document->customer_id !== null) {
                $customerContact = Pos::table('customers', $business->id)->where('id', $document->customer_id)->first(['email', 'phone']);
            }
            $addresses = Pos::table('stores', $business->id)->where('active', true)->limit(2)->pluck('address');
            $shopAddress = $addresses->count() === 1 ? ($addresses->first() ?: null) : null;
        }

        return $this->data($document, $payments->whereNull('reversed_date')->sum('amount'), $conversion, AccountingLedger::localDate($business)) + [
            'customerContact' => $customerContact,
            'shopAddress' => $shopAddress,
            'lines' => Pos::table('accounting_document_lines', $business->id)
                ->join('accounting_accounts', 'accounting_accounts.id', '=', 'accounting_document_lines.account_id')
                ->where('document_id', $document->id)->select('accounting_document_lines.*', 'accounting_accounts.name as account_name')
                ->orderBy('accounting_document_lines.id')->get()->map(fn ($line) => [
                    'id' => $line->id, 'accountId' => $line->account_id, 'accountName' => $line->account_name,
                    'description' => $line->description, 'amount' => (int) $line->amount, 'taxAmount' => (int) $line->tax_amount,
                    'productId' => $line->product_id, 'productName' => $line->product_name, 'sku' => $line->sku,
                    'quantity' => $line->quantity === null ? null : Pos::quantity((int) $line->quantity),
                    'unitPrice' => $line->unit_price === null ? null : (int) $line->unit_price,
                    'discount' => (int) $line->discount, 'warranty' => $line->warranty,
                    'taxBps' => $line->tax_bps === null ? null : (int) $line->tax_bps,
                ]),
            'payments' => $payments->map(fn ($payment) => [
                'id' => $payment->id, 'date' => $payment->date, 'amount' => (int) $payment->amount, 'reference' => $payment->reference,
                'bankAccountId' => $payment->bank_account_id, 'journalId' => $payment->journal_id,
                'paymentMethod' => $payment->payment_method,
                'reversedDate' => $payment->reversed_date, 'reversalJournalId' => $payment->reversal_journal_id,
            ]),
        ];
    }

    private function validateDate(stdClass $business, string $date, ?string $earliest): void
    {
        abort_if($date > AccountingLedger::localDate($business), 422, 'The transaction date cannot be in the future.');
        abort_if($earliest && $date < $earliest, 422, 'Choose a date on or after the original transaction.');
    }
}
