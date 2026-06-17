# Grom — Telegram-бот магазина игровых ключей

Telegram-бот для продажи игровых ключей с каталогом, балансом, оплатой через Platega и панелью администратора.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — запустить API-сервер и бота (порт 5000)
- `pnpm run typecheck` — полная проверка типов
- `pnpm run build` — typecheck + сборка
- `pnpm --filter @workspace/api-spec run codegen` — регенерация API-хуков и Zod-схем из OpenAPI
- `pnpm --filter @workspace/db run push` — применить изменения схемы БД (только dev)
- Обязательные env: `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`
- Опциональные env: `PLATEGA_MERCHANT_ID`, `PLATEGA_SECRET_KEY` — для пополнения баланса

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Telegram: node-telegram-bot-api (polling)
- Оплата: Platega
- Логирование: Pino
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/api-server/src/bot/` — весь код бота
  - `index.ts` — точка входа, регистрация хендлеров
  - `handlers/user.ts` — каталог, покупки, баланс, промокоды
  - `handlers/admin.ts` — панель администратора
  - `handlers/support.ts` — тикеты поддержки
  - `keyboards.ts` — клавиатуры
  - `state.ts` — FSM-состояния пользователей и админов
  - `db.ts` — re-export из @workspace/db
- `artifacts/api-server/src/services/platega.ts` — интеграция с платёжной системой
- `artifacts/api-server/src/routes/platega-webhook.ts` — вебхук оплаты
- `lib/db/src/schema/` — все таблицы БД

## Architecture decisions

- Состояния диалога хранятся in-memory (Map) — бот работает в одном процессе
- Супер-админ задан хардкодом (SUPER_ADMIN_ID = 7085601013) — дополнительные админы через БД
- Вебхук Platega регистрируется на `/api/platega/webhook`
- Бот запускается через `startBot()` из `src/index.ts` вместе с HTTP-сервером

## Product

- Пользователи: каталог игр → выбор категории → выбор продукта/тарифа → покупка ключа с баланса
- Пополнение баланса через Platega (СБП/карты)
- Промокоды на пополнение баланса
- Поддержка: тикеты через бота, ответы от супер-админа через реплай
- Администратор: добавление категорий, продуктов, тарифов, ключей, промокодов, рассылка, блокировка пользователей

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- После изменения схемы БД обязательно запустить `pnpm --filter @workspace/db run push`
- Бот использует polling — не совместим с несколькими инстансами одновременно
- `node-telegram-bot-api` выдаёт предупреждение о `url.parse()` — это нормально, не баг

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
