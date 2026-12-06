/* global PulseParsers, browser */

const STORE_KEYS = {
  RECORDS: 'pulseScopeRecords',
  X_POSTS: 'pulseScopeXPosts',
  TIKTOK_SOUNDS: 'pulseScopeTikTokSounds',
  SETTINGS: 'pulseScopeSettings'
};

const DAY_MS = 24 * 60 * 60 * 1000;
const channelCache = new Map(); // key -> { at, data }
const CHANNEL_CACHE_TTL = 30 * 60 * 1000;

const COUNTRY_LANG = {
  BR: 'pt', PT: 'pt', US: 'en', GB: 'en', CA: 'en', AU: 'en',
  ES: 'es', MX: 'es', AR: 'es', CO: 'es', FR: 'fr', DE: 'de',
  IT: 'it', JP: 'ja', KR: 'ko', IN: 'en'
};

const QUESTION_PREFIXES = {
  pt: ['como', 'o que é', 'por que', 'qual', 'quando', 'onde', 'quem', 'quanto custa', 'vale a pena'],
  en: ['how to', 'what is', 'why', 'which', 'when', 'where', 'who', 'can you', 'is it worth'],
  es: ['cómo', 'qué es', 'por qué', 'cuál', 'cuándo', 'dónde', 'quién', 'cuánto'],
  fr: ['comment', 'qu’est-ce que', 'pourquoi', 'quel', 'quand', 'où'],
  de: ['wie', 'was ist', 'warum', 'welche', 'wann', 'wo']
};

const STOPWORDS = new Set([
  'para', 'como', 'mais', 'muito', 'sobre', 'entre', 'isso', 'esse', 'essa', 'esta', 'este',
  'você', 'voce', 'tudo', 'aqui', 'agora', 'hoje', 'novo', 'nova', 'melhor', 'pior',
  'with', 'from', 'that', 'this', 'your', 'have', 'what', 'when', 'where', 'best', 'most',
  'video', 'shorts', 'youtube', 'oficial', 'official', 'ao', 'vivo', 'live', 'parte', 'part'
]);

const latestSnapshot = record => record.snapshots?.[record.snapshots.length - 1] || null;

function computeDeltaVph(record) {
  if (!record.snapshots || record.snapshots.length < 2) return null;
  const last = latestSnapshot(record);
  const prev = [...record.snapshots].reverse().find(s => last.at - s.at >= 60000 && s.views !== last.views);
  if (!prev || last.at === prev.at) return null;
  return Math.max(0, Math.round((last.views - prev.views) / ((last.at - prev.at) / 3600000)));
}

function computeLocalOutlier(record, allRecords) {
  if (!record.creator) return null;
  const peers = allRecords.filter(r => r.platform === record.platform && r.creator === record.creator && latestSnapshot(r)?.views != null);
  if (peers.length < 3) return null;
  const avg = peers.reduce((sum, r) => sum + latestSnapshot(r).views, 0) / peers.length;
  return avg > 0 ? Number((latestSnapshot(record).views / avg).toFixed(2)) : null;
}

async function fetchText(url, hl = 'pt') {
  const res = await fetch(url, {
    headers: {
      'Accept-Language': `${hl},en;q=0.8`
    }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return res.text();
}

async function fetchYouTubePage(url, hl = 'pt', defaultCreator = null) {
  const html = await fetchText(url, hl);
  const data = PulseParsers.extractYtInitialData(html);
  if (!data) return { videos: [], channels: [], playlists: [], header: null };
  const parsed = PulseParsers.parseYouTubeData(data, defaultCreator);
  const header = PulseParsers.parseChannelHeader(data);
  return { ...parsed, header };
}

async function fetchYouTubeSuggest(query, gl = 'BR', hl = 'pt') {
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}&q=${encodeURIComponent(query)}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data?.[1]) ? data[1] : [];
}

async function fetchGoogleTrends(gl = 'BR') {
  try {
    const xml = await fetchText(`https://trends.google.com/trending/rss?geo=${encodeURIComponent(gl)}`, COUNTRY_LANG[gl] || 'en');
    return PulseParsers.parseGoogleTrendsRss(xml);
  } catch {
    return [];
  }
}

function buildSearchUrl(query, { type = 'all', sort = 'relevance', period = 'all', gl = 'BR', hl = 'pt' } = {}) {
  let sp = '';
  if (type === 'channel') sp = 'EgIQAg%3D%3D';
  else if (type === 'playlist') sp = 'EgIQAw%3D%3D';
  else if (period === 'hour') sp = 'EgIIAQ%3D%3D';
  else if (period === 'today') sp = 'EgIIAg%3D%3D';
  else if (period === 'week') sp = 'EgIIAw%3D%3D';
  else if (period === 'month') sp = 'EgIIBA%3D%3D';
  else if (period === 'year') sp = 'EgIIBQ%3D%3D';
  else if (sort === 'views') sp = 'CAM%3D';
  else if (sort === 'date') sp = 'CAI%3D';
  else if (sort === 'rating') sp = 'CAE%3D';
  else if (type === 'video') sp = 'EgIQAQ%3D%3D';

  const q = type === 'short' && !query.toLowerCase().includes('shorts') ? `${query} #shorts` : query;
  const params = new URLSearchParams({ search_query: q, gl, hl });
  if (sp) params.set('sp', decodeURIComponent(sp));
  return `https://www.youtube.com/results?${params.toString()}`;
}

async function youtubeSearch(opts) {
  const { type = 'all', sort = 'relevance', hl = 'pt' } = opts;
  const url = buildSearchUrl(opts.query || 'tendências', opts);
  const parsed = await fetchYouTubePage(url, hl);

  let videos = parsed.videos;
  if (type === 'short') {
    videos = videos.filter(v => v.type === 'short');
  } else if (type === 'video') {
    videos = videos.filter(v => v.type !== 'short');
  }

  if (sort === 'views') {
    videos = [...videos].sort((a, b) => (b.views || 0) - (a.views || 0));
  } else if (sort === 'vph') {
    videos = [...videos].sort((a, b) => (b.vph || 0) - (a.vph || 0));
  }

  return {
    videos,
    channels: parsed.channels,
    playlists: parsed.playlists,
    sourceUrl: url
  };
}

async function fetchChannelBaseline(channelUrl, channelId, hl = 'pt', gl = 'BR', channelName = '') {
  let resolvedUrl = channelUrl;
  let resolvedId = channelId;
  if (!resolvedUrl && !resolvedId && channelName) {
    const chCacheKey = `name:${channelName.toLowerCase()}`;
    const cachedByName = channelCache.get(chCacheKey);
    if (cachedByName && Date.now() - cachedByName.at < CHANNEL_CACHE_TTL) return cachedByName.data;
    try {
      const search = await youtubeSearch({ query: channelName, type: 'channel', gl, hl });
      if (search.channels?.[0]) {
        resolvedUrl = search.channels[0].url;
        resolvedId = search.channels[0].id;
      }
    } catch {
      return null;
    }
  }

  const key = resolvedId || resolvedUrl;
  if (!key) return null;
  const cached = channelCache.get(key);
  if (cached && Date.now() - cached.at < CHANNEL_CACHE_TTL) return cached.data;

  const base = resolvedUrl
    ? resolvedUrl.replace(/\/$/, '')
    : `https://www.youtube.com/channel/${resolvedId}`;
  const targetUrl = `${base}/videos?hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`;

  try {
    const page = await fetchYouTubePage(targetUrl, hl, { id: resolvedId, url: base, name: channelName });
    const videosWithViews = page.videos.filter(v => typeof v.views === 'number' && v.views >= 0);
    if (!videosWithViews.length) return null;

    const viewsList = videosWithViews.map(v => v.views).sort((a, b) => a - b);
    const avgViews = Math.round(viewsList.reduce((s, v) => s + v, 0) / viewsList.length);
    const medianViews = viewsList[Math.floor(viewsList.length / 2)];
    const vphs = videosWithViews.map(v => v.vph).filter(v => typeof v === 'number');
    const avgVph = vphs.length ? Math.round(vphs.reduce((s, v) => s + v, 0) / vphs.length) : 0;
    const ages = videosWithViews.map(v => v.ageHours).filter(a => typeof a === 'number');
    const lastUploadHours = ages.length ? Math.min(...ages) : null;
    const outlierCount = videosWithViews.filter(v => avgViews > 0 && v.views >= avgViews * 2).length;

    const data = {
      id: page.header?.id || channelId || '',
      name: page.header?.name || '',
      url: page.header?.url || base,
      avatar: page.header?.avatar || '',
      subscribers: page.header?.subscribers ?? null,
      subscribersText: page.header?.subscribersText || '',
      sampleSize: videosWithViews.length,
      avgViews,
      medianViews,
      avgVph,
      lastUploadHours,
      outlierCount,
      recentVideos: videosWithViews.slice(0, 12)
    };
    channelCache.set(key, { at: Date.now(), data });
    if (channelName) channelCache.set(`name:${channelName.toLowerCase()}`, { at: Date.now(), data });
    return data;
  } catch {
    return null;
  }
}

async function runPool(items, limit, fn) {
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function findOutliers({ query = '', gl = 'BR', hl = 'pt', minMultiplier = 1.8 }) {
  const stored = (await browser.storage.local.get(STORE_KEYS.RECORDS))[STORE_KEYS.RECORDS] || {};
  const localRecords = Object.values(stored).filter(r => r.platform === 'youtube' && latestSnapshot(r)?.views != null);

  let candidates = [];
  if (query.trim()) {
    const res = await youtubeSearch({ query: query.trim(), gl, hl, period: 'month', sort: 'relevance' });
    candidates = res.videos.filter(v => v.views != null && (v.creatorUrl || v.creatorId));
  } else {
    // Use trending / observed videos
    const trending = await trendingVideos({ gl, hl });
    candidates = trending.videos.filter(v => v.views != null && (v.creatorUrl || v.creatorId));
  }

  // Deduplicate channels to fetch baselines (top 12 channels)
  const uniqueChannels = [];
  const seenCh = new Set();
  for (const v of candidates) {
    const chKey = v.creatorId || v.creatorUrl;
    if (chKey && !seenCh.has(chKey)) {
      seenCh.add(chKey);
      uniqueChannels.push({ key: chKey, url: v.creatorUrl, id: v.creatorId });
    }
    if (uniqueChannels.length >= 12) break;
  }

  const baselines = new Map();
  await runPool(uniqueChannels, 4, async ch => {
    const b = await fetchChannelBaseline(ch.url, ch.id, hl, gl);
    if (b) baselines.set(ch.key, b);
  });

  const enriched = candidates.map(v => {
    const b = baselines.get(v.creatorId || v.creatorUrl);
    if (!b || !b.avgViews) return null;
    const outlierScore = Number((v.views / b.avgViews).toFixed(2));
    return {
      ...v,
      channelAvgViews: b.avgViews,
      channelSubscribers: b.subscribers,
      outlierScore
    };
  }).filter(Boolean);

  // Merge local observed outliers too
  const localOutliers = localRecords.map(r => {
    const snap = latestSnapshot(r);
    const score = computeLocalOutlier(r, localRecords);
    if (!score) return null;
    return {
      id: r.id,
      platform: 'youtube',
      type: r.type || 'video',
      title: r.title,
      creator: r.creator,
      views: snap.views,
      vph: computeDeltaVph(r),
      outlierScore: score,
      channelAvgViews: Math.round(snap.views / score),
      url: r.url,
      thumbnail: r.thumbnail,
      observedLocally: true
    };
  }).filter(Boolean);

  const merged = new Map();
  for (const item of [...enriched, ...localOutliers]) {
    if (item.outlierScore >= minMultiplier) {
      const existing = merged.get(item.id);
      if (!existing || item.outlierScore > existing.outlierScore) merged.set(item.id, item);
    }
  }

  return {
    videos: [...merged.values()].sort((a, b) => b.outlierScore - a.outlierScore),
    analyzedChannels: baselines.size,
    totalCandidates: candidates.length
  };
}

async function trendingVideos({ gl = 'BR', hl = 'pt' }) {
  const trends = await fetchGoogleTrends(gl);
  const seedQueries = trends.slice(0, 3).map(t => t.term);
  if (!seedQueries.length) {
    seedQueries.push(hl === 'pt' ? 'novidades hoje' : hl === 'es' ? 'tendencias hoy' : 'trending today');
  }

  const pages = await Promise.all([
    ...seedQueries.map(q => youtubeSearch({ query: q, period: 'today', gl, hl }).catch(() => ({ videos: [] }))),
    fetchYouTubePage(`https://www.youtube.com/gaming/trending?gl=${gl}&hl=${hl}`, hl).catch(() => ({ videos: [] }))
  ]);

  const map = new Map();
  for (const p of pages) {
    for (const v of (p.videos || [])) {
      if (!map.has(v.id)) map.set(v.id, v);
    }
  }

  const videos = [...map.values()].sort((a, b) => (b.vph || 0) - (a.vph || 0) || (b.views || 0) - (a.views || 0));
  return { videos, trends };
}

async function trendCategories({ category = 'gaming', format = 'all', gl = 'BR', hl = 'pt' }) {
  const CATEGORY_URLS = {
    gaming: `https://www.youtube.com/gaming/trending?gl=${gl}&hl=${hl}`,
    music: `https://www.youtube.com/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ?gl=${gl}&hl=${hl}`,
    news: `https://www.youtube.com/channel/UCYfdidRxbB8Qhf0Nx7ioOYw?gl=${gl}&hl=${hl}`,
    sports: `https://www.youtube.com/channel/UCEgdi0XIXXZ-qJOFPf4JSKw?gl=${gl}&hl=${hl}`,
    live: `https://www.youtube.com/channel/UC4R8DWoMoI7CAwX8_LjQHig?gl=${gl}&hl=${hl}`
  };

  let videos = [];
  if (CATEGORY_URLS[category]) {
    const page = await fetchYouTubePage(CATEGORY_URLS[category], hl);
    videos = page.videos;
  } else {
    const queryMap = {
      tech: hl === 'pt' ? 'inteligencia artificial tecnologia' : 'artificial intelligence tech',
      finance: hl === 'pt' ? 'financas investimentos economia' : 'finance investing economy',
      education: hl === 'pt' ? 'como aprender tutorial curso' : 'how to tutorial course',
      entertainment: hl === 'pt' ? 'podcast entrevista corte' : 'podcast interview clips'
    };
    const res = await youtubeSearch({ query: queryMap[category] || category, period: 'week', sort: 'views', gl, hl });
    videos = res.videos;
  }

  if (format === 'video') videos = videos.filter(v => v.type === 'video');
  else if (format === 'short') videos = videos.filter(v => v.type === 'short');
  else if (format === 'live') videos = videos.filter(v => v.type === 'live');

  return { videos, category, format };
}

async function channelSearch({ query, gl = 'BR', hl = 'pt' }) {
  const res = await youtubeSearch({ query, type: 'channel', gl, hl });
  const top = res.channels.slice(0, 12);

  const enriched = await runPool(top, 4, async ch => {
    const baseline = await fetchChannelBaseline(ch.url, ch.id, hl, gl);
    return {
      ...ch,
      subscribers: baseline?.subscribers ?? ch.subscribers,
      subscribersText: baseline?.subscribersText || ch.subscribersText,
      avgViews: baseline?.avgViews ?? null,
      avgVph: baseline?.avgVph ?? null,
      lastUploadHours: baseline?.lastUploadHours ?? null,
      outlierCount: baseline?.outlierCount ?? 0,
      sampleSize: baseline?.sampleSize ?? 0
    };
  });

  return { channels: enriched };
}

async function matchingTerms({ query, gl = 'BR', hl = 'pt' }) {
  const base = PulseParsers.clean(query);
  if (!base) return { terms: [] };
  const tokens = base.toLowerCase().split(/\s+/).filter(Boolean);
  const suffixes = ['', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'm', 'p', 's', '2026'];

  const batches = await runPool(suffixes, 4, s =>
    fetchYouTubeSuggest(s ? `${base} ${s}` : base, gl, hl).catch(() => [])
  );

  const seen = new Set();
  const terms = [];
  batches.forEach((list, bIdx) => {
    list.forEach((term, pos) => {
      const lower = term.toLowerCase();
      if (seen.has(lower)) return;
      const preservesAll = tokens.every(t => lower.includes(t));
      if (!preservesAll) return;
      seen.add(lower);
      terms.push({
        term,
        wordCount: lower.split(/\s+/).length,
        rankScore: Math.max(10, 100 - bIdx * 4 - pos * 5)
      });
    });
  });

  return { terms: terms.sort((a, b) => b.rankScore - a.rankScore) };
}

async function searchQuestions({ query, gl = 'BR', hl = 'pt' }) {
  const base = PulseParsers.clean(query);
  if (!base) return { questions: [] };
  const prefixes = QUESTION_PREFIXES[hl] || QUESTION_PREFIXES.en;

  const batches = await runPool(prefixes, 4, prefix =>
    fetchYouTubeSuggest(`${prefix} ${base}`, gl, hl).catch(() => [])
  );

  const seen = new Set();
  const questions = [];
  batches.forEach((list, idx) => {
    const prefix = prefixes[idx];
    list.forEach((q, pos) => {
      const lower = q.toLowerCase();
      if (seen.has(lower)) return;
      seen.add(lower);
      questions.push({
        question: q,
        prefix,
        score: Math.max(15, 100 - pos * 7)
      });
    });
  });

  return { questions: questions.sort((a, b) => b.score - a.score) };
}

async function risingKeywords({ query = '', gl = 'BR', hl = 'pt' }) {
  const q = query.trim();
  const [trends, suggestions, searchRes] = await Promise.all([
    fetchGoogleTrends(gl),
    q ? fetchYouTubeSuggest(q, gl, hl) : Promise.resolve([]),
    q ? youtubeSearch({ query: q, period: 'week', gl, hl }).catch(() => ({ videos: [] })) : Promise.resolve({ videos: [] })
  ]);

  const keywordMap = new Map();
  const qTokens = q.toLowerCase().split(/\s+/).filter(Boolean);

  for (const t of trends) {
    const lowerTerm = t.term.toLowerCase();
    if (qTokens.length && !qTokens.some(tok => lowerTerm.includes(tok))) continue;
    keywordMap.set(lowerTerm, {
      term: t.term,
      source: 'Google Trends',
      signal: t.traffic || 'Em alta',
      score: t.trafficNumeric || 500,
      newsTitle: t.newsTitle || ''
    });
  }

  suggestions.forEach((s, i) => {
    const key = s.toLowerCase();
    if (!keywordMap.has(key)) {
      keywordMap.set(key, {
        term: s,
        source: 'YouTube Suggest',
        signal: `Top #${i + 1}`,
        score: q ? (1000 - i * 40) : (100 - i * 8)
      });
    }
  });

  // Extract high-VPH title terms from recent videos
  const termVph = new Map();
  for (const v of (searchRes.videos || [])) {
    if (!v.vph) continue;
    const words = (v.title || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 3 && !STOPWORDS.has(w));
    for (const w of new Set(words)) {
      const cur = termVph.get(w) || { totalVph: 0, count: 0 };
      cur.totalVph += v.vph;
      cur.count += 1;
      termVph.set(w, cur);
    }
  }

  for (const [term, stats] of termVph.entries()) {
    if (stats.count >= 2 && !keywordMap.has(term)) {
      const avgVph = Math.round(stats.totalVph / stats.count);
      keywordMap.set(term, {
        term,
        source: `VPH (${stats.count} vídeos)`,
        signal: `${avgVph.toLocaleString('pt-BR')} VPH médio`,
        score: Math.min(950, Math.round(Math.log10(Math.max(10, avgVph)) * 180) + stats.count * 20)
      });
    }
  }

  return {
    keywords: [...keywordMap.values()].sort((a, b) => b.score - a.score)
  };
}

function computeRisingVphTopics(videos) {
  const topicMap = new Map();
  for (const v of videos) {
    const vphVal = v.vph;
    if (!vphVal || vphVal <= 0) continue;
    const words = (v.title || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 3 && !STOPWORDS.has(w));
    for (const w of new Set(words)) {
      const cur = topicMap.get(w) || { topic: w, totalVph: 0, videos: 0, maxVph: 0 };
      cur.totalVph += vphVal;
      cur.videos += 1;
      cur.maxVph = Math.max(cur.maxVph, vphVal);
      topicMap.set(w, cur);
    }
  }

  return [...topicMap.values()]
    .filter(t => t.videos >= 2 || t.maxVph >= 500)
    .map(t => ({ ...t, avgVph: Math.round(t.totalVph / t.videos) }))
    .sort((a, b) => b.totalVph - a.totalVph)
    .slice(0, 15);
}

async function getLocalDashboardData() {
  const all = await browser.storage.local.get([
    STORE_KEYS.RECORDS,
    STORE_KEYS.X_POSTS,
    STORE_KEYS.TIKTOK_SOUNDS,
    STORE_KEYS.SETTINGS
  ]);

  const records = Object.values(all[STORE_KEYS.RECORDS] || {});
  const items = records
    .filter(r => latestSnapshot(r)?.views != null)
    .map(r => {
      const snap = latestSnapshot(r);
      const deltaVph = computeDeltaVph(r);
      const outlierScore = computeLocalOutlier(r, records);
      return {
        ...r,
        views: snap.views,
        vph: deltaVph,
        outlierScore,
        observedAt: snap.at
      };
    })
    .sort((a, b) => (b.vph || 0) - (a.vph || 0) || b.observedAt - a.observedAt);

  const xPosts = Object.values(all[STORE_KEYS.X_POSTS] || {})
    .sort((a, b) => (b.engagementScore || 0) - (a.engagementScore || 0) || (b.views || 0) - (a.views || 0));

  const tiktokSounds = Object.values(all[STORE_KEYS.TIKTOK_SOUNDS] || {})
    .sort((a, b) => (a.rank || 9999) - (b.rank || 9999) || (b.usageCount || 0) - (a.usageCount || 0));

  return {
    items,
    xPosts,
    tiktokSounds,
    settings: all[STORE_KEYS.SETTINGS] || { country: 'BR' }
  };
}

function notifyDashboard() {
  browser.runtime.sendMessage({ action: 'pulsescope:updated' }).catch(() => {});
}

browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      const gl = message.gl || 'BR';
      const hl = message.hl || COUNTRY_LANG[gl] || 'pt';

      switch (message.action) {
        case 'openDashboard':
          sendResponse(await browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') }));
          return;

        case 'openTab':
          sendResponse(await browser.tabs.create({ url: message.url }));
          return;

        case 'youtubeSearch':
          sendResponse(await youtubeSearch({ ...message, gl, hl }));
          return;

        case 'trendingVideos':
          sendResponse(await trendingVideos({ gl, hl }));
          return;

        case 'trendCategories':
          sendResponse(await trendCategories({ ...message, gl, hl }));
          return;

        case 'mostViewed':
          sendResponse(await youtubeSearch({
            query: message.query || 'brasil',
            period: message.period || 'month',
            sort: 'views',
            gl,
            hl
          }));
          return;

        case 'findOutliers':
          sendResponse(await findOutliers({ ...message, gl, hl }));
          return;

        case 'channelSearch':
          sendResponse(await channelSearch({ ...message, gl, hl }));
          return;

        case 'risingKeywords':
          sendResponse(await risingKeywords({ ...message, gl, hl }));
          return;

        case 'matchingTerms':
          sendResponse(await matchingTerms({ ...message, gl, hl }));
          return;

        case 'searchQuestions':
          sendResponse(await searchQuestions({ ...message, gl, hl }));
          return;

        case 'countryTop': {
          const [trends, trending] = await Promise.all([
            fetchGoogleTrends(gl),
            trendingVideos({ gl, hl }).catch(() => ({ videos: [] }))
          ]);
          sendResponse({ trends, videos: trending.videos.slice(0, 12) });
          return;
        }

        case 'risingVph': {
          const local = await getLocalDashboardData();
          let pool = local.items.filter(i => i.vph > 0);
          if (message.query?.trim()) {
            const res = await youtubeSearch({ query: message.query.trim(), period: 'today', gl, hl });
            pool = [...res.videos, ...pool];
          } else if (pool.length < 6) {
            const tr = await trendingVideos({ gl, hl });
            pool = [...tr.videos, ...pool];
          }
          const topics = computeRisingVphTopics(pool);
          sendResponse({
            topics,
            videos: pool.filter(v => v.vph > 0).sort((a, b) => (b.vph || 0) - (a.vph || 0)).slice(0, 30)
          });
          return;
        }

        case 'getChannelBaseline':
          sendResponse(await fetchChannelBaseline(message.channelUrl, message.channelId, hl, gl, message.channelName));
          return;

        case 'getCreatorBaseline': {
          const rawCreator = String(message.creator || '').replace(/^@/, '').toLowerCase();
          if (!rawCreator) {
            sendResponse(null);
            return;
          }
          const cacheKey = `ig_prof:${message.platform}:${rawCreator}`;
          const cached = channelCache.get(cacheKey);
          if (cached && Date.now() - cached.at < CHANNEL_CACHE_TTL) {
            sendResponse(cached.data);
            return;
          }

          if (message.platform === 'instagram') {
            try {
              const res = await fetch(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(rawCreator)}`, {
                credentials: 'include',
                headers: { 'X-IG-App-ID': '936619743392459' }
              });
              if (res.ok) {
                const json = await res.json();
                const edges = json?.data?.user?.edge_owner_to_timeline_media?.edges || [];
                if (edges.length >= 2) {
                  const viewVals = edges.map(e => e.node?.video_view_count).filter(v => typeof v === 'number' && v > 0);
                  const likeVals = edges.map(e => e.node?.edge_liked_by?.count).filter(v => typeof v === 'number' && v >= 0);
                  const avgViews = viewVals.length ? Math.round(viewVals.reduce((a, b) => a + b, 0) / viewVals.length) : null;
                  const avgLikes = likeVals.length ? Math.round(likeVals.reduce((a, b) => a + b, 0) / likeVals.length) : null;
                  const data = { avgViews: avgViews ?? avgLikes, avgLikes, sampleSize: edges.length, source: 'instagram-profile' };
                  channelCache.set(cacheKey, { at: Date.now(), data });
                  sendResponse(data);
                  return;
                }
              }
            } catch {
              // fall back to local records
            }
          }

          const stored = (await browser.storage.local.get(STORE_KEYS.RECORDS))[STORE_KEYS.RECORDS] || {};
          const peers = Object.values(stored).filter(
            r => r.platform === message.platform && r.creator && r.creator.replace(/^@/, '').toLowerCase() === rawCreator && latestSnapshot(r)?.views != null
          );
          if (peers.length < 2) {
            sendResponse(null);
            return;
          }
          const avgViews = Math.round(peers.reduce((s, r) => s + latestSnapshot(r).views, 0) / peers.length);
          sendResponse({ avgViews, sampleSize: peers.length, source: 'local' });
          return;
        }

        case 'getVideoSnapshots': {
          const stored = (await browser.storage.local.get(STORE_KEYS.RECORDS))[STORE_KEYS.RECORDS] || {};
          const rec = stored[`${message.platform || 'youtube'}:${message.id}`];
          sendResponse(rec?.snapshots || []);
          return;
        }

        case 'getLocalData':
          sendResponse(await getLocalDashboardData());
          return;

        case 'saveSettings': {
          const cur = (await browser.storage.local.get(STORE_KEYS.SETTINGS))[STORE_KEYS.SETTINGS] || {};
          const next = { ...cur, ...message.settings };
          await browser.storage.local.set({ [STORE_KEYS.SETTINGS]: next });
          sendResponse({ ok: true, settings: next });
          return;
        }

        case 'record': {
          if (!Array.isArray(message.items) || !message.items.length) {
            sendResponse({ ok: false });
            return;
          }
          const stored = (await browser.storage.local.get(STORE_KEYS.RECORDS))[STORE_KEYS.RECORDS] || {};
          const now = Date.now();

          for (const item of message.items) {
            if (!item.id || !item.title || !Number.isFinite(item.views)) continue;
            const key = `${item.platform}:${item.id}`;
            const rec = stored[key] || { ...item, snapshots: [] };
            Object.assign(rec, {
              title: item.title,
              creator: item.creator || rec.creator || '',
              url: item.url || rec.url || '',
              thumbnail: item.thumbnail || rec.thumbnail || '',
              platform: item.platform,
              type: item.type || rec.type || 'video',
              likes: item.likes ?? rec.likes ?? null,
              isLikesFallback: item.isLikesFallback ?? rec.isLikesFallback ?? false,
              soundTitle: item.soundTitle || rec.soundTitle || ''
            });
            const prev = latestSnapshot(rec);
            if (!prev || prev.views !== item.views || now - prev.at > 10 * 60 * 1000) {
              rec.snapshots.push({ views: item.views, at: now });
            }
            rec.snapshots = rec.snapshots.filter(s => s.at > now - 60 * DAY_MS).slice(-240);
            stored[key] = rec;
          }
          await browser.storage.local.set({ [STORE_KEYS.RECORDS]: stored });
          notifyDashboard();
          sendResponse({ ok: true });
          return;
        }

        case 'recordXPosts': {
          if (!Array.isArray(message.posts) || !message.posts.length) {
            sendResponse({ ok: false });
            return;
          }
          const stored = (await browser.storage.local.get(STORE_KEYS.X_POSTS))[STORE_KEYS.X_POSTS] || {};
          for (const p of message.posts) {
            if (!p.id) continue;
            stored[p.id] = { ...stored[p.id], ...p, capturedAt: Date.now() };
          }
          await browser.storage.local.set({ [STORE_KEYS.X_POSTS]: stored });
          notifyDashboard();
          sendResponse({ ok: true });
          return;
        }

        case 'recordTikTokSounds': {
          if (!Array.isArray(message.sounds) || !message.sounds.length) {
            sendResponse({ ok: false });
            return;
          }
          const stored = (await browser.storage.local.get(STORE_KEYS.TIKTOK_SOUNDS))[STORE_KEYS.TIKTOK_SOUNDS] || {};
          for (const s of message.sounds) {
            const key = s.id || s.title;
            if (!key) continue;
            stored[key] = { ...stored[key], ...s, capturedAt: Date.now() };
          }
          await browser.storage.local.set({ [STORE_KEYS.TIKTOK_SOUNDS]: stored });
          notifyDashboard();
          sendResponse({ ok: true });
          return;
        }

        case 'clearData':
          await browser.storage.local.remove([STORE_KEYS.RECORDS, STORE_KEYS.X_POSTS, STORE_KEYS.TIKTOK_SOUNDS]);
          notifyDashboard();
          sendResponse({ ok: true });
          return;

        default:
          sendResponse({ error: 'Ação desconhecida' });
      }
    } catch (err) {
      sendResponse({ error: err?.message || String(err) });
    }
  })();
  return true;
});
