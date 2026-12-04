<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('accounting_document_lines', function (Blueprint $table) {
            $table->foreignId('product_id')->nullable()->constrained('products');
            $table->string('product_name', 160)->nullable();
            $table->string('sku', 64)->nullable();
            $table->unsignedBigInteger('quantity')->nullable();
            $table->unsignedBigInteger('unit_price')->nullable();
            $table->unsignedBigInteger('discount')->default(0);
            $table->unsignedSmallInteger('tax_bps')->nullable();
            $table->string('warranty', 160)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('accounting_document_lines', function (Blueprint $table) {
            $table->dropConstrainedForeignId('product_id');
            $table->dropColumn(['product_name', 'sku', 'quantity', 'unit_price', 'discount', 'tax_bps', 'warranty']);
        });
    }
};
