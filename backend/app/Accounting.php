<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use stdClass;

class Accounting
{
    public function accounts(Request $request): JsonResponse
    {
        return Pos::data(AccountingLedger::accounts(Pos::business($request))->map(AccountingLedger::accountData(...)));
    }

    /** Standard chart of accounts: type → statement group → accounts with balances as of a date. */
    public function chart(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['asOf' => 'sometimes|date_format:Y-m-d']);
        $asOf = $input['asOf'] ?? AccountingLedger::localDate($business);
        $balances = FinancialReports::balances($business, $asOf);
        $labels = ['asset' => 'Assets', 'liability' => 'Liabilities', 'equity' => 'Equity', 'income' => 'Income', 'expense' => 'Expenses'];
        $accounts = AccountingLedger::accounts($business);
        $sections = [];
        foreach (AccountingLedger::GROUPS as $type => $groups) {
            $sign = in_array($type, ['asset', 'expense'], true) ? 1 : -1;
            $groupRows = [];
            foreach ($groups as $group) {
                $rows = $accounts->filter(fn ($account) => $account->type === $type && AccountingLedger::category($account) === $group)
                    ->map(fn ($account) => AccountingLedger::accountData($account) + ['balance' => FinancialReports::net($balances->get($account->id)) * $sign])->values();
                if ($rows->isNotEmpty()) {
                    $groupRows[] = ['name' => $group, 'total' => $rows->sum('balance'), 'accounts' => $rows];
                }
            }
            $sections[] = ['type' => $type, 'name' => $labels[$type], 'total' => array_sum(array_column($groupRows, 'total')), 'groups' => $groupRows];
        }
        return Pos::data(['asOf' => $asOf, 'currency' => $business->currency, 'groups' => AccountingLedger::GROUPS, 'sections' => $sections]);
    }

    public function saveAccount(Request $request, ?int $id = null): JsonResponse
    {
        $required = $id === null ? 'required' : 'sometimes|required';
        $input = $request->validate([
            'code' => "$required|string|max:20|regex:/^[A-Z0-9][A-Z0-9-]*$/i", 'name' => "$required|string|max:120",
            'type' => $id === null ? 'required|in:asset,liability,equity,income,expense' : 'prohibited',
            'banking' => 'sometimes|boolean', 'active' => 'sometimes|boolean',
            'category' => 'sometimes|nullable|string|max:60',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $accounts = AccountingLedger::accounts($business);
            $before = $id === null ? null : Pos::find('accounting_accounts', $business->id, $id);
            abort_if($before && $before->system, 422, 'Built-in accounts are maintained by MintPOS.');
            $fields = $input;
            if (isset($fields['code'])) {
                $fields['code'] = strtoupper($fields['code']);
                abort_if($accounts->contains(fn ($account) => $account->code === $fields['code'] && $account->id !== $id), 422, 'This account code is already in use.');
            }
            abort_if(($fields['banking'] ?? false) && ($before->type ?? $fields['type']) !== 'asset', 422, 'Only asset accounts can be used for banking.');
            if (! empty($fields['category'])) {
                $groups = AccountingLedger::GROUPS[$before->type ?? $fields['type']] ?? [];
                abort_unless(in_array($fields['category'], $groups, true), 422, 'Choose a chart group that matches the account type.');
            }
            if ($before && array_key_exists('banking', $fields) && ! $fields['banking'] && $before->banking) {
                abort_if(Pos::table('accounting_lines', $business->id)->where('account_id', $id)->exists(), 422, 'A banking account with ledger activity must keep its banking status.');
            }
            if ($before) {
                if ($fields) {
                    Pos::table('accounting_accounts', $business->id)->where('id', $id)->update($fields);
                }
            } else {
                $id = DB::table('accounting_accounts')->insertGetId(['business_id' => $business->id] + $fields);
            }
            $after = AccountingLedger::accountData(Pos::find('accounting_accounts', $business->id, $id));
            Pos::audit($request, 'accounting.account_saved', $after['name'], $business->id, null, $before ? AccountingLedger::accountData($before) : null, $after);
            return $after;
        });
        return Pos::data($result, $id === null ? 201 : 200);
    }

    public function journals(Request $request): JsonResponse
    {
        $input = $request->validate([
            'from' => 'sometimes|date_format:Y-m-d', 'to' => 'sometimes|date_format:Y-m-d',
            'accountId' => 'sometimes|integer|min:1', 'page' => 'sometimes|integer|min:1|max:10000',
        ]);
        $business = Pos::business($request);
        $query = Pos::table('accounting_journals', $business->id)
            ->when(isset($input['from']), fn ($query) => $query->where('date', '>=', $input['from']))
            ->when(isset($input['to']), fn ($query) => $query->where('date', '<=', $input['to']));
        if (isset($input['accountId'])) {
            Pos::find('accounting_accounts', $business->id, $input['accountId']);
            $query->whereIn('id', Pos::table('accounting_lines', $business->id)->where('account_id', $input['accountId'])->select('journal_id'));
        }
        $rows = $query->orderByDesc('date')->orderByDesc('id')->forPage($input['page'] ?? 1, 100)->get();
        $lines = AccountingLedger::lines($business)->whereIn('journal_id', $rows->pluck('id'))
            ->select('accounting_lines.*', 'accounting_accounts.code', 'accounting_accounts.name')->orderBy('accounting_lines.id')->get()->groupBy('journal_id');
        return Pos::data($rows->map(fn ($row) => AccountingLedger::journalData($row, $lines->get($row->id, collect()))));
    }

    public function createJournal(Request $request): JsonResponse
    {
        $input = $request->validate([
            'date' => 'required|date_format:Y-m-d', 'memo' => 'required|string|max:500',
            'lines' => 'required|array|min:2|max:100', 'lines.*.accountId' => 'required|integer|min:1',
            'lines.*.debit' => 'sometimes|integer|between:0,1000000000000', 'lines.*.credit' => 'sometimes|integer|between:0,1000000000000',
            'lines.*.memo' => 'sometimes|nullable|string|max:250',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            $this->validateDate($business, $input['date']);
            $accounts = AccountingLedger::accounts($business)->keyBy('id');
            foreach ($input['lines'] as $line) {
                abort_if(in_array($accounts->get($line['accountId'])?->code, ['1100', '2000'], true), 422, 'Use a customer invoice or supplier bill to update receivables or payables.');
            }
            $journal = AccountingLedger::post($business, $input['date'], 'manual', (string) Str::uuid(), $input['memo'], $input['lines']);
            Pos::audit($request, 'accounting.journal_posted', 'Journal #'.$journal->id, $business->id, $input['memo']);
            return ['id' => $journal->id];
        });
        return Pos::data($result, 201);
    }

    public function reverseJournal(Request $request, int $id): JsonResponse
    {
        $input = $request->validate(['date' => 'required|date_format:Y-m-d', 'reason' => 'required|string|max:250']);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $id, $input) {
            $this->validateDate($business, $input['date']);
            $journal = Pos::find('accounting_journals', $business->id, $id);
            abort_unless(in_array($journal->source, ['manual', 'bank_transfer', 'sales_tax_payment'], true), 422, 'Reverse the transaction through its original workflow.');
            if ($journal->source === 'sales_tax_payment') {
                PlanFeatures::require($business, 'advancedAccounting');
            }
            abort_if(Pos::table('accounting_journals', $business->id)->where('reversal_of', $id)->exists(), 409, 'The entry already has a reversal.');
            $reversal = AccountingLedger::reverse($business, $id, $input['date'], $input['reason']);
            Pos::audit($request, 'accounting.journal_reversed', 'Journal #'.$id, $business->id, $input['reason'], null, ['reversalId' => $reversal->id]);
            return ['id' => $reversal->id];
        });
        return Pos::data($result, 201);
    }

    public function reports(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        [$from, $to] = FinancialReports::range($request, $business);
        $accounts = AccountingLedger::accounts($business);
        $balances = FinancialReports::balances($business, $to);
        $period = FinancialReports::balances($business, $to, $from);
        $trialRows = $accounts->map(function (stdClass $account) use ($balances) {
            $net = FinancialReports::net($balances->get($account->id));
            return AccountingLedger::accountData($account) + ['debit' => max(0, $net), 'credit' => max(0, -$net)];
        });
        $natural = fn (stdClass $account, Collection $rows) => FinancialReports::net($rows->get($account->id))
            * (in_array($account->type, ['asset', 'expense'], true) ? 1 : -1);
        $balanceRows = $accounts->whereIn('type', ['asset', 'liability', 'equity'])->map(fn ($account) => AccountingLedger::accountData($account) + ['amount' => $natural($account, $balances)])->values();
        $retained = $accounts->whereIn('type', ['income', 'expense'])->sum(fn ($account) => -FinancialReports::net($balances->get($account->id)));
        $liabilities = $balanceRows->where('type', 'liability')->sum('amount');
        $equity = $balanceRows->where('type', 'equity')->sum('amount');
        return Pos::data([
            'currency' => $business->currency, 'from' => $from, 'to' => $to,
            'trialBalance' => ['rows' => $trialRows, 'debit' => $trialRows->sum('debit'), 'credit' => $trialRows->sum('credit')],
            'profitAndLoss' => FinancialReports::profitAndLoss($accounts, $period),
            'balanceSheet' => ['rows' => $balanceRows, 'assets' => $balanceRows->where('type', 'asset')->sum('amount'),
                'liabilities' => $liabilities, 'equity' => $equity, 'netIncome' => $retained, 'liabilitiesAndEquity' => $liabilities + $equity + $retained],
        ]);
    }

    private function validateDate(stdClass $business, string $date): void
    {
        abort_if($date > AccountingLedger::localDate($business), 422, 'The posting date cannot be in the future.');
    }
}
