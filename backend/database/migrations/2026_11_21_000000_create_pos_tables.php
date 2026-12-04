<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('plans', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100)->unique();
            $table->unsignedBigInteger('price');
            $table->string('currency', 3);
            $table->unsignedInteger('offline_days');
            $table->unsignedInteger('max_stores');
            $table->unsignedInteger('max_users');
            $table->unsignedInteger('max_devices');
            $table->unsignedInteger('max_products');
            $table->boolean('active')->default(true);
        });

        Schema::create('businesses', function (Blueprint $table) {
            $table->id();
            $table->string('name', 160);
            $table->string('owner_name', 120);
            $table->string('email')->index();
            $table->string('phone', 40)->default('');
            $table->string('status', 24)->index();
            $table->foreignId('plan_id')->constrained();
            $table->string('subscription_status', 24)->index();
            $table->string('renews_at', 30)->nullable();
            $table->string('currency', 3);
            $table->string('timezone', 64);
            $table->unsignedInteger('tax_bps')->default(0);
            $table->string('receipt_footer', 500)->default('');
            $table->json('payment_methods');
            $table->string('created_at', 30);
        });

        Schema::create('stores', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->string('name', 120);
            $table->string('address', 250)->default('');
            $table->boolean('active')->default(true);
            $table->unique(['business_id', 'name']);
        });

        Schema::create('users', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->nullable()->constrained();
            $table->foreignId('store_id')->nullable()->constrained();
            $table->string('scope', 12);
            $table->string('name', 120);
            $table->string('email');
            $table->string('password');
            $table->string('role', 24);
            $table->boolean('active')->default(true);
            $table->unique(['scope', 'email']);
            $table->index(['business_id', 'active']);
        });

        Schema::create('access_tokens', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained();
            $table->unsignedBigInteger('device_id')->nullable();
            $table->string('digest', 64)->unique();
            $table->string('expires_at', 30);
        });

        Schema::create('devices', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('store_id')->constrained();
            $table->string('uuid', 100);
            $table->string('name', 120);
            $table->string('status', 24);
            $table->string('created_at', 30);
            $table->string('last_sync_at', 30)->nullable();
            $table->string('revoked_at', 30)->nullable();
            $table->unique(['business_id', 'uuid']);
        });

        Schema::create('products', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->string('name', 160);
            $table->string('sku', 64);
            $table->string('barcode', 80)->nullable();
            $table->string('category', 100);
            $table->string('type', 12);
            $table->unsignedBigInteger('price');
            $table->unsignedBigInteger('cost');
            $table->unsignedInteger('tax_bps');
            $table->unsignedInteger('low_stock');
            $table->boolean('active')->default(true);
            $table->unique(['business_id', 'sku']);
            $table->unique(['business_id', 'barcode']);
        });

        Schema::create('product_price_history', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('product_id')->constrained();
            $table->string('name', 160);
            $table->string('type', 12);
            $table->unsignedBigInteger('price');
            $table->unsignedBigInteger('cost');
            $table->unsignedInteger('tax_bps');
            $table->boolean('active');
            $table->string('effective_at', 30);
            $table->index(['business_id', 'product_id', 'effective_at']);
        });

        Schema::create('inventory_balances', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('product_id')->constrained();
            $table->foreignId('store_id')->constrained();
            $table->integer('quantity');
            $table->unique(['business_id', 'store_id', 'product_id'], 'inventory_business_store_product_unique');
        });

        Schema::create('stock_movements', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('product_id')->constrained();
            $table->foreignId('store_id')->constrained();
            $table->foreignId('actor_id')->constrained('users');
            $table->integer('quantity');
            $table->string('reason', 250);
            $table->string('created_at', 30);
            $table->index(['business_id', 'store_id', 'created_at']);
        });

        Schema::create('customers', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->string('name', 120);
            $table->string('email')->default('');
            $table->string('phone', 40)->default('');
            $table->string('notes', 500)->default('');
            $table->index(['business_id', 'name']);
        });

        Schema::create('cash_sessions', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('store_id')->constrained();
            $table->foreignId('device_id')->nullable()->constrained();
            $table->foreignId('user_id')->constrained();
            $table->string('opened_at', 30);
            $table->string('closed_at', 30)->nullable();
            $table->unsignedBigInteger('opening');
            $table->bigInteger('expected');
            $table->unsignedBigInteger('counted')->nullable();
            $table->bigInteger('variance')->nullable();
            $table->string('close_reason', 250)->nullable();
            $table->index(['business_id', 'store_id', 'closed_at']);
        });

        Schema::create('cash_movements', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('cash_session_id')->constrained();
            $table->foreignId('actor_id')->constrained('users');
            $table->bigInteger('amount');
            $table->string('kind', 16);
            $table->string('reason', 250);
            $table->string('created_at', 30);
        });

        Schema::create('sales', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('store_id')->constrained();
            $table->foreignId('user_id')->constrained();
            $table->foreignId('device_id')->nullable()->constrained();
            $table->foreignId('cash_session_id')->constrained();
            $table->foreignId('customer_id')->nullable()->constrained();
            $table->string('uuid', 100);
            $table->string('number', 40);
            $table->string('digest', 64);
            $table->string('currency', 3);
            $table->unsignedBigInteger('subtotal');
            $table->unsignedBigInteger('discount');
            $table->unsignedBigInteger('tax');
            $table->unsignedBigInteger('total');
            $table->unsignedBigInteger('change');
            $table->string('created_at', 30);
            $table->unique(['business_id', 'uuid']);
            $table->index(['business_id', 'store_id', 'created_at']);
        });

        Schema::create('sale_items', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('sale_id')->constrained();
            $table->foreignId('product_id')->constrained();
            $table->string('name', 160);
            $table->string('type', 12);
            $table->unsignedInteger('qty');
            $table->unsignedBigInteger('price');
            $table->unsignedBigInteger('cost');
            $table->unsignedBigInteger('discount');
            $table->unsignedBigInteger('tax');
            $table->unsignedBigInteger('total');
            $table->unique(['sale_id', 'product_id']);
        });

        Schema::create('payments', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('sale_id')->constrained();
            $table->string('method', 16);
            $table->unsignedBigInteger('amount');
            $table->string('reference', 120)->nullable();
        });

        Schema::create('refunds', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('sale_id')->constrained();
            $table->foreignId('user_id')->constrained();
            $table->string('reason', 250);
            $table->unsignedBigInteger('total');
            $table->unsignedBigInteger('cash');
            $table->string('created_at', 30);
        });

        Schema::create('refund_items', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('refund_id')->constrained();
            $table->foreignId('sale_item_id')->constrained();
            $table->unsignedInteger('qty');
            $table->unsignedBigInteger('total');
        });

        Schema::create('invoices', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->string('number', 40)->unique();
            $table->unsignedBigInteger('amount');
            $table->string('currency', 3);
            $table->string('status', 16);
            $table->string('due_at', 30);
            $table->string('paid_at', 30)->nullable();
            $table->string('reference', 120)->nullable();
        });

        Schema::create('sync_batches', function (Blueprint $table) {
            $this->tenantTable($table);
            $table->foreignId('device_id')->constrained();
            $table->string('uuid', 100);
            $table->string('digest', 64);
            $table->json('results');
            $table->string('created_at', 30);
            $table->unique(['business_id', 'device_id', 'uuid']);
        });

        Schema::create('audit_logs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->nullable()->constrained();
            $table->foreignId('actor_id')->constrained('users');
            $table->string('scope', 12);
            $table->string('action', 100);
            $table->string('target', 180);
            $table->string('reason', 250)->nullable();
            $table->json('old_value')->nullable();
            $table->json('new_value')->nullable();
            $table->string('ip', 45)->nullable();
            $table->string('correlation_id', 36)->nullable();
            $table->string('created_at', 30);
            $table->index(['scope', 'business_id', 'id']);
        });
    }

    private function tenantTable(Blueprint $table): void
    {
        $table->id();
        $table->foreignId('business_id')->constrained();
    }

    public function down(): void
    {
        foreach ([
            'audit_logs', 'sync_batches', 'invoices', 'refund_items', 'refunds', 'payments', 'sale_items', 'sales',
            'cash_movements', 'cash_sessions', 'customers', 'stock_movements', 'inventory_balances',
            'product_price_history', 'products', 'devices', 'access_tokens', 'users', 'stores', 'businesses', 'plans',
        ] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
