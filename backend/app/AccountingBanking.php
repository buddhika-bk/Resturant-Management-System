<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use stdClass;

class AccountingBanking
{
    public static function bankAccount(stdClass $business, int $accountId, bool $active = true): stdClass
    {
        $account = AccountingLedger::accounts($business)->keyBy('id')->get($accountId);
        abort_unless($account && $account->banking && (! $active || $account->active), 422, 'Choose an available cash, bank or clearing account.');
        return $account;
    }

    public function register(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $input = $request->validate(['accountId' => 'required|integer|min:1', 'from' => 'sometimes|date_format:Y-m-d', 'to' => 'sometimes|date_format:Y-m-d', 'page' => 'sometimes|integer|min:1|max:10000']);
        $account = self::bankAccount($business, $input['accountId'], false);
        $to = $input['to'] ?? AccountingLedger::localDate($business);
        $from = $input['from'] ?? substr($to, 0, 7).'-01';
        abort_if($from > $to, 422, 'Choose a valid statement period.');
        $query = $this->entries($business, $account->id);
        $opening = $this->net((clone $query)->where('accounting_journals.date', '<', $from));
        $period = $query->whereBetween('accounting_journals.date', [$from, $to]);
        $closing = $opening + $this->net(clone $period);
        $entries = $period->orderByDesc('accounting_journals.date')->orderByDesc('accounting_lines.id')->forPage($input['page'] ?? 1, 100)->get()->map($this->entryData(...));
        return Pos::data(compact('opening', 'closing', 'entries', 'from', 'to') + ['currency' => $business->currency]);
    }

    public function transfer(Request $request): JsonResponse
    {
        $input = $request->validate([
            'fromAccountId' => 'required|integer|min:1', 'toAccountId' => 'required|integer|min:1|different:fromAccountId',
            'date' => 'required|date_format:Y-m-d', 'amount' => 'required|integer|between:1,1000000000000',
            'reference' => 'sometimes|nullable|string|max:120',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            abort_if($input['date'] > AccountingLedger::localDate($business), 422, 'The transfer date cannot be in the future.');
            $from = self::bankAccount($business, $input['fromAccountId']);
            $to = self::bankAccount($business, $input['toAccountId']);
            $journal = AccountingLedger::post($business, $input['date'], 'bank_transfer', (string) Str::uuid(), $input['reference'] ?? 'Transfer between accounts', [
                ['accountId' => $to->id, 'debit' => $input['amount']], ['accountId' => $from->id, 'credit' => $input['amount']],
            ]);
            Pos::audit($request, 'accounting.bank_transfer', 'Journal #'.$journal->id, $business->id, null, null, $input);
            return ['id' => $journal->id];
        });
        return Pos::data($result, 201);
    }

    public function reconciliations(Request $request): JsonResponse
    {
        $input = $request->validate(['accountId' => 'required|integer|min:1', 'statementDate' => 'sometimes|date_format:Y-m-d']);
        $business = Pos::business($request);
        $account = self::bankAccount($business, $input['accountId'], false);
        $date = $input['statementDate'] ?? AccountingLedger::localDate($business);
        $history = Pos::table('accounting_reconciliations', $business->id)->where('account_id', $account->id)->orderByDesc('statement_date')->limit(50)->get();
        $opening = (int) ($history->first()?->ending_balance ?? 0);
        $unreconciled = $this->entries($business, $account->id)->whereNull('accounting_reconciliation_lines.id')
            ->where('accounting_journals.date', '<=', $date)->orderBy('accounting_journals.date')->orderBy('accounting_lines.id')->limit(2000)->get()->map($this->entryData(...));
        return Pos::data(['statementDate' => $date, 'beginningBalance' => $opening, 'history' => $history->map($this->statementData(...)), 'unreconciledEntries' => $unreconciled]);
    }

    public function reconcile(Request $request): JsonResponse
    {
        $input = $request->validate([
            'accountId' => 'required|integer|min:1', 'statementDate' => 'required|date_format:Y-m-d',
            'endingBalance' => 'required|integer|between:-9000000000000000,9000000000000000',
            'lineIds' => 'present|array|max:2000', 'lineIds.*' => 'integer|min:1|distinct',
        ]);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            $account = self::bankAccount($business, $input['accountId'], false);
            $date = $input['statementDate'];
            $last = Pos::table('accounting_reconciliations', $business->id)->where('account_id', $account->id)->orderByDesc('statement_date')->first();
            abort_if($date > AccountingLedger::localDate($business) || $last && $date <= $last->statement_date, 422, 'Choose a statement date after the last reconciliation and on or before today.');
            $lines = $this->entries($business, $account->id)->whereNull('accounting_reconciliation_lines.id')
                ->where('accounting_journals.date', '<=', $date)->whereIn('accounting_lines.id', $input['lineIds'])->get();
            abort_if($lines->count() !== count($input['lineIds']), 409, 'Some selected transactions are unavailable. Refresh and review your statement.');
            $beginning = (int) ($last?->ending_balance ?? 0);
            $ending = $beginning + (int) $lines->sum('debit') - (int) $lines->sum('credit');
            abort_if($ending !== (int) $input['endingBalance'], 422, 'The cleared transactions must match the statement ending balance.');
            $statement = DB::table('accounting_reconciliations')->insertGetId([
                'business_id' => $business->id, 'account_id' => $account->id, 'statement_date' => $date,
                'beginning_balance' => $beginning, 'ending_balance' => $ending, 'entry_count' => $lines->count(), 'created_at' => Pos::now(),
            ]);
            if ($lines->isNotEmpty()) {
                DB::table('accounting_reconciliation_lines')->insert($lines->map(fn ($line) => ['business_id' => $business->id, 'reconciliation_id' => $statement, 'line_id' => $line->id])->all());
            }
            $result = $this->statementData(Pos::find('accounting_reconciliations', $business->id, $statement));
            Pos::audit($request, 'accounting.bank_reconciled', $account->name, $business->id, null, null, $result);
            return $result;
        });
        return Pos::data($result, 201);
    }

    private function entries(stdClass $business, int $accountId): \Illuminate\Database\Query\Builder
    {
        return AccountingLedger::lines($business)->where('accounting_lines.account_id', $accountId)
            ->leftJoin('accounting_reconciliation_lines', 'accounting_reconciliation_lines.line_id', '=', 'accounting_lines.id')
            ->select('accounting_lines.*', 'accounting_journals.date', 'accounting_journals.source', 'accounting_journals.memo as journal_memo', 'accounting_reconciliation_lines.reconciliation_id');
    }

    private function net(\Illuminate\Database\Query\Builder $query): int
    {
        $totals = $query->select([])->selectRaw('SUM(accounting_lines.debit) AS debit, SUM(accounting_lines.credit) AS credit')->first();
        return (int) $totals->debit - (int) $totals->credit;
    }

    private function entryData(stdClass $entry): array
    {
        return ['id' => $entry->id, 'date' => $entry->date, 'source' => $entry->source, 'journalId' => $entry->journal_id,
            'description' => $entry->memo ?? $entry->journal_memo, 'debit' => (int) $entry->debit, 'credit' => (int) $entry->credit,
            'reconciled' => $entry->reconciliation_id !== null];
    }

    private function statementData(stdClass $row): array
    {
        return ['id' => $row->id, 'statementDate' => $row->statement_date, 'beginningBalance' => (int) $row->beginning_balance,
            'endingBalance' => (int) $row->ending_balance, 'entryCount' => (int) $row->entry_count];
    }
}
