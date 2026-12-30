@if ($ads->isEmpty())
    <div class="empty-state">
        <p>Объявлений пока нет.</p>
    </div>
@else
    @foreach ($ads as $ad)
        <div class="ad-card">
            <div class="ad-card-main">
                <h3><a href="/ads/{{ $ad->id }}">{{ $ad->title }}</a></h3>
                <div class="meta">
                    {{ $ad->user->name ?? 'Неизвестный автор' }}
                    · {{ $ad->created_at->format('d.m.Y H:i') }}
                    @if ($ad->category)
                        · <span class="badge">{{ $ad->category->name }}</span>
                    @endif
                </div>
            </div>
            <div class="price">{{ number_format((float) $ad->price, 2, ',', ' ') }} ₽</div>
        </div>
    @endforeach

    <div class="pagination-wrap">
        {{ $ads->links('pagination::bootstrap-5') }}
    </div>
@endif
