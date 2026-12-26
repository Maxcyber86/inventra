# Verwendete Software und Daten Dritter

Diese Liste umfasst alles, was mit Inventra ausgeliefert oder zur Laufzeit genutzt wird. Reine Entwicklungswerkzeuge der Oberfläche sind nicht Teil der Images. Die [MIT-Lizenz](../LICENSE) gilt für den Quellcode von Inventra, nicht für die hier genannten Bestandteile und Daten.

## Daten und Dienste

| Quelle | Nutzung | Lizenz und Pflichten |
|---|---|---|
| Open Food Facts, Open Products Facts | Produktdaten zu Barcodes | Datenbank ODbL 1.0, Inhalte DbCL 1.0, Produktbilder CC BY-SA 3.0. Die Herkunft wird am Produkt angezeigt. |
| Bundeslebensmittelschlüssel 4.0, enthalten in `backend/inventra/data/lebensmittel.json.gz` | Nährwerte von 7.140 Lebensmitteln, auf 23 Nährstoffe gekürzt und in ein kompaktes Format übertragen | CC BY 4.0. Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0, Deutsche Nährstoffdatenbank, Karlsruhe. DOI: [10.25826/Data20251217-134202-0](https://doi.org/10.25826/Data20251217-134202-0). Die Quelle wird in der Anwendung angezeigt. |
| Deutsche Gesellschaft für Ernährung | [Referenzwerte für die Nährstoffzufuhr](https://www.dge.de/wissenschaft/referenzwerte/), einzelne Zahlenwerte, Stand 26.12.2026 | Quellenangabe in der Anwendung |
| Anthropic API | optionale KI-Funktionen | Vertrag zwischen Betreiber und Anthropic |

## Schrift und Symbole

| Bestandteil | Lizenz |
|---|---|
| Hanken Grotesk | SIL Open Font License 1.1 |
| Lucide Icons | ISC |

## Basis-Images

| Image | Lizenz |
|---|---|
| python:3.13-slim-trixie (Debian) | PSF-2.0, Debian-Pakete jeweils eigene Lizenz |
| nginxinc/nginx-unprivileged | BSD-2-Clause |
| postgres:18-alpine | PostgreSQL License |

## Python-Pakete im Backend

LGPL- und MPL-Pakete werden unverändert als eigenständige Bibliotheken eingebunden. Die Liste enthält auch die Prüfwerkzeuge der Entwicklungsumgebung.

| Paket | Version | Lizenz |
|---|---|---|
| aiohappyeyeballs | 2.7.1 | Python Software Foundation License |
| aiohttp | 3.14.5 | Apache-2.0 AND MIT |
| aiosignal | 1.4.0 | Apache Software License |
| alembic | 1.20.1 | MIT |
| annotated-doc | 0.0.7 | MIT |
| annotated-types | 0.8.0 | MIT |
| anthropic | 2.25.0 | Apache Software License |
| anyio | 4.16.0 | MIT |
| argon2-cffi | 25.1.0 | MIT |
| argon2-cffi-bindings | 26.2.0 | MIT |
| asgiref | 3.14.0 | BSD-3-Clause |
| ast_serialize | 0.13.1 | MIT |
| attrs | 26.1.0 | MIT |
| beautifulsoup4 | 4.15.0 | MIT License |
| boolean.py | 5.0 | BSD-2-Clause |
| CacheControl | 0.15.0 | Apache-2.0 |
| cbor2 | 6.3.0 | MIT |
| certifi | 2026.11.20 | Mozilla Public License 2.0 (MPL 2.0) |
| cffi | 2.1.1 | MIT-0 |
| charset-normalizer | 3.5.3 | MIT |
| click | 8.5.1 | BSD-3-Clause |
| croniter | 8.0.1 | MIT |
| cryptography | 51.0.1 | Apache-2.0 OR BSD-3-Clause |
| cyclonedx-python-lib | 11.14.0 | Apache Software License |
| defusedxml | 0.7.1 | Python Software Foundation License |
| dnspython | 2.9.2 | ISC |
| docstring_parser | 0.18.0 | MIT License |
| email-validator | 2.4.0 | The Unlicense (Unlicense) |
| extruct | 0.18.0 | BSD License |
| fastapi | 0.168.5 | MIT |
| filelock | 4.7.0 | MIT |
| frostwork | 0.2.2 | Apache-2.0 |
| frozenlist | 1.8.0 | Apache-2.0 |
| greenlet | 3.5.6 | MIT AND PSF-2.0 |
| h11 | 0.16.0 | MIT License |
| html-text | 0.7.1 | MIT |
| html5lib | 1.1 | MIT License |
| http_ece | 1.2.3 | MIT |
| httpcore | 1.0.9 | BSD-3-Clause |
| httpcore2 | 2.18.2 | BSD-3-Clause |
| httptools | 0.9.0 | MIT |
| httpx | 0.29.0 | BSD-3-Clause |
| httpx2 | 2.18.2 | BSD-3-Clause |
| idna | 3.22 | BSD-3-Clause |
| iniconfig | 2.3.1 | MIT |
| isodate | 0.7.2 | BSD License |
| jiter | 0.21.0 | MIT |
| joserfc | 1.8.0 | BSD License |
| jsonschema | 4.26.0 | MIT |
| jsonschema-specifications | 2025.9.1 | MIT |
| jstyleson | 0.0.2 | MIT License |
| librt | 0.17.0 | MIT |
| license-expression | 30.4.4 | Apache-2.0 |
| lxml | 6.2.1 | BSD-3-Clause |
| lxml_html_clean | 0.4.9 | BSD-3-Clause |
| Mako | 1.4.3 | MIT |
| markdown-it-py | 4.4.0 | MIT License |
| MarkupSafe | 3.0.4 | BSD-3-Clause |
| mcp | 2.4.1 | MIT License |
| mcp-types | 2.4.1 | MIT License |
| mdurl | 0.1.2 | MIT License |
| mf2py | 2.0.2 | MIT License |
| msgpack | 1.2.4 | Apache-2.0 |
| multidict | 7.3.0 | Apache-2.0 |
| mypy | 2.5.0 | MIT |
| mypy_extensions | 1.2.0 | MIT |
| opentelemetry-api | 1.46.2 | Apache-2.0 |
| packageurl-python | 0.17.6 | MIT License |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause |
| pathspec | 1.1.1 | Mozilla Public License 2.0 (MPL 2.0) |
| pillow | 13.0.0 | MIT-CMU |
| pip | 26.3.1 | MIT |
| pip-requirements-parser | 32.0.1 | MIT |
| pip_api | 0.0.35 | Apache Software License |
| pip_audit | 2.10.1 | Apache Software License |
| platformdirs | 4.16.0 | MIT |
| pluggy | 1.7.0 | MIT License |
| procrastinate | 3.12.0 | MIT License |
| propcache | 0.5.4 | Apache-2.0 |
| psycopg | 3.3.11 | LGPL-3.0-only |
| psycopg-binary | 3.3.11 | LGPL-3.0-only |
| psycopg-pool | 3.3.4 | LGPL-3.0-only |
| py-serializable | 2.2.0 | Apache Software License |
| py-vapid | 1.9.6 | MPL-2.0 |
| pyasn1 | 0.6.5 | BSD-2-Clause |
| pyasn1_modules | 0.4.2 | BSD License |
| pycparser | 3.12 | BSD-3-Clause |
| pydantic | 2.14.4 | MIT |
| pydantic-settings | 2.16.4 | MIT |
| pydantic_core | 2.50.5 | MIT |
| Pygments | 2.21.1 | BSD-2-Clause |
| PyJWT | 2.15.1 | MIT |
| pyOpenSSL | 26.5.1 | Apache-2.0 |
| pyparsing | 3.3.4 | MIT |
| pypdfium2 | 5.16.0 | BSD-3-Clause, Apache-2.0, dependency lic |
| pyrdfa3 | 3.6.5 | W3C License |
| pytest | 9.2.0 | MIT |
| pytest-asyncio | 1.5.0 | Apache-2.0 |
| python-dateutil | 4.0.0 | BSD-3-Clause |
| python-dotenv | 1.2.5 | BSD-3-Clause |
| python-multipart | 0.0.37 | Apache-2.0 |
| pywebpush | 2.5.0 | MPL-2.0 |
| PyYAML | 6.0.5 | MIT License |
| rdflib | 7.6.0 | BSD License |
| recipe_scrapers | 15.14.0 | MIT |
| referencing | 0.37.0 | MIT |
| reportlab | 5.2.0 | BSD License |
| requests | 2.34.2 | Apache Software License |
| rich | 15.0.0 | MIT License |
| rpds-py | 2026.12.2 | MIT |
| ruff | 0.17.8 | MIT |
| segno | 1.6.6 | BSD License |
| six | 1.17.0 | MIT License |
| sniffio | 1.3.1 | MIT License |
| sortedcontainers | 2.4.0 | Apache Software License |
| soupsieve | 4.1.6 | MIT |
| SQLAlchemy | 2.1.10 | MIT |
| sse-starlette | 4.0.2 | BSD-3-Clause |
| starlette | 1.11.2 | BSD-3-Clause |
| tomli | 2.5.0 | MIT |
| tomli_w | 1.2.0 | MIT License |
| truststore | 0.10.5 | MIT |
| typing-inspection | 0.4.5 | MIT |
| typing_extensions | 4.16.0 | PSF-2.0 |
| tzdata | 2026.6 | Apache-2.0 |
| urllib3 | 2.8.1 | MIT |
| uvicorn | 0.58.0 | BSD-3-Clause |
| uvloop | 0.24.0 | Apache Software License |
| w3lib | 2.6.0 | BSD-3-Clause |
| watchfiles | 1.3.0 | MIT License |
| webauthn | 3.1.0 | BSD-3-Clause |
| webencodings | 0.6.1 | BSD License |
| websockets | 17.4 | BSD-3-Clause |
| yarl | 1.25.1 | Apache-2.0 |
| zxing-cpp | 3.2.2 | Apache-2.0 |

## JavaScript-Pakete der Oberfläche

| Paket | Version | Lizenz |
|---|---|---|
| @floating-ui/core | 1.8.1 | MIT |
| @floating-ui/dom | 1.8.1 | MIT |
| @floating-ui/react-dom | 2.1.10 | MIT |
| @floating-ui/utils | 0.2.13 | MIT |
| @fontsource-variable/hanken-grotesk | 6.0.0 | OFL-1.1 |
| @radix-ui/react-accessible-icon | 1.2.6 | MIT |
| @radix-ui/react-accordion | 1.3.7 | MIT |
| @radix-ui/react-alert-dialog | 1.2.7 | MIT |
| @radix-ui/react-arrow | 1.1.22 | MIT |
| @radix-ui/react-aspect-ratio | 1.2.5 | MIT |
| @radix-ui/react-avatar | 1.3.6 | MIT |
| @radix-ui/react-checkbox | 1.4.7 | MIT |
| @radix-ui/react-collapsible | 1.2.7 | MIT |
| @radix-ui/react-collection | 1.2.5 | MIT |
| @radix-ui/react-compose-refs | 1.1.7 | MIT |
| @radix-ui/react-context | 1.3.2 | MIT |
| @radix-ui/react-context-menu | 2.5.2 | MIT |
| @radix-ui/react-dialog | 1.3.7 | MIT |
| @radix-ui/react-direction | 1.2.2 | MIT |
| @radix-ui/react-dismissable-layer | 1.3.0 | MIT |
| @radix-ui/react-dropdown-menu | 2.3.2 | MIT |
| @radix-ui/react-focus-guards | 1.2.3 | MIT |
| @radix-ui/react-focus-scope | 1.4.0 | MIT |
| @radix-ui/react-form | 0.3.6 | MIT |
| @radix-ui/react-hover-card | 1.3.2 | MIT |
| @radix-ui/react-id | 1.1.8 | MIT |
| @radix-ui/react-label | 2.1.22 | MIT |
| @radix-ui/react-menu | 2.3.2 | MIT |
| @radix-ui/react-menubar | 1.3.2 | MIT |
| @radix-ui/react-navigation-menu | 1.4.7 | MIT |
| @radix-ui/react-one-time-password-field | 0.3.0 | MIT |
| @radix-ui/react-password-toggle-field | 0.2.7 | MIT |
| @radix-ui/react-popover | 1.5.0 | MIT |
| @radix-ui/react-popper | 1.5.2 | MIT |
| @radix-ui/react-portal | 1.3.2 | MIT |
| @radix-ui/react-presence | 1.1.16 | MIT |
| @radix-ui/react-primitive | 2.2.5 | MIT |
| @radix-ui/react-progress | 1.2.6 | MIT |
| @radix-ui/react-radio-group | 1.5.7 | MIT |
| @radix-ui/react-roving-focus | 1.3.0 | MIT |
| @radix-ui/react-scroll-area | 1.4.6 | MIT |
| @radix-ui/react-select | 2.5.2 | MIT |
| @radix-ui/react-separator | 1.2.5 | MIT |
| @radix-ui/react-slider | 1.7.2 | MIT |
| @radix-ui/react-slot | 1.5.5 | MIT |
| @radix-ui/react-switch | 1.4.7 | MIT |
| @radix-ui/react-tabs | 1.2.7 | MIT |
| @radix-ui/react-toast | 1.3.7 | MIT |
| @radix-ui/react-toggle | 1.2.6 | MIT |
| @radix-ui/react-toggle-group | 1.2.7 | MIT |
| @radix-ui/react-toolbar | 1.2.7 | MIT |
| @radix-ui/react-tooltip | 1.5.2 | MIT |
| @radix-ui/react-use-callback-ref | 1.1.8 | MIT |
| @radix-ui/react-use-controllable-state | 1.3.5 | MIT |
| @radix-ui/react-use-effect-event | 0.0.8 | MIT |
| @radix-ui/react-use-escape-keydown | 1.1.9 | MIT |
| @radix-ui/react-use-is-hydrated | 0.1.5 | MIT |
| @radix-ui/react-use-layout-effect | 1.1.7 | MIT |
| @radix-ui/react-use-previous | 1.1.6 | MIT |
| @radix-ui/react-use-size | 1.1.9 | MIT |
| @radix-ui/react-visually-hidden | 1.2.18 | MIT |
| @radix-ui/utils | 0.0.7 | MIT |
| @remix-run/route-pattern | 0.22.1 | MIT |
| @tanstack/query-core | 5.108.10 | MIT |
| @tanstack/react-query | 5.108.10 | MIT |
| @tanstack/react-virtual | 3.15.4 | MIT |
| @tanstack/virtual-core | 3.22.2 | MIT |
| @types/emscripten | 1.41.6 | MIT |
| @types/react | 19.3.4 | MIT |
| @types/react-dom | 19.3.0 | MIT |
| clsx | 2.1.1 | MIT |
| cmdk | 1.1.1 | MIT |
| cookie-es | 3.1.1 | MIT |
| csstype | 3.2.4 | MIT |
| detect-node-es | 1.1.0 | MIT |
| framer-motion | 15.0.3 | MIT |
| get-nonce | 1.0.1 | MIT |
| idb-keyval | 6.3.0 | Apache-2.0 |
| lucide-react | 1.96.0 | ISC |
| motion | 15.0.3 | MIT |
| motion-dom | 15.0.3 | MIT |
| motion-utils | 15.0.0 | MIT |
| radix-ui | 1.10.0 | MIT |
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| react-remove-scroll | 2.7.2 | MIT |
| react-remove-scroll-bar | 2.3.9 | MIT |
| react-router | 8.5.5 | MIT |
| react-style-singleton | 2.2.3 | MIT |
| scheduler | 0.28.0 | MIT |
| sonner | 2.0.8 | MIT |
| tailwind-merge | 3.7.3 | MIT |
| tslib | 2.9.1 | 0BSD |
| use-callback-ref | 1.3.3 | MIT |
| use-sidecar | 1.1.3 | MIT |
| vaul | 1.1.2 | MIT |
| zxing-wasm | 3.1.9 | MIT |
