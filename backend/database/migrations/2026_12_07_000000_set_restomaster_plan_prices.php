<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** Fixed annual prices for subscription plans, and the RestoMaster package prices (LKR, minor units). */
return new class extends Migration
{
    private const PRICES = [
        'starter' => [499900, 4999800],
        'growth' => [999900, 9999900],
        'enterprise' => [1499900, 14999900],
    ];

    public function up(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            $table->unsignedBigInteger('annual_price')->nullable();
        });
        foreach (self::PRICES as $tier => [$monthly, $annual]) {
            DB::table('plans')->where('tier', $tier)->where('price', '>', 0)->update(['price' => $monthly, 'annual_price' => $annual]);
        }
    }

    public function down(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            $table->dropColumn('annual_price');
        });
    }
};
