<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('businesses', function (Blueprint $table) {
            $table->string('trial_ends_at', 30)->nullable();
            $table->unsignedBigInteger('trial_paid_invoice_id')->nullable()->unique();
        });
    }

    public function down(): void
    {
        Schema::table('businesses', function (Blueprint $table) {
            $table->dropUnique(['trial_paid_invoice_id']);
            $table->dropColumn(['trial_ends_at', 'trial_paid_invoice_id']);
        });
    }
};
