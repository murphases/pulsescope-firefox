(() => {
  if (window.__pulseScopeLoaded) return;
  window.__pulseScopeLoaded = true;

  const host = location.hostname;
  const platform = host.includes('youtube')
    ? 'youtube'
    : host.includes('instagram')
      ? 'instagram'
      : host.includes('tiktok')
        ? 'tiktok'
        : 'x';

  const clean = v => String(v || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const abs = v => { try { return new URL(v, location.href).href; } catch { return location.href; } };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function compactNum(raw) {
    const str = clean(raw).toLowerCase();
    if (!str) return null;
    const m = str.match(/(\d+(?:[.,]\d+)?)\s*(milh(?:ão|ões|oes)|mill(?:ón|ones)|bilh(?:ão|ões|oes)|mil|mi|k|m|b)?/i);
    if (!m) return null;
    let num = m[1];
    const suf = (m[2] || '').toLowerCase();
    if (!suf) {
      if (/^\d{1,3}(\.\d{3})+$/.test(num)) num = num.replace(/\./g, '');
      else if (/^\d{1,3}(,\d{3})+$/.test(num)) num = num.replace(/,/g, '');
      else num = num.replace(',', '.');
    } else {
      num = num.replace(',', '.');
    }
    const n = Number(num);
    if (!Number.isFinite(n)) return null;
    const mult = (suf === 'k' || suf === 'mil') ? 1e3 : (suf === 'm' || suf === 'mi' || suf.startsWith('milh') || suf.startsWith('mill')) ? 1e6 : (suf === 'b' || suf.startsWith('bilh')) ? 1e9 : 1;
    return Math.round(n * mult);
  }

  function extractViewCount(text) {
    const m = (text || '').match(/\d[\d.,\s]*(?:mil|mi|k|m|b|milh(?:ão|ões|oes))?\s*(?:visualiza(?:ç|c)(?:õ|o)es|views|plays|reprodu(?:ç|c)(?:õ|o)es)/i);
    return m ? compactNum(m[0]) : null;
  }

  function extractLikeCount(text) {
    const m = (text || '').match(/\d[\d.,\s]*(?:mil|mi|k|m|b)?\s*(?:curtidas?|likes?|gostos?)/i);
    return m ? compactNum(m[0]) : null;
  }

  function parseAgeHours(text) {
    const str = clean(text).toLowerCase();
    const m = str.match(/(?:há|hace)?\s*(\d+)\s*(seg(?:undo)?s?|min(?:uto)?s?|h(?:ora)?s?|hour?s?|d(?:ia|ía)?s?|day?s?|sem(?:ana)?s?|week?s?|m(?:ê|e)s(?:es)?|month?s?|ano?s?|year?s?)/i);
    if (!m) return null;
    const n = Number(m[1]);
    const u = m[2];
    if (!Number.isFinite(n) || n <= 0) return null;
    if (/^seg/.test(u)) return Math.max(0.05, n / 3600);
    if (/^min/.test(u)) return Math.max(0.05, n / 60);
    if (/^h/.test(u)) return n;
    if (/^d/.test(u)) return n * 24;
    if (/^sem|^w/.test(u)) return n * 24 * 7;
    if (/^m/.test(u)) return n * 24 * 30;
    if (/^a|^y/.test(u)) return n * 24 * 365;
    return null;
  }

  function formatCompact(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(Math.round(n));
  }

  let latestPageItems = [];
  const localChannelAvgCache = new Map();

  async function getActiveCountry() {
    try {
      const res = await browser.storage.local.get('pulseScopeSettings');
      return res?.pulseScopeSettings?.country || 'BR';
    } catch {
      return 'BR';
    }
  }

  function getChannelBaselineCached(channelUrl, channelName = '') {
    const key = channelUrl || (channelName ? `name:${channelName.toLowerCase()}` : '');
    if (!key) return Promise.resolve(null);
    if (!localChannelAvgCache.has(key)) {
      const p = browser.runtime.sendMessage({ action: 'getChannelBaseline', channelUrl, channelName }).catch(() => null);
      localChannelAvgCache.set(key, p);
    }
    return localChannelAvgCache.get(key);
  }

  async function getCreatorBaseline(plat, creator) {
    if (!creator) return null;
    const rawUser = String(creator).replace(/^@/, '').toLowerCase();
    const cacheKey = `${plat}:${rawUser}`;
    if (localChannelAvgCache.has(cacheKey)) return localChannelAvgCache.get(cacheKey);

    const p = (async () => {
      if (plat === 'instagram' && host.includes('instagram.com') && rawUser !== 'instagram creator') {
        const csrf = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] || '';
        const igHeaders = {
          'X-IG-App-ID': '936619743392459',
          'X-Requested-With': 'XMLHttpRequest',
          ...(csrf ? { 'X-CSRFToken': decodeURIComponent(csrf) } : {})
        };

        // 1. Try Instagram Web authenticated v1 user feed by username
        try {
          const res = await fetch(`/api/v1/feed/user/${encodeURIComponent(rawUser)}/username/?count=12`, {
            credentials: 'include',
            headers: igHeaders
          });
          if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
            const json = await res.json();
            const items = json?.items || [];
            if (items.length >= 2) {
              const viewVals = items.map(n => n.play_count ?? n.view_count ?? n.video_view_count).filter(v => typeof v === 'number' && v > 0);
              const likeVals = items.map(n => n.like_count).filter(v => typeof v === 'number' && v >= 0);
              const avgViews = viewVals.length ? Math.round(viewVals.reduce((a, b) => a + b, 0) / viewVals.length) : null;
              const avgLikes = likeVals.length ? Math.round(likeVals.reduce((a, b) => a + b, 0) / likeVals.length) : null;
              const postsByCode = {};
              items.forEach(n => {
                if (n.code) {
                  postsByCode[n.code] = {
                    views: n.play_count ?? n.view_count ?? n.video_view_count ?? null,
                    likes: n.like_count ?? null
                  };
                }
              });
              return { avgViews: avgViews ?? avgLikes, avgLikes, sampleSize: items.length, postsByCode };
            }
          }
        } catch {
          // continue to fallback
        }

        // 2. Fallback: fetch logged-in profile HTML and parse embedded JSON counts
        try {
          const html = await (await fetch(`/${encodeURIComponent(rawUser)}/`, { credentials: 'include' })).text();
          const likeMatches = [...html.matchAll(/"like_count"\s*:\s*(\d+)/g)].map(m => Number(m[1]));
          const edgeLikeMatches = [...html.matchAll(/"edge_liked_by"\s*:\s*\{\s*"count"\s*:\s*(\d+)/g)].map(m => Number(m[1]));
          const playMatches = [...html.matchAll(/"(?:play_count|video_view_count)"\s*:\s*(\d+)/g)].map(m => Number(m[1]));
          const likesPool = likeMatches.length >= 2 ? likeMatches : edgeLikeMatches;
          if (likesPool.length >= 2 || playMatches.length >= 2) {
            const avgViews = playMatches.length >= 2 ? Math.round(playMatches.reduce((a, b) => a + b, 0) / playMatches.length) : null;
            const avgLikes = likesPool.length >= 2 ? Math.round(likesPool.reduce((a, b) => a + b, 0) / likesPool.length) : null;
            return { avgViews: avgViews ?? avgLikes, avgLikes, sampleSize: Math.max(likesPool.length, playMatches.length), postsByCode: {} };
          }
        } catch {
          // continue to background fallback
        }
      }
      try {
        return await browser.runtime.sendMessage({ action: 'getCreatorBaseline', platform: plat, creator });
      } catch {
        return null;
      }
    })();

    localChannelAvgCache.set(cacheKey, p);
    return p;
  }

  function setCardInlineBar(card, vph, views, outlierScore, avgViews) {
    if (!card) return;
    const metaTarget =
      card.querySelector('yt-lockup-metadata-view-model, .yt-lockup-metadata-view-model__text-container, #meta, #details, #metadata') || card;
    let bar = card.querySelector('.ps-card-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'ps-card-bar';
      metaTarget.append(bar);
    }

    const parts = [];
    if (outlierScore != null) {
      const tier = outlierScore >= 3 ? 'mega' : outlierScore >= 1.8 ? 'hot' : outlierScore >= 1.1 ? 'good' : 'norm';
      parts.push(`<span class="ps-out ${tier}">${outlierScore.toFixed(1)}x</span>`);
    }
    if (vph != null) {
      parts.push(`<span class="ps-vph ${vph >= 500 ? 'hot' : ''}">${formatCompact(vph)} VPH</span>`);
    } else if (views != null) {
      parts.push(`<span class="ps-vph">${formatCompact(views)} views</span>`);
    }
    if (avgViews != null) {
      parts.push(`<span class="ps-avg">Média: ${formatCompact(avgViews)}</span>`);
    }
    bar.innerHTML = parts.join('');
  }

  function updateBadgeCount(count) {
    const small = document.querySelector('#pulsescope-badge small');
    if (small) small.textContent = count > 0 ? `• ${count} coletados` : '• ativo';
  }

  function setThumbBadge(targetEl, vph, views, outlierScore) {
    if (!targetEl) return;
    let hostEl = targetEl;
    if (getComputedStyle(hostEl).display === 'contents') {
      hostEl = hostEl.firstElementChild || hostEl.parentElement;
    }
    if (!hostEl) return;
    if (getComputedStyle(hostEl).position === 'static') {
      hostEl.style.position = 'relative';
    }
    let badge = hostEl.querySelector(':scope > .ps-thumb-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'ps-thumb-badge';
      hostEl.append(badge);
    }

    const parts = [];
    if (outlierScore != null) {
      const tier = outlierScore >= 3 ? 'mega' : outlierScore >= 1.8 ? 'hot' : outlierScore >= 1.1 ? 'good' : 'norm';
      parts.push(`<span class="ps-out ${tier}">${outlierScore.toFixed(1)}x</span>`);
    }
    if (vph != null) {
      parts.push(`<span class="ps-vph ${vph >= 500 ? 'hot' : ''}">${formatCompact(vph)}/h</span>`);
    } else if (views != null) {
      parts.push(`<span class="ps-vph">${typeof views === 'string' ? esc(views) : formatCompact(views)}</span>`);
    }
    badge.innerHTML = parts.join('');
  }

  function buildProgressionChartSvg({ views, avgViews, snapshots = [] }) {
    if (views == null) return '';

    const validSnaps = (snapshots || [])
      .filter(s => Number.isFinite(s?.views) && Number.isFinite(s?.at))
      .sort((a, b) => a.at - b.at);

    if (validSnaps.length < 2 || validSnaps[validSnaps.length - 1].at <= validSnaps[0].at) {
      return `
        <div class="ps-prog">
          <div class="ps-compare-labels">
            <span>Oscilações reais (snapshots)</span>
            <b>${validSnaps.length}/2 medições</b>
          </div>
          <div class="ps-prog-empty" style="font-size:11px;opacity:.78;padding:6px 0;line-height:1.35;">
            O YouTube não fornece histórico hora a hora. Medição atual (${formatCompact(views)}) registrada; novas coletas exibirão as oscilações reais.
          </div>
        </div>`;
    }

    const w = 276;
    const h = 74;
    const padY = 8;
    const usableH = h - padY * 2;

    const pts = [...validSnaps];
    const lastSnap = pts[pts.length - 1];
    if (views !== lastSnap.views) {
      pts.push({ views, at: Date.now() });
    }

    const startMs = pts[0].at;
    const totalSpan = Math.max(1, pts[pts.length - 1].at - startMs);
    const valList = pts.map(p => p.views);
    const minY = Math.min(...valList);
    const maxY = Math.max(...valList, minY + 1);
    const spanY = Math.max(1, maxY - minY);

    const mapped = pts.map(p => ({
      sx: Math.round(((p.at - startMs) / totalSpan) * w),
      sy: Math.round(h - padY - ((p.views - minY) / spanY) * usableH)
    }));

    const pathD = `M${mapped.map(p => `${p.sx} ${p.sy}`).join(' L')}`;
    const areaD = `${pathD} L${w} ${h} L0 ${h} Z`;
    const avgInRange = avgViews && avgViews >= minY && avgViews <= maxY;
    const avgY = avgInRange ? Math.round(h - padY - ((avgViews - minY) / spanY) * usableH) : null;
    const spanHours = (pts[pts.length - 1].at - startMs) / 3600000;
    const spanLabel = spanHours < 1 ? `${Math.max(1, Math.round(spanHours * 60))}min` : spanHours < 24 ? `${Math.round(spanHours)}h` : `${Math.round(spanHours / 24)}d`;

    return `
      <div class="ps-prog">
        <div class="ps-compare-labels">
          <span>Oscilações reais (${spanLabel})</span>
          <b>${pts.length} medições</b>
        </div>
        <svg viewBox="0 0 ${w} ${h}" class="ps-prog-svg" preserveAspectRatio="none">
          ${avgY != null ? `<line x1="0" y1="${avgY}" x2="${w}" y2="${avgY}" class="ps-prog-avg"/>` : ''}
          <path d="${areaD}" class="ps-prog-area"/>
          <path d="${pathD}" class="ps-prog-line"/>
          ${mapped.map((p, idx) => `<circle cx="${p.sx}" cy="${p.sy}" r="${idx === mapped.length - 1 ? 3.5 : 2}" class="ps-prog-dot"/>`).join('')}
        </svg>
        <div class="ps-prog-axis">
          <span>${formatCompact(pts[0].views)}</span>
          <span>${avgViews ? `Média: ${formatCompact(avgViews)}` : ''}</span>
          <span>Agora (${formatCompact(pts[pts.length - 1].views)})</span>
        </div>
      </div>`;
  }

  function buildScorecardHtml({ badgeLabel, title, views, avgViews, vph, likes, engRate, outlier, ageHours, snapshots, extraRows = [], tags = [] }) {
    const ratioPct = (views != null && avgViews > 0) ? Math.min(100, Math.round((views / (avgViews * 3)) * 100)) : 0;
    const avgPct = 33;
    return `
      <div class="ps-head">
        <span class="ps-logo">P</span>
        <strong>${esc(badgeLabel)}</strong>
        ${outlier != null ? `<span class="ps-pill ${outlier >= 1.8 ? 'hot' : ''}">${outlier.toFixed(1)}x média</span>` : ''}
      </div>
      ${avgViews ? `
        <div class="ps-compare">
          <div class="ps-compare-labels">
            <span>Desempenho vs. Média (${formatCompact(avgViews)})</span>
            <b>${outlier != null ? `${outlier.toFixed(1)}x` : '—'}</b>
          </div>
          <div class="ps-bar-track">
            <div class="ps-bar-fill ${outlier >= 1.8 ? 'hot' : ''}" style="width:${ratioPct}%"></div>
            <div class="ps-bar-avg" style="left:${avgPct}%" title="Média do criador"></div>
          </div>
        </div>` : ''}
      ${buildProgressionChartSvg({ views, avgViews, ageHours, snapshots })}
      <div class="ps-grid">
        <div><small>Views</small><b>${formatCompact(views)}</b></div>
        <div><small>Média do canal</small><b>${formatCompact(avgViews)}</b></div>
        <div><small>VPH</small><b>${vph != null ? `${formatCompact(vph)}/h` : '—'}</b></div>
        <div><small>Engajamento</small><b>${engRate ? `${engRate}%` : formatCompact(likes)}</b></div>
        ${extraRows.map(r => `<div><small>${esc(r.label)}</small><b>${esc(r.value)}</b></div>`).join('')}
      </div>
      ${title ? `<div class="ps-checklist">
        <span class="${title.length >= 25 && title.length <= 70 ? 'ok' : ''}">Título: ${title.length} chars</span>
        <span class="${tags.length >= 3 ? 'ok' : ''}">Tags: ${tags.length}</span>
        <span class="${outlier >= 1.5 ? 'ok' : ''}">${outlier >= 1.5 ? 'Outlier ✓' : 'Normal'}</span>
      </div>` : ''}
      ${tags.length ? `<div class="ps-tags">${tags.slice(0, 8).map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      <button class="ps-btn" type="button">Abrir central PulseScope ↗</button>
    `;
  }

  /* ================= YOUTUBE ================= */
  let lastRouteKey = '';

  function collectYouTube() {
    const seen = new Map();
    const pendingBadges = [];
    const cards = document.querySelectorAll(
      'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model'
    );

    cards.forEach(card => {
      if (card.tagName === 'YTD-RICH-ITEM-RENDERER' && card.querySelector('yt-lockup-view-model')) return;

      const titleLink =
        card.querySelector('a#video-title, a#video-title-link, a.yt-lockup-metadata-view-model__title, h3 a[href*="/watch"], h3 a[href*="/shorts"]') ||
        [...card.querySelectorAll('a[href*="/watch?v="], a[href*="/shorts/"]')].find(a => {
          const t = clean(a.textContent);
          return t.length > 3 && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(t);
        });
      if (!titleLink) return;

      const url = abs(titleLink.href);
      const id = url.match(/[?&]v=([^&]+)/)?.[1] || url.match(/shorts\/([^?&/]+)/)?.[1];
      const title = clean(titleLink.textContent || titleLink.getAttribute('aria-label') || card.querySelector('#video-title, h3')?.textContent);
      const cardText = clean(card.textContent);

      let views = extractViewCount(cardText);
      if (views === null) {
        const ariaEl = [titleLink, ...card.querySelectorAll('[aria-label]')].find(el => /(?:visualiza|view)/i.test(el.getAttribute('aria-label') || ''));
        if (ariaEl) views = extractViewCount(ariaEl.getAttribute('aria-label'));
      }
      if (views === null) {
        const metaSpans = [...card.querySelectorAll('.yt-content-metadata-view-model__metadata-text, #metadata-line span')];
        for (const sp of metaSpans) {
          const t = clean(sp.textContent);
          if (!t || /(?:há|hace|ago|inscrit|subscrib)/i.test(t)) continue;
          if (/^\d+(?:[.,]\d+)?\s*(?:mil|mi|k|m|b)?$/i.test(t)) {
            views = compactNum(t);
            break;
          }
        }
      }

      const ageHours = parseAgeHours(cardText);
      const vph = (views !== null && ageHours && ageHours > 0) ? Math.round(views / ageHours) : null;

      const creatorLink = card.querySelector('#channel-name a, ytd-channel-name a, a[href*="/@"], a[href*="/channel/"]');
      const creator = clean(creatorLink?.textContent || card.querySelector('#text.ytd-channel-name, .yt-content-metadata-view-model__metadata-text')?.textContent);
      const channelUrl = creatorLink?.href ? abs(creatorLink.href) : '';

      if (id && title && views !== null) {
        const item = {
          id,
          title,
          creator,
          channelUrl,
          views,
          vph,
          url,
          thumbnail: card.querySelector('img')?.src || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          platform: 'youtube',
          type: url.includes('/shorts/') ? 'short' : 'video'
        };
        seen.set(id, item);

        const badgeHost = card.closest('ytd-rich-item-renderer') || card;
        if (!badgeHost.dataset.psAnnotated) {
          badgeHost.dataset.psAnnotated = '1';
          pendingBadges.push({ thumbEl: badgeHost, item });
        }
      }
    });

    if (pendingBadges.length) {
      requestAnimationFrame(() => {
        pendingBadges.forEach(({ thumbEl, item }) => {
          setCardInlineBar(thumbEl, item.vph, item.views, null, null);
          if (item.channelUrl || item.creator) {
            getChannelBaselineCached(item.channelUrl, item.creator).then(baseline => {
              if (baseline?.avgViews > 0) {
                const outlierScore = item.views / baseline.avgViews;
                item.outlierScore = Number(outlierScore.toFixed(2));
                item.channelAvgViews = baseline.avgViews;
                setCardInlineBar(thumbEl, item.vph, item.views, outlierScore, baseline.avgViews);
              }
            });
          }
        });
      });
    }

    handleYouTubeRouteInspectors();
    return [...seen.values()];
  }

  function handleYouTubeRouteInspectors() {
    const path = location.pathname;
    const routeKey = `${path}${location.search}`;
    if (routeKey === lastRouteKey) return;

    // Clean previous page-specific inspectors
    document.querySelector('#pulsescope-inspector')?.remove();
    document.querySelector('#pulsescope-floating-card')?.remove();
    document.querySelector('#pulsescope-channel-banner')?.remove();
    document.querySelector('#pulsescope-search-panel')?.remove();

    if (path === '/watch') {
      const videoId = new URLSearchParams(location.search).get('v');
      if (videoId) {
        lastRouteKey = routeKey;
        renderWatchInspector(videoId, 0);
      }
    } else if (path.startsWith('/shorts/')) {
      const shortId = path.split('/')[2];
      if (shortId) {
        lastRouteKey = routeKey;
        renderShortsInspector(shortId, 0);
      }
    } else if (path === '/results') {
      const q = new URLSearchParams(location.search).get('search_query');
      if (q) {
        lastRouteKey = routeKey;
        renderSearchInsightsPanel(q, 0);
      }
    } else if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/.test(path)) {
      lastRouteKey = routeKey;
      const channelBase = `https://www.youtube.com/${path.split('/').slice(1, path.startsWith('/@') ? 2 : 3).join('/')}`;
      renderChannelInspector(channelBase, 0);
    } else {
      lastRouteKey = routeKey;
    }
  }

  async function fetchWatchPlayerMeta(videoId) {
    try {
      const html = await (await fetch(`/watch?v=${encodeURIComponent(videoId)}`, { credentials: 'include' })).text();
      const m = html.match(/var ytInitialPlayerResponse\s*=\s*(\{[\s\S]*?\});\s*(?:var|const|let|<\/script>)/);
      if (!m) return null;
      const pr = JSON.parse(m[1]);
      const vd = pr?.videoDetails || {};
      const mf = pr?.microformat?.playerMicroformatRenderer || {};
      const publishIso = mf.publishDate || mf.uploadDate || '';
      const ageHours = publishIso ? Math.max(0.1, (Date.now() - new Date(publishIso).getTime()) / 3600000) : null;
      return {
        views: vd.viewCount ? Number(vd.viewCount) : null,
        lengthSeconds: vd.lengthSeconds ? Number(vd.lengthSeconds) : null,
        keywords: Array.isArray(vd.keywords) ? vd.keywords : [],
        category: mf.category || '',
        publishDate: publishIso,
        ageHours,
        channelId: vd.channelId || '',
        author: vd.author || ''
      };
    } catch {
      return null;
    }
  }

  async function renderWatchInspector(videoId, attempt = 0) {
    if (new URLSearchParams(location.search).get('v') !== videoId) return;
    const secondary = [...document.querySelectorAll('ytd-watch-flexy #secondary-inner, ytd-watch-flexy #secondary, #secondary-inner, #secondary')]
      .find(el => el.offsetParent !== null && el.offsetWidth > 180);
    const creatorLink = document.querySelector('ytd-watch-flexy ytd-video-owner-renderer ytd-channel-name a, #above-the-fold ytd-channel-name a, #owner ytd-channel-name a');
    const titleEl = document.querySelector('ytd-watch-flexy h1 yt-formatted-string, #above-the-fold h1, #title h1');

    if (!secondary) {
      if (attempt < 14) setTimeout(() => renderWatchInspector(videoId, attempt + 1), 600);
      return;
    }

    const title = clean(titleEl?.textContent || document.querySelector('meta[property="og:title"]')?.content);
    const infoText = clean(document.querySelector('#info-container, #above-the-fold, ytd-watch-info-text')?.textContent);
    const likeBtnText = clean(document.querySelector('like-button-view-model, #segmented-like-button')?.innerText);
    const likes = compactNum(likeBtnText);

    // Render immediate shell so user sees it right away
    document.querySelector('#pulsescope-inspector')?.remove();
    const box = document.createElement('div');
    box.id = 'pulsescope-inspector';
    box.innerHTML = buildScorecardHtml({
      badgeLabel: 'PulseScope Video Scorecard',
      title,
      views: extractViewCount(infoText),
      avgViews: null,
      vph: null,
      likes,
      engRate: null,
      outlier: null,
      ageHours: parseAgeHours(infoText),
      snapshots: []
    });
    box.querySelector('.ps-btn').onclick = () => browser.runtime.sendMessage({ action: 'openDashboard' });
    secondary.prepend(box);

    const [playerMeta, snapshots] = await Promise.all([
      fetchWatchPlayerMeta(videoId),
      browser.runtime.sendMessage({ action: 'getVideoSnapshots', platform: 'youtube', id: videoId }).catch(() => [])
    ]);
    if (new URLSearchParams(location.search).get('v') !== videoId) return;

    const views = playerMeta?.views ?? extractViewCount(infoText);
    const ageHours = playerMeta?.ageHours ?? parseAgeHours(infoText);
    const vph = (views !== null && ageHours && ageHours > 0) ? Math.round(views / ageHours) : null;
    const engRate = (likes && views) ? ((likes / views) * 100).toFixed(2) : null;
    const tags = playerMeta?.keywords?.length
      ? playerMeta.keywords
      : (document.querySelector('meta[name="keywords"]')?.content || '').split(',').map(clean).filter(Boolean);

    const chUrl = creatorLink?.href ? abs(creatorLink.href) : (playerMeta?.channelId ? `https://www.youtube.com/channel/${playerMeta.channelId}` : '');
    const chName = clean(creatorLink?.textContent) || playerMeta?.author || '';
    const baseline = await getChannelBaselineCached(chUrl, chName);
    if (new URLSearchParams(location.search).get('v') !== videoId) return;

    const avgViews = baseline?.avgViews ?? null;
    const outlier = (views != null && avgViews > 0) ? (views / avgViews) : null;
    const durMin = playerMeta?.lengthSeconds ? `${Math.floor(playerMeta.lengthSeconds / 60)}:${String(playerMeta.lengthSeconds % 60).padStart(2, '0')}` : null;

    if (views != null) {
      browser.runtime.sendMessage({
        action: 'record',
        items: [{
          id: videoId,
          platform: 'youtube',
          type: 'video',
          title: title || `YouTube ${videoId}`,
          creator: chName,
          views,
          likes,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
        }]
      }).catch(() => {});
    }

    box.innerHTML = buildScorecardHtml({
      badgeLabel: 'PulseScope Video Scorecard',
      title,
      views,
      avgViews,
      vph,
      likes,
      engRate,
      outlier,
      ageHours,
      snapshots,
      extraRows: [
        ...(baseline ? [
          { label: 'Inscritos', value: formatCompact(baseline.subscribers) },
          { label: 'Outliers canal', value: `${baseline.outlierCount}/${baseline.sampleSize}` }
        ] : []),
        ...(playerMeta?.category ? [{ label: 'Categoria', value: playerMeta.category }] : []),
        ...(durMin ? [{ label: 'Duração', value: durMin }] : [])
      ],
      tags
    });
    box.querySelector('.ps-btn').onclick = () => browser.runtime.sendMessage({ action: 'openDashboard' });
  }

  async function renderShortsInspector(shortId, attempt = 0) {
    if (!location.pathname.includes(shortId)) return;
    const activeShort = document.querySelector('ytd-reel-video-renderer[is-active], ytd-reel-video-renderer');
    const creatorLink = activeShort?.querySelector('a[href^="/@"], ytd-channel-name a');
    const creator = clean(creatorLink?.textContent);
    if (!activeShort || !creator) {
      if (attempt < 12) setTimeout(() => renderShortsInspector(shortId, attempt + 1), 700);
      return;
    }

    const text = clean(activeShort.innerText);
    const title = clean(activeShort.querySelector('h2, .title, yt-formatted-string.ytd-reel-player-header-renderer')?.textContent) || 'YouTube Short';
    const likes = compactNum(activeShort.querySelector('#like-button, like-button-view-model')?.innerText);
    let views = extractViewCount(text);

    const [playerMeta, baseline, snapshots] = await Promise.all([
      fetchWatchPlayerMeta(shortId),
      getChannelBaselineCached(creatorLink?.href ? abs(creatorLink.href) : '', creator.replace(/^@/, '')),
      browser.runtime.sendMessage({ action: 'getVideoSnapshots', platform: 'youtube', id: shortId }).catch(() => [])
    ]);
    if (!location.pathname.includes(shortId)) return;

    const matched = baseline?.recentVideos?.find(v => v.id === shortId);
    if (playerMeta?.views != null) views = playerMeta.views;
    else if (views === null && matched?.views != null) views = matched.views;

    const ageHours = playerMeta?.ageHours ?? matched?.ageHours ?? parseAgeHours(text);
    const vph = (views != null && ageHours > 0) ? Math.round(views / ageHours) : (matched?.vph ?? null);
    const avgViews = baseline?.avgViews ?? null;
    const outlier = (views != null && avgViews > 0) ? (views / avgViews) : null;
    const engRate = (likes && views) ? ((likes / views) * 100).toFixed(2) : null;
    const tags = playerMeta?.keywords?.length ? playerMeta.keywords : [];

    if (views != null) {
      browser.runtime.sendMessage({
        action: 'record',
        items: [{
          id: shortId,
          platform: 'youtube',
          type: 'short',
          title,
          creator,
          views,
          likes,
          url: `https://www.youtube.com/shorts/${shortId}`,
          thumbnail: `https://i.ytimg.com/vi/${shortId}/frame0.jpg`
        }]
      }).catch(() => {});
    }

    renderFloatingScorecard({
      badgeLabel: 'PulseScope Shorts Scorecard',
      title,
      views,
      avgViews,
      vph,
      likes,
      engRate,
      outlier,
      ageHours,
      snapshots,
      extraRows: baseline ? [
        { label: 'Canal', value: creator },
        { label: 'Outliers canal', value: `${baseline.outlierCount}/${baseline.sampleSize}` }
      ] : [{ label: 'Canal', value: creator }],
      tags
    });
  }

  async function renderChannelInspector(channelUrl, attempt = 0) {
    const header = document.querySelector('#page-header, #channel-header, ytd-tabbed-page-header');
    if (!header) {
      if (attempt < 10) setTimeout(() => renderChannelInspector(channelUrl, attempt + 1), 700);
      return;
    }

    const baseline = await getChannelBaselineCached(channelUrl);
    if (!baseline) return;

    document.querySelector('#pulsescope-channel-banner')?.remove();
    const banner = document.createElement('div');
    banner.id = 'pulsescope-channel-banner';
    const topOutlier = baseline.recentVideos?.reduce((best, v) => (!best || (v.views || 0) > (best.views || 0) ? v : best), null);
    const topMult = (topOutlier && baseline.avgViews > 0) ? (topOutlier.views / baseline.avgViews).toFixed(1) : '—';

    banner.innerHTML = `
      <div class="ps-ch-brand">
        <span class="ps-logo">P</span>
        <div>
          <strong>PulseScope Channel Intel</strong>
          <small>Base: últimos ${baseline.sampleSize} vídeos</small>
        </div>
      </div>
      <div class="ps-ch-metrics">
        <div><small>Média / vídeo</small><b>${formatCompact(baseline.avgViews)}</b></div>
        <div><small>Mediana</small><b>${formatCompact(baseline.medianViews)}</b></div>
        <div><small>VPH médio</small><b>${formatCompact(baseline.avgVph)}/h</b></div>
        <div><small>Outliers (≥2x)</small><b>${baseline.outlierCount}/${baseline.sampleSize}</b></div>
        <div><small>Maior Outlier</small><b>${topMult}x</b></div>
        <div><small>Último vídeo</small><b>${baseline.lastUploadHours != null ? (baseline.lastUploadHours < 24 ? `${Math.round(baseline.lastUploadHours)}h` : `${Math.round(baseline.lastUploadHours / 24)}d`) : '—'}</b></div>
      </div>
      <button class="ps-ch-btn" type="button">Abrir no Painel ↗</button>
    `;
    banner.querySelector('.ps-ch-btn').onclick = () => browser.runtime.sendMessage({ action: 'openDashboard' });
    header.after(banner);
  }

  async function renderSearchInsightsPanel(query, attempt = 0) {
    if (location.pathname !== '/results') return;
    const resultCards = [...document.querySelectorAll('ytd-search ytd-video-renderer, ytd-search yt-lockup-view-model')];
    if (resultCards.length < 3 && attempt < 10) {
      setTimeout(() => renderSearchInsightsPanel(query, attempt + 1), 700);
      return;
    }

    // Extract metrics from visible search results
    const vids = [];
    resultCards.slice(0, 20).forEach(card => {
      const txt = clean(card.textContent);
      const views = extractViewCount(txt);
      const ageHours = parseAgeHours(txt);
      const vph = (views !== null && ageHours && ageHours > 0) ? Math.round(views / ageHours) : null;
      const title = clean(card.querySelector('a#video-title, h3')?.textContent);
      if (views !== null) vids.push({ title, views, ageHours, vph });
    });

    const gl = await getActiveCountry();
    const [matchRes, qRes] = await Promise.all([
      browser.runtime.sendMessage({ action: 'matchingTerms', query, gl }).catch(() => ({ terms: [] })),
      browser.runtime.sendMessage({ action: 'searchQuestions', query, gl }).catch(() => ({ questions: [] }))
    ]);
    if (location.pathname !== '/results') return;

    const viewsList = vids.map(v => v.views).filter(v => typeof v === 'number');
    const vphList = vids.map(v => v.vph).filter(v => typeof v === 'number' && v > 0);
    const avgViews = viewsList.length ? Math.round(viewsList.reduce((a, b) => a + b, 0) / viewsList.length) : 0;
    const maxViews = viewsList.length ? Math.max(...viewsList) : 0;
    const avgVph = vphList.length ? Math.round(vphList.reduce((a, b) => a + b, 0) / vphList.length) : 0;
    const recentCount = vids.filter(v => v.ageHours != null && v.ageHours <= 7 * 24).length;
    const freshPct = vids.length ? Math.round((recentCount / vids.length) * 100) : 0;

    // Transparent Opportunity Score (0-100): high VPH + high freshness + accessible views
    const demandPts = Math.min(45, Math.round(Math.log10(Math.max(10, avgVph + 1)) * 12));
    const freshPts = Math.min(35, Math.round(freshPct * 0.45));
    const accessPts = avgViews > 0 ? Math.max(5, Math.min(20, Math.round(25 - Math.log10(avgViews) * 2.5))) : 10;
    const oppScore = Math.min(99, Math.max(12, demandPts + freshPts + accessPts));
    const oppTier = oppScore >= 70 ? 'hot' : oppScore >= 45 ? 'good' : 'norm';

    // Mini SVG bar chart of top 10 search results' views
    const top10 = vids.slice(0, 10);
    const maxBar = Math.max(...top10.map(v => v.views), 1);
    const barW = 24;
    const gap = 4;
    const svgW = top10.length * (barW + gap);
    const barsSvg = top10.length ? `
      <div class="ps-prog">
        <div class="ps-compare-labels">
          <span>Distribuição de Views (Top ${top10.length})</span>
          <b>Máx: ${formatCompact(maxViews)}</b>
        </div>
        <svg viewBox="0 0 ${svgW} 56" class="ps-bars-svg" preserveAspectRatio="none">
          ${top10.map((v, i) => {
            const bh = Math.max(4, Math.round((v.views / maxBar) * 48));
            return `<rect x="${i * (barW + gap)}" y="${54 - bh}" width="${barW}" height="${bh}" rx="3" class="${v.vph >= 500 ? 'ps-bar-rect hot' : 'ps-bar-rect'}"/>`;
          }).join('')}
        </svg>
      </div>` : '';

    const terms = (matchRes?.terms || []).slice(0, 8);
    const questions = (qRes?.questions || []).slice(0, 5);

    document.querySelector('#pulsescope-search-panel')?.remove();
    const panel = document.createElement('aside');
    panel.id = 'pulsescope-search-panel';
    panel.innerHTML = `
      <div class="ps-head">
        <span class="ps-logo">P</span>
        <strong>Análise da Busca</strong>
        <span class="ps-pill ${oppTier === 'hot' ? 'hot' : ''}">Score ${oppScore}/100</span>
      </div>
      <div class="ps-search-term">Termo: <b>${esc(query)}</b></div>
      <div class="ps-grid">
        <div><small>Média de Views</small><b>${formatCompact(avgViews)}</b></div>
        <div><small>Maior Views</small><b>${formatCompact(maxViews)}</b></div>
        <div><small>VPH Médio</small><b>${avgVph ? `${formatCompact(avgVph)}/h` : '—'}</b></div>
        <div><small>Vídeos recentes (7d)</small><b>${freshPct}% (${recentCount}/${vids.length})</b></div>
      </div>
      ${barsSvg}
      ${terms.length ? `
        <div class="ps-subhead">Matching Terms</div>
        <div class="ps-tags">${terms.map(t => `<a href="https://www.youtube.com/results?search_query=${encodeURIComponent(t.term)}">${esc(t.term)}</a>`).join('')}</div>
      ` : ''}
      ${questions.length ? `
        <div class="ps-subhead">Search Questions</div>
        <div class="ps-questions">${questions.map(q => `<a href="https://www.youtube.com/results?search_query=${encodeURIComponent(q.question)}">? ${esc(q.question)}</a>`).join('')}</div>
      ` : ''}
      <button class="ps-btn" type="button">Abrir no Painel Completo ↗</button>
    `;
    panel.querySelector('.ps-btn').onclick = () => browser.runtime.sendMessage({ action: 'openDashboard' });

    const secondary = document.querySelector('ytd-two-column-search-results-renderer #secondary');
    if (secondary) {
      secondary.style.display = 'block';
      secondary.style.minWidth = '320px';
      secondary.prepend(panel);
    } else {
      panel.classList.add('ps-floating-search');
      (document.body || document.documentElement).append(panel);
    }
  }

  function renderFloatingScorecard(config) {
    document.querySelector('#pulsescope-floating-card')?.remove();
    const hostEl = document.body || document.documentElement;
    if (!hostEl) return;
    const card = document.createElement('div');
    card.id = 'pulsescope-floating-card';
    card.innerHTML = buildScorecardHtml(config);
    card.querySelector('.ps-btn').onclick = () => browser.runtime.sendMessage({ action: 'openDashboard' });
    hostEl.append(card);
  }

  /* ================= INSTAGRAM ================= */
  async function collectInstagram() {
    const seen = new Map();
    const profileMatch = location.pathname.match(/^\/([^/]+)\/?(?:reels|tagged)?\/?$/);
    const pageCreator = profileMatch && !['explore', 'reels', 'direct', 'accounts', 'p', 'reel'].includes(profileMatch[1])
      ? `@${profileMatch[1]}`
      : '';

    document.querySelectorAll('a[href*="/reel/"], a[href*="/p/"]').forEach(link => {
      const url = abs(link.href);
      const id = url.match(/\/(?:reel|p)\/([^/?]+)/)?.[1];
      if (!id || seen.has(id)) return;

      const card = link.closest('article') || link.parentElement;
      const text = clean(card?.innerText || link.innerText);

      let views = extractViewCount(text);
      if (views === null && url.includes('/reel/')) {
        const spanOverlay = [...link.querySelectorAll('span')].map(s => clean(s.textContent)).find(t => /^\d+(?:[.,]\d+)?\s*(?:mil|mi|k|m)?$/i.test(t));
        if (spanOverlay) views = compactNum(spanOverlay);
      }
      const likes = extractLikeCount(text);
      if (views === null && likes === null) return;

      const metricValue = views ?? likes;
      const creatorEl = card?.querySelector('header a[href^="/"], a[role="link"][href^="/"]');
      const creatorHref = creatorEl?.getAttribute('href')?.replace(/\//g, '');
      const creator = pageCreator || (creatorHref && !['reel', 'p', 'explore'].includes(creatorHref) ? `@${creatorHref}` : clean(creatorEl?.textContent)) || 'Instagram Creator';
      const img = link.querySelector('img') || card?.querySelector('img');

      seen.set(id, {
        id,
        platform: 'instagram',
        type: url.includes('/reel/') ? 'reel' : 'post',
        title: clean(img?.alt) || `${creator} • ${url.includes('/reel/') ? 'Reel' : 'Post'} ${id}`,
        creator,
        views: metricValue,
        likes,
        isLikesFallback: views === null,
        url,
        thumbnail: img?.src || '',
        _el: link
      });
    });

    // Active /p/<id>/ or /reel/<id>/ modal or page
    const singleMatch = location.pathname.match(/\/(p|reel)\/([^/?]+)/);
    if (singleMatch && !seen.has(singleMatch[2])) {
      const id = singleMatch[2];
      const dialog = document.querySelector('div[role="dialog"] article, main article, div[role="dialog"], main');
      if (dialog) {
        const text = clean(dialog.innerText);
        const views = extractViewCount(text);
        let likes = extractLikeCount(text);
        if (likes === null) {
          const numSpan = [...dialog.querySelectorAll('section a, section button, section span')]
            .map(el => clean(el.textContent))
            .find(t => /^\d+(?:[.,]\d+)?\s*(?:mil|mi|k|m)?$/i.test(t));
          if (numSpan) likes = compactNum(numSpan);
        }
        const metricValue = views ?? likes;
        if (metricValue !== null) {
          const pathCreator = location.pathname.match(/^\/([^/]+)\/(?:p|reel)\//)?.[1];
          const creatorEl = dialog.querySelector('header a[href^="/"]');
          const creatorHref = creatorEl?.getAttribute('href')?.replace(/\//g, '');
          const rawUser = pathCreator || creatorHref;
          const creator = (rawUser ? `@${rawUser}` : clean(creatorEl?.textContent)) || 'Instagram Creator';
          const img = dialog.querySelector('img');
          const mediaBox = dialog.querySelector('video, img')?.parentElement || dialog;
          seen.set(id, {
            id,
            platform: 'instagram',
            type: singleMatch[1] === 'reel' ? 'reel' : 'post',
            title: clean(img?.alt) || `${creator} • ${singleMatch[1] === 'reel' ? 'Reel' : 'Post'} ${id}`,
            creator,
            views: metricValue,
            likes,
            isLikesFallback: views === null,
            url: location.href,
            thumbnail: img?.src || '',
            _el: mediaBox
          });
        }
      }
    }

    const items = [...seen.values()];
    const byCreator = new Map();
    items.forEach(it => {
      if (!byCreator.has(it.creator)) byCreator.set(it.creator, []);
      byCreator.get(it.creator).push(it);
    });

    for (const [creator, group] of byCreator.entries()) {
      let avgViews = null;
      let avgLikes = null;
      const hist = await getCreatorBaseline('instagram', creator);
      if (hist) {
        avgViews = hist.avgViews || null;
        avgLikes = hist.avgLikes || hist.avgViews || null;
      } else if (group.length >= 2) {
        avgViews = group.reduce((s, it) => s + (it.views || 0), 0) / group.length;
        avgLikes = avgViews;
      }

      group.forEach(it => {
        const realNode = hist?.postsByCode?.[it.id];
        if (realNode?.views && it.isLikesFallback) {
          it.views = realNode.views;
          it.isLikesFallback = false;
        }
        const baselineVal = it.isLikesFallback ? (avgLikes ?? avgViews) : avgViews;
        const outlier = (baselineVal && baselineVal > 0) ? Number((it.views / baselineVal).toFixed(2)) : null;
        if (outlier) it.outlierScore = outlier;
        if (it._el) {
          setThumbBadge(it._el, null, `${formatCompact(it.views)} ${it.isLikesFallback ? 'likes' : 'views'}`, outlier);
        }
        delete it._el;
      });
    }

    return items;
  }

  /* ================= TIKTOK & CREATIVE CENTER ================= */
  async function collectTikTok() {
    const items = new Map();
    const sounds = new Map();

    if (host.includes('ads.tiktok.com')) {
      const rows = document.querySelectorAll('[class*="soundItem"], [class*="SoundItem"], [class*="rankList"] > div, table tbody tr');
      rows.forEach((row, idx) => {
        const text = clean(row.innerText);
        if (!text || text.length < 3) return;
        const link = row.querySelector('a[href]')?.href || location.href;
        const lines = row.innerText.split('\n').map(clean).filter(Boolean);
        const title = lines[0]?.replace(/^\d+$/, '').trim() || lines[1];
        if (!title || title.length < 2) return;
        const artist = lines.find((l, i) => i > 0 && !/^\d/.test(l) && l !== title) || '';
        const usageMatch = text.match(/(\d+(?:[.,]\d+)?\s*[KMBkmb]?)\s*(?:videos|vídeos|posts)/i);
        const key = `cc:${title.toLowerCase()}`;
        sounds.set(key, {
          id: key,
          rank: idx + 1,
          title,
          artist,
          usageText: usageMatch ? usageMatch[1] : '',
          usageCount: usageMatch ? compactNum(usageMatch[1]) : 0,
          url: link,
          source: 'TikTok Creative Center'
        });
      });
    }

    document.querySelectorAll('a[href*="/video/"]').forEach(link => {
      const url = abs(link.href);
      const m = url.match(/@([^/]+)\/video\/(\d+)/);
      if (!m) return;
      const creator = `@${m[1]}`;
      const id = m[2];
      if (items.has(id)) return;
      const card = link.closest('[data-e2e="user-post-item"], [data-e2e="search_top-item"], div[class*="DivItemContainer"], article') || link.parentElement;
      const text = clean(card?.innerText || link.innerText);
      const views = compactNum(card?.querySelector('[data-e2e="video-views"], strong[data-e2e]')?.textContent) ?? extractViewCount(text);
      if (views === null) return;

      const img = card?.querySelector('img');
      const soundLink = card?.querySelector('a[href*="/music/"], [data-e2e="browse-music"], [data-e2e="video-music"]');
      const soundTitle = clean(soundLink?.textContent);
      if (soundTitle) {
        const sKey = `tt:${soundTitle.toLowerCase()}`;
        sounds.set(sKey, {
          id: sKey,
          title: soundTitle,
          artist: creator,
          usageText: `${formatCompact(views)} views`,
          usageCount: views,
          url: soundLink?.href ? abs(soundLink.href) : url,
          source: 'TikTok Feed'
        });
      }

      items.set(id, {
        id,
        platform: 'tiktok',
        type: 'tiktok',
        title: clean(img?.alt) || clean(text.slice(0, 100)) || `TikTok ${id}`,
        creator,
        views,
        soundTitle,
        url,
        thumbnail: img?.src || '',
        _el: link.querySelector('img, video') ? link : null
      });
    });

    // Active TikTok video page scorecard
    const ttMatch = location.pathname.match(/^\/@([^/]+)\/video\/(\d+)/);
    if (ttMatch && `${location.pathname}` !== lastRouteKey) {
      lastRouteKey = location.pathname;
      const creator = `@${ttMatch[1]}`;
      const likes = compactNum(document.querySelector('[data-e2e="like-count"], [data-e2e="browse-like-count"]')?.textContent);
      const comments = compactNum(document.querySelector('[data-e2e="comment-count"], [data-e2e="browse-comment-count"]')?.textContent);
      const soundTitle = clean(document.querySelector('[data-e2e="browse-music"], [data-e2e="video-music"]')?.textContent);
      const hist = await getCreatorBaseline('tiktok', creator);
      const matched = items.get(ttMatch[2]);
      let views = matched?.views ?? compactNum(document.querySelector('[data-e2e="video-views"], [data-e2e="browse-video-views"]')?.textContent);
      if (views == null) {
        const rehyd = document.querySelector('#__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent || '';
        const idIdx = rehyd.indexOf(`"${ttMatch[2]}"`);
        if (idIdx !== -1) {
          const slice = rehyd.slice(idIdx, idIdx + 3000);
          const pm = slice.match(/"playCount"\s*:\s*(\d+)/);
          if (pm) views = Number(pm[1]);
        }
      }
      const avgViews = hist?.avgViews ?? null;
      const outlier = (views && avgViews) ? (views / avgViews) : null;
      const engRate = (likes && views) ? ((likes / views) * 100).toFixed(2) : null;

      renderFloatingScorecard({
        badgeLabel: 'PulseScope TikTok Scorecard',
        title: matched?.title || soundTitle || `TikTok ${ttMatch[2]}`,
        views,
        avgViews,
        vph: null,
        likes,
        engRate,
        outlier,
        extraRows: [
          { label: 'Criador', value: creator },
          { label: 'Comentários', value: formatCompact(comments) }
        ],
        tags: soundTitle ? [soundTitle] : []
      });
    }

    const itemList = [...items.values()];
    const byCreator = new Map();
    itemList.forEach(it => {
      if (!byCreator.has(it.creator)) byCreator.set(it.creator, []);
      byCreator.get(it.creator).push(it);
    });
    for (const [creator, group] of byCreator.entries()) {
      let avg = null;
      if (group.length >= 2) {
        avg = group.reduce((s, it) => s + (it.views || 0), 0) / group.length;
      } else {
        const hist = await getCreatorBaseline('tiktok', creator);
        if (hist?.avgViews > 0) avg = hist.avgViews;
      }
      group.forEach(it => {
        const outlier = (avg && avg > 0) ? Number((it.views / avg).toFixed(2)) : null;
        if (outlier) it.outlierScore = outlier;
        if (it._el) setThumbBadge(it._el, null, `${formatCompact(it.views)} views`, outlier);
        delete it._el;
      });
    }

    return { items: itemList, sounds: [...sounds.values()] };
  }

  /* ================= X / TWITTER ================= */
  function collectX() {
    const seen = new Map();
    document.querySelectorAll('article[data-testid="tweet"]').forEach(tweet => {
      const statusLink = [...tweet.querySelectorAll('a[href*="/status/"]')].find(a => /\/status\/\d+$/.test(a.getAttribute('href') || ''));
      if (!statusLink) return;
      const url = abs(statusLink.href);
      const m = url.match(/\/([^/]+)\/status\/(\d+)/);
      if (!m) return;
      const handle = `@${m[1]}`;
      const id = m[2];
      if (seen.has(id)) return;
      const text = clean(tweet.querySelector('[data-testid="tweetText"]')?.innerText);
      const time = tweet.querySelector('time')?.getAttribute('datetime') || '';

      const metricVal = selector => {
        const el = tweet.querySelector(selector);
        return compactNum(el?.getAttribute('aria-label') || el?.innerText) || 0;
      };

      const replies = metricVal('[data-testid="reply"]');
      const reposts = metricVal('[data-testid="retweet"]');
      const likes = metricVal('[data-testid="like"]');
      const analyticsEl = tweet.querySelector('a[href*="/analytics"]');
      const views = compactNum(analyticsEl?.getAttribute('aria-label') || analyticsEl?.innerText) || 0;
      const engagementScore = likes + reposts * 2 + replies;
      const engagementRate = views > 0 ? Number((((likes + reposts + replies) / views) * 100).toFixed(2)) : 0;

      seen.set(id, {
        id,
        handle,
        text: text || '(mídia/post)',
        url,
        time,
        views,
        likes,
        reposts,
        replies,
        engagementScore,
        engagementRate
      });
    });
    return [...seen.values()];
  }

  /* ================= IN-PAGE VIDIQ-STYLE DRAWER ================= */
  function ensureDrawer() {
    if (document.querySelector('#pulsescope-drawer')) return document.querySelector('#pulsescope-drawer');
    const hostEl = document.body || document.documentElement;
    if (!hostEl) return null;

    const drawer = document.createElement('aside');
    drawer.id = 'pulsescope-drawer';
    drawer.innerHTML = `
      <div class="psd-head">
        <span class="psd-logo">P</span>
        <div>
          <strong>PulseScope</strong>
          <small>${esc(platform.toUpperCase())} • Ao vivo</small>
        </div>
        <button class="psd-close" type="button" title="Fechar">✕</button>
      </div>
      <div class="psd-tabs">
        <button class="psd-tab active" data-dtab="page">Nesta página</button>
        <button class="psd-tab" data-dtab="keywords">Keywords</button>
        <button class="psd-tab" data-dtab="outliers">Outliers</button>
      </div>
      <div class="psd-search">
        <input id="psdQuery" placeholder="Pesquisar keyword, nicho ou termo..." autocomplete="off">
        <button id="psdGo" type="button">Ir</button>
      </div>
      <div id="psdBody" class="psd-body"></div>
      <div class="psd-foot">
        <button id="psdOpenFull" class="psd-primary" type="button">Abrir Central Completa (15 ferramentas) ↗</button>
      </div>
    `;
    hostEl.append(drawer);

    drawer.querySelector('.psd-close').onclick = () => drawer.classList.remove('open');
    drawer.querySelector('#psdOpenFull').onclick = () => browser.runtime.sendMessage({ action: 'openDashboard' });

    let activeDtab = 'page';
    const renderPageItems = () => {
      const body = drawer.querySelector('#psdBody');
      if (!latestPageItems.length) {
        body.innerHTML = `<div class="psd-empty">Role a página ou abra a aba Reels/Vídeos para capturar itens com visualizações.</div>`;
        return;
      }
      const sorted = [...latestPageItems].sort((a, b) => (b.outlierScore || 0) - (a.outlierScore || 0) || (b.vph || 0) - (a.vph || 0) || (b.views || 0) - (a.views || 0));
      body.innerHTML = sorted.slice(0, 15).map(item => `
        <a class="psd-item" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">
          <strong>${item.outlierScore ? `<span class="psd-mult">${item.outlierScore}x</span> ` : ''}${esc(item.title)}</strong>
          <small>${esc(item.creator || platform)} • ${formatCompact(item.views)} ${item.isLikesFallback ? 'likes' : 'views'}${item.vph ? ` • ${formatCompact(item.vph)} VPH` : ''}</small>
        </a>
      `).join('');
    };

    const runDrawerQuery = async () => {
      const q = clean(drawer.querySelector('#psdQuery').value);
      const body = drawer.querySelector('#psdBody');
      if (activeDtab === 'page') {
        renderPageItems();
        return;
      }
      body.innerHTML = '<div class="psd-empty">Consultando dados reais...</div>';
      try {
        const gl = await getActiveCountry();
        if (activeDtab === 'keywords') {
          const res = await browser.runtime.sendMessage({ action: 'matchingTerms', query: q || 'inteligencia artificial', gl });
          const terms = res?.terms || [];
          body.innerHTML = terms.length
            ? terms.slice(0, 15).map((t, idx) => `<div class="psd-item"><strong>${idx + 1}. ${esc(t.term)}</strong><small>${t.wordCount} palavras</small></div>`).join('')
            : '<div class="psd-empty">Nenhum termo encontrado.</div>';
        } else if (activeDtab === 'outliers') {
          const res = await browser.runtime.sendMessage({ action: 'findOutliers', query: q, gl, minMultiplier: 1.8 });
          const vids = res?.videos || [];
          body.innerHTML = vids.length
            ? vids.slice(0, 12).map(v => `
              <a class="psd-item" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">
                <strong><span class="psd-mult">${v.outlierScore}x</span> ${esc(v.title)}</strong>
                <small>${esc(v.creator)} • ${formatCompact(v.views)} views (média ${formatCompact(v.channelAvgViews)})</small>
              </a>`).join('')
            : '<div class="psd-empty">Nenhum outlier encontrado para essa busca.</div>';
        }
      } catch (err) {
        body.innerHTML = `<div class="psd-empty">Erro: ${esc(err.message)}</div>`;
      }
    };

    drawer.querySelectorAll('.psd-tab').forEach(btn => {
      btn.onclick = () => {
        drawer.querySelectorAll('.psd-tab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activeDtab = btn.dataset.dtab;
        runDrawerQuery();
      };
    });
    drawer.querySelector('#psdGo').onclick = runDrawerQuery;
    drawer.querySelector('#psdQuery').addEventListener('keydown', e => {
      if (e.key === 'Enter') runDrawerQuery();
    });
    drawer._refreshPage = () => { if (activeDtab === 'page') renderPageItems(); };

    return drawer;
  }

  async function collect() {
    try {
      if (platform === 'youtube') {
        const items = collectYouTube();
        latestPageItems = items;
        if (items.length) {
          await browser.runtime.sendMessage({ action: 'record', items });
          updateBadgeCount(items.length);
        }
      } else if (platform === 'instagram') {
        const items = await collectInstagram();
        latestPageItems = items;
        if (items.length) {
          await browser.runtime.sendMessage({ action: 'record', items });
          updateBadgeCount(items.length);
        }
      } else if (platform === 'tiktok') {
        const { items, sounds } = await collectTikTok();
        latestPageItems = items;
        if (items.length) await browser.runtime.sendMessage({ action: 'record', items });
        if (sounds.length) await browser.runtime.sendMessage({ action: 'recordTikTokSounds', sounds });
        updateBadgeCount(items.length + sounds.length);
      } else if (platform === 'x') {
        const posts = collectX();
        latestPageItems = posts.map(p => ({ title: p.text, creator: p.handle, views: p.views, url: p.url }));
        if (posts.length) {
          await browser.runtime.sendMessage({ action: 'recordXPosts', posts });
          updateBadgeCount(posts.length);
        }
      }
      const drawer = document.querySelector('#pulsescope-drawer');
      if (drawer && drawer.classList.contains('open') && drawer._refreshPage) {
        drawer._refreshPage();
      }
    } catch {
      // ignore transient context invalidation
    }
  }

  function injectBadge() {
    if (document.querySelector('#pulsescope-badge')) return;
    const hostEl = document.body || document.documentElement;
    if (!hostEl) return;
    const node = document.createElement('button');
    node.id = 'pulsescope-badge';
    node.type = 'button';
    node.innerHTML = '<b>P</b><span>PulseScope <small>• ativo</small></span>';
    node.title = 'Abrir painel lateral PulseScope';
    node.onclick = () => {
      const drawer = ensureDrawer();
      if (drawer) {
        drawer.classList.toggle('open');
        if (drawer._refreshPage) drawer._refreshPage();
      }
    };
    hostEl.append(node);
  }

  injectBadge();
  collect();

  window.addEventListener('yt-navigate-finish', () => setTimeout(collect, 500));
  window.addEventListener('popstate', () => setTimeout(collect, 500));

  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      collect();
    }
  }, 900);

  let timer;
  new MutationObserver(() => {
    injectBadge();
    clearTimeout(timer);
    timer = setTimeout(collect, 1100);
  }).observe(document.documentElement, { childList: true, subtree: true });

  setInterval(collect, 3 * 60 * 1000);
})();
