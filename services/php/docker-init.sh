#!/bin/sh
set -eu

chown -R www-data:www-data storage bootstrap/cache

[ -f .env ] || cp .env.example .env
[ -f vendor/autoload.php ] || composer install --no-interaction --prefer-dist --no-progress
php bin/generate-comment-jwt-key.php

until php -r "try { new PDO('mysql:host=mysql;dbname=boardy','boardy','boardy'); } catch (Exception \$e) { exit(1); }" 2>/dev/null; do
  sleep 2
done

if ! grep -q '^APP_KEY=base64:' .env; then
  php artisan key:generate --force
fi
php artisan migrate --force
php artisan db:seed --force
