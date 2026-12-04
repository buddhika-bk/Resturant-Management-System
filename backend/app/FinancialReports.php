<?php

namespace App;

use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use stdClass;

class FinancialReports
{
    public function summary(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        [$from, $to] = self::range($request, $business);
        $accounts = AccountingLedger::accounts($business);
        $data = DB::transaction(function () use ($business, $accounts, $from, $to) {
            $profit = self::profitAndLoss($accounts, self::balances($business, $to, $from));
            $cashFlow = $this->cashFlow($business, $from, $to);
            unset($profit['rows'], $cashFlow['rows']);
            return ['profitAndLoss' => $profit, 'cashFlow' => $cashFlow];
        });
        return Pos::data(['currency' => $business->currency, 'from' => $from, 'to' => $to] + $data);
    }

    public function advanced(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        PlanFeatures::require($business, 'advancedAccounting');
        [$from, $to] = self::range($request, $business);
        $data = DB::transaction(fn () => [
            'cashFlow' => $this->cashFlow($business, $from, $to),
            'salesTax' => $this->salesTax($business, $from, $to),
        ]);
        return Pos::data($data);
    }

    public function paySalesTax(Request $request): JsonResponse
    {
        $input = $request->validate([
            'date' => 'required|date_format:Y-m-d', 'bankAccountId' => 'required|integer|min:1',
            'amount' => 'required|integer|between:1,1000000000000', 'reference' => 'sometimes|nullable|string|max:120',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            PlanFeatures::require($business, 'advancedAccounting');
            $today = AccountingLedger::localDate($business);
            abort_if($input['date'] > $today, 422, 'The payment date cannot be in the future.');
            $bank = AccountingBanking::bankAccount($business, $input['bankAccountId']);
            abort_if($bank->code === '1020', 422, 'Choose a cash or bank account for the sales tax payment.');
            $tax = $this->taxLines($business);
            $payable = -self::net((clone $tax)->where('accounting_journals.date', '<=', $input['date'])->first(self::totals()));
            abort_if($input['amount'] > $payable, 422, 'The payment exceeds the sales tax payable on this date.');
            $memo = isset($input['reference']) ? "Sales tax payment · {$input['reference']}" : 'Sales tax payment';
            $entry = AccountingLedger::post($business, $input['date'], 'sales_tax_payment', (string) Str::uuid(), $memo, [
                ['code' => '2100', 'debit' => $input['amount']], ['accountId' => $bank->id, 'credit' => $input['amount']],
            ]);
            Pos::audit($request, 'accounting.sales_tax_paid', $memo, $business->id, null, null, $input);
            return ['id' => $entry->id];
        });
        return Pos::data($result, 201);
    }

    public static function range(Request $request, stdClass $business): array
    {
        $input = $request->validate(['from' => 'sometimes|date_format:Y-m-d', 'to' => 'sometimes|date_format:Y-m-d']);
        $to = $input['to'] ?? AccountingLedger::localDate($business);
        $from = $input['from'] ?? substr($to, 0, 7).'-01';
        abort_if($from > $to, 422, 'The report start date must be on or before its end date.');
        return [$from, $to];
    }

    public static function balances(stdClass $business, string $to, ?string $from = null): Collection
    {
        return AccountingLedger::lines($business)->where('accounting_journals.date', '<=', $to)
            ->when($from, fn ($query) => $query->where('accounting_journals.date', '>=', $from))
            ->select('accounting_lines.account_id')->addSelect(self::totals())
            ->groupBy('accounting_lines.account_id')->get()->keyBy('account_id');
    }

    public static function profitAndLoss(Collection $accounts, Collection $period): array
    {
        $rows = $accounts->whereIn('type', ['income', 'expense'])->map(fn (stdClass $account) =>
            AccountingLedger::accountData($account) + ['amount' => self::net($period->get($account->id)) * ($account->type === 'expense' ? 1 : -1)]
        )->values();
        $income = $rows->where('type', 'income')->sum('amount');
        $expenses = $rows->where('type', 'expense')->sum('amount');
        $costOfGoodsSold = (int) ($rows->firstWhere('code', '5000')['amount'] ?? 0);
        return ['rows' => $rows, 'income' => $income, 'expenses' => $expenses, 'costOfGoodsSold' => $costOfGoodsSold,
            'grossProfit' => $income - $costOfGoodsSold, 'otherExpenses' => $expenses - $costOfGoodsSold, 'netIncome' => $income - $expenses];
    }

    public static function net(?stdClass $balance): int
    {
        return (int) ($balance?->debit ?? 0) - (int) ($balance?->credit ?? 0);
    }

    private static function totals(): array
    {
        return [DB::raw('COALESCE(SUM(accounting_lines.debit), 0) AS debit'), DB::raw('COALESCE(SUM(accounting_lines.credit), 0) AS credit')];
    }

    private function withOriginalJournal(Builder $query): Builder
    {
        return $query->leftJoin('accounting_journals as original', function ($join) {
            $join->on('original.id', '=', 'accounting_journals.reversal_of')->on('original.business_id', '=', 'accounting_journals.business_id');
        });
    }

    private function cashFlow(stdClass $business, string $from, string $to): array
    {
        $liquid = AccountingLedger::lines($business)->where('accounting_accounts.banking', true);
        $opening = self::net((clone $liquid)->where('accounting_journals.date', '<', $from)->first(self::totals()));
        // Net each journal across liquidity accounts so transfers do not inflate receipts or payments.
        $journals = $this->withOriginalJournal($liquid)->whereBetween('accounting_journals.date', [$from, $to])
            ->leftJoin('accounting_journals as correction', function ($join) {
                $join->on('correction.reversal_of', '=', 'accounting_journals.id')->on('correction.business_id', '=', 'accounting_journals.business_id');
            })
            ->where(fn ($query) => $query->whereNull('original.date')->orWhere('original.date', '<', $from))
            ->where(fn ($query) => $query->whereNull('correction.date')->orWhere('correction.date', '>', $to))
            ->select('accounting_journals.date')->selectRaw('COALESCE(original.source, accounting_journals.source) AS source')->addSelect(self::totals())
            ->groupBy('accounting_journals.id', 'accounting_journals.date', 'original.source', 'accounting_journals.source');
        $movement = DB::query()->fromSub($journals, 'cash_entries')->whereColumn('debit', '<>', 'credit')->select('date', 'source')
            ->selectRaw('SUM(CASE WHEN debit > credit THEN debit - credit ELSE 0 END) AS received')
            ->selectRaw('SUM(CASE WHEN credit > debit THEN credit - debit ELSE 0 END) AS paid')
            ->groupBy('date', 'source')->orderBy('date')->get();
        $summarize = function (Collection $items, string $id, string $field) {
            $received = (int) $items->sum('received');
            $paid = (int) $items->sum('paid');
            return [$field => $id, 'received' => $received, 'paid' => $paid, 'net' => $received - $paid];
        };
        $received = (int) $movement->sum('received');
        $paid = (int) $movement->sum('paid');
        return ['opening' => $opening, 'received' => $received, 'paid' => $paid, 'net' => $received - $paid,
            'closing' => $opening + $received - $paid,
            'days' => $movement->groupBy('date')->map(fn ($items, $date) => $summarize($items, $date, 'date'))->values(),
            'rows' => $movement->groupBy('source')->sortKeys()->map(fn ($items, $source) => $summarize($items, $source, 'source'))->values()];
    }

    private function taxLines(stdClass $business): Builder
    {
        return AccountingLedger::lines($business)->where('accounting_accounts.code', '2100');
    }

    private function salesTax(stdClass $business, string $from, string $to): array
    {
        $tax = $this->taxLines($business);
        $opening = -self::net((clone $tax)->where('accounting_journals.date', '<', $from)->first(self::totals()));
        $activity = $this->withOriginalJournal($tax)->whereBetween('accounting_journals.date', [$from, $to])
            ->select('accounting_journals.source', 'original.source as original_source')->addSelect(self::totals())
            ->groupBy('accounting_journals.source', 'original.source')->get();
        $totals = ['taxOnSales' => 0, 'refundsAndVoids' => 0, 'payments' => 0, 'adjustments' => 0];
        foreach ($activity as $row) {
            $kind = match (true) {
                in_array($row->source, ['pos_sale', 'invoice'], true) => 'taxOnSales',
                $row->source === 'pos_refund' || in_array($row->original_source, ['invoice', 'pos_refund'], true) => 'refundsAndVoids',
                $row->source === 'sales_tax_payment' || $row->original_source === 'sales_tax_payment' => 'payments',
                default => 'adjustments',
            };
            $totals[$kind] -= self::net($row);
        }
        return ['opening' => $opening, 'closing' => $opening + array_sum($totals)] + $totals;
    }
}
