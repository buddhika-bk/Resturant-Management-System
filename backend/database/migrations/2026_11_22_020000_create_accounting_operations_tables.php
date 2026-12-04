<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('accounting_suppliers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->string('name', 160);
            $table->string('email', 254)->nullable();
            $table->string('phone', 40)->nullable();
            $table->string('address', 500)->nullable();
            $table->boolean('active')->default(true);
            $table->unique(['business_id', 'name'], 'accounting_supplier_name_unique');
        });

        Schema::create('accounting_documents', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->string('number', 40);
            $table->string('kind', 20);
            $table->foreignId('customer_id')->nullable()->constrained();
            $table->foreignId('supplier_id')->nullable()->constrained('accounting_suppliers');
            $table->string('contact_name', 160)->nullable();
            $table->date('date');
            $table->date('due_date')->nullable();
            $table->string('currency', 3);
            $table->string('reference', 120)->nullable();
            $table->string('memo', 500)->nullable();
            $table->unsignedBigInteger('subtotal');
            $table->unsignedBigInteger('tax');
            $table->unsignedBigInteger('total');
            $table->foreignId('bank_account_id')->nullable()->constrained('accounting_accounts');
            $table->foreignId('journal_id')->nullable()->constrained('accounting_journals');
            $table->foreignId('converted_from_id')->nullable()->constrained('accounting_documents');
            $table->date('void_date')->nullable();
            $table->foreignId('reversal_journal_id')->nullable()->constrained('accounting_journals');
            $table->string('created_at', 30);
            $table->unique(['business_id', 'number'], 'accounting_document_number_unique');
            $table->unique(['business_id', 'converted_from_id'], 'accounting_document_conversion_unique');
            $table->index(['business_id', 'kind', 'date'], 'accounting_document_date_index');
        });

        Schema::create('accounting_document_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('document_id')->constrained('accounting_documents');
            $table->foreignId('account_id')->constrained('accounting_accounts');
            $table->string('description', 250);
            $table->unsignedBigInteger('amount');
            $table->unsignedBigInteger('tax_amount')->default(0);
            $table->index(['business_id', 'document_id'], 'accounting_document_lines_document_index');
        });

        Schema::create('accounting_document_payments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('document_id')->constrained('accounting_documents');
            $table->foreignId('bank_account_id')->constrained('accounting_accounts');
            $table->foreignId('journal_id')->nullable()->constrained('accounting_journals');
            $table->date('date');
            $table->unsignedBigInteger('amount');
            $table->string('reference', 120)->nullable();
            $table->date('reversed_date')->nullable();
            $table->foreignId('reversal_journal_id')->nullable()->constrained('accounting_journals');
            $table->index(['business_id', 'document_id', 'date'], 'accounting_document_payment_date_index');
        });

        Schema::create('accounting_reconciliations', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('account_id')->constrained('accounting_accounts');
            $table->date('statement_date');
            $table->bigInteger('beginning_balance');
            $table->bigInteger('ending_balance');
            $table->unsignedInteger('entry_count');
            $table->string('created_at', 30);
            $table->unique(['business_id', 'account_id', 'statement_date'], 'accounting_reconciliation_date_unique');
        });

        Schema::create('accounting_reconciliation_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('reconciliation_id')->constrained('accounting_reconciliations');
            $table->foreignId('line_id')->constrained('accounting_lines');
            $table->unique(['business_id', 'line_id'], 'accounting_reconciliation_line_unique');
        });
    }

    public function down(): void
    {
        foreach ([
            'accounting_reconciliation_lines', 'accounting_reconciliations', 'accounting_document_payments',
            'accounting_document_lines', 'accounting_documents', 'accounting_suppliers',
        ] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
