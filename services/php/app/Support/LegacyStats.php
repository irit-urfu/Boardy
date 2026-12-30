<?php

namespace App\Support;

class LegacyStats
{

    public static function adsCount(): int
    {
        return Ad::count();
    }
}
