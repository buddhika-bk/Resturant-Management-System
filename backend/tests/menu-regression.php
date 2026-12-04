<?php

declare(strict_types=1);

// Menu: Food and Beverages sections, recipe costs, portions, low-ingredient alerts, and bottled stock received from suppliers.
$menu = request('GET', "/tenant/menu?storeId=$restaurantStoreId", null, $bookToken);
$food = collect($menu['food'])->keyBy('id');
check(isset($food[$biryani['id']]) && $food[$biryani['id']]['kind'] === 'made' && count($food[$biryani['id']]['recipe']) === 2, 'The recipe item is missing from the food menu.');
$dish = $food[$biryani['id']];
check($dish['cost'] === array_sum(array_column($dish['recipe'], 'lineCost')) && $dish['margin'] === $dish['price'] - $dish['cost'], 'The food menu cost does not add up its ingredients.');
check($dish['portions'] === min(array_column($dish['recipe'], 'portions')), 'Menu portions do not follow the scarcest ingredient.');
$alert = collect($menu['alerts'])->firstWhere('productId', $biryani['id']);
check($alert && collect($alert['ingredients'])->contains('name', 'Chicken') && $dish['status'] === 'low', 'No low-ingredient alert was raised for chicken: '.json_encode($menu['alerts']));
check(collect($menu['ingredients'])->contains('name', 'Basmati rice') && ! collect($menu['food'])->contains('id', $rice['id']), 'Ingredients should be listed for recipes but not on the menu.');

$ginger = request('POST', '/tenant/products', ['name' => 'Ginger beer 330 ml', 'sku' => 'BEV-GINGER', 'type' => 'product', 'category' => 'Soft drinks',
    'price' => 35000, 'cost' => 18000, 'taxBps' => 0, 'lowStock' => 6, 'stock' => 12, 'storeId' => $restaurantStoreId], $bookToken, 201);
check($ginger['menuSection'] === 'beverage', 'A soft drink was not placed on the beverages menu.');
$special = request('POST', '/tenant/products', ['name' => 'Chef special rice', 'sku' => 'MENU-SPECIAL', 'type' => 'recipe', 'category' => 'Specials', 'menuSection' => 'food',
    'price' => 120000, 'taxBps' => 0, 'recipe' => [['ingredientId' => $rice['id'], 'qty' => 0.3]]], $bookToken, 201);
check($special['menuSection'] === 'food', 'The menu section was not saved.');
request('POST', '/tenant/products', ['name' => 'Bad section', 'sku' => 'BAD-SECTION', 'type' => 'product', 'price' => 1, 'menuSection' => 'dessert'], $bookToken, 422);
request('POST', '/tenant/goods-receipts', ['supplierId' => $supplier['id'], 'storeId' => $restaurantStoreId, 'date' => $today,
    'lines' => [['productId' => $ginger['id'], 'quantity' => 24, 'unitCost' => 20000]]], $bookToken, 201, 'grn-ginger');

$menu = request('GET', "/tenant/menu?storeId=$restaurantStoreId", null, $bookToken);
$drink = collect($menu['beverages'])->firstWhere('id', $ginger['id']);
check($drink && $drink['kind'] === 'stocked' && $drink['stock'] === 36 && $drink['lowStock'] === 6 && $drink['status'] === 'available'
    && $drink['lastPurchase']['unitCost'] === 20000 && $drink['lastPurchase']['supplier'] === 'Lanka Fresh Produce' && $drink['cost'] === 19333,
    'The beverage did not show received stock, buy price or supplier: '.json_encode($drink));
check(collect($menu['food'])->contains('id', $special['id']) && ! collect($menu['beverages'])->contains('id', $special['id']), 'Menu sections were mixed up.');
request('GET', '/tenant/menu', null, $chefToken, 403);

fwrite(STDOUT, "PASS: food and beverage menus, recipe costs and portions, low-ingredient alerts, and supplier-received beverage stock.\n");
