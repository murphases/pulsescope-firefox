/* global browser */

const SECTIONS = {
  discover: {
    eyebrow: 'DESCOBRIR & OUTLIERS',
    title: 'Outliers, Tendências & VPH',
    tabs: [
      { id: 'outliers', label: 'Outliers', placeholder: 'Digite um nicho ou tema (ou deixe vazio para tendências)...' },
      { id: 'trending', label: 'Trending Videos', placeholder: 'Opcional: filtre os vídeos em alta...' },
      { id: 'categories', label: 'Trend Categories', placeholder: 'Opcional: filtre dentro da categoria...' },
      { id: 'most-viewed', label: 'Most Viewed', placeholder: 'Nicho ou assunto para ver os mais visualizados...' },
      { id: 'rising-vph', label: 'Rising VPH', placeholder: 'Nicho para identificar assuntos acelerando em VPH...' }
    ]
  },
  keywords: {
    eyebrow: 'PALAVRAS-CHAVE & PAÍS',
    title: 'Pesquisa de Palavras-chave',
    tabs: [
      { id: 'rising-keywords', label: 'Rising Keywords', placeholder: 'Digite um nicho ou tema para ver termos em crescimento...' },
      { id: 'matching-terms', label: 'Matching Terms', placeholder: 'Termo base (ex: editar video, inteligencia artificial)...' },
      { id: 'search-questions', label: 'Search Questions', placeholder: 'Assunto para descobrir perguntas pesquisadas...' },
      { id: 'country-search', label: 'Country Search', placeholder: 'Palavra-chave para pesquisar no país selecionado...' },
      { id: 'country-top', label: 'Country Top', placeholder: 'Opcional: filtre os termos mais pesquisados do país...' }
    ]
  },
  youtube: {
    eyebrow: 'YOUTUBE & CANAIS',
    title: 'Pesquisa Direta no YouTube',
    tabs: [
      { id: 'youtube-search', label: 'YouTube Search', placeholder: 'Pesquise vídeos, canais, Shorts ou playlists...' },
      { id: 'channel-search', label: 'Channel Search', placeholder: 'Nicho para encontrar canais (ex: finanças, tech, culinária)...' }
    ]
  },
  social: {
    eyebrow: 'SOCIAL RADAR',
    title: 'X, TikTok & Instagram Outliers',
    tabs: [
      { id: 'x-trending', label: 'X Trending Post Search', placeholder: 'Termo para filtrar ou buscar ao vivo no X...' },
      { id: 'tiktok-sounds', label: 'TikTok Trending Sound Search', placeholder: 'Nome da música, artista ou áudio...' },
      { id: 'social-outliers', label: 'Instagram/TikTok Outliers', placeholder: 'Filtre por @criador, legenda ou abra um @perfil...' }
    ]
  }
};

const state = {
  section: 'discover',
  tab: 'outliers',
  gl: 'BR',
  query: '',
  outlierMin: '1.8',
  category: 'gaming',
  format: 'all',
  period: 'month',
  ytType: 'all',
  ytSort: 'relevance',
  chSize: 'all',
  chActivity: 'all',
  chSort: 'outliers',
  socialPlatform: 'all',
  xMinViews: '0',
  localData: { items: [], xPosts: [], tiktokSounds: [] },
  lastVideos: [],
  lastChannels: [],
  lastPlaylists: []
};

const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtNum(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show-toast');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show-toast'), 2800);
}

function setStatus(msg) {
  const bar = $('#statusBar');
  if (!msg) {
    bar.classList.add('hidden');
    bar.textContent = '';
  } else {
    bar.classList.remove('hidden');
    bar.textContent = msg;
  }
}

async function refreshLocalData() {
  state.localData = await browser.runtime.sendMessage({ action: 'getLocalData' });
  $('#sideVideos').textContent = String(state.localData.items?.length || 0);
  $('#sideX').textContent = String(state.localData.xPosts?.length || 0);
  $('#sideSounds').textContent = String(state.localData.tiktokSounds?.length || 0);
}

function renderSubTabs() {
  const cfg = SECTIONS[state.section];
  $('#sectionEyebrow').textContent = cfg.eyebrow;
  $('#viewTitle').textContent = cfg.title;

  const container = $('#subTabs');
  container.innerHTML = cfg.tabs.map(t =>
    `<button class="subtab ${t.id === state.tab ? 'active' : ''}" data-tab="${t.id}">${esc(t.label)}</button>`
  ).join('');

  const activeTab = cfg.tabs.find(t => t.id === state.tab) || cfg.tabs[0];
  $('#queryInput').placeholder = activeTab.placeholder;

  container.querySelectorAll('.subtab').forEach(btn => {
    btn.onclick = () => {
      state.tab = btn.dataset.tab;
      renderSubTabs();
      renderExtraControls();
      runCurrentTab();
    };
  });
}

function renderExtraControls() {
  const el = $('#extraControls');
  const t = state.tab;

  if (t === 'outliers') {
    el.innerHTML = `
      <select id="ctrlOutlierMin" class="select-ctrl" title="Multiplicador mínimo">
        <option value="1.5" ${state.outlierMin === '1.5' ? 'selected' : ''}>≥ 1.5x média</option>
        <option value="1.8" ${state.outlierMin === '1.8' ? 'selected' : ''}>≥ 1.8x média</option>
        <option value="2.5" ${state.outlierMin === '2.5' ? 'selected' : ''}>≥ 2.5x média</option>
        <option value="4" ${state.outlierMin === '4' ? 'selected' : ''}>≥ 4.0x média</option>
      </select>`;
    $('#ctrlOutlierMin').onchange = e => { state.outlierMin = e.target.value; runCurrentTab(); };
  } else if (t === 'categories') {
    el.innerHTML = `
      <select id="ctrlCategory" class="select-ctrl">
        <option value="gaming" ${state.category === 'gaming' ? 'selected' : ''}>Jogos (Trending)</option>
        <option value="music" ${state.category === 'music' ? 'selected' : ''}>Música</option>
        <option value="news" ${state.category === 'news' ? 'selected' : ''}>Notícias</option>
        <option value="sports" ${state.category === 'sports' ? 'selected' : ''}>Esportes</option>
        <option value="live" ${state.category === 'live' ? 'selected' : ''}>Ao Vivo</option>
        <option value="tech" ${state.category === 'tech' ? 'selected' : ''}>Tecnologia & IA</option>
        <option value="finance" ${state.category === 'finance' ? 'selected' : ''}>Finanças</option>
        <option value="education" ${state.category === 'education' ? 'selected' : ''}>Educação & Tutoriais</option>
        <option value="entertainment" ${state.category === 'entertainment' ? 'selected' : ''}>Podcasts & Cortes</option>
      </select>
      <select id="ctrlFormat" class="select-ctrl">
        <option value="all" ${state.format === 'all' ? 'selected' : ''}>Todos formatos</option>
        <option value="video" ${state.format === 'video' ? 'selected' : ''}>Vídeos</option>
        <option value="short" ${state.format === 'short' ? 'selected' : ''}>Shorts</option>
        <option value="live" ${state.format === 'live' ? 'selected' : ''}>Lives</option>
      </select>`;
    $('#ctrlCategory').onchange = e => { state.category = e.target.value; runCurrentTab(); };
    $('#ctrlFormat').onchange = e => { state.format = e.target.value; runCurrentTab(); };
  } else if (t === 'most-viewed') {
    el.innerHTML = `
      <select id="ctrlPeriod" class="select-ctrl">
        <option value="today" ${state.period === 'today' ? 'selected' : ''}>Hoje</option>
        <option value="week" ${state.period === 'week' ? 'selected' : ''}>Esta semana</option>
        <option value="month" ${state.period === 'month' ? 'selected' : ''}>Este mês</option>
        <option value="year" ${state.period === 'year' ? 'selected' : ''}>Este ano</option>
        <option value="all" ${state.period === 'all' ? 'selected' : ''}>Todo o período</option>
      </select>`;
    $('#ctrlPeriod').onchange = e => { state.period = e.target.value; runCurrentTab(); };
  } else if (t === 'youtube-search') {
    el.innerHTML = `
      <select id="ctrlYtType" class="select-ctrl">
        <option value="all" ${state.ytType === 'all' ? 'selected' : ''}>Tudo</option>
        <option value="video" ${state.ytType === 'video' ? 'selected' : ''}>Vídeos</option>
        <option value="short" ${state.ytType === 'short' ? 'selected' : ''}>Shorts</option>
        <option value="channel" ${state.ytType === 'channel' ? 'selected' : ''}>Canais</option>
        <option value="playlist" ${state.ytType === 'playlist' ? 'selected' : ''}>Playlists</option>
      </select>
      <select id="ctrlYtSort" class="select-ctrl">
        <option value="relevance" ${state.ytSort === 'relevance' ? 'selected' : ''}>Relevância</option>
        <option value="views" ${state.ytSort === 'views' ? 'selected' : ''}>Mais vistos</option>
        <option value="vph" ${state.ytSort === 'vph' ? 'selected' : ''}>Maior VPH</option>
        <option value="date" ${state.ytSort === 'date' ? 'selected' : ''}>Mais recentes</option>
      </select>`;
    $('#ctrlYtType').onchange = e => { state.ytType = e.target.value; runCurrentTab(); };
    $('#ctrlYtSort').onchange = e => { state.ytSort = e.target.value; runCurrentTab(); };
  } else if (t === 'channel-search') {
    el.innerHTML = `
      <select id="ctrlChSize" class="select-ctrl">
        <option value="all" ${state.chSize === 'all' ? 'selected' : ''}>Qualquer tamanho</option>
        <option value="nano" ${state.chSize === 'nano' ? 'selected' : ''}>Nano (&lt; 10K)</option>
        <option value="micro" ${state.chSize === 'micro' ? 'selected' : ''}>Micro (10K–100K)</option>
        <option value="mid" ${state.chSize === 'mid' ? 'selected' : ''}>Médio (100K–1M)</option>
        <option value="large" ${state.chSize === 'large' ? 'selected' : ''}>Grande (1M+)</option>
      </select>
      <select id="ctrlChActivity" class="select-ctrl">
        <option value="all" ${state.chActivity === 'all' ? 'selected' : ''}>Qualquer atividade</option>
        <option value="7d" ${state.chActivity === '7d' ? 'selected' : ''}>Ativo nos últimos 7d</option>
        <option value="30d" ${state.chActivity === '30d' ? 'selected' : ''}>Ativo nos últimos 30d</option>
      </select>
      <select id="ctrlChSort" class="select-ctrl">
        <option value="outliers" ${state.chSort === 'outliers' ? 'selected' : ''}>Mais outliers</option>
        <option value="vph" ${state.chSort === 'vph' ? 'selected' : ''}>Maior VPH médio</option>
        <option value="subs" ${state.chSort === 'subs' ? 'selected' : ''}>Mais inscritos</option>
      </select>`;
    $('#ctrlChSize').onchange = e => { state.chSize = e.target.value; renderChannels(state.lastChannels); };
    $('#ctrlChActivity').onchange = e => { state.chActivity = e.target.value; renderChannels(state.lastChannels); };
    $('#ctrlChSort').onchange = e => { state.chSort = e.target.value; renderChannels(state.lastChannels); };
  } else if (t === 'social-outliers') {
    el.innerHTML = `
      <select id="ctrlSocialPlat" class="select-ctrl">
        <option value="all" ${state.socialPlatform === 'all' ? 'selected' : ''}>Instagram + TikTok</option>
        <option value="instagram" ${state.socialPlatform === 'instagram' ? 'selected' : ''}>Apenas Instagram Reels</option>
        <option value="tiktok" ${state.socialPlatform === 'tiktok' ? 'selected' : ''}>Apenas TikTok</option>
      </select>`;
    $('#ctrlSocialPlat').onchange = e => { state.socialPlatform = e.target.value; renderSocialOutliers(); };
  } else {
    el.innerHTML = '';
  }
}

function updateMetrics(videos = [], extra = {}) {
  $('#m1Label').textContent = extra.m1Label || 'Resultados';
  $('#m1Val').textContent = String(extra.m1Val ?? videos.length);
  $('#m1Sub').textContent = extra.m1Sub || 'dados reais ao vivo';

  const vphs = videos.map(v => v.vph).filter(v => typeof v === 'number' && v > 0);
  const avgVph = vphs.length ? Math.round(vphs.reduce((a, b) => a + b, 0) / vphs.length) : null;
  $('#m2Label').textContent = extra.m2Label || 'VPH médio';
  $('#m2Val').textContent = extra.m2Val ?? (avgVph != null ? `${fmtNum(avgVph)}/h` : '—');

  const outliersCount = videos.filter(v => v.outlierScore >= 2).length;
  $('#m3Label').textContent = extra.m3Label || 'Outliers (≥2x)';
  $('#m3Val').textContent = String(extra.m3Val ?? outliersCount);

  $('#m4Val').textContent = state.gl;
}

function updateVphRadar(videos = [], topics = null) {
  const vphVideos = videos.filter(v => v.vph > 0).sort((a, b) => b.vph - a.vph).slice(0, 14);
  const chart = $('#vphChart');
  const status = $('#radarStatus');

  if (!vphVideos.length) {
    chart.innerHTML = '<div class="chart-empty">Sem dados de VPH nesta visão.</div>';
    status.textContent = 'AGUARDANDO';
  } else {
    status.textContent = `${vphVideos.length} SINAIS`;
    const vals = vphVideos.map(v => v.vph).reverse();
    const max = Math.max(...vals, 1);
    const w = 320;
    const h = 110;
    const step = vals.length > 1 ? w / (vals.length - 1) : w;
    const pts = vals.map((val, i) => `${Math.round(i * step)} ${Math.round(h - (val / max) * (h - 14) - 6)}`);
    const line = `M${pts.join(' L')}`;
    const area = `${line} V${h} H0 Z`;
    chart.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path class="area" d="${area}"/><path d="${line}"/></svg>`;
  }

  const topicList = topics || computeClientTopics(vphVideos);
  const box = $('#radarTopics');
  if (!topicList.length) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = topicList.slice(0, 4).map(t => `
    <div class="radar-topic">
      <span class="topic-icon">${esc(t.topic.slice(0, 2))}</span>
      <div>
        <b>${esc(t.topic)}</b>
        <small>${t.videos} vídeos • ${fmtNum(t.avgVph)} VPH médio</small>
      </div>
      <strong>${fmtNum(t.totalVph)}</strong>
    </div>
  `).join('');
}

function computeClientTopics(videos) {
  const stop = new Set(['para', 'como', 'mais', 'sobre', 'isso', 'esse', 'esta', 'with', 'from', 'that', 'this', 'shorts', 'video']);
  const map = new Map();
  for (const v of videos) {
    const words = (v.title || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 3 && !stop.has(w));
    for (const w of new Set(words)) {
      const cur = map.get(w) || { topic: w, totalVph: 0, videos: 0 };
      cur.totalVph += v.vph || 0;
      cur.videos += 1;
      map.set(w, cur);
    }
  }
  return [...map.values()]
    .filter(t => t.videos >= 1 && t.totalVph > 0)
    .map(t => ({ ...t, avgVph: Math.round(t.totalVph / t.videos) }))
    .sort((a, b) => b.totalVph - a.totalVph);
}

function renderVideoCards(videos, emptyMsg = 'Nenhum vídeo encontrado.') {
  state.lastVideos = videos;
  const container = $('#resultsContainer');
  if (!videos.length) {
    container.innerHTML = `<div class="empty-box"><strong>Sem resultados</strong><p>${esc(emptyMsg)}</p></div>`;
    return;
  }

  container.innerHTML = `<div class="video-grid">${videos.map(v => `
    <a class="video-card" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">
      <div class="thumb" style="background-image:url('${esc(v.thumbnail || '')}')">
        <span class="badge ${v.outlierScore >= 2 ? 'hot' : ''}">
          ${v.outlierScore ? `${v.outlierScore}x Outlier` : (v.type === 'short' ? 'SHORT' : v.type === 'live' ? 'AO VIVO' : v.platform.toUpperCase())}
        </span>
        ${v.duration ? `<span class="duration">${esc(v.duration)}</span>` : ''}
      </div>
      <div class="card-info">
        <div class="card-title">${esc(v.title)}</div>
        <div class="channel">${esc(v.creator || 'Criador')}${v.publishedText ? ` • ${esc(v.publishedText)}` : ''}</div>
        <div class="card-stats">
          <span>${fmtNum(v.views)} ${v.isLikesFallback ? 'likes' : 'views'}</span>
          ${v.vph ? `<span class="vph">${fmtNum(v.vph)} VPH</span>` : ''}
          ${v.channelAvgViews ? `<span class="outlier">Média: ${fmtNum(v.channelAvgViews)}</span>` : ''}
        </div>
      </div>
    </a>
  `).join('')}</div>`;
}

function renderChannels(channels) {
  state.lastChannels = channels;
  const container = $('#resultsContainer');

  let filtered = [...channels];
  if (state.chSize === 'nano') filtered = filtered.filter(c => c.subscribers != null && c.subscribers < 10000);
  else if (state.chSize === 'micro') filtered = filtered.filter(c => c.subscribers >= 10000 && c.subscribers < 100000);
  else if (state.chSize === 'mid') filtered = filtered.filter(c => c.subscribers >= 100000 && c.subscribers < 1000000);
  else if (state.chSize === 'large') filtered = filtered.filter(c => c.subscribers >= 1000000);

  if (state.chActivity === '7d') filtered = filtered.filter(c => c.lastUploadHours != null && c.lastUploadHours <= 7 * 24);
  else if (state.chActivity === '30d') filtered = filtered.filter(c => c.lastUploadHours != null && c.lastUploadHours <= 30 * 24);

  if (state.chSort === 'outliers') filtered.sort((a, b) => (b.outlierCount || 0) - (a.outlierCount || 0) || (b.avgVph || 0) - (a.avgVph || 0));
  else if (state.chSort === 'vph') filtered.sort((a, b) => (b.avgVph || 0) - (a.avgVph || 0));
  else if (state.chSort === 'subs') filtered.sort((a, b) => (b.subscribers || 0) - (a.subscribers || 0));

  updateMetrics([], {
    m1Label: 'Canais analisados',
    m1Val: filtered.length,
    m2Label: 'VPH médio (top)',
    m2Val: filtered[0]?.avgVph ? `${fmtNum(filtered[0].avgVph)}/h` : '—',
    m3Label: 'Total Outliers',
    m3Val: filtered.reduce((s, c) => s + (c.outlierCount || 0), 0)
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-box"><strong>Nenhum canal corresponde aos filtros</strong><p>Pesquise um nicho acima ou ajuste os filtros de tamanho e atividade.</p></div>`;
    return;
  }

  container.innerHTML = `<div class="channel-grid">${filtered.map(c => `
    <a class="channel-card" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">
      <div class="ch-head">
        <img class="ch-avatar" src="${esc(c.avatar || '')}" alt="">
        <div class="ch-meta">
          <strong>${esc(c.name)}</strong>
          <small>${esc(c.handle || c.subscribersText || '')}</small>
        </div>
      </div>
      <div class="ch-stats">
        <div><small>Inscritos</small><b>${fmtNum(c.subscribers)}</b></div>
        <div><small>Média Views</small><b>${fmtNum(c.avgViews)}</b></div>
        <div><small>Outliers</small><b>${c.outlierCount || 0}/${c.sampleSize || 0}</b></div>
      </div>
      <div class="card-stats">
        ${c.avgVph ? `<span class="vph">${fmtNum(c.avgVph)} VPH médio</span>` : ''}
        ${c.lastUploadHours != null ? `<span>Último vídeo: ${c.lastUploadHours < 24 ? `${Math.round(c.lastUploadHours)}h` : `${Math.round(c.lastUploadHours / 24)}d`}</span>` : ''}
      </div>
    </a>
  `).join('')}</div>`;
}

function renderPlaylists(playlists) {
  const container = $('#resultsContainer');
  if (!playlists.length) {
    container.innerHTML = `<div class="empty-box"><strong>Nenhuma playlist encontrada</strong></div>`;
    return;
  }
  container.innerHTML = `<div class="data-list">${playlists.map(p => `
    <a class="data-row" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">
      <div class="data-main">
        <strong>${esc(p.title)}</strong>
        <small>${esc(p.creator || 'YouTube Playlist')}</small>
      </div>
      <div class="data-metrics">
        <span class="pill blue">${p.videoCount ?? '?'} vídeos</span>
      </div>
    </a>
  `).join('')}</div>`;
}

function renderKeywordsList(items, kindLabel = 'Termo') {
  const container = $('#resultsContainer');
  if (!items.length) {
    container.innerHTML = `<div class="empty-box"><strong>Digite um termo para pesquisar</strong><p>Consultamos diretamente o YouTube Suggest e o Google Trends para o país selecionado (${esc(state.gl)}).</p></div>`;
    return;
  }
  container.innerHTML = `<div class="data-list">${items.map((item, idx) => `
    <div class="data-row">
      <div class="data-main">
        <strong>${idx + 1}. ${esc(item.term || item.question)}</strong>
        <small>${esc(item.source || kindLabel)}${item.newsTitle ? ` • ${esc(item.newsTitle)}` : ''}</small>
      </div>
      <div class="data-metrics">
        <span class="pill mint">${esc(item.signal || item.prefix || `Score ${item.score ?? item.rankScore}`)}</span>
        <button class="secondary-btn kw-search-btn" data-q="${esc(item.term || item.question)}">Ver no YouTube ↗</button>
      </div>
    </div>
  `).join('')}</div>`;

  container.querySelectorAll('.kw-search-btn').forEach(btn => {
    btn.onclick = () => {
      state.section = 'youtube';
      state.tab = 'youtube-search';
      $('#queryInput').value = btn.dataset.q;
      state.query = btn.dataset.q;
      document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.section === 'youtube'));
      renderSubTabs();
      renderExtraControls();
      runCurrentTab();
    };
  });
}

function renderXTrending() {
  const container = $('#resultsContainer');
  const q = state.query.trim().toLowerCase();
  let posts = state.localData.xPosts || [];
  if (q) {
    posts = posts.filter(p => p.text.toLowerCase().includes(q) || p.handle.toLowerCase().includes(q));
  }

  const topEng = posts.reduce((m, p) => Math.max(m, p.engagementRate || 0), 0);
  const topViews = posts.reduce((m, p) => Math.max(m, p.views || 0), 0);

  updateMetrics([], {
    m1Label: 'Posts do X capturados',
    m1Val: posts.length,
    m2Label: 'Maior engajamento',
    m2Val: posts.length ? `${topEng}%` : '—',
    m3Label: 'Top views',
    m3Val: posts.length ? fmtNum(topViews) : '0'
  });
  updateVphRadar([]);

  const liveBtnHtml = `
    <div class="action-bar">
      <button id="openXLive" class="primary">Buscar ao vivo no X ↗</button>
    </div>`;

  if (!posts.length) {
    container.innerHTML = `${liveBtnHtml}<div class="empty-box"><strong>Nenhum post do X capturado para "${esc(state.query || 'este filtro')}"</strong><p>Clique em <b>Buscar ao vivo no X</b> para abrir a pesquisa Top do X em uma aba do Firefox. A extensão captura automaticamente os posts, visualizações, curtidas e reposts em tempo real.</p></div>`;
  } else {
    container.innerHTML = `${liveBtnHtml}<div class="data-list">${posts.map(p => `
      <a class="data-row" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">
        <div class="data-main">
          <strong>${esc(p.handle)} • ${esc(p.text.slice(0, 160))}</strong>
          <small>${p.time ? new Date(p.time).toLocaleString('pt-BR') : 'Post no X'}</small>
        </div>
        <div class="data-metrics">
          <span class="pill blue">${fmtNum(p.views)} views</span>
          <span class="pill">${fmtNum(p.likes)} likes</span>
          <span class="pill">${fmtNum(p.reposts)} reposts</span>
          <span class="pill mint">${p.engagementRate}% eng.</span>
        </div>
      </a>
    `).join('')}</div>`;
  }

  $('#openXLive').onclick = () => {
    const searchQ = state.query.trim() || 'ai OR marketing';
    browser.runtime.sendMessage({
      action: 'openTab',
      url: `https://x.com/search?q=${encodeURIComponent(searchQ)}&f=top`
    });
    showToast('Aba do X aberta — os posts serão capturados automaticamente.');
  };
}

function renderTikTokSounds() {
  const container = $('#resultsContainer');
  const q = state.query.trim().toLowerCase();
  let sounds = state.localData.tiktokSounds || [];
  if (q) {
    sounds = sounds.filter(s => s.title.toLowerCase().includes(q) || (s.artist || '').toLowerCase().includes(q));
  }

  updateMetrics([], {
    m1Label: 'Sons em tendência',
    m1Val: sounds.length,
    m2Label: 'Fonte',
    m2Val: 'TikTok',
    m3Label: 'Top Rank',
    m3Val: sounds[0]?.rank ? `#${sounds[0].rank}` : '—'
  });
  updateVphRadar([]);

  const actionsHtml = `
    <div class="action-bar">
      <button id="openTikTokCC" class="primary">Coletar do TikTok Creative Center ↗</button>
      <button id="openTikTokSearch" class="secondary-btn">Pesquisar Som no TikTok ↗</button>
    </div>`;

  if (!sounds.length) {
    container.innerHTML = `${actionsHtml}<div class="empty-box"><strong>Nenhum som do TikTok capturado ainda</strong><p>Clique em <b>Coletar do TikTok Creative Center</b> para abrir a lista oficial de músicas em alta do TikTok. Assim que a página carregar, os áudios aparecem aqui automaticamente.</p></div>`;
  } else {
    container.innerHTML = `${actionsHtml}<div class="data-list">${sounds.map((s, idx) => `
      <a class="data-row" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">
        <div class="data-main">
          <strong>${s.rank ? `#${s.rank} ` : `${idx + 1}. `}${esc(s.title)}</strong>
          <small>${esc(s.artist || 'Artista')} • ${esc(s.source || 'TikTok')}</small>
        </div>
        <div class="data-metrics">
          ${s.usageText ? `<span class="pill pink">${esc(s.usageText)}</span>` : ''}
        </div>
      </a>
    `).join('')}</div>`;
  }

  $('#openTikTokCC').onclick = () => {
    browser.runtime.sendMessage({
      action: 'openTab',
      url: 'https://ads.tiktok.com/business/creativecenter/inspiration/popular/music/pc/en'
    });
    showToast('TikTok Creative Center aberto — aguarde carregar para capturar os sons.');
  };
  $('#openTikTokSearch').onclick = () => {
    const searchQ = state.query.trim() || 'trending sound';
    browser.runtime.sendMessage({
      action: 'openTab',
      url: `https://www.tiktok.com/search?q=${encodeURIComponent(searchQ)}`
    });
  };
}

function renderSocialOutliers() {
  const container = $('#resultsContainer');
  const q = state.query.trim().toLowerCase();
  let items = (state.localData.items || []).filter(i => i.platform === 'instagram' || i.platform === 'tiktok');
  if (state.socialPlatform !== 'all') {
    items = items.filter(i => i.platform === state.socialPlatform);
  }
  if (q) {
    items = items.filter(i => (i.creator || '').toLowerCase().includes(q) || (i.title || '').toLowerCase().includes(q));
  }

  // Sort outliers first, then views
  items.sort((a, b) => (b.outlierScore || 0) - (a.outlierScore || 0) || (b.views || 0) - (a.views || 0));

  updateMetrics(items, {
    m1Label: 'Reels / TikToks',
    m1Val: items.length,
    m2Label: 'Criadores únicos',
    m2Val: String(new Set(items.map(i => i.creator).filter(Boolean)).size)
  });
  updateVphRadar(items);

  const handle = state.query.trim().replace(/^@/, '') || 'creators';
  const actionsHtml = `
    <div class="action-bar">
      <button id="openIgProfile" class="secondary-btn">Coletar Reels no Instagram (@${esc(handle)}) ↗</button>
      <button id="openTtProfile" class="secondary-btn">Coletar vídeos no TikTok (@${esc(handle)}) ↗</button>
    </div>`;

  if (!items.length) {
    container.innerHTML = `${actionsHtml}<div class="empty-box"><strong>Nenhum Reel ou TikTok coletado ainda</strong><p>Navegue por perfis no Instagram ou TikTok (ou digite um <b>@usuario</b> acima e clique nos botões) para coletar os vídeos do criador. Com 3+ vídeos do mesmo criador, o PulseScope calcula a média real e destaca os Outliers.</p></div>`;
  } else {
    renderVideoCards(items);
    container.insertAdjacentHTML('afterbegin', actionsHtml);
  }

  $('#openIgProfile').onclick = () => {
    const target = state.query.trim().replace(/^@/, '');
    browser.runtime.sendMessage({
      action: 'openTab',
      url: target ? `https://www.instagram.com/${encodeURIComponent(target)}/reels/` : 'https://www.instagram.com/reels/'
    });
  };
  $('#openTtProfile').onclick = () => {
    const target = state.query.trim().replace(/^@/, '');
    browser.runtime.sendMessage({
      action: 'openTab',
      url: target ? `https://www.tiktok.com/@${encodeURIComponent(target)}` : 'https://www.tiktok.com/explore'
    });
  };
}

async function loadCountryTopSidebar() {
  try {
    const res = await browser.runtime.sendMessage({ action: 'countryTop', gl: state.gl });
    const trends = res.trends || [];
    const box = $('#countryTopSide');
    if (!trends.length) {
      box.innerHTML = '<div class="chart-empty">Sem termos carregados.</div>';
      return;
    }
    box.innerHTML = trends.slice(0, 8).map(t => `
      <div class="term" data-term="${esc(t.term)}">
        <span>${esc(t.term)}</span>
        <b>${esc(t.traffic || 'Em alta')}</b>
      </div>
    `).join('');
    box.querySelectorAll('.term').forEach(row => {
      row.onclick = () => {
        $('#queryInput').value = row.dataset.term;
        state.query = row.dataset.term;
        runCurrentTab();
      };
    });
  } catch {
    // ignore
  }
}

async function runCurrentTab() {
  state.query = $('#queryInput').value;
  const t = state.tab;
  setStatus('Consultando dados reais ao vivo...');

  try {
    if (t === 'outliers') {
      $('#resultsEyebrow').textContent = 'OUTLIERS';
      $('#resultsTitle').textContent = 'Vídeos acima da média do canal';
      const res = await browser.runtime.sendMessage({
        action: 'findOutliers',
        query: state.query,
        gl: state.gl,
        minMultiplier: Number(state.outlierMin)
      });
      setStatus(`Analisados ${res.analyzedChannels} canais (${res.totalCandidates} vídeos candidatos).`);
      updateMetrics(res.videos);
      updateVphRadar(res.videos);
      renderVideoCards(res.videos, 'Nenhum vídeo atingiu esse multiplicador de outlier. Tente reduzir o filtro ou pesquisar outro nicho.');
    } else if (t === 'trending') {
      $('#resultsEyebrow').textContent = 'TRENDING VIDEOS';
      $('#resultsTitle').textContent = `Vídeos & Shorts em aceleração (${state.gl})`;
      const res = await browser.runtime.sendMessage({ action: 'trendingVideos', gl: state.gl });
      const q = state.query.trim().toLowerCase();
      const vids = q ? res.videos.filter(v => v.title.toLowerCase().includes(q) || (v.creator || '').toLowerCase().includes(q)) : res.videos;
      setStatus('');
      updateMetrics(vids);
      updateVphRadar(vids);
      renderVideoCards(vids);
    } else if (t === 'categories') {
      $('#resultsEyebrow').textContent = 'TREND CATEGORIES';
      $('#resultsTitle').textContent = `Categoria: ${state.category.toUpperCase()}`;
      const res = await browser.runtime.sendMessage({
        action: 'trendCategories',
        category: state.category,
        format: state.format,
        gl: state.gl
      });
      const q = state.query.trim().toLowerCase();
      const vids = q ? res.videos.filter(v => v.title.toLowerCase().includes(q)) : res.videos;
      setStatus('');
      updateMetrics(vids);
      updateVphRadar(vids);
      renderVideoCards(vids);
    } else if (t === 'most-viewed') {
      $('#resultsEyebrow').textContent = 'MOST VIEWED';
      $('#resultsTitle').textContent = 'Mais visualizados no nicho e período';
      const res = await browser.runtime.sendMessage({
        action: 'mostViewed',
        query: state.query || (state.gl === 'BR' ? 'brasil' : 'trending'),
        period: state.period,
        gl: state.gl
      });
      setStatus('');
      updateMetrics(res.videos);
      updateVphRadar(res.videos);
      renderVideoCards(res.videos);
    } else if (t === 'rising-vph') {
      $('#resultsEyebrow').textContent = 'RISING VPH';
      $('#resultsTitle').textContent = 'Assuntos e vídeos acelerando em VPH';
      const res = await browser.runtime.sendMessage({
        action: 'risingVph',
        query: state.query,
        gl: state.gl
      });
      setStatus('');
      updateMetrics(res.videos);
      updateVphRadar(res.videos, res.topics);
      renderVideoCards(res.videos);
    } else if (t === 'rising-keywords' || t === 'country-search') {
      $('#resultsEyebrow').textContent = t === 'country-search' ? `COUNTRY SEARCH (${state.gl})` : 'RISING KEYWORDS';
      $('#resultsTitle').textContent = t === 'country-search' ? `Pesquisa localizada em ${state.gl}` : 'Palavras-chave em crescimento';
      const res = await browser.runtime.sendMessage({
        action: 'risingKeywords',
        query: state.query,
        gl: state.gl
      });
      setStatus('');
      updateMetrics([], { m1Label: 'Palavras-chave', m1Val: res.keywords.length, m2Val: '—', m3Val: 0 });
      renderKeywordsList(res.keywords, 'Demanda em alta');
    } else if (t === 'matching-terms') {
      $('#resultsEyebrow').textContent = 'MATCHING TERMS';
      $('#resultsTitle').textContent = 'Variações que preservam os termos';
      const res = await browser.runtime.sendMessage({
        action: 'matchingTerms',
        query: state.query,
        gl: state.gl
      });
      setStatus('');
      updateMetrics([], { m1Label: 'Variações exatas', m1Val: res.terms.length, m2Val: '—', m3Val: 0 });
      renderKeywordsList(res.terms.map(x => ({ ...x, signal: `${x.wordCount} palavras` })), 'Matching Term');
    } else if (t === 'search-questions') {
      $('#resultsEyebrow').textContent = 'SEARCH QUESTIONS';
      $('#resultsTitle').textContent = 'Perguntas pesquisadas no YouTube';
      const res = await browser.runtime.sendMessage({
        action: 'searchQuestions',
        query: state.query,
        gl: state.gl
      });
      setStatus('');
      updateMetrics([], { m1Label: 'Perguntas', m1Val: res.questions.length, m2Val: '—', m3Val: 0 });
      renderKeywordsList(res.questions, 'Pergunta no YouTube');
    } else if (t === 'country-top') {
      $('#resultsEyebrow').textContent = `COUNTRY TOP (${state.gl})`;
      $('#resultsTitle').textContent = `Termos mais pesquisados em ${state.gl}`;
      const res = await browser.runtime.sendMessage({ action: 'countryTop', gl: state.gl });
      const q = state.query.trim().toLowerCase();
      const trends = q ? res.trends.filter(x => x.term.toLowerCase().includes(q)) : res.trends;
      setStatus('');
      updateMetrics(res.videos || [], { m1Label: 'Termos em alta', m1Val: trends.length });
      renderKeywordsList(trends.map(x => ({ ...x, source: 'Google Trends', signal: x.traffic || 'Em alta' })), 'Google Trends');
    } else if (t === 'youtube-search') {
      $('#resultsEyebrow').textContent = 'YOUTUBE SEARCH';
      $('#resultsTitle').textContent = 'Pesquisa direta no YouTube';
      const res = await browser.runtime.sendMessage({
        action: 'youtubeSearch',
        query: state.query || 'tendências',
        type: state.ytType,
        sort: state.ytSort,
        gl: state.gl
      });
      setStatus('');
      if (state.ytType === 'channel') {
        renderChannels(res.channels);
      } else if (state.ytType === 'playlist') {
        updateMetrics([], { m1Label: 'Playlists', m1Val: res.playlists.length, m2Val: '—', m3Val: 0 });
        renderPlaylists(res.playlists);
      } else {
        updateMetrics(res.videos);
        updateVphRadar(res.videos);
        renderVideoCards(res.videos);
      }
    } else if (t === 'channel-search') {
      $('#resultsEyebrow').textContent = 'CHANNEL SEARCH';
      $('#resultsTitle').textContent = 'Canais por nicho, tamanho e crescimento';
      const res = await browser.runtime.sendMessage({
        action: 'channelSearch',
        query: state.query || 'tecnologia',
        gl: state.gl
      });
      setStatus('');
      renderChannels(res.channels);
    } else if (t === 'x-trending') {
      $('#resultsEyebrow').textContent = 'X TRENDING POST SEARCH';
      $('#resultsTitle').textContent = 'Publicações em alta no X';
      setStatus('');
      renderXTrending();
    } else if (t === 'tiktok-sounds') {
      $('#resultsEyebrow').textContent = 'TIKTOK TRENDING SOUND SEARCH';
      $('#resultsTitle').textContent = 'Músicas e áudios em tendência no TikTok';
      setStatus('');
      renderTikTokSounds();
    } else if (t === 'social-outliers') {
      $('#resultsEyebrow').textContent = 'INSTAGRAM / TIKTOK OUTLIERS';
      $('#resultsTitle').textContent = 'Reels e TikToks acima da média do criador';
      setStatus('');
      renderSocialOutliers();
    }
  } catch (err) {
    setStatus(`Erro ao consultar dados: ${err.message}`);
  }
}

/* Event Listeners */
document.querySelectorAll('#mainNav .nav-item').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('#mainNav .nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.section = btn.dataset.section;
    state.tab = SECTIONS[state.section].tabs[0].id;
    renderSubTabs();
    renderExtraControls();
    runCurrentTab();
  };
});

$('#searchButton').onclick = runCurrentTab;
$('#queryInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') runCurrentTab();
});

$('#countrySelect').onchange = e => {
  state.gl = e.target.value;
  browser.runtime.sendMessage({ action: 'saveSettings', settings: { country: state.gl } }).catch(() => {});
  loadCountryTopSidebar();
  runCurrentTab();
};

$('#refreshCountryTop').onclick = loadCountryTopSidebar;
$('#themeToggle').onclick = () => document.body.classList.toggle('contrast');

$('#clearDataBtn').onclick = async () => {
  await browser.runtime.sendMessage({ action: 'clearData' });
  await refreshLocalData();
  showToast('Dados locais limpos.');
  if (state.section === 'social') runCurrentTab();
};

browser.runtime.onMessage.addListener(msg => {
  if (msg?.action === 'pulsescope:updated') {
    refreshLocalData().then(() => {
      if (state.section === 'social') runCurrentTab();
    });
  }
});

/* Init */
(async () => {
  await refreshLocalData();
  if (state.localData?.settings?.country) {
    state.gl = state.localData.settings.country;
    $('#countrySelect').value = state.gl;
  }
  renderSubTabs();
  renderExtraControls();
  loadCountryTopSidebar();
  runCurrentTab();
})();
