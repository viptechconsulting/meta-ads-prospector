(() => {
  if (document.getElementById('map-fab')) return;

  const MODEL = 'claude-sonnet-4-20250514';
  const QUALIFIED_CTAS = ['send message', 'enviar mensaje', 'message', 'whatsapp', 'contactar', 'contact us'];
  const DISQUALIFIED_CTAS = ['learn more', 'más información', 'mas informacion', 'shop now', 'comprar ahora'];
  const BUSINESS_INFO = {
    product: 'Agentes de IA conversacional para WhatsApp e Instagram DM',
    ticket: '$500–$1,500 USD/mes',
    market: 'Miami, Florida',
    ideal: 'negocios medianos con anuncios activos en Meta y CTA de mensaje'
  };

  // --- Storage ---
  const store = {
    get: (key) => new Promise(r => chrome.storage.local.get(key, v => r(v[key]))),
    set: (key, value) => new Promise(r => chrome.storage.local.set({ [key]: value }, r))
  };

  async function getApiKey() { return (await store.get('apiKey')) || ''; }
  async function getLeads() { return (await store.get('leads')) || []; }
  async function saveLead(lead) {
    const leads = await getLeads();
    const idx = leads.findIndex(l => l.id === lead.id);
    if (idx >= 0) leads[idx] = { ...leads[idx], ...lead };
    else leads.unshift(lead);
    await store.set('leads', leads);
  }
  async function deleteLead(id) {
    const leads = (await getLeads()).filter(l => l.id !== id);
    await store.set('leads', leads);
  }

  // --- FAB ---
  const fab = document.createElement('button');
  fab.id = 'map-fab';
  fab.title = 'Meta Ads Prospector';
  fab.textContent = '🎯';
  fab.addEventListener('click', togglePanel);
  document.body.appendChild(fab);

  // --- Panel ---
  const panel = document.createElement('div');
  panel.id = 'map-panel';
  panel.innerHTML = `
    <div class="map-head">
      <h2>🎯 Meta Ads Prospector</h2>
      <button class="map-close">✕</button>
    </div>
    <div class="map-tabs">
      <button class="map-tab active" data-tab="scan">Escaneo</button>
      <button class="map-tab" data-tab="leads">Leads</button>
      <button class="map-tab" data-tab="settings">Config</button>
    </div>
    <div class="map-body" id="map-body"></div>
  `;
  document.body.appendChild(panel);
  panel.querySelector('.map-close').addEventListener('click', togglePanel);
  panel.querySelectorAll('.map-tab').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));

  function togglePanel() {
    panel.classList.toggle('open');
    if (panel.classList.contains('open')) showTab('scan');
  }

  function showTab(tab) {
    panel.querySelectorAll('.map-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    if (tab === 'scan') renderScan();
    if (tab === 'leads') renderLeads();
    if (tab === 'settings') renderSettings();
  }

  function toast(msg) {
    const d = document.createElement('div');
    d.className = 'toast';
    d.textContent = msg;
    panel.appendChild(d);
    setTimeout(() => d.remove(), 2200);
  }

  // --- Ad card parsing ---
  function extractAdvertiserFromCard(card) {
    const text = card.innerText || '';
    const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
    const ctaRegex = /(send message|enviar mensaje|learn more|más información|mas informacion|shop now|comprar ahora|contact us|whatsapp|message)/i;
    const activeAdsRegex = /(\d+)\s+(active ads|anuncios activos)/i;
    const startedRegex = /(started running|comenzó)/i;

    let advertiser = null;
    let cta = null;
    let activeAds = null;
    for (const l of lines) {
      if (!advertiser && l.length < 60 && !startedRegex.test(l) && !/^\d/.test(l) && !l.includes('·')) {
        advertiser = l;
      }
      const m = l.match(ctaRegex);
      if (m && !cta) cta = m[0];
      const a = l.match(activeAdsRegex);
      if (a) activeAds = Number(a[1]);
    }
    const hasVideo = !!card.querySelector('video');
    const hasImage = !!card.querySelector('img[src*="scontent"], img[src*="fbcdn"]');
    return { advertiser, cta, activeAds, hasVideo, hasImage, text: text.slice(0, 800) };
  }

  function findAdCards() {
    const candidates = document.querySelectorAll('[role="article"], div[class*="xh8yej3"] > div[class*="x1lliihq"]');
    return Array.from(candidates).filter(el => {
      const t = el.innerText || '';
      return t.length > 80 && /sponsored|patrocinado|active|library id/i.test(t);
    });
  }

  function qualify(ad) {
    const ctaLower = (ad.cta || '').toLowerCase();
    const isQualifiedCTA = QUALIFIED_CTAS.some(k => ctaLower.includes(k));
    const isDisqualifiedCTA = DISQUALIFIED_CTAS.some(k => ctaLower.includes(k));
    const hasMedia = ad.hasVideo || ad.hasImage;
    const activeAds = ad.activeAds || 0;

    if (isDisqualifiedCTA) return { verdict: 'no', reason: `CTA "${ad.cta}" descalifica` };
    if (activeAds >= 3 && isQualifiedCTA && hasMedia) return { verdict: 'go', reason: `CTA de mensaje, ${activeAds} anuncios activos, media presente` };
    if (isQualifiedCTA && hasMedia) return { verdict: 'maybe', reason: `CTA de mensaje pero menos anuncios (${activeAds})` };
    if (activeAds >= 3) return { verdict: 'maybe', reason: `${activeAds} anuncios pero CTA no ideal` };
    return { verdict: 'no', reason: 'No cumple criterios mínimos' };
  }

  async function scanAds() {
    const cards = findAdCards();
    if (!cards.length) return { error: 'No se detectaron ads. Asegurate de estar en la Meta Ad Library con resultados visibles.' };
    const seen = new Map();
    const ads = [];
    for (const card of cards) {
      const ad = extractAdvertiserFromCard(card);
      if (!ad.advertiser) continue;
      const key = ad.advertiser.toLowerCase();
      if (seen.has(key)) {
        seen.get(key).activeAds = Math.max(seen.get(key).activeAds || 0, ad.activeAds || 0);
        continue;
      }
      ad.id = `ad_${Date.now()}_${ads.length}`;
      ad.qualification = qualify(ad);
      seen.set(key, ad);
      ads.push(ad);
    }
    return { ads };
  }

  // --- Icebreaker (Claude) ---
  async function generateIcebreaker(ad) {
    const key = await getApiKey();
    if (!key) throw new Error('Falta API key (pestaña Config)');
    const prompt = `Sos un experto en outreach en frío B2B. Redactá un icebreaker para WhatsApp de máx. 60 palabras, tono consultivo y casual, en español, que:
1) Mencione que vi sus anuncios activos en Meta (sé específico con el CTA que usan).
2) Conecte con una pregunta natural sobre cómo gestionan los mensajes/leads que les llegan.
3) Sugiera conversación corta de 5 min, sin mencionar precio.
4) Prohibido usar "espero que estés bien" o "me pongo en contacto".

MI NEGOCIO: ${BUSINESS_INFO.product}, mercado ${BUSINESS_INFO.market}, ideal ${BUSINESS_INFO.ideal}.

PROSPECTO:
- Nombre: ${ad.advertiser}
- CTA de sus ads: ${ad.cta || 'desconocido'}
- Anuncios activos: ${ad.activeAds || 'varios'}
- Detalles del ad: ${ad.text?.slice(0, 400) || 'sin detalles adicionales'}

Devolvé SOLO el texto del mensaje, sin comillas.`;
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({ model: MODEL, max_tokens: 400, messages: [{ role: 'user', content: prompt }] })
    });
    if (!res.ok) throw new Error((await res.text()).slice(0, 200));
    const data = await res.json();
    return data.content?.find(c => c.type === 'text')?.text?.trim() || '';
  }

  // --- Views ---
  let lastScan = [];

  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  async function renderScan() {
    const body = document.getElementById('map-body');
    body.innerHTML = `
      <div style="display:flex;gap:6px;margin-bottom:10px">
        <div class="metric"><div class="v" id="m-total">0</div><div class="l">Detectados</div></div>
        <div class="metric"><div class="v" id="m-qual">0</div><div class="l">Calificados</div></div>
      </div>
      <button class="primary" id="btn-scan" style="width:100%">🔍 Escanear esta página</button>
      <div id="scan-list" style="margin-top:12px"></div>
    `;
    document.getElementById('btn-scan').onclick = runScan;
  }

  async function runScan() {
    const btn = document.getElementById('btn-scan');
    btn.disabled = true; btn.textContent = 'Escaneando…';
    const r = await scanAds();
    btn.disabled = false; btn.textContent = '🔍 Escanear esta página';
    const list = document.getElementById('scan-list');
    if (r.error) { list.innerHTML = `<div class="muted">${esc(r.error)}</div>`; return; }
    lastScan = r.ads;
    const qual = r.ads.filter(a => a.qualification.verdict !== 'no').length;
    document.getElementById('m-total').textContent = r.ads.length;
    document.getElementById('m-qual').textContent = qual;
    list.innerHTML = r.ads.map(a => `
      <div class="lead" data-id="${a.id}">
        <div><span class="badge ${a.qualification.verdict}">${a.qualification.verdict}</span><span class="name">${esc(a.advertiser)}</span></div>
        <div class="meta">${a.activeAds ? `${a.activeAds} anuncios · ` : ''}${esc(a.cta || 'CTA no detectado')} · ${a.hasVideo ? 'video' : a.hasImage ? 'img' : 'sin media'}</div>
        <div class="muted" style="font-size:10px;margin-top:4px">${esc(a.qualification.reason)}</div>
        <div class="row">
          <button class="secondary" data-act="gen">✨ Icebreaker</button>
          <button class="secondary" data-act="save">💾 Guardar</button>
        </div>
        <div class="icebreaker" style="display:none"></div>
      </div>
    `).join('') || '<div class="muted">Sin resultados</div>';

    list.querySelectorAll('.lead').forEach(el => {
      const ad = r.ads.find(x => x.id === el.dataset.id);
      el.querySelector('[data-act="gen"]').onclick = async (e) => {
        e.target.disabled = true; e.target.textContent = '…';
        try {
          const msg = await generateIcebreaker(ad);
          const out = el.querySelector('.icebreaker');
          out.textContent = msg; out.style.display = 'block';
          ad.icebreaker = msg;
          toast('Mensaje generado');
        } catch (err) { toast('Error: ' + err.message.slice(0, 80)); }
        finally { e.target.disabled = false; e.target.textContent = '✨ Icebreaker'; }
      };
      el.querySelector('[data-act="save"]').onclick = async () => {
        await saveLead({
          id: ad.id,
          name: ad.advertiser,
          cta: ad.cta,
          activeAds: ad.activeAds,
          verdict: ad.qualification.verdict,
          reason: ad.qualification.reason,
          icebreaker: ad.icebreaker || '',
          status: 'nuevo',
          createdAt: new Date().toISOString()
        });
        toast('Lead guardado');
      };
    });
  }

  async function renderLeads() {
    const body = document.getElementById('map-body');
    const leads = await getLeads();
    if (!leads.length) { body.innerHTML = '<div class="muted">Aún no guardaste leads. Escaneá ads y tocá 💾 Guardar.</div>'; return; }
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <div class="muted">${leads.length} leads</div>
        <button class="secondary" id="btn-export">⬇ CSV</button>
      </div>
      ${leads.map(l => `
        <div class="lead" data-id="${l.id}">
          <div><span class="badge ${l.verdict}">${l.verdict}</span><span class="name">${esc(l.name)}</span></div>
          <div class="meta">${esc(l.cta || '')} · ${l.activeAds || '?'} ads · ${new Date(l.createdAt).toLocaleDateString()}</div>
          ${l.icebreaker ? `<div class="icebreaker">${esc(l.icebreaker)}</div>` : ''}
          <label>Estado</label>
          <select data-act="status">
            ${['nuevo','contactado','respondio','cerrado','perdido'].map(s => `<option ${l.status===s?'selected':''}>${s}</option>`).join('')}
          </select>
          <div class="row">
            ${l.icebreaker ? `<button class="secondary" data-act="copy">📋 Copiar mensaje</button>` : `<button class="secondary" data-act="gen">✨ Generar</button>`}
            <button class="secondary" data-act="del" style="background:#3d0000;color:#ff9999">🗑</button>
          </div>
        </div>
      `).join('')}
    `;
    document.getElementById('btn-export').onclick = exportCSV;
    body.querySelectorAll('.lead').forEach(el => {
      const lead = leads.find(l => l.id === el.dataset.id);
      el.querySelector('[data-act="status"]').onchange = async (e) => {
        lead.status = e.target.value;
        await saveLead(lead);
      };
      const copy = el.querySelector('[data-act="copy"]');
      if (copy) copy.onclick = () => { navigator.clipboard.writeText(lead.icebreaker); toast('Copiado'); };
      const gen = el.querySelector('[data-act="gen"]');
      if (gen) gen.onclick = async (e) => {
        e.target.disabled = true; e.target.textContent = '…';
        try {
          lead.icebreaker = await generateIcebreaker({ advertiser: lead.name, cta: lead.cta, activeAds: lead.activeAds, text: '' });
          await saveLead(lead);
          renderLeads();
        } catch (err) { toast('Error: ' + err.message.slice(0, 80)); e.target.disabled = false; e.target.textContent = '✨ Generar'; }
      };
      el.querySelector('[data-act="del"]').onclick = async () => {
        if (!confirm('¿Borrar lead?')) return;
        await deleteLead(lead.id);
        renderLeads();
      };
    });
  }

  async function exportCSV() {
    const leads = await getLeads();
    if (!leads.length) return toast('Sin leads');
    const rows = [['Negocio','CTA','Anuncios activos','Veredicto','Estado','Icebreaker','Fecha']];
    leads.forEach(l => rows.push([l.name, l.cta || '', l.activeAds || '', l.verdict, l.status, l.icebreaker || '', l.createdAt]));
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `meta-ads-leads-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function renderSettings() {
    const body = document.getElementById('map-body');
    const key = await getApiKey();
    body.innerHTML = `
      <label>Anthropic API key</label>
      <input id="cfg-key" type="password" placeholder="sk-ant-..." value="${esc(key)}"/>
      <div class="muted" style="margin-top:4px">Se guarda solo en chrome.storage.local</div>
      <div style="margin-top:10px"><button class="primary" id="cfg-save">Guardar</button></div>
      <div style="margin-top:20px;border-top:1px solid #222;padding-top:14px">
        <div class="muted">Modelo: ${MODEL}</div>
        <div class="muted">Ticket: ${BUSINESS_INFO.ticket}</div>
      </div>
    `;
    document.getElementById('cfg-save').onclick = async () => {
      await store.set('apiKey', document.getElementById('cfg-key').value.trim());
      toast('Guardado');
    };
  }
})();
