<?php

namespace App;

use Illuminate\Support\Facades\DB;
use stdClass;

final class PlanFeatures
{
    public const TIERS = ['starter', 'growth', 'enterprise'];

    public static function tier(stdClass $business): string
    {
        $tier = DB::table('plans')->where('id', $business->plan_id)->value('tier');

        return in_array($tier, self::TIERS, true) ? $tier : 'starter';
    }

    public static function forTier(string $tier): array
    {
        $fullBooks = in_array($tier, ['growth', 'enterprise'], true);
        $enterprise = $tier === 'enterprise';

        // Starter: POS and billing, KOT and kitchen display, menu, stock and a cash finance summary.
        // Growth: adds recipes with ingredient deduction, supplier management, full accounting, invoices and quotations.
        // Enterprise: adds HR and payroll, customer loyalty and advanced finance reports.
        return [
            'finance' => true, 'customerCredit' => true, 'accounting' => $fullBooks, 'documents' => $fullBooks,
            'advancedAccounting' => $enterprise, 'loyalty' => $enterprise,
            'kitchen' => true, 'suppliers' => $fullBooks, 'recipes' => $fullBooks, 'hr' => $enterprise,
        ];
    }

    public static function forBusiness(stdClass $business): array
    {
        return self::forTier(Access::subscriptionStatus($business) === 'trial' ? 'enterprise' : self::tier($business));
    }

    public static function allows(stdClass $business, string $feature): bool
    {
        return self::forBusiness($business)[$feature] ?? false;
    }

    public static function require(stdClass $business, string $feature): void
    {
        abort_unless(self::allows($business, $feature), 403, 'Your subscription plan does not include this feature.');
    }
}
