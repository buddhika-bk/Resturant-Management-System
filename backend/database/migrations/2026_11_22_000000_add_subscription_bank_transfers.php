<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('subscription_bank_accounts', function (Blueprint $table) {
            $table->unsignedTinyInteger('id')->primary();
            $table->string('bank_name', 120);
            $table->string('account_name', 160);
            $table->string('account_number', 80);
            $table->string('branch', 120)->nullable();
            $table->string('instructions', 500)->nullable();
        });

        Schema::table('invoices', function (Blueprint $table) {
            $table->string('payment_method', 20)->nullable();
            $table->string('transfer_reference', 120)->nullable();
            $table->date('transferred_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('invoices', function (Blueprint $table) {
            $table->dropColumn(['payment_method', 'transfer_reference', 'transferred_at']);
        });
        Schema::dropIfExists('subscription_bank_accounts');
    }
};
