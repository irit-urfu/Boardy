# Boardy

Рабочий проект Boardy — доска объявлений на Laravel и FastAPI для курса «Архитектура высоконагруженных систем».

## Состав

- **Laravel / PHP** — пользователи, объявления, сессии, кэш ленты, JWT для комментариев.
- **FastAPI** — CRUD комментариев, WebSocket, кэш, rate limiting.
- **MySQL InnoDB Cluster** — primary, вторичные узлы и Router.
- **Redis** — кэш и общие счётчики ограничения частоты.
- **RabbitMQ и transactional outbox** — доставка событий с повторными попытками и дедупликацией.
- **Kubernetes / k3d** — replicas, HPA, RollingUpdate, backup, мониторинг и отказные учения.

## Структура

| Путь | Содержимое |
|---|---|
| `services/php/` | Laravel-приложение и PHPUnit-тесты |
| `services/api/` | FastAPI-приложение и unittest-тесты |
| `infra/` | nginx, MySQL, наблюдаемость и конфигурация |
| `lab/lab0/` … `lab/lab8/` | Задания, методички и руководства начальных практик |
| `lab/lab9/` | Kubernetes, deploy, E2E, учения отказов, задание и методичка |
| `lab/lab10/` | RabbitMQ, проверка, задание и методичка |
| `lab/lab11/` | HA MySQL, backup/restore, мониторинг, outbox, задание и методичка |
| `lab/lab12/` | Нагрузка, rate limits, результаты проверок, задание и методичка |
| `docs/adr/` | Записанные архитектурные решения |
| `.github/workflows/lab12.yml` | Модульные тесты, аудит зависимостей и secret scan |

## Локальный запуск

Нужны Docker и Docker Compose. Скопируйте `services/php/.env.example` в `services/php/.env`, задайте `MYSQL_ROOT_PASSWORD` и `MYSQL_PASSWORD`, затем выполните:

```bash
docker compose up -d --build
docker compose ps
```

Лента: `http://localhost:8080`. API: `http://localhost:8080/api/docs`.

PEM-ключи, `.env`, локальные override-файлы и SQL-дампы не хранятся в репозитории. Для Kubernetes используйте сценарии `lab/lab9/bootstrap.sh` и `lab/lab9/deploy.sh` на изолированном учебном k3d-стенде; перед чистым развёртыванием задайте переменные из `lab/lab11/ensure-secrets.sh`.

## Проверки

В `lab/lab*/evidence/` сохранены JSON/TXT-результаты выбранных прогонов. Они относятся к учебному k3d на одном физическом компьютере, малому набору данных и перечисленным маршрутам. Месячная доступность, exactly-once, внешний backup и устойчивость ко всем отказам этими результатами не доказываются.
