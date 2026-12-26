# Совместимость форматов

Проверка форматов файлов Cookiess с распространёнными расширениями и инструментами.
Проверяется обмен файлами; строки заголовка `Cookie:` и `Set-Cookie:` не являются форматом файла и не поддерживаются.

## Экспорт

| Что экспортируется | Формат | Кто читает |
| --- | --- | --- |
| Универсальный JSON (по умолчанию) | Массив объектов cookie как в Cookie-Editor | Cookie-Editor (Chrome и Firefox), EditThisCookie и V3, конвертеры и большинство расширений с JSON-импортом |
| Netscape `cookies.txt` | Заголовок Netscape, 7 tab-полей, `#HttpOnly_`, срок `0` для session | curl, wget, yt-dlp, Python `MozillaCookieJar`, Get cookies.txt LOCALLY, Cookie-Editor, EditThisCookie V3 |

Универсальный JSON не использует проприетарную обёртку. В каждом объекте есть `name`, `value`, `domain`, `path`, `hostOnly`, `secure`, `httpOnly`, `sameSite`, `session`; для постоянных cookie добавляется `expirationDate`, для partitioned — полный `partitionKey`. Как и Cookie-Editor, экспорт пишет `storeId: null` и `sameSite: null` для Unspecified. Хранилище не переносится: при импорте Chrome использует store текущей вкладки.

`cookies.txt` не хранит SameSite, store и partition. Если в выбранных cookies есть partitioned, экспорт в TXT останавливается с ошибкой, чтобы не потерять данные молча. Старый формат Cookiess JSON v1 больше не предлагается в popup, но его файлы по-прежнему импортируются.

## Импорт

| Источник | Поддержка | Что нормализуется |
| --- | --- | --- |
| Cookie-Editor JSON, Chrome | Да | массив; `storeId: null`, `sameSite: null`, `id` |
| Cookie-Editor JSON, Firefox | Да | `firstPartyDomain` игнорируется; `partitionKey: null` и `expirationDate: null` означают отсутствие поля |
| EditThisCookie / EditThisCookie V3 | Да | массив или один объект; `id` игнорируется; `Lax`/`Strict`/`None` приводятся к Chrome (`none` → `no_restriction`) |
| Get cookies.txt LOCALLY | Да | JSON-массив Chrome cookie и Netscape `cookies.txt` |
| Chrome DevTools / CDP `Storage.getCookies` | Да | обёртка `{"cookies": [...]}`; `expires: -1` — session; служебные `priority`, `size`, `sourceScheme` и т. п. игнорируются |
| Playwright `storage_state.json` | Да | обёртка `{"cookies": [...], "origins": [...]}`; `expires: -1` — session; `sameSite` в регистре Playwright |
| Puppeteer / Selenium | Да | `expires`/`expiry`, `expires: -1`; snake_case (`same_site`, `http_only`, `host_only`, `store_id`, `expiration_date`) |
| Netscape `cookies.txt` | Да | комментарии, BOM, CRLF, 6 или 7 полей (пустое значение), регистр `TRUE/FALSE`, регистр `#HttpOnly_`, дробный срок |
| Cookiess JSON v1 | Да, только чтение | строгая схема без подстановок; `null` и `None` в ней не допускаются |
| Cookie Quick Manager (собственный JSON с полями `Name raw`, `Host raw` и т. п.) | Нет | используйте его экспорт в Netscape `cookies.txt` |

## Правила импорта

- Домен и path обязательны для универсального JSON; отсутствующие `path`, `value`, `session`, `secure`, `httpOnly`, `sameSite` получают значения по умолчанию Chrome (`/`, пустая строка, session, `false`, `false`, `unspecified`).
- `hostOnly` при отсутствии определяется по ведущей точке в домене.
- Сроки в миллисекундах (больше `10^12`) переводятся в секунды.
- `SameSite=None` без `Secure` и остальные ограничения Chrome по-прежнему отклоняются при проверке.
- Импорт пишет только в store текущей вкладки и не смешивает другие домены, store и top-level partition.

Автотесты совместимости: `tests/formats.test.ts`.
