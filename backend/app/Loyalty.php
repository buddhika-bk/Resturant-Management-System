<?php

namespace App;

use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use stdClass;

class Loyalty
{
    public function settings(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $this->assertAvailable($business);

        return Pos::data(self::program($business));
    }

    public function saveSettings(Request $request): JsonResponse
    {
        $user = Pos::user($request);
        abort_if($user->store_id || Pos::device($request), 403, 'Changing loyalty settings requires business-wide access.');
        $input = $request->validate([
            'enabled' => 'required|boolean', 'earnStep' => 'required|integer|between:1,100000000000',
            'redeemValue' => 'required|integer|between:1,1000000000|lte:earnStep',
        ]);

        return Pos::data(Pos::financialCommand($request, function (stdClass $business) use ($request, $input) {
            $this->assertAvailable($business);
            $previous = self::program($business);
            DB::table('loyalty_programs')->updateOrInsert(['business_id' => $business->id], [
                'enabled' => $input['enabled'], 'earn_step' => $input['earnStep'], 'redeem_value' => $input['redeemValue'],
            ]);
            $program = self::program($business);
            Pos::audit($request, 'loyalty.settings_updated', $business->name, $business->id, null, $previous, $program);

            return $program;
        }));
    }

    public function customer(Request $request, int $id): JsonResponse
    {
        $business = Pos::business($request);
        $this->assertAvailable($business);
        Pos::find('customers', $business->id, $id);
        $result = ['balance' => self::balance($business, $id), 'program' => self::program($business)];
        if ($request->boolean('history')) {
            $result['history'] = self::entries($business)->where('loyalty_entries.customer_id', $id)
                ->join('sales', 'sales.id', '=', 'loyalty_entries.sale_id')->latest('loyalty_entries.id')->limit(100)
                ->get(['loyalty_entries.*', 'sales.number'])->map(fn (stdClass $row) => [
                    'id' => $row->id, 'saleNumber' => $row->number, 'type' => $row->refund_id ? 'refund' : 'sale',
                    'earned' => (int) $row->earned, 'redeemed' => (int) $row->redeemed,
                    'points' => (int) $row->earned - (int) $row->redeemed, 'createdAt' => $row->created_at,
                ]);
        }

        return Pos::data($result);
    }

    public static function program(stdClass $business): array
    {
        $program = Pos::table('loyalty_programs', $business->id)->first();

        return ['enabled' => (bool) ($program->enabled ?? true), 'earnStep' => (int) ($program->earn_step ?? 10000),
            'redeemValue' => (int) ($program->redeem_value ?? 100)];
    }

    public static function redemption(stdClass $business, ?int $customerId, int $points, ?array $program): int
    {
        if ($points === 0) {
            return 0;
        }

        abort_unless($customerId, 422, 'Attach a customer to redeem loyalty points.');
        abort_unless($program && $program['enabled'], 403, 'Loyalty redemption is unavailable for this business.');
        abort_if($points > self::balance($business, $customerId), 422, 'The customer has fewer available loyalty points than requested.');

        return $points * $program['redeemValue'];
    }

    public static function recordSale(stdClass $business, stdClass $sale, array $program): void
    {
        if (! $sale->loyalty_earned && ! $sale->loyalty_redeemed) {
            return;
        }

        self::entries($business)->insert([
            'business_id' => $business->id, 'customer_id' => $sale->customer_id, 'sale_id' => $sale->id,
            'created_at' => $sale->created_at, 'earned' => $sale->loyalty_earned, 'redeemed' => $sale->loyalty_redeemed,
            'earn_step' => $program['earnStep'], 'redeem_value' => $program['redeemValue'],
        ]);
    }

    public static function recordRefund(stdClass $business, stdClass $sale, int $refundId, Collection $saleLines, Collection $previousItems, array $lines): void
    {
        if (! $sale->loyalty_earned && ! $sale->loyalty_redeemed) {
            return;
        }

        $events = self::entries($business)->where('sale_id', $sale->id);
        $saleEvent = (clone $events)->whereNull('refund_id')->first();
        $refundedLines = collect($lines)->keyBy('sale_item_id');
        $refundedNet = 0;
        $refundedDiscount = 0;
        foreach ($saleLines as $item) {
            $quantity = (int) $previousItems->get($item->id, collect())->sum('qty') + ($refundedLines->get($item->id)['qty'] ?? 0);
            $refundedNet += Pos::proportionalAmount($item->total - $item->tax, $quantity, $item->qty);
            $refundedDiscount += Pos::proportionalAmount($item->loyalty_discount, $quantity, $item->qty);
        }

        // Compute from cumulative returns so partial refunds cannot create extra points through rounding.
        $remainingNet = $sale->subtotal - $sale->discount - $refundedNet;
        $earnedBalance = intdiv($remainingNet, $saleEvent->earn_step);
        $restored = intdiv($refundedDiscount, $saleEvent->redeem_value);
        $previous = $events->selectRaw('SUM(earned) AS earned, SUM(redeemed) AS redeemed')->first();
        $earnedChange = $earnedBalance - (int) $previous->earned;
        $redeemedChange = $sale->loyalty_redeemed - $restored - (int) $previous->redeemed;
        if (! $earnedChange && ! $redeemedChange) {
            return;
        }

        self::entries($business)->insert([
            'business_id' => $business->id, 'customer_id' => $sale->customer_id, 'sale_id' => $sale->id, 'refund_id' => $refundId,
            'created_at' => Pos::now(), 'earned' => $earnedChange, 'redeemed' => $redeemedChange,
            'earn_step' => $saleEvent->earn_step, 'redeem_value' => $saleEvent->redeem_value,
        ]);
    }

    private function assertAvailable(stdClass $business): void
    {
        abort_unless(PlanFeatures::allows($business, 'loyalty'), 403, 'Customer loyalty is available on the Enterprise plan.');
    }

    private static function entries(stdClass $business): Builder
    {
        return Pos::table('loyalty_entries', $business->id);
    }

    private static function balance(stdClass $business, int $customerId): int
    {
        return (int) self::entries($business)->where('customer_id', $customerId)->selectRaw('SUM(earned - redeemed) as balance')->value('balance');
    }
}
