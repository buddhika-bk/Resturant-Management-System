<?php

namespace App;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use stdClass;

class AccountingCustomerCredit
{
    public function show(Request $request, int $id): JsonResponse
    {
        $business = Pos::business($request);
        Pos::find('customers', $business->id, $id);

        $paid = Pos::table('accounting_document_payments', $business->id)
            ->whereColumn('document_id', 'accounting_documents.id')
            ->whereNull('reversed_date')->selectRaw('COALESCE(SUM(amount), 0)');
        $documents = Pos::table('accounting_documents', $business->id)
            ->where('customer_id', $id)->where('kind', 'invoice')->whereNull('void_date')
            ->select('id', 'number', 'due_date', 'total')->selectSub($paid, 'paid');
        $invoices = DB::query()->fromSub($documents, 'customer_invoices')
            ->whereColumn('total', '>', 'paid')->orderBy('due_date')->orderBy('id')
            ->get()->map(fn (stdClass $invoice) => [
                'id' => $invoice->id, 'number' => $invoice->number, 'dueDate' => $invoice->due_date,
                'balance' => (int) $invoice->total - (int) $invoice->paid,
            ]);

        return Pos::data(['balance' => $invoices->sum('balance'), 'currency' => $business->currency, 'invoices' => $invoices]);
    }
}
