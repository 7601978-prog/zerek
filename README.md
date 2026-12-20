# Зерек — казахская викторина

Весёлая викторина на казахском, русском и английском для одного игрока и для компании: 12 уровней, задание дня, Блиц 60, музыкальная память, «Угадай год», ставки, режимы «По очереди» и «Кнопка», свои наборы вопросов и общая таблица лидеров (по желанию, с именем).

## Структура

- `public/` — сама игра (статический сайт): `index.html`, картинки и шрифт Rubik (OFL) в `assets/`, `funtech.json` и `cover.webp` для портала FUNTECH.
- `public/covers/` — обложки под все экраны и для ссылок, список в `covers.json`; собираются в `~/Developer/covers-lab`.
- `functions/api/lb.js` — таблица лидеров для Cloudflare Pages (`GET/POST/DELETE /api/lb`), база D1 `zerek-scores` (привязка `LB_DB`, см. `wrangler.toml`, схема `schema.sql`).
- `funtech.json` — манифест для портала funtech.kz (SDK v1). ZIP для портала: `python3 tools/build_funtech_zip.py` (берёт `public/`; SDK портала игра подключает сама, когда открыта на funtech.kz).

Таблица лидеров работает так: в Claude — через хранилище артефакта, на Cloudflare Pages — через `/api/lb` и D1, на портале, если игра подключена к сайту («Обновления» в админке), портал передаёт `/api/lb` этому же серверу и таблица общая; в ZIP-пакете видны только свои рекорды. Результаты раундов уходят в портал через `FuntechSDK.submitResult`.

## Деплой на Cloudflare Pages

```bash
npx wrangler d1 execute zerek-scores --remote --file schema.sql   # один раз
npx wrangler pages deploy                                          # из корня репозитория
```

Или подключите репозиторий в Cloudflare Dashboard → Workers & Pages → Pages → Connect to Git: build command пустой, output directory `public`.

## Загрузка на портал FUNTECH

```bash
curl -X POST "https://funtech.kz/api/v1/creator/games/zerek/versions?submit=1" \
  -H "Authorization: Bearer $FUNTECH_TOKEN" -H "Idempotency-Key: zerek-1.0.0" \
  -H "content-type: application/zip" --data-binary @zerek-funtech.zip
```

## Игра с телефонов (комнаты FUNTECH)

На funtech.kz игра работает в комнатах портала (SDK `room`). Телевизор открывает комнату и показывает QR-код,
игроки входят с телефонов. Ведущий (телевизор, а без него телефон, открывший комнату) хранит ход игры и рассылает его
через `room.setState`, телефоны выбирают тему и отвечают через `room.action`. Код: блок «БӨЛМЕ» в `public/index.html`.
