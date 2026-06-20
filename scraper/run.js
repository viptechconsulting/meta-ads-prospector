#!/usr/bin/env node
'use strict';

require('dotenv').config();
const { ApifyClient } = require('apify-client');
const createCsvWriter = require('csv-writer').createObjectCsvWriter;

// ── Config ────────────────────────────────────────────────────────────────────
const KEYWORDS = ['medspa', 'med spa', 'botox', 'fillers', 'tratamiento facial'];

// Actor from Apify store: https://apify.com/bebity/meta-facebook-ads-library-scraper
const ACTOR_ID = 'bebity/meta-facebook-ads-library-scraper';

const ACTOR_INPUT_BASE = {
  adStatus: 'ACTIVE',
  country: 'US',
  adType: 'ALL',
  publisherPlatforms: ['FACEBOOK', 'INSTAGRAM'],
  maxItems: 200,
};

// ── Spanish detection ─────────────────────────────────────────────────────────
// Accent chars are the strongest signal; fall back to stopword count.
const SPANISH_STOPWORDS = new Set([
  'de', 'la', 'el', 'en', 'que', 'con', 'para', 'por', 'más', 'también',
  'tu', 'nuestro', 'nuestra', 'sus', 'este', 'esta', 'los', 'las', 'del',
  'tratamiento', 'precio', 'oferta', 'consulta', 'reserva', 'cita',
]);

function isSpanish(text) {
  if (!text || text.length < 15) return false;
  if (/[áéíóúñü]/i.test(text)) return true;
  const words = text.toLowerCase().split(/\W+/);
  let hits = 0;
  for (const w of words) {
    if (SPANISH_STOPWORDS.has(w) && ++hits >= 3) return true;
  }
  return false;
}

// ── WhatsApp / IG-DM CTA detection ───────────────────────────────────────────
function hasWhatsAppOrDM(ad) {
  const cta  = (ad.callToActionType || ad.call_to_action_type || '').toUpperCase();
  const url  = (ad.linkUrl || ad.websiteUrl || ad.link_url || '').toLowerCase();
  const body = (ad.adCreativeBody || ad.ad_creative_body || '').toLowerCase();

  const wa =
    cta.includes('WHATSAPP') ||
    url.includes('wa.me') ||
    url.includes('api.whatsapp.com') ||
    url.includes('whatsapp.com/send') ||
    body.includes('wa.me') ||
    body.includes('whatsapp.com/send') ||
    /whatsapp/i.test(body);

  // "Send Message" / IG DM button types used by Meta
  const dm =
    cta === 'MESSAGE_PAGE' ||
    cta === 'SEND_MESSAGE'  ||
    cta === 'MESSENGER'     ||
    cta.includes('MESSAGE') ||
    cta.includes('_DM');

  return wa || dm;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function pick(ad, ...keys) {
  for (const k of keys) if (ad[k] != null && ad[k] !== '') return ad[k];
  return '';
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  const token = process.env.APIFY_TOKEN;
  if (!token) {
    console.error('❌  Missing APIFY_TOKEN — copy .env.example to .env and fill it in.');
    process.exit(1);
  }

  const client = new ApifyClient({ token });
  const seen   = new Set();
  const leads  = [];

  for (const keyword of KEYWORDS) {
    console.log(`\n🔍  Keyword: "${keyword}"`);

    let run;
    try {
      run = await client.actor(ACTOR_ID).call(
        { ...ACTOR_INPUT_BASE, searchTerms: [keyword] },
        { waitSecs: 300 }           // wait up to 5 min per keyword
      );
    } catch (err) {
      console.warn(`  ⚠️  Run failed: ${err.message}`);
      await sleep(3000);
      continue;
    }

    const { items } = await client.dataset(run.defaultDatasetId).listItems();
    console.log(`  raw: ${items.length}`);

    let nLang = 0, nCta = 0, nNew = 0;
    for (const ad of items) {
      const body = pick(ad, 'adCreativeBody', 'ad_creative_body');

      if (!isSpanish(body)) continue;
      nLang++;

      if (!hasWhatsAppOrDM(ad)) continue;
      nCta++;

      const key = pick(ad, 'pageId', 'page_id', 'pageName', 'page_name').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      nNew++;

      leads.push({
        pageName:    pick(ad, 'pageName',    'page_name'),
        pageId:      pick(ad, 'pageId',      'page_id'),
        keyword,
        cta:         pick(ad, 'callToActionType', 'call_to_action_type'),
        url:         pick(ad, 'linkUrl', 'websiteUrl', 'link_url'),
        startDate:   pick(ad, 'startDate',   'start_date'),
        adBody:      body.slice(0, 500),
        snapshotUrl: pick(ad, 'snapshotUrl', 'snapshot_url'),
      });
    }
    console.log(`  español: ${nLang}  cta-ok: ${nCta}  nuevos: ${nNew}`);
  }

  if (!leads.length) {
    console.log('\n⚠️  Sin leads tras filtros. Revisá el schema del actor o relajá los filtros.');
    process.exit(0);
  }

  const date    = new Date().toISOString().slice(0, 10);
  const outFile = `medspa-leads-${date}.csv`;

  const writer = createCsvWriter({
    path: outFile,
    header: [
      { id: 'pageName',    title: 'Negocio'          },
      { id: 'pageId',      title: 'Page ID'           },
      { id: 'keyword',     title: 'Keyword'           },
      { id: 'cta',         title: 'CTA'               },
      { id: 'url',         title: 'URL'               },
      { id: 'startDate',   title: 'Inicio'            },
      { id: 'adBody',      title: 'Texto del anuncio' },
      { id: 'snapshotUrl', title: 'Snapshot'          },
    ],
  });

  await writer.writeRecords(leads);
  console.log(`\n✅  ${leads.length} leads → ${outFile}`);
}

main().catch(err => { console.error('\n❌ ', err.message); process.exit(1); });
