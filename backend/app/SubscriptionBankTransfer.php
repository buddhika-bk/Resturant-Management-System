<?php

namespace App;

use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use stdClass;

class SubscriptionBankTransfer
{
    public const METHOD = 'bank_transfer';

    private const ACCOUNT_ID = 1;

    public function show(): JsonResponse
    {
        return Pos::data(self::details());
    }

    public function update(Request $request): JsonResponse
    {
        $input = $request->validate([
            'bankName' => 'required|string|max:120', 'accountName' => 'required|string|max:160',
            'accountNumber' => 'required|string|max:80', 'branch' => 'sometimes|nullable|string|max:120',
            'instructions' => 'sometimes|nullable|string|max:500',
        ]);
        $fields = [
            'bank_name' => $input['bankName'], 'account_name' => $input['accountName'],
            'account_number' => $input['accountNumber'], 'branch' => $input['branch'] ?? null,
            'instructions' => $input['instructions'] ?? null,
        ];

        $profile = DB::transaction(function () use ($request, $fields) {
            DB::table('subscription_bank_accounts')->upsert([
                ['id' => self::ACCOUNT_ID] + $fields,
            ], ['id'], array_keys($fields));
            Pos::audit($request, 'subscription.bank_transfer_updated', 'Subscription bank transfer details', null);

            return self::details();
        }, 3);

        return Pos::data($profile);
    }

    public static function details(): ?array
    {
        $account = DB::table('subscription_bank_accounts')->find(self::ACCOUNT_ID);

        return $account ? [
            'bankName' => $account->bank_name, 'accountName' => $account->account_name,
            'accountNumber' => $account->account_number, 'branch' => $account->branch,
            'instructions' => $account->instructions,
        ] : null;
    }

    public function report(Request $request, int $id): JsonResponse
    {
        $input = $request->validate([
            'reference' => 'required|string|max:120', 'transferredAt' => 'required|date_format:Y-m-d',
        ]);
        $businessId = Pos::business($request)->id;

        $result = DB::transaction(function () use ($request, $id, $input, $businessId) {
            $business = Pos::lockedBusiness($businessId);
            abort_if(! $business, 404, 'Business not found.');
            $invoice = Pos::table('invoices', $businessId)->lockForUpdate()->find($id);
            abort_if(! $invoice, 404, 'Invoice not found.');
            abort_unless(in_array($invoice->status, ['open', 'overdue'], true) && $invoice->amount > 0, 409, 'This invoice does not accept a bank transfer report.');
            abort_if(self::details() === null, 409, 'Bank transfer details are not yet available.');
            $today = (new DateTimeImmutable('today', new DateTimeZone($business->timezone)))->format('Y-m-d');
            if ($input['transferredAt'] > $today) {
                Pos::issue('transferredAt', 'The transfer date cannot be in the future.');
            }

            $old = self::reportData($invoice);
            if ($old !== $input) {
                Pos::table('invoices', $businessId)->where('id', $id)->update([
                    'transfer_reference' => $input['reference'], 'transferred_at' => $input['transferredAt'],
                ]);
                $invoice->transfer_reference = $input['reference'];
                $invoice->transferred_at = $input['transferredAt'];
                Pos::audit($request, 'invoice.bank_transfer_reported', $invoice->number, $businessId, null, $old, self::reportData($invoice));
            }

            return Platform::invoiceData($invoice, $business->name);
        }, 3);

        return Pos::data($result);
    }

    public static function reportData(stdClass $invoice): ?array
    {
        return $invoice->transfer_reference === null ? null : [
            'reference' => $invoice->transfer_reference, 'transferredAt' => $invoice->transferred_at,
        ];
    }
}
