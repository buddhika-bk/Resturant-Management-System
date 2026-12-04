<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Supplier management: supplier profiles, the items each supplier provides, purchase orders,
 * and goods received notes (GRN) that add stock and create the supplier bill in accounts payable.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('accounting_suppliers', function (Blueprint $table) {
            $table->string('code', 20)->nullable();
            $table->string('contact_person', 120)->nullable();
            $table->string('category', 80)->nullable();
            $table->string('tax_number', 40)->nullable();
            $table->unsignedSmallInteger('payment_terms')->default(30);
            $table->string('notes', 1000)->nullable();
            $table->string('created_at', 30)->nullable();
            $table->unique(['business_id', 'code'], 'accounting_supplier_code_unique');
        });

        Schema::create('supplier_products', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('supplier_id')->constrained('accounting_suppliers');
            $table->foreignId('product_id')->constrained('products');
            $table->unsignedBigInteger('unit_cost')->default(0);
            $table->string('supplier_sku', 64)->nullable();
            $table->unsignedSmallInteger('lead_days')->nullable();
            $table->boolean('preferred')->default(false);
            $table->unique(['supplier_id', 'product_id'], 'supplier_products_unique');
            $table->index(['business_id', 'product_id'], 'supplier_products_product_index');
        });

        Schema::create('purchase_orders', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('supplier_id')->constrained('accounting_suppliers');
            $table->foreignId('store_id')->constrained('stores');
            $table->string('number', 30);
            $table->string('status', 20)->default('draft');
            $table->date('order_date');
            $table->date('expected_date')->nullable();
            $table->string('notes', 1000)->nullable();
            $table->unsignedBigInteger('total')->default(0);
            $table->foreignId('created_by')->nullable()->constrained('users');
            $table->string('created_at', 30);
            $table->string('ordered_at', 30)->nullable();
            $table->string('closed_at', 30)->nullable();
            $table->index(['business_id', 'status'], 'purchase_orders_status_index');
            $table->index(['business_id', 'supplier_id'], 'purchase_orders_supplier_index');
        });

        Schema::create('purchase_order_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('purchase_order_id')->constrained('purchase_orders');
            $table->foreignId('product_id')->constrained('products');
            $table->string('name', 160);
            $table->string('unit', 20)->default('pcs');
            $table->unsignedBigInteger('quantity');
            $table->unsignedBigInteger('received')->default(0);
            $table->unsignedBigInteger('unit_cost');
        });

        Schema::create('goods_receipts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('supplier_id')->constrained('accounting_suppliers');
            $table->foreignId('store_id')->constrained('stores');
            $table->foreignId('purchase_order_id')->nullable()->constrained('purchase_orders');
            $table->string('number', 30);
            $table->date('date');
            $table->string('supplier_invoice', 80)->nullable();
            $table->string('note', 500)->nullable();
            $table->unsignedBigInteger('total');
            $table->foreignId('document_id')->nullable()->constrained('accounting_documents');
            $table->foreignId('received_by')->nullable()->constrained('users');
            $table->string('created_at', 30);
            $table->index(['business_id', 'supplier_id', 'date'], 'goods_receipts_supplier_index');
        });

        Schema::create('goods_receipt_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('goods_receipt_id')->constrained('goods_receipts');
            $table->foreignId('purchase_order_line_id')->nullable()->constrained('purchase_order_lines');
            $table->foreignId('product_id')->constrained('products');
            $table->string('name', 160);
            $table->string('unit', 20)->default('pcs');
            $table->unsignedBigInteger('quantity');
            $table->unsignedBigInteger('unit_cost');
            $table->unsignedBigInteger('total');
        });

        // Give existing suppliers a code so they appear in the supplier directory.
        foreach (DB::table('accounting_suppliers')->orderBy('business_id')->orderBy('id')->get(['id', 'business_id']) as $index => $supplier) {
            $sequence = DB::table('accounting_suppliers')->where('business_id', $supplier->business_id)->where('id', '<=', $supplier->id)->count();
            DB::table('accounting_suppliers')->where('id', $supplier->id)->update(['code' => sprintf('SUP-%03d', $sequence)]);
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('goods_receipt_lines');
        Schema::dropIfExists('goods_receipts');
        Schema::dropIfExists('purchase_order_lines');
        Schema::dropIfExists('purchase_orders');
        Schema::dropIfExists('supplier_products');
        Schema::table('accounting_suppliers', function (Blueprint $table) {
            $table->dropUnique('accounting_supplier_code_unique');
            $table->dropColumn(['code', 'contact_person', 'category', 'tax_number', 'payment_terms', 'notes', 'created_at']);
        });
    }
};
