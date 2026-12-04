<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Support\Str;
use stdClass;

class TenantAdmin
{
    private const LIMITS = ['stores' => 'max_stores', 'users' => 'max_users', 'devices' => 'max_devices', 'products' => 'max_products'];
    private const PERMISSIONS = ['stores' => 'stores.write', 'users' => 'users.write', 'devices' => 'devices.write', 'customers' => 'customers.write'];

    public function index(Request $request, string $resource): JsonResponse
    {
        $permission = match ($resource) {
            'stores' => '',
            'devices' => 'devices.read',
            'customers' => 'customers.read',
            default => self::PERMISSIONS[$resource],
        };
        abort_if($permission !== '' && ! Access::can(Pos::user($request), $permission), 403, 'You do not have permission to view this list.');
        $query = $resource === 'stores'
            ? Pos::stores($request)
            : Pos::table($resource, Pos::business($request)->id);

        if ($resource === 'devices') {
            Pos::storeFilter($request, $query);
        }
        return Pos::data($query->orderBy('name')->get()->map(fn (stdClass $row) => $this->format($resource, $row)));
    }

    public function create(Request $request, string $resource): JsonResponse
    {
        return $this->save($request, $resource);
    }

    public function update(Request $request, string $resource, int $id): JsonResponse
    {
        return $this->save($request, $resource, $id);
    }

    private function save(Request $request, string $resource, ?int $id = null): JsonResponse
    {
        abort_unless(Access::can(Pos::user($request), self::PERMISSIONS[$resource]), 403, 'You do not have permission for this action.');
        $data = Pos::transaction($request, function (stdClass $business) use ($request, $resource, $id) {
            $existing = $id === null ? null : Pos::find($resource, $business->id, $id);
            $presence = $existing ? 'sometimes' : 'required';
            $unique = fn (string $field) => Rule::unique($resource, $field)->where('business_id', $business->id)->ignore($id);
            if ($resource === 'users' && $request->filled('email')) {
                $request->merge(['email' => strtolower((string) $request->input('email'))]);
            }
            $rules = ['name' => [$presence, 'required', 'string', 'max:120']] + match ($resource) {
                'customers' => ['email' => 'sometimes|nullable|email|max:254', 'phone' => 'sometimes|nullable|string|max:40', 'notes' => 'sometimes|nullable|string|max:500'],
                'stores' => ['address' => 'sometimes|nullable|string|max:250', 'active' => 'sometimes|boolean'],
                'users' => [
                    'email' => [$presence, 'required', 'email', 'max:254', Rule::unique('users')->where('scope', 'tenant')->ignore($id)],
                    'role' => [$presence, Rule::in(Access::ROLES)], 'password' => [$presence, 'required', 'string', 'min:10', 'max:72'],
                    'active' => 'sometimes|boolean', 'storeId' => 'sometimes|nullable|integer|min:1',
                ],
                'devices' => [
                    'storeId' => "$presence|required|integer|min:1", 'uuid' => ['sometimes', 'required', 'string', 'max:100', $unique('uuid')],
                    'status' => ['sometimes', Rule::in(['active', 'revoked'])],
                    'reason' => 'sometimes|nullable|string|max:250',
                ],
            };
            if ($resource === 'stores') {
                $rules['name'][] = $unique('name');
            }
            $input = $request->validate($rules);
            if ($resource === 'users' && ($input['role'] ?? $existing?->role) === 'accountant') {
                $storeId = array_key_exists('storeId', $input) ? $input['storeId'] : $existing?->store_id;
                abort_if($storeId, 422, 'An accountant must have access to all business locations.');
            }
            if ($resource === 'users' && ($existing?->role === 'owner' || ($input['role'] ?? '') === 'owner')) {
                abort_unless(Pos::user($request)->role === 'owner', 403, 'Only an owner can manage owner accounts.');
                abort_if($existing?->id === Pos::user($request)->id && (
                    (isset($input['role']) && $input['role'] !== 'owner')
                    || (array_key_exists('active', $input) && ! $input['active'])
                ), 422, 'An owner cannot remove their own owner access.');
            }
            if (! empty($input['storeId'])) {
                Pos::store($request, (int) $input['storeId'], true);
            }
            foreach (['email', 'phone', 'notes', 'address'] as $text) {
                if (array_key_exists($text, $input) && $input[$text] === null) {
                    $input[$text] = '';
                }
            }
            $fields = Pos::clean($input, ['storeId' => 'store_id']);
            unset($fields['reason']);
            if ($resource === 'users' && isset($fields['password'])) {
                $fields['password'] = password_hash($fields['password'], PASSWORD_DEFAULT);
            }

            if ($resource === 'devices') {
                if ($existing && (isset($input['uuid']) && $input['uuid'] !== $existing->uuid
                    || isset($input['storeId']) && (int) $input['storeId'] !== (int) $existing->store_id)) {
                    Pos::issue('device', 'Register a new device to change the identifier or store.');
                }
                if ($existing?->status === 'revoked' && ($input['status'] ?? null) === 'active') {
                    Pos::issue('status', 'Register a replacement device.');
                }
                if (($input['status'] ?? '') === 'revoked' && $existing?->status !== 'revoked') {
                    if ($existing && empty($input['reason'])) {
                        Pos::issue('reason', 'Enter a reason for revoking this device.');
                    }
                    $fields['revoked_at'] = Pos::now();
                }
            }
            if ($resource === 'stores' && array_key_exists('active', $fields) && ! $fields['active'] && $existing) {
                $hasSessions = Pos::table('cash_sessions', $business->id)->where('store_id', $existing->id)->whereNull('closed_at')->exists();
                abort_if($hasSessions, 422, 'Close cash sessions before deactivating this store.');
            }

            if ($resource === 'users' && ! $existing) {
                $fields['scope'] = 'tenant';
            } elseif ($resource === 'devices' && ! $existing) {
                $fields += ['uuid' => (string) Str::uuid(), 'status' => 'active', 'created_at' => Pos::now()];
            }
            $activating = in_array($resource, ['stores', 'users'], true)
                ? (! $existing && ($fields['active'] ?? true) || $existing && ! $existing->active && ! empty($fields['active']))
                : $resource === 'devices' && ! $existing && $fields['status'] === 'active';
            if ($activating) {
                self::assertCapacity($business, $resource);
            }

            if ($existing) {
                if ($fields !== []) {
                    Pos::table($resource, $business->id)->where('id', $id)->update($fields);
                }
                if ($resource === 'users' && (isset($fields['password']) || array_key_exists('active', $fields) && ! $fields['active'])) {
                    DB::table('access_tokens')->where('user_id', $id)->delete();
                }
            } else {
                $id = DB::table($resource)->insertGetId(['business_id' => $business->id] + $fields);
            }
            $result = $this->format($resource, Pos::find($resource, $business->id, $id));
            Pos::audit($request, $resource.($existing ? '.updated' : '.created'), $result['name'], $business->id, $input['reason'] ?? null, $existing ? $this->format($resource, $existing) : null, $result);
            return $result;
        });
        return Pos::data($data, $id === null ? 201 : 200);
    }

    public static function assertCapacity(stdClass $business, string $table): void
    {
        if (Access::inTrial($business)) {
            return;
        }
        $plan = DB::table('plans')->find($business->plan_id);
        $limitColumn = self::LIMITS[$table];
        $usage = self::usage($business->id, $table);
        abort_if($usage >= $plan->{$limitColumn}, 422, "Your plan limit for $table has been reached.");
    }

    private static function usage(int $businessId, string $table): int
    {
        return Pos::table($table, $businessId)
            ->when($table === 'devices', fn ($query) => $query->where('status', 'active'), fn ($query) => $query->where('active', true))
            ->count();
    }

    private function format(string $resource, stdClass $row): array
    {
        if ($resource === 'devices') {
            return self::deviceData($row);
        }
        return ['id' => $row->id, 'name' => $row->name] + match ($resource) {
            'customers' => ['email' => $row->email, 'phone' => $row->phone, 'notes' => $row->notes],
            'stores' => ['address' => $row->address, 'active' => (bool) $row->active],
            'users' => ['email' => $row->email, 'role' => $row->role, 'active' => (bool) $row->active, 'storeId' => $row->store_id],
        };
    }

    public static function deviceData(stdClass $row): array
    {
        return [
            'id' => $row->id, 'name' => $row->name, 'storeId' => $row->store_id, 'uuid' => $row->uuid,
            'status' => $row->status, 'lastSyncAt' => $row->last_sync_at,
        ];
    }

    public function settings(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        return Pos::data(Pos::settings($business) + ['branding' => Branding::forBusiness($business)]);
    }

    public function updateSettings(Request $request): JsonResponse
    {
        $data = Pos::transaction($request, function (stdClass $business) use ($request) {
            $input = $request->validate([
                'name' => 'sometimes|required|string|max:160', 'email' => 'sometimes|required|email|max:254',
                'phone' => 'sometimes|nullable|string|max:40', 'currency' => 'sometimes|required|regex:/^[A-Z]{3}$/',
                'timezone' => 'sometimes|required|timezone', 'taxBps' => 'sometimes|required|integer|between:0,10000',
                'receiptFooter' => 'sometimes|nullable|string|max:500',
                'paymentMethods' => 'sometimes|required|array|min:1|max:3', 'paymentMethods.*' => 'distinct|in:cash,card,bank',
            ]);
            $fields = Pos::clean($input, ['taxBps' => 'tax_bps', 'receiptFooter' => 'receipt_footer', 'paymentMethods' => 'payment_methods']);
            if (array_key_exists('payment_methods', $fields)) {
                $fields['payment_methods'] = json_encode(array_values($fields['payment_methods']), JSON_THROW_ON_ERROR);
            }
            foreach (['receipt_footer', 'phone'] as $key) {
                if (array_key_exists($key, $fields) && $fields[$key] === null) {
                    $fields[$key] = '';
                }
            }
            if (isset($fields['currency']) && $fields['currency'] !== $business->currency && (Pos::table('sales', $business->id)->exists() ||
                Pos::table('accounting_journals', $business->id)->exists() || Pos::table('accounting_documents', $business->id)->exists())) {
                Pos::issue('currency', 'Currency cannot change after the first sale or accounting transaction.');
            }
            if ($fields !== []) {
                DB::table('businesses')->where('id', $business->id)->update($fields);
            }
            $result = Pos::settings(DB::table('businesses')->find($business->id));
            Pos::audit($request, 'settings.updated', $business->name, $business->id, null, Pos::settings($business), $result);
            return $result;
        });
        return Pos::data($data);
    }

    public function subscription(Request $request): JsonResponse
    {
        $business = Pos::business($request);
        $plan = DB::table('plans')->find($business->plan_id);
        $usage = [];
        foreach (array_keys(self::LIMITS) as $table) {
            $usage[$table] = self::usage($business->id, $table);
        }
        return Pos::data([
            'planId' => $plan->id, 'planName' => $plan->name, 'status' => Access::subscriptionStatus($business), 'renewsAt' => $business->renews_at,
            'billingPeriod' => $business->billing_period,
            'plans' => ! Pos::user($request)->store_id && ! Pos::device($request)
                ? DB::table('plans')->where('active', true)->where('price', '>', 0)->orderBy('price')->get()->map(Platform::planData(...))
                : [],
            'trialEndsAt' => $business->trial_ends_at ?? null, 'trialLocked' => Access::trialLocked($business),
            'limits' => Access::inTrial($business) ? ['offlineDays' => 14] : Platform::planData($plan)['limits'], 'usage' => $usage,
            'bankTransfer' => SubscriptionBankTransfer::details(),
            'invoices' => Pos::table('invoices', $business->id)->latest('id')->get()
                ->map(fn (stdClass $invoice) => Platform::invoiceData($invoice, $business->name)),
        ]);
    }
}
