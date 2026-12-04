<?php

namespace App;

use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use stdClass;

class BusinessTrial
{
    private const TRIAL_DAYS = 14;
    private const TRIAL_PLAN = '14-Day Free Trial';

    public function register(Request $request): JsonResponse
    {
        $email = $request->input('email');
        if (is_string($email)) {
            $request->merge(['email' => strtolower(trim($email))]);
        }
        $currency = $request->input('currency');
        if (is_string($currency)) {
            $request->merge(['currency' => strtoupper(trim($currency))]);
        }
        $input = $request->validate([
            'name' => 'required|string|max:160', 'ownerName' => 'required|string|max:120',
            'email' => ['required', 'email', 'max:254', Rule::unique('users')->where('scope', 'tenant')],
            'password' => 'required|string|min:10|max:72|confirmed', 'phone' => 'sometimes|nullable|string|max:40',
            'currency' => 'sometimes|nullable|regex:/^[A-Z]{3}$/', 'timezone' => 'sometimes|nullable|timezone:all',
        ]);

        try {
            $business = DB::transaction(function () use ($request, $input) {
                $plan = self::freePlan();
                [$business, $owner] = self::provision($input, $plan);
                $request->attributes->set('posUser', $owner);
                Pos::audit($request, 'business.registered', $business->name, $business->id, null, null, [
                    'trialEndsAt' => $business->trial_ends_at,
                ]);
                return $business;
            }, 3);
        } catch (UniqueConstraintViolationException $exception) {
            if (DB::table('users')->where('scope', 'tenant')->where('email', $input['email'])->exists()) {
                Pos::issue('email', 'This email is already registered.');
            }
            throw $exception;
        }

        return Pos::data([
            'email' => $business->email, 'businessId' => $business->id, 'trialEndsAt' => $business->trial_ends_at,
        ], 201);
    }

    private static function freePlan(): stdClass
    {
        DB::table('plans')->insertOrIgnore([
            'name' => self::TRIAL_PLAN, 'price' => 0, 'currency' => 'LKR', 'offline_days' => self::TRIAL_DAYS,
            'max_stores' => 10000, 'max_users' => 100000, 'max_devices' => 100000, 'max_products' => 10000000, 'active' => true,
        ]);
        return DB::table('plans')->where('name', self::TRIAL_PLAN)->first();
    }

    /**
     * Create the business, default store, and owner inside the caller's transaction.
     *
     * @return array{stdClass, stdClass}
     */
    public static function provision(array $input, stdClass $plan): array
    {
        $password = $input['password'];
        if (strlen($password) > 72 || str_contains($password, "\0")) {
            Pos::issue('password', 'The password must be at most 72 bytes and contain no null characters.');
        }
        $subscriptionStatus = $input['subscriptionStatus'] ?? 'trial';
        $createdAt = Pos::now();
        $isTrial = $subscriptionStatus === 'trial';
        $renewsAt = gmdate('Y-m-d\TH:i:s\Z', strtotime($createdAt) + 86400 * ($isTrial ? self::TRIAL_DAYS : 30));
        $businessId = DB::table('businesses')->insertGetId([
            'name' => $input['name'], 'owner_name' => $input['ownerName'], 'email' => $input['email'],
            'phone' => $input['phone'] ?? '', 'status' => $input['status'] ?? 'active', 'plan_id' => $plan->id,
            'subscription_status' => $subscriptionStatus, 'renews_at' => $renewsAt,
            'trial_ends_at' => $isTrial ? $renewsAt : null,
            'currency' => $input['currency'] ?? 'LKR', 'timezone' => $input['timezone'] ?? 'Asia/Colombo', 'tax_bps' => 0,
            'payment_methods' => json_encode(['cash', 'card', 'bank'], JSON_THROW_ON_ERROR), 'created_at' => $createdAt,
        ]);
        DB::table('stores')->insert(['business_id' => $businessId, 'name' => 'Main Store']);
        $ownerId = DB::table('users')->insertGetId([
            'business_id' => $businessId, 'scope' => 'tenant', 'name' => $input['ownerName'], 'email' => $input['email'],
            'password' => password_hash($password, PASSWORD_DEFAULT), 'role' => 'owner',
        ]);
        return [DB::table('businesses')->find($businessId), Pos::find('users', $businessId, $ownerId)];
    }
}
