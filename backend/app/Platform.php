<?php

namespace App;

use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

class Platform
{
    private const BUSINESS_STATUS = ['pending', 'active', 'suspended', 'blocked', 'closed'];
    private const SUBSCRIPTION_STATUS = ['trial', 'active', 'past_due', 'expired', 'suspended', 'cancelled'];
    private const INVOICE_STATUS = ['open', 'paid', 'overdue', 'void'];
    private const PLAN_COLUMNS = [
        'maxStores' => 'max_stores', 'maxUsers' => 'max_users', 'maxDevices' => 'max_devices',
        'maxProducts' => 'max_products', 'offlineDays' => 'offline_days',
    ];

    public function businesses(): JsonResponse
    {
        $rows = DB::table('businesses')->join('plans', 'plans.id', '=', 'businesses.plan_id')->select('businesses.*', 'plans.name as plan_name')->latest('businesses.id')->get();
        return Pos::data($rows->map(fn (stdClass $row) => $this->businessData($row, $row->plan_name)));
    }

    public function createBusiness(Request $request): JsonResponse
    {
        if (is_string($request->input('email'))) {
            $request->merge(['email' => strtolower(trim($request->input('email')))]);
        }
        $input = $request->validate([
            'name' => 'required|string|max:160', 'ownerName' => 'required|string|max:120',
            'email' => ['required', 'email', 'max:254', Rule::unique('users')->where('scope', 'tenant')],
            'phone' => 'sometimes|nullable|string|max:40', 'status' => ['sometimes', Rule::in(self::BUSINESS_STATUS)],
            'planId' => 'required|integer|min:1', 'subscriptionStatus' => ['sometimes', Rule::in(self::SUBSCRIPTION_STATUS)],
            'currency' => 'required|regex:/^[A-Z]{3}$/', 'password' => 'required|string|between:10,72',
            'timezone' => 'sometimes|timezone',
        ]);
        if (($input['subscriptionStatus'] ?? 'trial') !== 'trial') {
            abort_unless(Access::can(Pos::user($request), 'subscriptions.write'), 403, 'Subscription management requires Super Admin access.');
        }
        $data = DB::transaction(function () use ($request, $input) {
            $plan = DB::table('plans')->where('active', true)->find($input['planId']);
            abort_if(! $plan, 422, 'Select an active plan.');
            [$business] = BusinessTrial::provision($input, $plan);
            $data = $this->businessData($business, $plan->name);
            Pos::audit($request, 'business.created', $business->name, $business->id, null, null, $data);
            return $data;
        }, 3);
        return Pos::data($data, 201);
    }

    public function updateBusiness(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'status' => ['sometimes', Rule::in(self::BUSINESS_STATUS)], 'planId' => 'sometimes|required|integer|min:1',
            'subscriptionStatus' => ['sometimes', Rule::in(self::SUBSCRIPTION_STATUS)],
            'renewsAt' => 'sometimes|nullable|date', 'reason' => 'required|string|max:250',
        ]);
        $subscriptionChange = array_intersect(['planId', 'subscriptionStatus', 'renewsAt'], array_keys($input)) !== [];
        if ($subscriptionChange) {
            abort_unless(Access::can(Pos::user($request), 'subscriptions.write'), 403, 'Subscription management requires Super Admin access.');
        }
        $result = DB::transaction(function () use ($request, $id, $input, $subscriptionChange) {
            $old = Pos::lockedBusiness($id);
            abort_if(! $old, 404, 'Business not found.');
            if ($old->trial_ends_at !== null && $old->trial_paid_invoice_id === null && $subscriptionChange) {
                Pos::issue('subscriptionStatus', 'Use paid activation with a paid invoice to change this trial subscription.');
            }
            $oldPlan = DB::table('plans')->find($old->plan_id);
            $plan = isset($input['planId']) ? DB::table('plans')->where('active', true)->find($input['planId']) : $oldPlan;
            abort_if(! $plan, 422, 'Select an active plan.');
            $fields = Pos::clean($input, ['planId' => 'plan_id', 'subscriptionStatus' => 'subscription_status', 'renewsAt' => 'renews_at']);
            unset($fields['reason']);
            if (isset($fields['renews_at'])) {
                $fields['renews_at'] = Pos::date($fields['renews_at']);
            }
            abort_if($fields === [], 422, 'Select a business change.');
            DB::table('businesses')->where('id', $id)->update($fields);
            $result = $this->businessData(DB::table('businesses')->find($id), $plan->name);
            Pos::audit($request, 'business.updated', $old->name, $id, $input['reason'], $this->businessData($old, $oldPlan->name), $result);
            return $result;
        }, 3);
        return Pos::data($result);
    }

    public function changeSubscriptionPlan(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'planId' => 'required|integer|min:1', 'reason' => 'sometimes|nullable|string|max:250',
        ]);

        $result = DB::transaction(function () use ($request, $id, $input) {
            $business = Pos::lockedBusiness($id);
            abort_if(! $business, 404, 'Business not found.');

            $plan = DB::table('plans')->where('active', true)->lockForUpdate()->find($input['planId']);
            if (! $plan) {
                Pos::issue('planId', 'Choose an active plan.');
            }
            if ($business->plan_id === $plan->id) {
                return $this->businessData($business, $plan->name);
            }

            $oldPlan = DB::table('plans')->find($business->plan_id);
            $before = $this->businessData($business, $oldPlan->name);
            DB::table('businesses')->where('id', $id)->update(['plan_id' => $plan->id]);
            $business->plan_id = $plan->id;
            $updated = $this->businessData($business, $plan->name);

            Pos::audit($request, 'business.plan_changed', $business->name, $id, $input['reason'] ?? null, $before, $updated);
            return $updated;
        }, 3);

        return Pos::data($result);
    }

    public function activatePaid(Request $request, int $id): JsonResponse
    {
        abort_unless(Access::can(Pos::user($request), 'invoices.write'), 403, 'Paid activation requires billing access.');
        $input = $request->validate([
            'invoiceId' => 'required|integer|min:1', 'planId' => 'required|integer|min:1',
            'paidThrough' => 'required|date', 'reason' => 'sometimes|nullable|string|max:250',
        ]);

        $result = DB::transaction(function () use ($request, $id, $input) {
            $business = Pos::lockedBusiness($id);
            abort_if(! $business, 404, 'Business not found.');
            abort_if($business->trial_ends_at === null, 409, 'This business has no managed trial to activate.');
            abort_if($business->trial_paid_invoice_id !== null, 409, 'Paid access has already been activated for this trial.');
            abort_if($business->status !== 'active', 409, 'Restore the business status to Active before starting paid access.');

            $date = $input['paidThrough'];
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date)) {
                $date = (new DateTimeImmutable($date, new DateTimeZone($business->timezone)))->modify('+1 day')->format(DATE_ATOM);
            }
            $paidThrough = Pos::date($date);
            $now = Pos::now();
            if ($paidThrough <= $now) {
                Pos::issue('paidThrough', 'Choose a paid-through date in the future.');
            }

            $plan = DB::table('plans')->where('active', true)->where('price', '>', 0)->lockForUpdate()->find($input['planId']);
            if (! $plan) {
                Pos::issue('planId', 'Choose an active paid plan.');
            }

            $invoice = Pos::table('invoices', $id)->lockForUpdate()->find($input['invoiceId']);
            if (! $invoice || $invoice->status !== 'paid' || $invoice->paid_at === null || $invoice->paid_at > $now) {
                Pos::issue('invoiceId', 'Choose an invoice with a confirmed payment for this business.');
            }
            abort_if($invoice->subscription_plan_id, 422, 'Subscription orders are applied when their bank transfer is verified.');
            if ($invoice->currency !== $plan->currency || $invoice->amount < $plan->price) {
                Pos::issue('invoiceId', 'The payment must cover the selected plan in the plan currency.');
            }

            $oldPlan = DB::table('plans')->find($business->plan_id);
            DB::table('businesses')->where('id', $id)->update([
                'plan_id' => $plan->id, 'subscription_status' => 'active', 'renews_at' => $paidThrough,
                'trial_paid_invoice_id' => $invoice->id,
            ]);
            $result = $this->businessData(DB::table('businesses')->find($id), $plan->name);
            Pos::audit($request, 'business.paid_activated', $business->name, $id,
                $input['reason'] ?? 'Confirmed payment for invoice '.$invoice->number,
                $this->businessData($business, $oldPlan->name), $result);

            return $result;
        }, 3);

        return Pos::data($result);
    }

    private function businessData(stdClass $business, string $planName): array
    {
        return [
            'id' => $business->id, 'name' => $business->name, 'ownerName' => $business->owner_name, 'email' => $business->email,
            'phone' => $business->phone, 'status' => $business->status, 'planId' => $business->plan_id, 'planName' => $planName,
            'subscriptionStatus' => Access::subscriptionStatus($business), 'createdAt' => $business->created_at,
            'billingPeriod' => $business->billing_period,
            'renewsAt' => $business->renews_at, 'currency' => $business->currency, 'timezone' => $business->timezone,
            'trialEndsAt' => $business->trial_ends_at, 'trialLocked' => Access::trialLocked($business),
            'trialPaidInvoiceId' => $business->trial_paid_invoice_id,
        ];
    }

    public function plans(): JsonResponse
    {
        return Pos::data(DB::table('plans')->orderBy('price')->get()->map(fn (stdClass $plan) => self::planData($plan)));
    }

    public function createPlan(Request $request): JsonResponse
    {
        return $this->savePlan($request);
    }

    public function updatePlan(Request $request, int $id): JsonResponse
    {
        return $this->savePlan($request, $id);
    }

    private function savePlan(Request $request, ?int $id = null): JsonResponse
    {
        $presence = $id ? 'sometimes' : 'required';
        $input = $request->validate([
            'name' => [$presence, 'required', 'string', 'max:100', Rule::unique('plans')->ignore($id)],
            'tier' => ['sometimes', Rule::in(PlanFeatures::TIERS)],
            'price' => "$presence|required|integer|between:0,1000000000000", 'currency' => "$presence|required|regex:/^[A-Z]{3}$/",
            'annualDiscountPercent' => 'sometimes|required|integer|between:0,99',
            'annualPrice' => 'sometimes|nullable|integer|between:0,1000000000000',
            'offlineDays' => "$presence|required|integer|between:0,30", 'maxStores' => "$presence|required|integer|between:1,10000",
            'maxUsers' => "$presence|required|integer|between:1,100000", 'maxDevices' => "$presence|required|integer|between:0,100000",
            'maxProducts' => "$presence|required|integer|between:0,10000000", 'active' => 'sometimes|boolean', 'reason' => 'sometimes|nullable|string|max:250',
        ]);
        $result = DB::transaction(function () use ($request, $input, $id) {
            $fields = Pos::clean($input, self::PLAN_COLUMNS + ['annualDiscountPercent' => 'annual_discount_percent', 'annualPrice' => 'annual_price']);
            unset($fields['reason']);
            $old = null;
            if ($id) {
                $old = DB::table('plans')->lockForUpdate()->find($id);
                abort_if(! $old, 404, 'Plan not found.');
                abort_if($fields === [], 422, 'Select a plan change.');
                DB::table('plans')->where('id', $id)->update($fields);
            } else {
                $id = DB::table('plans')->insertGetId($fields);
            }
            $data = self::planData(DB::table('plans')->find($id));
            Pos::audit($request, $old ? 'plan.updated' : 'plan.created', $data['name'], null, $input['reason'] ?? null, $old ? self::planData($old) : null, $data);
            return $data;
        }, 3);
        return Pos::data($result, $id === null ? 201 : 200);
    }

    public static function planData(stdClass $plan): array
    {
        $limits = [];
        foreach (self::PLAN_COLUMNS as $name => $column) {
            $limits[$name] = (int) $plan->{$column};
        }
        return [
            'id' => $plan->id, 'name' => $plan->name, 'price' => (int) $plan->price, 'currency' => $plan->currency,
            'annualDiscountPercent' => (int) $plan->annual_discount_percent, 'annualPrice' => SubscriptionCheckout::annualPrice($plan), 'fixedAnnualPrice' => ($plan->annual_price ?? null) !== null,
            'annualSaving' => max(0, (int) $plan->price * 12 - SubscriptionCheckout::annualPrice($plan)),
            'active' => (bool) $plan->active, 'limits' => $limits,
            'tier' => $plan->tier, 'features' => PlanFeatures::forTier($plan->tier),
        ] + $limits;
    }

    public function invoices(): JsonResponse
    {
        $rows = DB::table('invoices')->join('businesses', 'businesses.id', '=', 'invoices.business_id')
            ->select('invoices.*', 'businesses.name as business_name')->latest('invoices.id')->get();
        return Pos::data($rows->map(fn (stdClass $invoice) => self::invoiceData($invoice, $invoice->business_name)));
    }

    public function createInvoice(Request $request): JsonResponse
    {
        $input = $request->validate([
            'businessId' => 'required|integer|min:1', 'number' => 'sometimes|nullable|string|max:40|unique:invoices',
            'amount' => 'required|integer|between:0,1000000000000', 'currency' => 'required|regex:/^[A-Z]{3}$/',
            'dueAt' => 'required|date', 'reference' => 'sometimes|nullable|string|max:120',
        ]);
        $result = DB::transaction(function () use ($request, $input) {
            $business = DB::table('businesses')->find($input['businessId']);
            abort_if(! $business, 404, 'Business not found.');
            $number = $input['number'] ?? 'INV-'.strtoupper(bin2hex(random_bytes(6)));
            $id = DB::table('invoices')->insertGetId([
                'business_id' => $business->id, 'number' => $number, 'amount' => $input['amount'], 'currency' => $input['currency'],
                'status' => 'open', 'due_at' => Pos::date($input['dueAt']), 'reference' => $input['reference'] ?? null,
            ]);
            $result = self::invoiceData(DB::table('invoices')->find($id), $business->name);
            Pos::audit($request, 'invoice.created', $number, $business->id, null, null, $result);
            return $result;
        }, 3);
        return Pos::data($result, 201);
    }

    public function updateInvoice(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'status' => ['sometimes', Rule::in(self::INVOICE_STATUS)], 'paidAt' => 'sometimes|nullable|date',
            'paymentMethod' => ['sometimes', 'required', Rule::in([SubscriptionBankTransfer::METHOD])],
            'reference' => 'sometimes|nullable|string|max:120', 'reason' => 'sometimes|nullable|string|max:250',
        ]);
        $result = DB::transaction(function () use ($request, $input, $id) {
            $businessId = DB::table('invoices')->where('id', $id)->value('business_id');
            abort_unless($businessId, 404, 'Invoice not found.');
            $business = Pos::lockedBusiness($businessId);
            $old = DB::table('invoices')->lockForUpdate()->find($id);
            abort_if(! $old, 404, 'Invoice not found.');
            $fields = Pos::clean($input, ['paidAt' => 'paid_at']);
            unset($fields['reason'], $fields['paymentMethod']);
            if (($fields['status'] ?? $old->status) === 'paid') {
                $paidAt = $fields['paid_at'] ?? null;
                if ($paidAt !== null && preg_match('/^\d{4}-\d{2}-\d{2}$/D', $paidAt)) {
                    $paidAt = (new DateTimeImmutable($paidAt, new DateTimeZone($business->timezone)))->format(DATE_ATOM);
                }
                $fields['paid_at'] = $paidAt === null ? ($old->paid_at ?? Pos::now()) : Pos::date($paidAt);
                if ($fields['paid_at'] !== $old->paid_at && $fields['paid_at'] > Pos::now()) {
                    Pos::issue('paidAt', 'The payment date cannot be in the future.');
                }
                if ($old->status !== 'paid') {
                    abort_if($old->subscription_plan_id && $old->status === 'void', 409, 'A void subscription order cannot be paid.');
                    if (! isset($input['reference'])) {
                        Pos::issue('reference', 'Enter the verified bank transfer reference.');
                    }
                    $fields['payment_method'] = SubscriptionBankTransfer::METHOD;
                }
            } else {
                $fields['paid_at'] = null;
                $fields['payment_method'] = null;
            }
            if ($old->status === 'paid' && ($fields['status'] ?? 'paid') !== 'paid' && empty($input['reason'])) {
                Pos::issue('reason', 'Enter the reason for reversing a recorded payment.');
            }
            if ((($fields['status'] ?? $old->status) !== $old->status || $fields['paid_at'] !== $old->paid_at) &&
                ($business->trial_paid_invoice_id === $old->id || $old->subscription_paid_through)) {
                Pos::issue('status', 'This payment is linked to a paid activation and its status and paid date are locked.');
            }
            DB::table('invoices')->where('id', $id)->update($fields);
            if ($old->subscription_plan_id && $old->status !== 'paid' && ($fields['status'] ?? null) === 'paid') {
                SubscriptionCheckout::applyPayment($request, $business, $old);
            }
            $result = self::invoiceData(DB::table('invoices')->find($id), $business->name);
            Pos::audit($request, 'invoice.updated', $old->number, $old->business_id, $input['reason'] ?? null, self::invoiceData($old, $business->name), $result);
            return $result;
        }, 3);
        return Pos::data($result);
    }

    public static function invoiceData(stdClass $invoice, string $businessName): array
    {
        $status = $invoice->status === 'open' && $invoice->due_at < Pos::now() ? 'overdue' : $invoice->status;
        return [
            'id' => $invoice->id, 'businessId' => $invoice->business_id, 'businessName' => $businessName,
            'number' => $invoice->number, 'amount' => (int) $invoice->amount, 'currency' => $invoice->currency,
            'status' => $status, 'dueAt' => $invoice->due_at, 'paidAt' => $invoice->paid_at, 'reference' => $invoice->reference,
            'paymentMethod' => $invoice->payment_method, 'transferReport' => SubscriptionBankTransfer::reportData($invoice),
            'planId' => $invoice->subscription_plan_id, 'planName' => $invoice->subscription_plan_name, 'billingPeriod' => $invoice->billing_period,
            'baseAmount' => $invoice->base_amount === null ? null : (int) $invoice->base_amount,
            'discountAmount' => $invoice->discount_amount === null ? null : (int) $invoice->discount_amount,
            'subscriptionPaidThrough' => $invoice->subscription_paid_through,
        ];
    }
}
