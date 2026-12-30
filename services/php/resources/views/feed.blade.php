@extends('layouts.app')

@section('title', 'Boardy — лента объявлений')

@section('content')
    <h1>Лента объявлений</h1>

    <form action="/" method="GET" class="search-bar">
        <input type="text" name="q" value="{{ request('q') }}" placeholder="Поиск по заголовку или описанию…">
        <button type="submit" class="btn btn-primary">Найти</button>
    </form>

    <div class="card" style="margin-bottom: 22px;">
        <h2>Категории</h2>
        <ul>
            @foreach ($categories as $category)
                <li><a href="/?q={{ $category->name }}">{{ $category->name }}</a></li>
            @endforeach
        </ul>
    </div>

    {!! $feedContent !!}
    <script>
        document.addEventListener('DOMContentLoaded', function() {
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsUrl = `${protocol}//${window.location.host}/api/ws`;
            const ws = new WebSocket(wsUrl);

            ws.onopen = function() {
                console.log('WebSocket connected to', wsUrl);
            };

            ws.onmessage = function(event) {
                try {
                    const data = JSON.parse(event.data);
                    console.log('Received:', data);

                    if (data.type === 'new_ad' && data.ad) {
                        const ad = data.ad;

                        const toast = document.createElement('div');
                        toast.style.cssText = 'position: fixed; top: 20px; right: 20px; background: #28a745; color: white; padding: 15px 20px; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); z-index: 9999; font-family: sans-serif; transition: opacity 0.3s;';
                        toast.innerHTML = `<strong> Новое объявление!</strong><br>${ad.title}<br><b>${Number(ad.price).toLocaleString('ru-RU')} ₽</b>`;
                        document.body.appendChild(toast);

                        setTimeout(() => {
                            toast.style.opacity = '0';
                            setTimeout(() => toast.remove(), 300);
                        }, 5000);

                        const container = document.querySelector('.ad-card')?.parentNode;
                        if (container) {
                            const newCard = document.createElement('div');
                            newCard.className = 'ad-card';
                            newCard.style.borderLeft = '4px solid #28a745';
                            newCard.style.backgroundColor = '#f0fff4';
                            newCard.innerHTML = `
                        <div class="ad-card-main">
                            <h3><a href="/ads/${ad.id}">${ad.title}</a></h3>
                            <div class="meta">Только что · <span class="badge" style="background:#28a745">Новое</span></div>
                        </div>
                        <div class="price">${Number(ad.price).toLocaleString('ru-RU')} ₽</div>
                    `;
                            container.insertBefore(newCard, container.firstChild);
                        }
                    }
                } catch (e) {
                    console.error('WebSocket message parse error:', e);
                }
            };

            ws.onclose = function() {
                console.log('WebSocket disconnected');
            };
        });
    </script>
@endsection
