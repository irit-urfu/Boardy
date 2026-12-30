@extends('layouts.app')

@section('title', $ad->title.' — Boardy')

@section('content')
    <div class="card">
        <div class="ad-detail-header">
            <div>
                <h1 style="margin-bottom: 6px;">{{ $ad->title }}</h1>
                <div class="meta">
                    {{ $ad->user->name ?? 'Неизвестный автор' }}
                    · {{ $ad->created_at->format('d.m.Y H:i') }}
                    @if ($ad->category)
                        · <span class="badge {{ \App\Support\CategoryStyle::cssClass($ad->category->slug) }}">{{ $ad->category->name }}</span>
                    @endif
                </div>
            </div>
            <div class="price">{{ number_format((float) $ad->price, 2, ',', ' ') }} ₽</div>
        </div>

        <p>{{ $ad->description }}</p>
    </div>

    <div class="card" style="margin-top: 22px;" id="comments" data-ad-id="{{ $ad->id }}">
        <h2>Комментарии</h2>
        <div id="comments-list"></div>
        <p id="comment-error" class="text-danger" role="alert"></p>

        @auth
            <form id="comment-form" style="margin-top: 18px;">
                <div class="field">
                    <label for="comment-body">Ваш комментарий</label>
                    <textarea id="comment-body" required></textarea>
                </div>
                <button type="submit" class="btn btn-primary">Отправить</button>
            </form>
        @else
            <p class="muted" style="margin-top: 14px;">
                <a href="/login">Войдите</a>, чтобы комментировать.
            </p>
        @endauth
    </div>
    <script src="/js/comments.js"></script>
@endsection
