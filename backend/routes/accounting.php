<?php

use App\Accounting;
use App\AccountingBanking;
use App\AccountingCustomerCredit;
use App\AccountingDocuments;
use App\FinancialReports;
use App\PosAccounting;
use Illuminate\Support\Facades\Route;

Route::get('finance/summary', [FinancialReports::class, 'summary'])->middleware('pos:tenant,accounting.read');

Route::prefix('accounting')->group(function () {
    Route::get('customers/{id}/credit', [AccountingCustomerCredit::class, 'show'])
        ->middleware('pos:tenant,accounting.read,,customerCredit');
    Route::post('customers/{id}/credit', [AccountingDocuments::class, 'openCredit'])
        ->middleware('pos:tenant,accounting.write,,customerCredit');
    Route::post('customers/{id}/credit/{document}/payments', [AccountingDocuments::class, 'creditPayment'])
        ->whereNumber('document')->middleware('pos:tenant,accounting.write,,customerCredit');

    Route::middleware('pos:tenant,accounting.read,,accounting')->group(function () {
        Route::get('accounts', [Accounting::class, 'accounts']);
        Route::get('chart', [Accounting::class, 'chart']);
        Route::get('journals', [Accounting::class, 'journals']);
        Route::get('reports', [Accounting::class, 'reports']);
        Route::get('reports/advanced', [FinancialReports::class, 'advanced']);
        Route::get('products', [AccountingDocuments::class, 'products']);
        Route::get('customers', [AccountingDocuments::class, 'customers']);
        Route::get('suppliers', [AccountingDocuments::class, 'suppliers']);
        Route::get('documents', [AccountingDocuments::class, 'index']);
        Route::get('documents/{id}', [AccountingDocuments::class, 'show']);
        Route::get('aging', [AccountingDocuments::class, 'aging']);
        Route::get('bank/register', [AccountingBanking::class, 'register']);
        Route::get('bank/reconciliations', [AccountingBanking::class, 'reconciliations']);
    });
    Route::middleware('pos:tenant,accounting.write,,accounting')->group(function () {
        Route::post('accounts', [Accounting::class, 'saveAccount']);
        Route::patch('accounts/{id}', [Accounting::class, 'saveAccount']);
        Route::post('journals', [Accounting::class, 'createJournal']);
        Route::post('journals/{id}/reverse', [Accounting::class, 'reverseJournal']);
        Route::post('tax/payments', [FinancialReports::class, 'paySalesTax']);
        Route::post('suppliers', [AccountingDocuments::class, 'saveSupplier']);
        Route::patch('suppliers/{id}', [AccountingDocuments::class, 'saveSupplier']);
        Route::post('documents', [AccountingDocuments::class, 'create']);
        Route::post('documents/{id}/convert', [AccountingDocuments::class, 'convert']);
        Route::post('documents/{id}/payments', [AccountingDocuments::class, 'payment']);
        Route::post('documents/{id}/payments/{paymentId}/reverse', [AccountingDocuments::class, 'reversePayment'])->whereNumber('paymentId');
        Route::post('documents/{id}/void', [AccountingDocuments::class, 'void']);
        Route::post('bank/transfers', [AccountingBanking::class, 'transfer']);
        Route::post('bank/reconciliations', [AccountingBanking::class, 'reconcile']);
        Route::post('import-pos', [PosAccounting::class, 'importHistory']);
    });
});
