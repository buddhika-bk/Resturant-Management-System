<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Menu items (type "recipe") consume ingredients; ingredients are stocked products hidden from the register.
        Schema::table('products', function (Blueprint $table) {
            $table->string('unit', 16)->default('pcs');
            $table->boolean('ingredient')->default(false);
            $table->boolean('kitchen')->default(false);
        });

        Schema::create('recipe_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('product_id')->constrained('products');
            $table->foreignId('ingredient_id')->constrained('products');
            $table->unsignedInteger('quantity'); // thousandths of the ingredient unit per one menu portion
            $table->unique(['business_id', 'product_id', 'ingredient_id'], 'recipe_items_unique');
        });

        Schema::table('sales', function (Blueprint $table) {
            $table->string('order_type', 16)->default('takeaway');
            $table->string('table_label', 40)->nullable();
            $table->string('kitchen_note', 250)->nullable();
        });

        Schema::create('kitchen_orders', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('store_id')->constrained();
            $table->foreignId('sale_id')->constrained('sales');
            $table->string('number', 30);
            $table->string('order_type', 16);
            $table->string('table_label', 40)->nullable();
            $table->string('note', 250)->nullable();
            $table->string('cashier', 120);
            $table->string('status', 16);
            $table->string('created_at', 30);
            $table->string('started_at', 30)->nullable();
            $table->string('ready_at', 30)->nullable();
            $table->string('served_at', 30)->nullable();
            $table->unique(['business_id', 'sale_id']);
            $table->index(['business_id', 'store_id', 'status']);
        });

        Schema::create('kitchen_order_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('kitchen_order_id')->constrained('kitchen_orders');
            $table->foreignId('product_id')->constrained('products');
            $table->string('name', 160);
            $table->integer('qty');
        });

        Schema::table('accounting_accounts', function (Blueprint $table) {
            $table->string('category', 60)->nullable();
        });

        Schema::create('employees', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('store_id')->nullable()->constrained();
            $table->string('code', 20);
            $table->string('name', 120);
            $table->string('nic', 20)->default('');
            $table->string('designation', 80)->default('');
            $table->string('department', 80)->default('');
            $table->string('phone', 40)->default('');
            $table->string('email')->default('');
            $table->date('joined_on')->nullable();
            $table->unsignedBigInteger('basic_salary');
            $table->unsignedBigInteger('allowances')->default(0);
            $table->string('epf_number', 30)->default('');
            $table->boolean('active')->default(true);
            $table->unique(['business_id', 'code']);
        });

        Schema::create('payroll_runs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->string('period', 7);
            $table->date('date');
            $table->string('status', 16);
            $table->unsignedBigInteger('gross');
            $table->unsignedBigInteger('epf_employee');
            $table->unsignedBigInteger('epf_employer');
            $table->unsignedBigInteger('etf');
            $table->unsignedBigInteger('deductions');
            $table->unsignedBigInteger('net');
            $table->foreignId('journal_id')->nullable()->constrained('accounting_journals');
            $table->foreignId('payment_journal_id')->nullable()->constrained('accounting_journals');
            $table->string('created_at', 30);
            $table->string('paid_at', 30)->nullable();
            $table->unique(['business_id', 'period']);
        });

        Schema::create('payroll_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('payroll_run_id')->constrained('payroll_runs');
            $table->foreignId('employee_id')->constrained('employees');
            $table->unsignedBigInteger('basic');
            $table->unsignedBigInteger('allowances');
            $table->unsignedBigInteger('overtime');
            $table->unsignedBigInteger('deductions');
            $table->unsignedBigInteger('gross');
            $table->unsignedBigInteger('epf_employee');
            $table->unsignedBigInteger('epf_employer');
            $table->unsignedBigInteger('etf');
            $table->unsignedBigInteger('net');
        });

        foreach (\App\AccountingLedger::CATEGORIES as $code => $category) {
            DB::table('accounting_accounts')->where('code', $code)->whereNull('category')->update(['category' => $category]);
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('payroll_lines');
        Schema::dropIfExists('payroll_runs');
        Schema::dropIfExists('employees');
        Schema::table('accounting_accounts', fn (Blueprint $table) => $table->dropColumn('category'));
        Schema::dropIfExists('kitchen_order_items');
        Schema::dropIfExists('kitchen_orders');
        Schema::table('sales', fn (Blueprint $table) => $table->dropColumn(['order_type', 'table_label', 'kitchen_note']));
        Schema::dropIfExists('recipe_items');
        Schema::table('products', fn (Blueprint $table) => $table->dropColumn(['unit', 'ingredient', 'kitchen']));
    }
};
