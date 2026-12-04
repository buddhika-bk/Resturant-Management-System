<?php

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;

Artisan::command('mint:lease-key {--openssl-config= : Optional path to openssl.cnf}', function () {
    $path = config('pos.lease_key_path');
    if (file_exists($path)) {
        $this->info('Offline signing key already exists.');
        return 0;
    }
    $options = ['private_key_bits' => 3072, 'private_key_type' => OPENSSL_KEYTYPE_RSA];
    if ($this->option('openssl-config')) {
        $options['config'] = $this->option('openssl-config');
    }
    $privateKey = openssl_pkey_new($options);
    if (! $privateKey || ! openssl_pkey_export($privateKey, $key, null, $options)) {
        $this->error('OpenSSL could not generate an RSA key. Set OPENSSL_CONF or pass --openssl-config=PATH.');
        return 1;
    }
    $previousMask = umask(0077);
    try {
        if (! file_put_contents($path, $key, LOCK_EX)) {
            $this->error('The key file could not be written.');
            return 1;
        }
    } finally {
        umask($previousMask);
    }
    $this->info('Offline signing key created.');
    return 0;
})->purpose('Generate the local RSA key used to authorize offline POS checkout');

Artisan::command('mint:admin', function () {
    $name = trim((string) $this->ask('Platform administrator name'));
    $email = strtolower(trim((string) $this->ask('Platform administrator email')));
    if ($name === '' || strlen($name) > 120 || ! filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 254) {
        $this->error('Enter a valid name and email address.');
        return 1;
    }
    if (DB::table('users')->where('scope', 'platform')->where('email', $email)->exists()) {
        $this->error('A platform account already exists for that email address.');
        return 1;
    }
    $password = (string) $this->secret('Password (at least 14 characters)', false);
    $confirmation = (string) $this->secret('Confirm password', false);
    if (strlen($password) < 14 || strlen($password) > 72 || ! hash_equals($password, $confirmation)) {
        $this->error('Use a matching password between 14 and 72 bytes.');
        return 1;
    }
    DB::table('users')->insert([
        'scope' => 'platform', 'name' => $name, 'email' => $email,
        'password' => password_hash($password, PASSWORD_DEFAULT), 'role' => 'super_admin', 'active' => true,
    ]);
    $this->info('Platform administrator created.');
    return 0;
})->purpose('Create a platform administrator with an interactive password prompt');
