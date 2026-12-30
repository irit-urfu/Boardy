<?php

$directory = '/keys';
$privatePath = $directory.'/comments-private.pem';
$publicPath = $directory.'/comments-public.pem';

if (! is_dir($directory) && ! mkdir($directory, 0755, true) && ! is_dir($directory)) {
    throw new RuntimeException('Cannot create key directory');
}
chmod($directory, 0755);

$lock = fopen($directory.'/.key-generation.lock', 'c');
flock($lock, LOCK_EX);

try {
    if (file_exists($privatePath) && file_exists($publicPath)) {
        return;
    }

    $key = openssl_pkey_new([
        'private_key_type' => OPENSSL_KEYTYPE_RSA,
        'private_key_bits' => 2048,
    ]);
    if ($key === false || ! openssl_pkey_export($key, $private)) {
        throw new RuntimeException('Cannot generate RSA key');
    }
    $details = openssl_pkey_get_details($key);
    file_put_contents($privatePath, $private, LOCK_EX);
    file_put_contents($publicPath, $details['key'], LOCK_EX);
    chown($privatePath, 33);
    chgrp($privatePath, 33);
    chmod($privatePath, 0600);
    chmod($publicPath, 0644);
} finally {
    flock($lock, LOCK_UN);
    fclose($lock);
}
