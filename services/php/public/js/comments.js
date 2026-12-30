document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('comments');
    const adId = Number(root.dataset.adId);
    const list = document.getElementById('comments-list');
    const form = document.getElementById('comment-form');
    const bodyInput = document.getElementById('comment-body');
    const error = document.getElementById('comment-error');
    let token = null;

    function showError(message) {
        error.textContent = message;
    }

    function commentNode(comment) {
        const item = document.createElement('div');
        item.className = 'comment';
        item.dataset.commentId = comment.id;
        const meta = document.createElement('div');
        meta.className = 'meta';
        meta.textContent = `${comment.author_name} · ${comment.created_at}`;
        const body = document.createElement('div');
        body.textContent = comment.body;
        item.append(meta, body);
        if (token) {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.textContent = 'Изменить';
            edit.className = 'btn btn-secondary';
            edit.addEventListener('click', async () => {
                const updated = prompt('Новый комментарий', comment.body);
                if (updated === null) return;
                const response = await fetch(`/api/comments/${comment.id}`, {
                    method: 'PUT',
                    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ body: updated }),
                });
                if (!response.ok) showError(`Ошибка изменения: ${response.status}`);
            });
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = 'Удалить';
            remove.className = 'btn btn-danger';
            remove.addEventListener('click', async () => {
                const response = await fetch(`/api/comments/${comment.id}`, {
                    method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
                });
                if (!response.ok) showError(`Ошибка удаления: ${response.status}`);
            });
            item.append(edit, remove);
        }
        return item;
    }

    async function loadComments() {
        const response = await fetch(`/api/ads/${adId}/comments`);
        if (!response.ok) {
            showError(`Ошибка загрузки: ${response.status}`);
            return;
        }
        const data = await response.json();
        list.replaceChildren();
        if (!data.items.length) {
            const empty = document.createElement('p');
            empty.className = 'muted';
            empty.textContent = 'Комментариев пока нет.';
            list.append(empty);
        } else {
            for (const comment of data.items) list.append(commentNode(comment));
        }
    }

    if (form) {
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const response = await fetch(`/api/ads/${adId}/comments`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ body: bodyInput.value }),
            });
            if (!response.ok) {
                showError(`Ошибка отправки: ${response.status}`);
                return;
            }
            bodyInput.value = '';
            showError('');
        });
    }

    async function connectWebSocket() {
        const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const socket = new WebSocket(`${scheme}://${window.location.host}/api/ws`);
        socket.onmessage = event => {
            const message = JSON.parse(event.data);
            if (['new_comment', 'update_comment', 'delete_comment', 'user_renamed'].includes(message.type)) {
                loadComments();
            }
        };
        socket.onclose = () => window.setTimeout(connectWebSocket, 2000);
    }

    async function init() {
        if (form) {
            const response = await fetch('/comments/token');
            if (response.ok) token = (await response.json()).access_token;
        }
        await loadComments();
        connectWebSocket();
    }

    init();
});
