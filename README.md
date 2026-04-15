# Meta Ads Prospector

Sistema de prospección para Meta Ads en Miami. Dos partes conectadas por CSV.

## Estructura
- `/app/index.html` — **App web** (centro de control). Corre en VPS o local. Tracker de leads, icebreakers con IA, keywords por nicho, links a Meta Ad Library, timer 30 min. Import/export CSV.
- `/extension/` — **Extensión Chrome (MV3)** para escanear la Meta Ad Library desde el browser, calificar anuncios con IA y exportar CSV.

## Flujo CSV
1. En la Ad Library, la extensión escanea ads, califica con IA y guarda leads.
2. Pestaña **Leads** → **⬇ CSV** (exporta `meta-ads-leads-YYYY-MM-DD.csv`).
3. En la app web → **⬆ Importar CSV** → se agregan al tracker (dedupe por nombre).
4. Desde la app gestionás estados, seguimiento por días, y re-exportás.

## Modelo
Ambas partes usan `claude-sonnet-4-20250514` vía API de Anthropic. La API key se guarda en `localStorage` (app) y `chrome.storage.local` (extensión) — nunca sale del browser.

## Deploy app web (Easypanel)
Dockerfile con nginx. Build type: Dockerfile. Port: 80.

## Instalar extensión
`chrome://extensions` → Modo desarrollador → Cargar descomprimida → elegí `/extension/`.
