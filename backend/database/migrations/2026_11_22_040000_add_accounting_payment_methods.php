<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        foreach (['accounting_documents', 'accounting_document_payments'] as $name) {
            Schema::table($name, function (Blueprint $table) {
                $table->string('payment_method', 20)->nullable();
            });
        }
    }

    public function down(): void
    {
        foreach (['accounting_documents', 'accounting_document_payments'] as $name) {
            Schema::table($name, function (Blueprint $table) {
                $table->dropColumn('payment_method');
            });
        }
    }
};
