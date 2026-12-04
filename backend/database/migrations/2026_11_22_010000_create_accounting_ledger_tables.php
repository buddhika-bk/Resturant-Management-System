<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('accounting_accounts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->string('code', 20);
            $table->string('name', 120);
            $table->string('type', 12);
            $table->boolean('banking')->default(false);
            $table->boolean('system')->default(false);
            $table->boolean('active')->default(true);
            $table->unique(['business_id', 'code']);
        });
        Schema::create('accounting_journals', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->date('date');
            $table->string('source', 24);
            $table->string('source_id', 100);
            $table->string('currency', 3);
            $table->string('memo', 500);
            $table->foreignId('reversal_of')->nullable()->constrained('accounting_journals');
            $table->string('created_at', 30);
            $table->unique(['business_id', 'source', 'source_id'], 'accounting_journal_source_unique');
            $table->unique(['business_id', 'reversal_of'], 'accounting_journal_reversal_unique');
            $table->index(['business_id', 'date']);
        });
        Schema::create('accounting_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('journal_id')->constrained('accounting_journals');
            $table->foreignId('account_id')->constrained('accounting_accounts');
            $table->unsignedBigInteger('debit');
            $table->unsignedBigInteger('credit');
            $table->string('memo', 250)->nullable();
            $table->index(['business_id', 'account_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('accounting_lines');
        Schema::dropIfExists('accounting_journals');
        Schema::dropIfExists('accounting_accounts');
    }
};
