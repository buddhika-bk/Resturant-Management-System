<?php

namespace App;

use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

class SubscriptionCheckout
{
    private const MONTHS = ['monthly' => 1, 'annual' => 12];

    public static function annualPrice(stdClass $plan): int
    {
        if (($plan->annual_price ?? null) !== null) {
            return (int) $plan->annual_price;
        }
        $monthly = (int) $plan->price;
        $discounted = $monthly * self::MONTHS['annual'] * (100 - (int) $plan->annual_discount_percent);
        return max($monthly > 0 ? 1 : 0, intdiv($discounted + 50, 100));
    }

    public function create(Request $request): JsonResponse
    {
        abort_if(Pos::user($request)->store_id || Pos::device($request), 403, 'Subscription billing requires business-wide access.');
        $input = $request->validate([
            'planId' => 'required|integer|min:1', 'billingPeriod' => ['required', Rule::in(array_keys(self::MONTHS))],
        ]);
        $id = Pos::business($request)->id;
        $invoice = DB::transaction(function () use ($request, $input, $id) {
            $business = Pos::lockedBusiness($id);
            abort_unless($business && $business->status === 'active', 403, 'This business cannot start a subscription order.');
            $period = $input['billingPeriod'];
            $plan = DB::table('plans')->where('active', true)->where('price', '>', 0)->lockForUpdate()->find($input['planId']);
            abort_unless($plan, 422, 'Choose an active paid plan.');

            $existing = Pos::table('invoices', $id)->where('subscription_plan_id', $plan->id)
                ->where('billing_period', $period)->whereIn('status', ['open', 'overdue'])->latest('id')->first();
            if ($existing) {
                return Platform::invoiceData($existing, $business->name);
            }

            $base = (int) $plan->price * self::MONTHS[$period];
            $amount = $period === 'annual' ? self::annualPrice($plan) : $base;
            $number = 'INV-'.strtoupper(bin2hex(random_bytes(6)));
            $invoiceId = DB::table('invoices')->insertGetId([
                'business_id' => $id, 'number' => $number, 'amount' => $amount, 'currency' => $plan->currency,
                'status' => 'open', 'due_at' => Pos::date(CarbonImmutable::now($business->timezone)->addDays(7)->toIso8601String()),
                'subscription_plan_id' => $plan->id, 'subscription_plan_name' => $plan->name, 'billing_period' => $period,
                'base_amount' => $base, 'discount_amount' => $base - $amount,
            ]);
            $data = Platform::invoiceData(DB::table('invoices')->find($invoiceId), $business->name);
            Pos::audit($request, 'invoice.subscription_created', $number, $id, null, null, $data);
            return $data;
        }, 3);

        return Pos::data($invoice, 201);
    }

    /** Apply the saved order after bank transfer verification inside the business transaction. */
    public static function applyPayment(Request $request, stdClass $business, stdClass $invoice): void
    {
        abort_unless(Access::can(Pos::user($request), 'subscriptions.activate'), 403, 'Subscription activation requires billing access.');
        abort_unless($business->status === 'active', 409, 'Restore the business to Active before applying payment.');

        $now = Pos::now();
        $wasTrial = $business->subscription_status === 'trial' || ($business->trial_ends_at && ! $business->trial_paid_invoice_id);
        $samePlan = (int) $business->plan_id === (int) $invoice->subscription_plan_id;
        $startsAt = $samePlan && ! $wasTrial && $business->renews_at && $business->renews_at > $now ? $business->renews_at : $now;
        $end = CarbonImmutable::parse($startsAt)->setTimezone($business->timezone)->addMonthsNoOverflow(self::MONTHS[$invoice->billing_period]);
        $paidThrough = Pos::date($end->toIso8601String());

        $fields = [
            'plan_id' => $invoice->subscription_plan_id, 'billing_period' => $invoice->billing_period,
            'subscription_status' => 'active', 'renews_at' => $paidThrough,
        ];
        if ($business->trial_ends_at && ! $business->trial_paid_invoice_id) {
            $fields['trial_paid_invoice_id'] = $invoice->id;
        }
        DB::table('businesses')->where('id', $business->id)->update($fields);
        Pos::table('invoices', $business->id)->where('id', $invoice->id)->update(['subscription_paid_through' => $paidThrough]);
        Pos::audit($request, 'business.subscription_order_applied', $business->name, $business->id, null,
            ['planId' => $business->plan_id, 'renewsAt' => $business->renews_at],
            ['invoice' => $invoice->number, 'planId' => $invoice->subscription_plan_id, 'billingPeriod' => $invoice->billing_period, 'renewsAt' => $paidThrough]);
    }
}
