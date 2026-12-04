<?php

namespace Database\Seeders;

/**
 * Demo restaurant types offered by "Try the demo".
 *
 * ingredients: [key, name, unit, cost in LKR per unit, stock on hand, low-stock level]
 * menu:        [name, category, price in LKR, [ingredient key => quantity used per portion]] (recipe items, sent to the kitchen)
 * products:    [name, category, price in LKR, cost in LKR, stock on hand] (ready-to-sell items, not sent to the kitchen)
 * service:     'dine_in' or 'takeaway', the most common order type for the sample sales
 * suppliers:   [name, contact person, category, phone, payment terms in days, [ingredient keys supplied]]
 */
final class RetailDemoCatalogue
{
    public const OPTIONS = [
        'family-restaurant' => [
            'name' => 'Restaurant', 'businessName' => 'Spice Garden Restaurant', 'prefix' => 'SG', 'service' => 'dine_in',
            'description' => 'Rice and curry, kottu, hoppers and fried rice with a full kitchen display.',
            'ingredients' => [
                ['rice', 'Samba rice', 'kg', 260, 45, 10], ['basmati', 'Basmati rice', 'kg', 750, 18, 5],
                ['chicken', 'Chicken', 'kg', 1650, 22, 5], ['fish', 'Tuna fish', 'kg', 2200, 9, 3],
                ['dhal', 'Red dhal', 'kg', 480, 12, 3], ['coconut', 'Coconut milk', 'l', 650, 10, 3],
                ['onion', 'Big onions', 'kg', 380, 14, 3], ['oil', 'Coconut oil', 'l', 900, 2.5, 4],
                ['flour', 'Wheat flour', 'kg', 240, 30, 6], ['egg', 'Eggs', 'pcs', 55, 210, 40],
                ['veg', 'Mixed vegetables', 'kg', 450, 16, 4], ['spice', 'Curry spices', 'kg', 2400, 4, 1],
            ],
            'menu' => [
                ['Chicken rice and curry', 'Rice and curry', 950, ['rice' => .25, 'chicken' => .15, 'coconut' => .08, 'onion' => .03, 'spice' => .01, 'veg' => .1]],
                ['Fish rice and curry', 'Rice and curry', 1050, ['rice' => .25, 'fish' => .15, 'coconut' => .08, 'onion' => .03, 'spice' => .01, 'veg' => .1]],
                ['Vegetable rice and curry', 'Rice and curry', 650, ['rice' => .25, 'dhal' => .06, 'coconut' => .08, 'veg' => .18, 'spice' => .008]],
                ['Chicken biryani', 'Biryani and fried rice', 1450, ['basmati' => .25, 'chicken' => .2, 'onion' => .05, 'oil' => .03, 'spice' => .012]],
                ['Egg fried rice', 'Biryani and fried rice', 850, ['basmati' => .22, 'egg' => 2, 'veg' => .08, 'oil' => .03]],
                ['Chicken kottu', 'Kottu', 1150, ['flour' => .15, 'chicken' => .15, 'egg' => 1, 'veg' => .1, 'oil' => .03, 'spice' => .006]],
                ['Cheese kottu', 'Kottu', 1350, ['flour' => .15, 'egg' => 2, 'veg' => .1, 'oil' => .03]],
                ['Egg hoppers (3)', 'Hoppers', 420, ['flour' => .12, 'coconut' => .1, 'egg' => 3]],
                ['Dhal curry', 'Sides', 250, ['dhal' => .08, 'coconut' => .05, 'onion' => .02]],
            ],
            'products' => [
                ['Mineral water 1 L', 'Beverages', 200, 120, 48], ['Soft drink 400 ml', 'Beverages', 260, 170, 36],
                ['Curd and treacle', 'Desserts', 450, 280, 14],
            ],
            'suppliers' => [
                ['Ceylon Rice Mills', 'Sunil Rathnayake', 'Dry goods', '0112 456 781', 30, ['rice', 'basmati', 'dhal', 'flour', 'spice']],
                ['Fresh Catch Seafood', 'Mahesh Fernando', 'Meat and fish', '0773 210 455', 7, ['chicken', 'fish', 'egg']],
                ['Green Valley Vegetables', 'Ruwani Perera', 'Vegetables', '0714 889 012', 0, ['veg', 'onion', 'coconut', 'oil']],
            ],
            'employees' => [['Head chef', 'Kitchen', 110000], ['Cook', 'Kitchen', 65000], ['Steward', 'Service', 45000]],
        ],
        'bar-restaurant' => [
            'name' => 'Bar and restaurant', 'businessName' => 'Harbour Lights Bar & Grill', 'prefix' => 'HL', 'service' => 'dine_in',
            'description' => 'Bites, grills, cocktails and bottled drinks served to tables.',
            'ingredients' => [
                ['chicken', 'Chicken', 'kg', 1650, 18, 5], ['prawns', 'Prawns', 'kg', 3600, 7, 2],
                ['cuttlefish', 'Cuttlefish', 'kg', 2900, 6, 2], ['potato', 'Potatoes', 'kg', 420, 25, 5],
                ['onion', 'Big onions', 'kg', 380, 12, 3], ['capsicum', 'Capsicum', 'kg', 900, 4, 1],
                ['oil', 'Frying oil', 'l', 780, 14, 4], ['flour', 'Batter flour', 'kg', 300, 10, 2],
                ['arrack', 'Coconut arrack', 'l', 4200, 9, 2], ['gin', 'Dry gin', 'l', 7800, 4, 1],
                ['vodka', 'Vodka', 'l', 7200, 0.6, 1], ['tonic', 'Tonic water', 'l', 520, 20, 5],
                ['soda', 'Soda water', 'l', 260, 24, 6], ['lime', 'Limes', 'pcs', 25, 160, 30],
                ['syrup', 'Sugar syrup', 'l', 400, 5, 1], ['mint', 'Fresh mint', 'kg', 1800, 1.5, .3],
            ],
            'menu' => [
                ['Devilled chicken', 'Bites', 1650, ['chicken' => .25, 'onion' => .06, 'capsicum' => .05, 'oil' => .03]],
                ['Hot butter cuttlefish', 'Bites', 1950, ['cuttlefish' => .25, 'flour' => .06, 'oil' => .08, 'onion' => .03]],
                ['Garlic prawns', 'Bites', 2450, ['prawns' => .22, 'oil' => .03, 'onion' => .03]],
                ['Chicken wings (8)', 'Grill', 1450, ['chicken' => .35, 'oil' => .02]],
                ['French fries', 'Sides', 750, ['potato' => .3, 'oil' => .06]],
                ['Arrack sour', 'Cocktails', 1350, ['arrack' => .06, 'lime' => 1, 'syrup' => .02, 'soda' => .05]],
                ['Mojito', 'Cocktails', 1650, ['arrack' => .05, 'lime' => 1, 'mint' => .01, 'syrup' => .02, 'soda' => .1]],
                ['Gin and tonic', 'Cocktails', 1750, ['gin' => .05, 'tonic' => .15, 'lime' => .5]],
                ['Vodka lime soda', 'Cocktails', 1550, ['vodka' => .05, 'soda' => .15, 'lime' => 1]],
            ],
            'products' => [
                ['Lager beer 625 ml', 'Beer', 950, 640, 96], ['Strong beer 625 ml', 'Beer', 1050, 700, 60],
                ['Soft drink 400 ml', 'Soft drinks', 300, 170, 40], ['Mineral water 1 L', 'Soft drinks', 250, 120, 36],
            ],
            'suppliers' => [
                ['Island Beverages Distributors', 'Chathura Silva', 'Beverages and spirits', '0112 774 300', 30, ['arrack', 'gin', 'vodka', 'tonic', 'soda', 'syrup']],
                ['Fresh Catch Seafood', 'Mahesh Fernando', 'Meat and fish', '0773 210 455', 7, ['chicken', 'prawns', 'cuttlefish']],
                ['Green Valley Vegetables', 'Ruwani Perera', 'Vegetables', '0714 889 012', 0, ['potato', 'onion', 'capsicum', 'lime', 'mint', 'oil', 'flour']],
            ],
            'employees' => [['Bar manager', 'Bar', 95000], ['Bartender', 'Bar', 60000], ['Grill cook', 'Kitchen', 62000]],
        ],
        'juice-bar' => [
            'name' => 'Juice bar', 'businessName' => 'Fresh Squeeze Juice Bar', 'prefix' => 'FS', 'service' => 'takeaway',
            'description' => 'Fresh fruit juices, smoothies and fruit bowls made to order.',
            'ingredients' => [
                ['mango', 'Mangoes', 'kg', 650, 20, 5], ['pineapple', 'Pineapples', 'kg', 380, 18, 4],
                ['watermelon', 'Watermelon', 'kg', 180, 30, 6], ['papaya', 'Papaya', 'kg', 260, 14, 3],
                ['avocado', 'Avocados', 'kg', 900, 8, 2], ['banana', 'Bananas', 'kg', 320, 12, 3],
                ['strawberry', 'Strawberries', 'kg', 2800, 1.5, 2], ['orange', 'Oranges', 'kg', 950, 10, 3],
                ['lime', 'Limes', 'pcs', 25, 120, 30], ['milk', 'Fresh milk', 'l', 480, 16, 4],
                ['yoghurt', 'Plain yoghurt', 'kg', 850, 6, 2], ['sugar', 'Sugar', 'kg', 300, 8, 2],
                ['honey', 'Bee honey', 'kg', 3200, 2, .5], ['icecream', 'Vanilla ice cream', 'l', 1400, 6, 2],
            ],
            'menu' => [
                ['Mango juice', 'Fresh juices', 550, ['mango' => .3, 'sugar' => .02]],
                ['Pineapple juice', 'Fresh juices', 450, ['pineapple' => .35, 'sugar' => .015]],
                ['Watermelon juice', 'Fresh juices', 400, ['watermelon' => .45, 'lime' => .5]],
                ['Papaya lime juice', 'Fresh juices', 420, ['papaya' => .3, 'lime' => 1, 'sugar' => .015]],
                ['Fresh orange juice', 'Fresh juices', 750, ['orange' => .5]],
                ['Avocado smoothie', 'Smoothies', 750, ['avocado' => .2, 'milk' => .2, 'sugar' => .025]],
                ['Banana strawberry smoothie', 'Smoothies', 850, ['banana' => .15, 'strawberry' => .08, 'yoghurt' => .1, 'honey' => .015]],
                ['Mango lassi', 'Smoothies', 650, ['mango' => .2, 'yoghurt' => .15, 'sugar' => .02]],
                ['Fruit salad with ice cream', 'Fruit bowls', 700, ['papaya' => .1, 'pineapple' => .1, 'banana' => .08, 'icecream' => .1]],
            ],
            'products' => [
                ['King coconut', 'Natural drinks', 250, 140, 40], ['Mineral water 500 ml', 'Natural drinks', 120, 70, 48],
            ],
            'suppliers' => [
                ['Tropical Fruit Collectors', 'Asanka Jayawardena', 'Fruit', '0778 552 190', 0, ['mango', 'pineapple', 'watermelon', 'papaya', 'avocado', 'banana', 'orange', 'lime']],
                ['Highland Dairy', 'Nadeesha Wickramasinghe', 'Dairy', '0812 233 901', 14, ['milk', 'yoghurt', 'icecream']],
                ['City Wholesale Stores', 'Imran Hassan', 'Dry goods', '0112 690 455', 30, ['sugar', 'honey', 'strawberry']],
            ],
            'employees' => [['Juice bar supervisor', 'Front office', 70000], ['Juice maker', 'Preparation', 48000]],
        ],
        'cafe' => [
            'name' => 'Café or coffee shop', 'businessName' => 'Bean & Brew Café', 'prefix' => 'BB', 'service' => 'takeaway',
            'description' => 'Espresso drinks, Ceylon tea, sandwiches and bakes for dine-in or takeaway.',
            'ingredients' => [
                ['coffee', 'Coffee beans', 'kg', 6500, 6, 1.5], ['milk', 'Fresh milk', 'l', 480, 28, 8],
                ['tea', 'Ceylon tea leaves', 'kg', 2600, 2, .5], ['sugar', 'Sugar', 'kg', 300, 6, 2],
                ['cocoa', 'Cocoa powder', 'kg', 3800, 1.2, .3], ['syrup', 'Caramel syrup', 'l', 2400, 1.5, .4],
                ['cream', 'Whipping cream', 'l', 1900, 2.5, .5], ['icecream', 'Vanilla ice cream', 'l', 1400, 4, 1],
                ['bread', 'Sandwich bread slices', 'pcs', 18, 160, 30], ['chicken', 'Roast chicken', 'kg', 2400, 4, 1],
                ['cheese', 'Cheddar cheese', 'kg', 4200, 2.5, .5], ['butter', 'Butter', 'kg', 2800, 0.4, .5],
                ['egg', 'Eggs', 'pcs', 55, 90, 20], ['flour', 'Cake flour', 'kg', 320, 10, 2],
            ],
            'menu' => [
                ['Espresso', 'Coffee', 450, ['coffee' => .018]],
                ['Cappuccino', 'Coffee', 750, ['coffee' => .018, 'milk' => .15, 'sugar' => .01]],
                ['Café latte', 'Coffee', 800, ['coffee' => .018, 'milk' => .22, 'sugar' => .01]],
                ['Iced caramel latte', 'Coffee', 950, ['coffee' => .018, 'milk' => .2, 'syrup' => .025, 'cream' => .02]],
                ['Hot chocolate', 'Other drinks', 700, ['cocoa' => .025, 'milk' => .25, 'sugar' => .015]],
                ['Ceylon milk tea', 'Other drinks', 350, ['tea' => .005, 'milk' => .12, 'sugar' => .015]],
                ['Chicken cheese sandwich', 'Food', 1150, ['bread' => 2, 'chicken' => .08, 'cheese' => .03, 'butter' => .01]],
                ['Cheese omelette toast', 'Food', 850, ['bread' => 2, 'egg' => 2, 'cheese' => .02, 'butter' => .01]],
                ['Chocolate brownie', 'Bakes', 550, ['flour' => .04, 'cocoa' => .015, 'butter' => .025, 'egg' => .5, 'sugar' => .03]],
            ],
            'products' => [
                ['Butter cookie pack', 'Packaged', 650, 380, 24], ['Mineral water 500 ml', 'Packaged', 150, 70, 36],
            ],
            'suppliers' => [
                ['Uva Highlands Coffee Roasters', 'Dinesh Kumar', 'Coffee and tea', '0552 224 810', 30, ['coffee', 'tea', 'cocoa', 'syrup']],
                ['Highland Dairy', 'Nadeesha Wickramasinghe', 'Dairy', '0812 233 901', 14, ['milk', 'cream', 'icecream', 'butter', 'cheese']],
                ['Golden Crust Bakery Supplies', 'Priyanka de Silva', 'Bakery and dry goods', '0112 867 340', 14, ['bread', 'flour', 'sugar', 'egg', 'chicken']],
            ],
            'employees' => [['Café supervisor', 'Front office', 75000], ['Barista', 'Coffee bar', 55000], ['Baker', 'Kitchen', 58000]],
        ],
    ];
}
