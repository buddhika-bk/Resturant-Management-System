<?php

namespace App;

use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use stdClass;

class PosAccounting
{
    public static function sale(stdClass $business, stdClass $sale): void
    {
        $tenders = Pos::table('payments', $business->id)->where('sale_id', $sale->id)->get()->groupBy('method');
        $cost = Pos::table('sale_items', $business->id)->where('sale_id', $sale->id)->whereIn('type', ['product', 'recipe'])->get()
            ->sum(fn ($item) => self::cost($item));
        if (! $sale->total && ! $cost) {
            return;
        }
        AccountingLedger::post($business, AccountingLedger::localDate($business, $sale->created_at), 'pos_sale', (string) $sale->id, $sale->number, [
            ['code' => '1000', 'debit' => $tenders->get('cash', collect())->sum('amount') - $sale->change],
            ['code' => '1010', 'debit' => $tenders->get('bank', collect())->sum('amount')],
            ['code' => '1020', 'debit' => $tenders->get('card', collect())->sum('amount')],
            ['code' => '4000', 'credit' => $sale->total - $sale->tax], ['code' => '2100', 'credit' => $sale->tax],
            ['code' => '5000', 'debit' => $cost], ['code' => '1200', 'credit' => $cost],
        ]);
    }

    public static function refund(stdClass $business, stdClass $sale, stdClass $refund): void
    {
        $previous = Pos::table('refund_items', $business->id)->join('refunds', 'refunds.id', '=', 'refund_items.refund_id')
            ->where('refunds.sale_id', $sale->id)->where('refunds.id', '<', $refund->id)
            ->selectRaw('sale_item_id, SUM(qty) AS quantity, SUM(refund_items.total) AS amount')->groupBy('sale_item_id')->get()->keyBy('sale_item_id');
        $saleItems = Pos::table('sale_items', $business->id)->where('sale_id', $sale->id)->get()->keyBy('id');
        $tax = 0;
        $cost = 0;
        foreach (Pos::table('refund_items', $business->id)->where('refund_id', $refund->id)->get() as $item) {
            $original = $saleItems->get($item->sale_item_id);
            $paid = (int) ($previous->get($item->sale_item_id)?->amount ?? 0);
            $quantity = (int) ($previous->get($item->sale_item_id)?->quantity ?? 0);
            if ($original->tax && $original->total) {
                $tax += self::portion($original->tax, $paid + $item->total, $original->total) - self::portion($original->tax, $paid, $original->total);
            }
            if ($original->type === 'product') {
                $cost += self::portion(self::cost($original), $quantity + $item->qty, $original->qty) - self::portion(self::cost($original), $quantity, $original->qty);
            }
        }
        if (! $refund->total && ! $cost) {
            return;
        }
        AccountingLedger::post($business, AccountingLedger::localDate($business, $refund->created_at), 'pos_refund', (string) $refund->id, 'Refund for '.$sale->number, [
            ['code' => '4000', 'debit' => $refund->total - $tax], ['code' => '2100', 'debit' => $tax],
            ['code' => '1000', 'credit' => $refund->cash], ['code' => '2200', 'credit' => $refund->total - $refund->cash],
            ['code' => '1200', 'debit' => $cost], ['code' => '5000', 'credit' => $cost],
        ]);
    }

    public function importHistory(Request $request): JsonResponse
    {
        $input = $request->validate(['from' => 'required|date_format:Y-m-d', 'to' => 'required|date_format:Y-m-d|after_or_equal:from']);
        $result = Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            $zone = new DateTimeZone($business->timezone);
            $start = new DateTimeImmutable($input['from'], $zone);
            $end = (new DateTimeImmutable($input['to'], $zone))->modify('+1 day');
            abort_if($start->diff($end)->days > 31 || $input['to'] > AccountingLedger::localDate($business), 422, 'Choose a period of up to 31 days ending on or before today.');
            $from = Pos::date($start->format(DATE_ATOM));
            $to = Pos::date($end->format(DATE_ATOM));
            $sales = Pos::table('sales', $business->id)->where('created_at', '>=', $from)->where('created_at', '<', $to)->orderBy('id')->limit(1001)->get();
            $refunds = Pos::table('refunds', $business->id)->where('created_at', '>=', $from)->where('created_at', '<', $to)->orderBy('id')->limit(1001)->get();
            abort_if($sales->count() + $refunds->count() > 1000, 422, 'Choose a shorter date range with up to 1,000 sales and refunds.');
            $ledger = Pos::table('accounting_journals', $business->id)->whereIn('source', ['pos_sale', 'pos_refund']);
            $before = $ledger->count();
            foreach ($sales as $sale) {
                self::sale($business, $sale);
            }
            foreach ($refunds as $refund) {
                self::refund($business, Pos::find('sales', $business->id, $refund->sale_id), $refund);
            }
            $result = ['sales' => $sales->count(), 'refunds' => $refunds->count(), 'posted' => $ledger->count() - $before];
            Pos::audit($request, 'accounting.pos_imported', $input['from'].' to '.$input['to'], $business->id, null, null, $result);
            return $result;
        });
        return Pos::data($result);
    }

    private static function cost(stdClass $item): int
    {
        return intdiv($item->cost * $item->qty + 500, 1000);
    }

    // Floor amount * part / whole without overflowing for large minor-unit amounts.
    private static function portion(int $amount, int $part, int $whole): int
    {
        $quotient = intdiv($amount, $whole);
        $remainder = $amount % $whole;
        $result = 0;
        $carry = 0;
        while ($part > 0) {
            if ($part % 2) {
                $carry += $remainder;
                $result += $quotient + intdiv($carry, $whole);
                $carry %= $whole;
            }
            $part = intdiv($part, 2);
            $remainder *= 2;
            $quotient = $quotient * 2 + intdiv($remainder, $whole);
            $remainder %= $whole;
        }
        return $result;
    }
}
