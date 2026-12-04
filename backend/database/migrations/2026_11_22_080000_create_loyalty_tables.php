<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('loyalty_programs', function (Blueprint $table) {
            $table->foreignId('business_id')->primary()->constrained();
            $table->boolean('enabled');
            $table->unsignedBigInteger('earn_step');
            $table->unsignedBigInteger('redeem_value');
        });

        Schema::create('loyalty_entries', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('customer_id')->constrained();
            $table->foreignId('sale_id')->constrained();
            $table->foreignId('refund_id')->nullable()->constrained();
            $table->bigInteger('earned');
            $table->bigInteger('redeemed');
            $table->unsignedBigInteger('earn_step');
            $table->unsignedBigInteger('redeem_value');
            $table->string('created_at', 30);
            $table->unique(['business_id', 'refund_id'], 'loyalty_refund_once');
            $table->index(['business_id', 'customer_id', 'id'], 'loyalty_customer_history');
            $table->index(['business_id', 'sale_id'], 'loyalty_sale_history');
        });

        Schema::table('sales', function (Blueprint $table) {
            $table->unsignedBigInteger('loyalty_earned')->default(0);
            $table->unsignedBigInteger('loyalty_redeemed')->default(0);
            $table->unsignedBigInteger('loyalty_discount')->default(0);
        });

        Schema::table('sale_items', function (Blueprint $table) {
            $table->unsignedBigInteger('loyalty_discount')->default(0);
        });
    }

    public function down(): void
    {
        Schema::table('sale_items', fn (Blueprint $table) => $table->dropColumn('loyalty_discount'));
        Schema::table('sales', fn (Blueprint $table) => $table->dropColumn(['loyalty_earned', 'loyalty_redeemed', 'loyalty_discount']));
        Schema::dropIfExists('loyalty_entries');
        Schema::dropIfExists('loyalty_programs');
    }
};
