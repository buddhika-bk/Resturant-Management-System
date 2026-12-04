<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use stdClass;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class DeviceSync
{
    public function issue(Request $request): JsonResponse
    {
        $input = $request->validate(['deviceUuid' => 'required|string|max:100']);
        $lease = Pos::transaction($request, function (stdClass $business) use ($request, $input) {
            $device = $this->authorizedDevice($request, $input['deviceUuid']);
            abort_if($device->status !== 'active', 403, 'This device is revoked.');
            Pos::store($request, $device->store_id, true);
            $plan = DB::table('plans')->find($business->plan_id);
            $offlineDays = Access::inTrial($business) ? 14 : $plan->offline_days;
            abort_if($offlineDays < 1, 403, 'This plan does not include offline checkout.');
            $issuedAt = time();
            $expiresAt = $issuedAt + $offlineDays * 86400;
            if (Access::inTrial($business)) {
                $expiresAt = min($expiresAt, strtotime($business->trial_ends_at));
            }
            if ($business->renews_at) {
                $grace = $business->subscription_status === 'trial' ? 0 : config('pos.grace_days') * 86400;
                $expiresAt = min($expiresAt, strtotime($business->renews_at) + $grace);
            }
            abort_if($expiresAt <= $issuedAt, 403, 'Subscription renewal is required to issue a lease.');
            [$privateKey, $publicKey] = $this->keyPair();
            $header = $this->encode('{"alg":"RS256","typ":"JWT"}');
            $payload = $this->encode(json_encode([
                'iss' => 'mintpos', 'aud' => 'mintpos-offline-checkout', 'iat' => $issuedAt, 'exp' => $expiresAt,
                'businessId' => $business->id, 'deviceUuid' => $device->uuid, 'storeId' => $device->store_id,
                'userId' => Pos::user($request)->id, 'capabilities' => ['sales.write'],
                'paymentMethods' => json_decode($business->payment_methods, true),
            ], JSON_THROW_ON_ERROR));
            $message = $header.'.'.$payload;
            abort_unless(openssl_sign($message, $signature, $privateKey, OPENSSL_ALGO_SHA256), 503, 'Offline signing is unavailable.');
            return [
                'token' => $message.'.'.$this->encode($signature), 'publicKey' => $publicKey,
                'expiresAt' => gmdate('Y-m-d\TH:i:s\Z', $expiresAt), 'serverTime' => Pos::now(),
            ];
        });
        return Pos::data($lease);
    }

    public function index(Request $request): JsonResponse
    {
        $query = Pos::table('sync_batches', Pos::business($request)->id)
            ->join('devices', fn ($join) => $join->on('devices.id', '=', 'sync_batches.device_id')->on('devices.business_id', '=', 'sync_batches.business_id'))
            ->select('sync_batches.uuid', 'sync_batches.created_at', 'sync_batches.results', 'devices.uuid as device_uuid');
        return Pos::data(Pos::storeFilter($request, $query, 'devices.store_id')->latest('sync_batches.id')->limit(100)->get()
            ->map(fn (stdClass $row) => [
                'batchUuid' => $row->uuid, 'deviceUuid' => $row->device_uuid, 'createdAt' => $row->created_at,
                'results' => json_decode($row->results, true),
            ]));
    }

    public function submit(Request $request, Commerce $commerce): JsonResponse
    {
        abort_if(strlen($request->getContent()) > 2_000_000, 413, 'The sync batch is too large.');
        $input = $request->validate([
            'batchUuid' => 'required|string|max:100', 'deviceUuid' => 'required|string|max:100',
            'lease' => 'required|string|max:4096', 'records' => 'required|array|min:1|max:50',
            'records.*.uuid' => 'required|string|max:100|distinct', 'records.*.payload' => 'required|array',
        ]);
        $businessId = Pos::business($request)->id;
        $ack = DB::transaction(function () use ($request, $commerce, $input, $businessId) {
            $business = Pos::lockedBusiness($businessId);
            $device = $this->authorizedDevice($request, $input['deviceUuid']);
            $claims = $this->verify($input['lease'], $business, $device, Pos::user($request));
            $digest = hash('sha256', json_encode($input['records'], JSON_THROW_ON_ERROR));
            $existing = Pos::table('sync_batches', $businessId)->where('device_id', $device->id)->where('uuid', $input['batchUuid'])->first();
            if ($existing) {
                abort_if($existing->digest !== $digest, 409, 'This sync batch identifier is already associated with different records.');
                return ['batchUuid' => $existing->uuid, 'results' => json_decode($existing->results, true)];
            }
            $results = [];
            foreach ($input['records'] as $record) {
                try {
                    $payload = $record['payload'];
                    $validation = validator($payload, ['soldAt' => 'required|date']);
                    if ($validation->fails()) {
                        Pos::issue('soldAt', 'A valid sale date is required.');
                    }
                    $soldAt = strtotime($payload['soldAt']);
                    abort_if($soldAt < $claims['iat'] || $soldAt >= $claims['exp'] || $soldAt > time() + 30, 422, 'The sale time is outside the offline lease.');
                    abort_if($device->revoked_at && $soldAt >= strtotime($device->revoked_at), 422, 'The sale occurred after device revocation.');
                    abort_if(isset($payload['uuid']) && $payload['uuid'] !== $record['uuid'], 422, 'Sync record and sale identifiers must match.');
                    $payload['uuid'] = $record['uuid'];
                    $sale = DB::transaction(fn () => $commerce->commitSale($request, $business, $payload, $device, $claims));
                    $results[] = ['uuid' => $record['uuid'], 'status' => 'accepted', 'sale' => $sale];
                } catch (ValidationException $exception) {
                    $results[] = ['uuid' => $record['uuid'], 'status' => 'rejected', 'message' => $exception->getMessage()];
                } catch (HttpExceptionInterface $exception) {
                    if (! in_array($exception->getStatusCode(), [403, 404, 409, 422], true)) {
                        throw $exception;
                    }
                    $results[] = [
                        'uuid' => $record['uuid'], 'status' => $exception->getStatusCode() === 409 ? 'conflict' : 'rejected',
                        'message' => $exception->getMessage(),
                    ];
                }
            }
            DB::table('sync_batches')->insert([
                'business_id' => $businessId, 'device_id' => $device->id, 'uuid' => $input['batchUuid'],
                'digest' => $digest, 'results' => json_encode($results, JSON_THROW_ON_ERROR), 'created_at' => Pos::now(),
            ]);
            Pos::table('devices', $businessId)->where('id', $device->id)->update(['last_sync_at' => Pos::now()]);
            return ['batchUuid' => $input['batchUuid'], 'results' => $results];
        }, 3);
        return Pos::data($ack + ['serverTime' => Pos::now()]);
    }

    private function authorizedDevice(Request $request, string $uuid): stdClass
    {
        $bound = Pos::device($request);
        abort_if(! $bound || $bound->uuid !== $uuid, 403, 'Sign in on the registered device to continue.');
        return Pos::find('devices', $bound->business_id, $bound->id);
    }

    private function verify(string $token, stdClass $business, stdClass $device, stdClass $user): array
    {
        $parts = explode('.', $token);
        abort_if(count($parts) !== 3, 422, 'The offline lease is invalid.');
        [$header, $payload, $signature] = $parts;
        [, $publicKey] = $this->keyPair();
        $data = $this->decode($payload);
        $sig = $this->decode($signature);
        abort_if($header !== $this->encode('{"alg":"RS256","typ":"JWT"}') || $data === false || $sig === false
            || openssl_verify($header.'.'.$payload, $sig, $publicKey, OPENSSL_ALGO_SHA256) !== 1, 422, 'The offline lease has an invalid signature.');
        $claims = json_decode($data, true);
        abort_if(! is_array($claims) || ($claims['businessId'] ?? null) !== $business->id
            || ($claims['deviceUuid'] ?? null) !== $device->uuid || ($claims['storeId'] ?? null) !== $device->store_id
            || ($claims['userId'] ?? null) !== $user->id, 403, 'The offline lease belongs to another account or register.');
        return $claims;
    }

    private function keyPair(): array
    {
        $path = config('pos.lease_key_path');
        abort_unless(is_readable($path), 503, 'Offline signing is unavailable.');
        $privateKey = openssl_pkey_get_private(file_get_contents($path));
        abort_unless($privateKey, 503, 'Offline signing is unavailable.');
        return [$privateKey, openssl_pkey_get_details($privateKey)['key']];
    }

    private function encode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }

    private function decode(string $value): string|false
    {
        return base64_decode(strtr($value, '-_', '+/'), true);
    }
}
