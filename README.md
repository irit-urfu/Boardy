# Boardy — итоговый стенд

Единый стенд Boardy с накопленными изменениями всех практик курса «Архитектура высоконагруженных систем». Здесь находится работающая система целиком, без разбиения на отдельные версии `labN`.

## Состав системы

- **Laravel / PHP** — пользователи, объявления, сессии, кэш ленты, JWT для комментариев.
- **FastAPI** — CRUD комментариев, WebSocket, кэш и rate limiting.
- **MySQL InnoDB Cluster** — три узла, primary, вторичные узлы и два Router.
- **Redis** — кэш и общие счётчики ограничения частоты.
- **RabbitMQ и transactional outbox** — события, повторные попытки, дедупликация и отдельный relay.
- **Kubernetes / k3d** — replicas, HPA, RollingUpdate, backup, Prometheus, Alertmanager и отказные учения.

## Структура

| Путь | Содержимое |
|---|---|
| `services/php/` | Laravel-приложение и PHPUnit-тесты |
| `services/api/` | FastAPI-приложение и unittest-тесты |
| `infra/` | nginx, MySQL и конфигурация наблюдаемости |
| `stand/k8s/` | Общий набор Kubernetes-манифестов всей системы |
| `stand/bootstrap.sh` | Создание кластера, сборка и полный запуск |
| `stand/deploy.sh` | Повторяемый deploy итогового стенда |
| `stand/*.sh`, `stand/*.mjs`, `stand/*.py` | E2E, нагрузка, failover, restore, мониторинг и проверки событий |
| `stand/evidence/` | Сохранённые результаты проверок |
| `docs/adr/` | Архитектурные решения |
| `.github/workflows/stand-tests.yml` | Модульные тесты, аудит зависимостей и secret scan |

## Запуск в Kubernetes

Нужны Docker, k3d, kubectl и Node.js. Все отказные сценарии запускаются только на изолированном учебном стенде.

```bash
bash stand/bootstrap.sh
node stand/e2e.mjs
```

По умолчанию используются контекст `k3d-boardy-lab9` и адрес `http://127.0.0.1:18090`. Перед чистым развёртыванием необходимы PEM-ключи и переменные секретов из `stand/ensure-secrets.sh`. Для повторного развёртывания используется `bash stand/deploy.sh`.

## Локальный Docker Compose

Скопируйте `services/php/.env.example` в `services/php/.env`, задайте `MYSQL_ROOT_PASSWORD` и `MYSQL_PASSWORD`, затем выполните:

```bash
docker compose up -d --build
docker compose ps
```

Лента: `http://localhost:8080`. API: `http://localhost:8080/api/docs`.

PEM-ключи, `.env`, локальные override-файлы и SQL-дампы в репозитории не хранятся.

## Доказательства

В `stand/evidence/` сохранены JSON/TXT-результаты выбранных прогонов. Последняя проверка Kubernetes — E2E 15/15. Результаты относятся к учебному k3d на одном физическом компьютере, малому набору данных и перечисленным маршрутам. Месячная доступность, exactly-once, внешний backup и устойчивость ко всем отказам этими результатами не доказываются.
