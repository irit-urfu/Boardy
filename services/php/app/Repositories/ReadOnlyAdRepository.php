<?php

namespace App\Repositories;

use App\Models\Ad;

class ReadOnlyAdRepository extends EloquentAdRepository
{
    public function save(Ad $ad): Ad
    {

    }

    public function delete(int $id): void
    {

    }
}
