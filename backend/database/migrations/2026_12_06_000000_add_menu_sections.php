<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** Splits sellable items into the Food menu and the Beverages menu. Ingredients and services have no section. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('products', function (Blueprint $table) {
            $table->string('menu_section', 20)->nullable();
        });
        foreach (DB::table('products')->where('type', '<>', 'service')->get(['id', 'type', 'category', 'name', 'ingredient']) as $product) {
            if ($product->ingredient) {
                continue;
            }
            DB::table('products')->where('id', $product->id)->update(['menu_section' => \App\Menu::guessSection($product->category, $product->type, $product->name)]);
        }
    }

    public function down(): void
    {
        Schema::table('products', function (Blueprint $table) {
            $table->dropColumn('menu_section');
        });
    }
};
