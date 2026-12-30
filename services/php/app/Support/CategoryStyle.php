<?php

namespace App\Support;

class CategoryStyle
{
    private const MAP = [
        'auto'        => 'badge-auto',
        'realty'      => 'badge-realty',
        'jobs'        => 'badge-jobs',
        'electronics' => 'badge-electronics',
    ];

    public static function cssClass(?string $slug): string
    {
        return self::MAP[$slug] ?? 'badge-default';
    }
}
