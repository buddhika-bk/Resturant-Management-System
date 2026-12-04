<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            $table->string('tier', 20)->default('starter');
        });

        foreach (['growth', 'enterprise'] as $tier) {
            DB::table('plans')->whereRaw('LOWER(TRIM(name)) = ?', [$tier])->update(['tier' => $tier]);
        }
    }

    public function down(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            $table->dropColumn('tier');
        });
    }
};
