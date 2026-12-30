<?php

namespace App\Http\Controllers;

use App\Support\LegacyStats;

class StatsController extends Controller
{
    public function index()
    {
        $comment = Comment::with('ad.user')->latest()->first();
        $lastCommentAuthor = $comment?->ad?->user?->name;

        return response()->json([
            'ads_count' => LegacyStats::adsCount(),
            'last_comment_author' => $lastCommentAuthor,
        ]);
    }
}
