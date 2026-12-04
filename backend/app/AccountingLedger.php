<?php

namespace App;

use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use stdClass;

class AccountingLedger
{
    /** Standard chart of accounts: [code, name, type, banking]. Codes used by POS posting are unchanged. */
    private const DEFAULTS = [
        ['1000', 'Cash on hand', 'asset', true], ['1010', 'Bank', 'asset', true],
        ['1020', 'Card clearing', 'asset', true], ['1030', 'Petty cash', 'asset', true],
        ['1100', 'Accounts receivable', 'asset', false], ['1200', 'Inventory', 'asset', false],
        ['1300', 'Prepaid expenses', 'asset', false], ['1310', 'Staff advances and loans', 'asset', false],
        ['1500', 'Kitchen equipment', 'asset', false], ['1510', 'Furniture and fittings', 'asset', false],
        ['1520', 'Computers and POS hardware', 'asset', false], ['1590', 'Accumulated depreciation', 'asset', false],
        ['2000', 'Accounts payable', 'liability', false], ['2100', 'Sales tax payable', 'liability', false],
        ['2200', 'POS refunds payable', 'liability', false], ['2300', 'Salaries payable', 'liability', false],
        ['2310', 'EPF payable', 'liability', false], ['2320', 'ETF payable', 'liability', false],
        ['2330', 'PAYE tax payable', 'liability', false], ['2400', 'Accrued expenses', 'liability', false],
        ['2500', 'Long-term loans', 'liability', false],
        ['3000', 'Owner’s equity', 'equity', false], ['3100', 'Opening balance equity', 'equity', false],
        ['3200', 'Retained earnings', 'equity', false], ['3300', 'Owner’s drawings', 'equity', false],
        ['4000', 'Sales income', 'income', false], ['4100', 'Service charge income', 'income', false],
        ['4200', 'Delivery income', 'income', false], ['4900', 'Other income', 'income', false],
        ['5000', 'Cost of goods sold', 'expense', false], ['5100', 'Food wastage and spoilage', 'expense', false],
        ['6000', 'Operating expenses', 'expense', false], ['6100', 'Salaries and wages', 'expense', false],
        ['6110', 'EPF employer contribution', 'expense', false], ['6120', 'ETF contribution', 'expense', false],
        ['6130', 'Staff meals and welfare', 'expense', false], ['6200', 'Rent', 'expense', false],
        ['6300', 'Utilities', 'expense', false], ['6310', 'Kitchen gas and fuel', 'expense', false],
        ['6400', 'Repairs and maintenance', 'expense', false], ['6500', 'Marketing', 'expense', false],
        ['6600', 'Bank charges', 'expense', false], ['6700', 'Depreciation', 'expense', false],
        ['6900', 'Miscellaneous expenses', 'expense', false],
    ];

    /** Standard statement groups, in statement order. */
    public const GROUPS = [
        'asset' => ['Current assets', 'Non-current assets'],
        'liability' => ['Current liabilities', 'Non-current liabilities'],
        'equity' => ['Equity'],
        'income' => ['Revenue', 'Other income'],
        'expense' => ['Cost of sales', 'Operating expenses', 'Other expenses'],
    ];

    public const CATEGORIES = [
        '1000' => 'Current assets', '1010' => 'Current assets', '1020' => 'Current assets', '1030' => 'Current assets',
        '1100' => 'Current assets', '1200' => 'Current assets', '1300' => 'Current assets', '1310' => 'Current assets',
        '1500' => 'Non-current assets', '1510' => 'Non-current assets', '1520' => 'Non-current assets', '1590' => 'Non-current assets',
        '2000' => 'Current liabilities', '2100' => 'Current liabilities', '2200' => 'Current liabilities', '2300' => 'Current liabilities',
        '2310' => 'Current liabilities', '2320' => 'Current liabilities', '2330' => 'Current liabilities', '2400' => 'Current liabilities',
        '2500' => 'Non-current liabilities',
        '3000' => 'Equity', '3100' => 'Equity', '3200' => 'Equity', '3300' => 'Equity',
        '4000' => 'Revenue', '4100' => 'Revenue', '4200' => 'Revenue', '4900' => 'Other income',
        '5000' => 'Cost of sales', '5100' => 'Cost of sales',
        '6000' => 'Operating expenses', '6100' => 'Operating expenses', '6110' => 'Operating expenses', '6120' => 'Operating expenses',
        '6130' => 'Operating expenses', '6200' => 'Operating expenses', '6300' => 'Operating expenses', '6310' => 'Operating expenses',
        '6400' => 'Operating expenses', '6500' => 'Operating expenses', '6600' => 'Operating expenses', '6700' => 'Operating expenses',
        '6900' => 'Operating expenses',
    ];

    /** Statement group for an account: its saved category, else the standard group for its code range. */
    public static function category(stdClass $account): string
    {
        $saved = $account->category ?? null;
        if ($saved && in_array($saved, self::GROUPS[$account->type] ?? [], true)) {
            return $saved;
        }
        if (isset(self::CATEGORIES[$account->code])) {
            return self::CATEGORIES[$account->code];
        }
        return match ($account->type) {
            'asset' => strcmp($account->code, '1500') >= 0 ? 'Non-current assets' : 'Current assets',
            'liability' => strcmp($account->code, '2500') >= 0 ? 'Non-current liabilities' : 'Current liabilities',
            'equity' => 'Equity',
            'income' => strcmp($account->code, '4900') >= 0 ? 'Other income' : 'Revenue',
            default => strcmp($account->code, '6000') < 0 ? 'Cost of sales' : (strcmp($account->code, '7000') >= 0 ? 'Other expenses' : 'Operating expenses'),
        };
    }

    public static function accounts(stdClass $business): Collection
    {
        $query = Pos::table('accounting_accounts', $business->id);
        if (! (clone $query)->where('code', '6900')->exists()) {
            DB::table('accounting_accounts')->insertOrIgnore(array_map(fn (array $account) => [
                'business_id' => $business->id, 'code' => $account[0], 'name' => $account[1],
                'type' => $account[2], 'banking' => $account[3], 'system' => true, 'category' => self::CATEGORIES[$account[0]],
            ], self::DEFAULTS));
            foreach (self::CATEGORIES as $code => $category) {
                (clone $query)->where('code', $code)->whereNull('category')->update(['category' => $category]);
            }
        }
        return $query->orderBy('code')->get();
    }

    public static function localDate(stdClass $business, string $timestamp = 'now'): string
    {
        return (new DateTimeImmutable($timestamp, new DateTimeZone($business->timezone)))
            ->setTimezone(new DateTimeZone($business->timezone))->format('Y-m-d');
    }

    public static function accountData(stdClass $row): array
    {
        return ['id' => $row->id, 'code' => $row->code, 'name' => $row->name, 'type' => $row->type,
            'category' => self::category($row),
            'banking' => (bool) $row->banking, 'system' => (bool) $row->system, 'active' => (bool) $row->active];
    }

    public static function lines(stdClass $business): Builder
    {
        return Pos::table('accounting_lines', $business->id)
            ->join('accounting_journals', 'accounting_journals.id', '=', 'accounting_lines.journal_id')
            ->join('accounting_accounts', 'accounting_accounts.id', '=', 'accounting_lines.account_id');
    }

    /** Call inside a transaction holding the business lock. */
    public static function post(stdClass $business, string $date, string $source, string $sourceId, string $memo, array $lines, ?int $reversalOf = null): stdClass
    {
        $previous = Pos::table('accounting_journals', $business->id)->where('source', $source)->where('source_id', $sourceId)->first();
        if ($previous) {
            return $previous;
        }

        $accounts = self::accounts($business);
        $byCode = $accounts->keyBy('code');
        $byId = $accounts->keyBy('id');
        $posted = [];
        foreach ($lines as $line) {
            $account = isset($line['code']) ? $byCode->get($line['code']) : $byId->get($line['accountId'] ?? null);
            $debit = (int) ($line['debit'] ?? 0);
            $credit = (int) ($line['credit'] ?? 0);
            abort_unless($account && ($account->active || $reversalOf), 422, 'Choose an active account in this business.');
            abort_if($debit < 0 || $credit < 0 || $debit > 0 && $credit > 0, 422, 'Each journal line needs a debit or a credit.');
            if ($debit || $credit) {
                $posted[] = ['account_id' => $account->id, 'debit' => $debit, 'credit' => $credit, 'memo' => $line['memo'] ?? null];
            }
        }
        abort_if(count($posted) < 2 || array_sum(array_column($posted, 'debit')) !== array_sum(array_column($posted, 'credit')), 422, 'Debits and credits must match and be greater than zero.');
        $journalId = DB::table('accounting_journals')->insertGetId([
            'business_id' => $business->id, 'date' => $date, 'source' => $source, 'source_id' => $sourceId,
            'currency' => $business->currency, 'memo' => $memo, 'reversal_of' => $reversalOf, 'created_at' => Pos::now(),
        ]);
        DB::table('accounting_lines')->insert(array_map(fn (array $line) => $line + ['business_id' => $business->id, 'journal_id' => $journalId], $posted));
        return Pos::find('accounting_journals', $business->id, $journalId);
    }

    public static function reverse(stdClass $business, int $id, string $date, string $memo): stdClass
    {
        $original = Pos::find('accounting_journals', $business->id, $id);
        abort_if($date < $original->date, 422, 'The reversal date must be on or after the original entry date.');
        abort_if((bool) $original->reversal_of, 422, 'This journal is already a reversal.');
        $lines = Pos::table('accounting_lines', $business->id)->where('journal_id', $id)->get()
            ->map(fn (stdClass $line) => ['accountId' => $line->account_id, 'debit' => $line->credit, 'credit' => $line->debit, 'memo' => $line->memo]);
        return self::post($business, $date, 'reversal', (string) $id, $memo, $lines->all(), $id);
    }

    public static function journalData(stdClass $journal, Collection $lines): array
    {
        return ['id' => $journal->id, 'date' => $journal->date, 'source' => $journal->source, 'sourceId' => $journal->source_id,
            'memo' => $journal->memo, 'currency' => $journal->currency, 'reversalOf' => $journal->reversal_of,
            'lines' => $lines->map(fn (stdClass $line) => [
                'id' => $line->id, 'accountId' => $line->account_id, 'code' => $line->code, 'name' => $line->name,
                'debit' => (int) $line->debit, 'credit' => (int) $line->credit, 'memo' => $line->memo,
            ])->values()];
    }
}
