<?php

namespace App;

use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use stdClass;

class Pos
{
    public static function data(mixed $data, int $status = 200): JsonResponse
    {
        return response()->json(['data' => $data], $status);
    }

    public static function now(): string
    {
        return gmdate('Y-m-d\TH:i:s\Z');
    }

    public static function date(string $date): string
    {
        return (new DateTimeImmutable($date))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z');
    }

    public static function table(string $table, int $businessId): Builder
    {
        return DB::table($table)->where("$table.business_id", $businessId);
    }

    public static function find(string $table, int $businessId, int $id): stdClass
    {
        $row = self::table($table, $businessId)->where("$table.id", $id)->first();
        abort_if(! $row, 404, 'Record not found.');
        return $row;
    }

    public static function business(Request $request): stdClass
    {
        return $request->attributes->get('business');
    }

    public static function user(Request $request): stdClass
    {
        return $request->attributes->get('posUser');
    }

    public static function device(Request $request): ?stdClass
    {
        return $request->attributes->get('device');
    }

    public static function lockedBusiness(int $id): ?stdClass
    {
        // An explicit write also obtains the SQLite writer lock before any stock or cash reads.
        DB::table('businesses')->where('id', $id)->update(['status' => DB::raw('status')]);
        return DB::table('businesses')->where('id', $id)->lockForUpdate()->first();
    }

    public static function transaction(Request $request, callable $work): mixed
    {
        return DB::transaction(function () use ($request, $work) {
            $business = self::lockedBusiness(self::business($request)->id);
            Access::assertWritable($business);
            if ($feature = $request->attributes->get('planFeature')) {
                PlanFeatures::require($business, $feature);
            }
            return $work($business);
        }, 3);
    }

    public static function financialCommand(Request $request, callable $work): mixed
    {
        $key = $request->header('Idempotency-Key');
        if ($key !== null && ! preg_match('/^[A-Za-z0-9_-]{1,100}$/D', $key)) {
            self::issue('idempotencyKey', 'The idempotency key must contain 1 to 100 letters, numbers, hyphens or underscores.');
        }
        return self::transaction($request, function (stdClass $business) use ($request, $key, $work) {
            if ($key === null) {
                return $work($business);
            }
            $scope = [
                'business_id' => $business->id, 'user_id' => self::user($request)->id,
                'command_key' => hash('sha256', $key),
            ];
            $digest = hash('sha256', json_encode([
                $request->method(), $request->path(), self::device($request)?->id, $request->all(),
            ], JSON_THROW_ON_ERROR));
            $previous = DB::table('command_replays')->where($scope)->first();
            if ($previous) {
                abort_if($previous->request_digest !== $digest, 409, 'The idempotency key was already used for a different request.');
                return json_decode($previous->response, true, flags: JSON_THROW_ON_ERROR);
            }
            $result = $work($business);
            DB::table('command_replays')->insert($scope + [
                'request_digest' => $digest, 'response' => json_encode($result, JSON_THROW_ON_ERROR), 'created_at' => self::now(),
            ]);
            return $result;
        });
    }

    public static function stores(Request $request): Builder
    {
        $query = self::table('stores', self::business($request)->id);
        $storeId = self::device($request)?->store_id ?? self::user($request)->store_id;
        if ($storeId) {
            $query->where('id', $storeId);
        }
        return $query;
    }

    public static function store(Request $request, ?int $storeId, bool $active = false): stdClass
    {
        $query = self::stores($request);
        if ($storeId !== null) {
            $query->where('id', $storeId);
        }
        if ($active) {
            $query->where('active', true);
        }
        $store = $query->orderBy('id')->first();
        abort_if(! $store, 404, 'Store not found.');
        return $store;
    }

    public static function storeFilter(Request $request, Builder $query, string $column = 'store_id'): Builder
    {
        $input = $request->validate(['storeId' => 'sometimes|nullable|integer|min:1']);
        if (! empty($input['storeId'])) {
            return $query->where($column, self::store($request, $input['storeId'])->id);
        }
        $allowed = self::device($request)?->store_id ?? self::user($request)->store_id;
        return $query->when($allowed, fn (Builder $builder) => $builder->where($column, $allowed));
    }

    public static function issue(string $key, string $message): never
    {
        throw ValidationException::withMessages([$key => $message]);
    }

    public static function audit(Request $request, string $action, string $target, ?int $businessId, ?string $reason = null, mixed $old = null, mixed $new = null): void
    {
        $user = self::user($request);
        DB::table('audit_logs')->insert([
            'business_id' => $businessId, 'actor_id' => $user->id, 'scope' => $user->scope,
            'action' => $action, 'target' => $target, 'reason' => $reason,
            'old_value' => $old === null ? null : json_encode($old, JSON_THROW_ON_ERROR),
            'new_value' => $new === null ? null : json_encode($new, JSON_THROW_ON_ERROR),
            'ip' => $request->ip(), 'correlation_id' => $request->attributes->get('correlationId'),
            'created_at' => self::now(),
        ]);
    }

    public function auditIndex(Request $request): JsonResponse
    {
        $user = self::user($request);
        $rows = DB::table('audit_logs as logs')->join('users', 'users.id', '=', 'logs.actor_id')
            ->where('logs.scope', $user->scope)
            ->when($user->scope === 'tenant', fn (Builder $query) => $query->where('logs.business_id', $user->business_id))
            ->select('logs.*', 'users.name as actor')->latest('logs.id')->limit(200)->get();

        return self::data($rows->map(fn (stdClass $row) => [
            'id' => $row->id, 'action' => $row->action, 'actor' => $row->actor, 'target' => $row->target,
            'reason' => $row->reason, 'createdAt' => $row->created_at, 'requestId' => $row->correlation_id,
            'oldValue' => $row->old_value ? json_decode($row->old_value) : null,
            'newValue' => $row->new_value ? json_decode($row->new_value) : null,
        ]));
    }

    public static function settings(stdClass $business): array
    {
        return [
            'id' => $business->id, 'name' => $business->name, 'email' => $business->email, 'phone' => $business->phone,
            'currency' => $business->currency, 'timezone' => $business->timezone, 'taxBps' => (int) $business->tax_bps,
            'receiptFooter' => $business->receipt_footer, 'paymentMethods' => json_decode($business->payment_methods, true),
        ];
    }

    public static function clean(array $input, array $map): array
    {
        $output = [];
        foreach ($input as $key => $value) {
            $output[$map[$key] ?? $key] = $value;
        }
        return $output;
    }

    public static function units(mixed $value): int
    {
        return (int) round((float) $value * 1000);
    }

    public static function quantity(int $units): int|float
    {
        return $units % 1000 === 0 ? intdiv($units, 1000) : $units / 1000;
    }

    public static function proportionalAmount(int $total, int $partialQty, int $totalQty): int
    {
        return intdiv($total, $totalQty) * $partialQty + intdiv(($total % $totalQty) * $partialQty, $totalQty);
    }
}
