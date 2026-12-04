<?php

return [
    'lease_key_path' => env('LEASE_PRIVATE_KEY_PATH', storage_path('app/pos-lease.pem')),
    'token_hours' => (int) env('POS_TOKEN_HOURS', 12),
    'grace_days' => (int) env('POS_GRACE_DAYS', 7),
    'cash_variance_minor' => (int) env('POS_CASH_VARIANCE_MINOR', 100),
    'demo_templates' => env('POS_DEMO_TEMPLATES'),
];
