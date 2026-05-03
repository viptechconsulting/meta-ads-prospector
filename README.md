# Meta Ads Prospector

Sistema de prospección para Meta Ads. Tres módulos conectados por CSV.

## Estructura
- `/app/index.html` — **App web** (centro de control). Tracker de leads, icebreakers con IA, keywords por nicho, scraper Apify integrado. Import/export CSV.
- `/extension/` — **Extensión Chrome (MV3)** para escanear manualmente la Meta Ad Library, calificar ads con IA y exportar CSV.
- `/scraper/` — **Script Node.js** para correr el scraper Apify desde terminal (automatizable con cron).

---

## Módulo Apify — Medspa US

Busca ads activos con estas keywords preconfiguradas:
`medspa` · `med spa` · `botox` · `fillers` · `tratamiento facial`

**Filtros aplicados:**
- País: US · solo anuncios activos
- Idioma: español (detección por tíldes + stopwords)
- CTA: contiene WhatsApp/wa.me **o** es mensaje directo IG (`MESSAGE_PAGE`, `SEND_MESSAGE`)
- Deduplicado por `pageId` / nombre de página

**Actor Apify usado:** [`bebity/meta-facebook-ads-library-scraper`](https://apify.com/bebity/meta-facebook-ads-library-scraper)  
Necesitás un token Apify (gratis o de pago según volumen).

### Opción A — Desde la app web
1. Abrí `/app/index.html` en el browser (o en el VPS).
2. En **Configuración** pegá tu Apify API Token.
3. En la sección **★ Apify** activá/desactivá keywords y pulsá **▶ Ejecutar scraper**.
4. Los resultados aparecen en tabla. Cada fila tiene botón **+ Tracker** y podés exportar todo con **⬇ CSV**.

### Opción B — Script Node.js
```bash
cd scraper
cp .env.example .env          # pegá tu APIFY_TOKEN
npm install
npm start                     # genera medspa-leads-YYYY-MM-DD.csv
```

---

## Flujo CSV (extensión ↔ app)
1. En la Ad Library, la extensión escanea ads, califica con IA y guarda leads.
2. Pestaña **Leads** → **⬇ CSV** (exporta `meta-ads-leads-YYYY-MM-DD.csv`).
3. En la app web → **⬆ Importar CSV** → se agregan al tracker (dedupe por nombre).
4. Desde la app gestionás estados, seguimiento por días, y re-exportás.

---

## Modelo IA
Ambas partes usan `claude-sonnet-4-20250514` vía API de Anthropic. La API key se guarda en `localStorage` (app) y `chrome.storage.local` (extensión).

## Deploy app web (Easypanel)
Dockerfile con nginx. Build type: Dockerfile. Port: 80.

## Instalar extensión
`chrome://extensions` → Modo desarrollador → Cargar descomprimida → elegí `/extension/`.
