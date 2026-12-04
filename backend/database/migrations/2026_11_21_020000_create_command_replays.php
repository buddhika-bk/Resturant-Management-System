<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('command_replays', function (Blueprint $table) {
            $table->id();
            $table->foreignId('business_id')->constrained();
            $table->foreignId('user_id')->constrained();
            $table->string('command_key', 64);
            $table->string('request_digest', 64);
            $table->json('response');
            $table->string('created_at', 30)->index();
            $table->unique(['business_id', 'user_id', 'command_key']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('command_replays');
    }
};
