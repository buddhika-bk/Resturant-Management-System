<?php

namespace App;

use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use stdClass;
use Symfony\Component\HttpFoundation\Response;

class Access
{
    public const ROLES = ['owner', 'admin', 'manager', 'cashier', 'inventory', 'viewer', 'accountant', 'kitchen'];

    private const CAPABILITIES = [
        'owner' => ['*'],
        'admin' => ['*'],
        'manager' => ['catalogue.read', 'catalogue.write', 'inventory.read', 'inventory.write', 'sales.read', 'sales.write', 'refunds.write', 'cash.write', 'customers.read', 'customers.write', 'reports.read', 'devices.read', 'audit.read', 'kitchen.read', 'kitchen.write', 'suppliers.read', 'suppliers.write'],
        'cashier' => ['catalogue.read', 'sales.read', 'sales.write', 'cash.write', 'customers.read', 'customers.write', 'kitchen.read'],
        'inventory' => ['catalogue.read', 'inventory.read', 'inventory.write', 'suppliers.read', 'suppliers.write'],
        'viewer' => ['catalogue.read', 'inventory.read', 'customers.read', 'sales.read', 'reports.read', 'audit.read', 'accounting.read', 'kitchen.read', 'hr.read', 'suppliers.read'],
        'accountant' => ['catalogue.read', 'customers.read', 'customers.write', 'sales.read', 'reports.read', 'accounting.read', 'accounting.write', 'hr.read', 'hr.write', 'suppliers.read', 'suppliers.pay'],
        'kitchen' => ['kitchen.read', 'kitchen.write'],
        'support' => ['platform.read', 'invoices.read'],
        'platform_manager' => ['platform.read', 'businesses.write'],
        'finance' => ['platform.read', 'invoices.read', 'invoices.write', 'subscriptions.activate'],
        'super_admin' => ['*'],
    ];

    public function handle(Request $request, Closure $next, string $scope, string $permission = '', string $mode = '', string $feature = ''): Response
    {
        $secret = $request->bearerToken();
        abort_if(! $secret || strlen($secret) > 256, 401, 'Sign in to continue.');
        $token = DB::table('access_tokens')->where('digest', hash('sha256', $secret))->where('expires_at', '>', Pos::now())->first();
        abort_if(! $token, 401, 'Your sign-in has expired.');
        $user = DB::table('users')->where('scope', $scope)->where('active', true)->find($token->user_id);
        abort_if(! $user, 401, 'Your sign-in has expired.');
        $request->attributes->set('posUser', $user);
        $request->attributes->set('accessTokenId', $token->id);
        if ($permission !== '') {
            abort_unless(self::can($user, $permission), 403, 'You do not have permission for this action.');
        }
        if (str_starts_with($permission, 'accounting.') || str_starts_with($permission, 'hr.') || $permission === 'suppliers.pay') {
            abort_if($user->store_id || $token->device_id, 403, match (true) {
                str_starts_with($permission, 'hr.') => 'HR and payroll require business-wide access.',
                $permission === 'suppliers.pay' => 'Supplier payments require business-wide access.',
                default => 'Accounting requires business-wide access.',
            });
        }

        if ($scope === 'tenant') {
            $business = DB::table('businesses')->find($user->business_id);
            DemoWorkspace::assertAccessible($business);
            $request->attributes->set('business', $business);
            if (self::trialLocked($business) && $mode !== 'recovery') {
                return response()->json([
                    'code' => 'trial_expired',
                    'message' => 'Your 14-day trial has ended. A platform administrator can restore access after payment.',
                ], 403);
            }
            if ($token->device_id) {
                $device = Pos::find('devices', $business->id, $token->device_id);
                $request->attributes->set('device', $device);
                abort_if($user->store_id && $user->store_id !== $device->store_id, 403, 'Device is outside your assigned store.');
                abort_if($device->status !== 'active' && $mode !== 'recovery', 403, 'This device is revoked.');
            }
            abort_if($business->status !== 'active' && $mode !== 'recovery', 403, 'Business access is restricted.');
            if ($feature !== '') {
                PlanFeatures::require($business, $feature);
                $request->attributes->set('planFeature', $feature);
            }
        }

        return $next($request);
    }

    public function platformLogin(Request $request): JsonResponse
    {
        return $this->login($request, 'platform');
    }

    public function tenantLogin(Request $request): JsonResponse
    {
        return $this->login($request, 'tenant');
    }

    private function login(Request $request, string $scope): JsonResponse
    {
        $input = $request->validate([
            'email' => 'required|email|max:254', 'password' => 'required|string|max:200',
            'deviceUuid' => 'sometimes|nullable|string|max:100',
        ]);
        $user = DB::table('users')->where('scope', $scope)->where('email', strtolower($input['email']))->first();
        $passwordHash = $user?->password ?? '$2y$12$f/cEONHO.NEcqWxKZCNhnOvCYyYjWJbZxkSYi7Qr9LfNeaDlrWn0u';
        $passwordValid = password_verify($input['password'], $passwordHash);
        abort_if(! $user || ! $user->active || ! $passwordValid, 401, 'Email or password is incorrect.');
        $request->attributes->set('posUser', $user);

        $device = null;
        if ($scope === 'tenant') {
            $business = DB::table('businesses')->find($user->business_id);
            DemoWorkspace::assertAccessible($business);
            $request->attributes->set('business', $business);
            if (! empty($input['deviceUuid'])) {
                abort_unless(self::can($user, 'sales.write'), 403, 'This account cannot operate a register.');
                $device = Pos::table('devices', $business->id)->where('uuid', $input['deviceUuid'])->first();
                abort_if(! $device || ($user->store_id && $user->store_id !== $device->store_id), 403, 'Device is outside your assigned store or has not been registered.');
                $request->attributes->set('device', $device);
            }
            abort_if(! $device && $business->status !== 'active', 403, 'Business access is restricted.');
        }

        return $this->issueSession($request, $user, $device);
    }

    public function demoLogin(Request $request, stdClass $user, stdClass $business): JsonResponse
    {
        abort_unless(DemoWorkspace::enabled() && $user->scope === 'tenant' && $user->active && $user->business_id === $business->id && $business->status === 'active', 403, 'This demo workspace is unavailable.');
        $request->attributes->set('posUser', $user);
        $request->attributes->set('business', $business);
        return $this->issueSession($request, $user, null);
    }

    private function issueSession(Request $request, stdClass $user, ?stdClass $device): JsonResponse
    {
        $secret = bin2hex(random_bytes(32));
        DB::table('access_tokens')->insert([
            'user_id' => $user->id, 'device_id' => $device?->id, 'digest' => hash('sha256', $secret),
            'expires_at' => gmdate('Y-m-d\TH:i:s\Z', time() + 3600 * config('pos.token_hours')),
        ]);
        return Pos::data(['token' => $secret] + $this->session($request));
    }

    public function me(Request $request): JsonResponse
    {
        return Pos::data($this->session($request));
    }

    public function logout(Request $request): JsonResponse
    {
        DB::table('access_tokens')->delete($request->attributes->get('accessTokenId'));
        return Pos::data(['signedOut' => true]);
    }

    private function session(Request $request): array
    {
        $user = Pos::user($request);
        $session = ['user' => self::userData($user)];
        if ($user->scope === 'tenant') {
            $business = Pos::business($request);
            $device = Pos::device($request);
            $session['user']['storeId'] = $user->store_id;
            $session['business'] = Pos::settings($business) + [
                'status' => $business->status, 'subscriptionStatus' => self::subscriptionStatus($business),
                'trialEndsAt' => $business->trial_ends_at ?? null, 'trialLocked' => self::trialLocked($business),
                'renewsAt' => $business->renews_at,
                'features' => PlanFeatures::forBusiness($business),
                'branding' => Branding::forBusiness($business),
            ];
            $session['stores'] = Pos::stores($request)->where('active', true)->orderBy('id')->get(['id', 'name']);
            $demoTemplate = DemoWorkspace::sessionTemplate($business, $user);
            if ($demoTemplate !== null) {
                $session['demoTemplate'] = $demoTemplate;
            }
            if ($device) {
                $session['device'] = TenantAdmin::deviceData($device);
            }
        }
        return $session;
    }

    public static function userData(stdClass $user): array
    {
        return [
            'id' => $user->id, 'name' => $user->name, 'email' => $user->email, 'role' => $user->role,
            'permissions' => self::CAPABILITIES[$user->role] ?? [],
        ];
    }

    public static function can(stdClass $user, string $permission): bool
    {
        $rights = self::CAPABILITIES[$user->role] ?? [];
        return in_array('*', $rights, true) || in_array($permission, $rights, true);
    }

    public static function subscriptionStatus(stdClass $business): string
    {
        if (self::trialLocked($business)) {
            return 'expired';
        }
        if (self::inTrial($business)) {
            return 'trial';
        }
        $status = $business->subscription_status;
        if (! $business->renews_at || ! in_array($status, ['active', 'trial', 'past_due'], true)) {
            return $status;
        }
        $remaining = strtotime($business->renews_at) - time();
        if ($remaining > 0) {
            return $status;
        }
        return $status !== 'trial' && $remaining >= -(86400 * config('pos.grace_days')) ? 'past_due' : 'expired';
    }

    public static function assertWritable(stdClass $business): void
    {
        abort_if($business->status !== 'active', 403, 'Business access is restricted.');
        abort_if(self::trialLocked($business), 403, 'Your 14-day trial has ended.');
        abort_unless(in_array(self::subscriptionStatus($business), ['active', 'trial', 'past_due'], true), 403, 'Your subscription has read-only access.');
    }

    public static function trialLocked(stdClass $business): bool
    {
        return ! empty($business->trial_ends_at) && empty($business->trial_paid_invoice_id)
            && $business->trial_ends_at <= Pos::now();
    }

    public static function inTrial(stdClass $business): bool
    {
        return ! empty($business->trial_ends_at) && empty($business->trial_paid_invoice_id)
            && $business->trial_ends_at > Pos::now();
    }
}
