<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    private const QUANTITIES = [
        'products' => 'low_stock',
        'inventory_balances' => 'quantity',
        'stock_movements' => 'quantity',
        'sale_items' => 'qty',
        'refund_items' => 'qty',
    ];

    public function up(): void
    {
        foreach (self::QUANTITIES as $table => $column) {
            DB::table($table)->update([$column => DB::raw("$column * 1000")]);
        }
    }

    public function down(): void
    {
        foreach (self::QUANTITIES as $table => $column) {
            if (DB::table($table)->whereRaw("$column % 1000 <> 0")->exists()) {
                throw new RuntimeException('Fractional inventory quantities cannot be rolled back to whole units.');
            }
        }
        foreach (self::QUANTITIES as $table => $column) {
            DB::table($table)->update([$column => DB::raw("$column / 1000")]);
        }
    }
};
