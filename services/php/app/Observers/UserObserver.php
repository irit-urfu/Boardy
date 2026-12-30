<?php

namespace App\Observers;

use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class UserObserver
{
    public function saved(User $user): void
    {
        if (! $user->wasChanged('name')) {
            return;
        }

        DB::transaction(function () use ($user) {
            DB::table('outbox_events')->insert([
                'event_id' => (string) Str::uuid(),
                'event_type' => 'user.renamed',
                'payload' => json_encode(['id' => $user->id, 'new_name' => $user->name]),
            ]);
        });
    }
}
