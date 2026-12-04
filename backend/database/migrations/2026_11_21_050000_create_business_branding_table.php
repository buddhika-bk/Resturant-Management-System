<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('business_branding', function (Blueprint $table) {
            $table->foreignId('business_id')->constrained()->cascadeOnDelete();
            $table->primary('business_id');
            $table->longText('logo')->nullable();
            $table->json('theme')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('business_branding');
    }
};
