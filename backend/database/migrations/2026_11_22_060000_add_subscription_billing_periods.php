<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            $table->unsignedTinyInteger('annual_discount_percent')->default(15);
        });
        Schema::table('businesses', function (Blueprint $table) {
            $table->string('billing_period', 12)->default('monthly');
        });
        Schema::table('invoices', function (Blueprint $table) {
            $table->foreignId('subscription_plan_id')->nullable()->constrained('plans');
            $table->string('subscription_plan_name', 100)->nullable();
            $table->string('billing_period', 12)->nullable();
            $table->unsignedBigInteger('base_amount')->nullable();
            $table->unsignedBigInteger('discount_amount')->nullable();
            $table->string('subscription_paid_through', 30)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('invoices', function (Blueprint $table) {
            $table->dropConstrainedForeignId('subscription_plan_id');
            $table->dropColumn(['subscription_plan_name', 'billing_period', 'base_amount', 'discount_amount', 'subscription_paid_through']);
        });
        Schema::table('businesses', function (Blueprint $table) {
            $table->dropColumn('billing_period');
        });
        Schema::table('plans', function (Blueprint $table) {
            $table->dropColumn('annual_discount_percent');
        });
    }
};
