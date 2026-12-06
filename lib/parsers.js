/* PulseScope Parsers — YouTube ytInitialData & Google Trends RSS */
/* global globalThis */

const PulseParsers = (() => {
  const clean = value => String(value || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

  function textOf(node) {
    if (!node) return '';
    if (typeof node === 'string') return clean(node);
    if (node.simpleText) return clean(node.simpleText);
    if (node.content) return clean(node.content);
    if (Array.isArray(node.runs)) return clean(node.runs.map(r => r.text || '').join(''));
    if (node.accessibility?.accessibilityData?.label) return clean(node.accessibility.accessibilityData.label);
    return '';
  }

  /**
   * Parses compact numbers in PT/EN/ES (e.g. "1,2 mi", "120 mil", "4.5K", "18M").
   */
  function parseCompactNumber(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    const str = clean(raw).toLowerCase();
    if (!str) return null;
    if (/^(sem|no|zero)\b/.test(str)) return 0;

    const match = str.match(/(\d+(?:[.,]\d+)?)\s*(milh(?:ão|ões|oes)|mill(?:ón|ones)|bilh(?:ão|ões|oes)|mil|mi|k|m|b)?/i);
    if (!match) return null;

    let numStr = match[1];
    const suffix = (match[2] || '').toLowerCase();

    // Handle thousands separators like "12.345" or "12,345" when no suffix
    if (!suffix) {
      if (/^\d{1,3}(\.\d{3})+$/.test(numStr)) numStr = numStr.replace(/\./g, '');
      else if (/^\d{1,3}(,\d{3})+$/.test(numStr)) numStr = numStr.replace(/,/g, '');
      else numStr = numStr.replace(',', '.');
    } else {
      numStr = numStr.replace(',', '.');
    }

    const amount = Number(numStr);
    if (!Number.isFinite(amount)) return null;

    let mult = 1;
    if (suffix === 'k' || suffix === 'mil') mult = 1e3;
    else if (suffix === 'm' || suffix === 'mi' || suffix.startsWith('milh') || suffix.startsWith('mill')) mult = 1e6;
    else if (suffix === 'b' || suffix.startsWith('bilh')) mult = 1e9;

    return Math.round(amount * mult);
  }

  /**
   * Parses relative time strings (PT/EN/ES) into approximate hours ago.
   */
  function parseRelativeAgeHours(raw) {
    const str = clean(raw).toLowerCase();
    if (!str) return null;
    if (/(agora|just now|live|ao vivo|en directo|ahora)/.test(str)) return 0.5;

    const match = str.match(/(\d+)\s*(seg(?:undo)?s?|sec(?:ond)?s?|min(?:uto)?s?|h(?:ora)?s?|hour?s?|hr?s?|d(?:ia|ía)?s?|day?s?|sem(?:ana)?s?|week?s?|m(?:ê|e)s(?:es)?|month?s?|ano?s?|year?s?|año?s?)/i);
    if (!match) return null;
    const n = Number(match[1]);
    const unit = match[2];
    if (!Number.isFinite(n) || n <= 0) return null;

    if (/^seg|^sec/.test(unit)) return Math.max(0.05, n / 3600);
    if (/^min/.test(unit)) return Math.max(0.05, n / 60);
    if (/^h/.test(unit)) return n;
    if (/^d/.test(unit)) return n * 24;
    if (/^sem|^w/.test(unit)) return n * 24 * 7;
    if (/^m/.test(unit)) return n * 24 * 30;
    if (/^a|^y/.test(unit)) return n * 24 * 365;
    return null;
  }

  function extractYtInitialData(html) {
    if (!html) return null;
    const patterns = [
      /var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/,
      /window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/,
      /ytInitialData\s*=\s*(\{[\s\S]*?\});\s*(?:var|const|let|window|<\/script>)/
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m && m[1]) {
        try {
          return JSON.parse(m[1]);
        } catch {
          // try next pattern
        }
      }
    }
    return null;
  }

  function parseVideoRenderer(r, defaultCreator = null) {
    if (!r || !r.videoId) return null;
    const id = r.videoId;
    const title = textOf(r.title);
    if (!title) return null;

    const viewsText = textOf(r.viewCountText) || textOf(r.shortViewCountText);
    const views = parseCompactNumber(viewsText);
    const publishedText = textOf(r.publishedTimeText);
    const ageHours = parseRelativeAgeHours(publishedText);
    const duration = textOf(r.lengthText) || (r.thumbnailOverlays?.find(o => o.thumbnailOverlayTimeStatusRenderer)?.thumbnailOverlayTimeStatusRenderer?.text ? textOf(r.thumbnailOverlays.find(o => o.thumbnailOverlayTimeStatusRenderer).thumbnailOverlayTimeStatusRenderer.text) : '');

    const ownerRun = r.ownerText?.runs?.[0] || r.longBylineText?.runs?.[0] || r.shortBylineText?.runs?.[0];
    const creator = clean(ownerRun?.text) || defaultCreator?.name || '';
    const browseId = ownerRun?.navigationEndpoint?.browseEndpoint?.browseId || defaultCreator?.id || '';
    const canonicalBaseUrl = ownerRun?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || defaultCreator?.url || '';
    const creatorUrl = canonicalBaseUrl ? `https://www.youtube.com${canonicalBaseUrl}` : (browseId ? `https://www.youtube.com/channel/${browseId}` : '');

    const thumbs = r.thumbnail?.thumbnails || [];
    const thumbnail = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    const isShort = Boolean(r.navigationEndpoint?.reelWatchEndpoint) || duration === 'SHORTS';
    const isLive = /live|ao vivo/i.test(duration) || Boolean(r.badges?.some(b => /live|ao vivo/i.test(textOf(b.metadataBadgeRenderer?.label))));

    const vph = (views !== null && ageHours && ageHours > 0) ? Math.round(views / ageHours) : null;

    return {
      id,
      platform: 'youtube',
      type: isShort ? 'short' : (isLive ? 'live' : 'video'),
      title,
      creator,
      creatorId: browseId,
      creatorUrl,
      views,
      viewsText,
      publishedText,
      ageHours,
      vph,
      duration: isShort ? 'SHORTS' : duration,
      url: isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
      thumbnail
    };
  }

  function parseLockupViewModel(l, defaultCreator = null) {
    if (!l || !l.contentId) return null;
    if (l.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' || l.contentImage?.collectionThumbnailViewModel) return null;
    const id = l.contentId;
    const meta = l.metadata?.lockupMetadataViewModel;
    const title = textOf(meta?.title);
    if (!title) return null;

    let views = null;
    let viewsText = '';
    let publishedText = '';
    let creator = defaultCreator?.name || '';
    let creatorId = defaultCreator?.id || '';
    let creatorUrl = defaultCreator?.url || '';

    const avatarEp = meta?.image?.decoratedAvatarViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint;
    if (avatarEp?.browseId && !creatorId) creatorId = avatarEp.browseId;
    if (avatarEp?.canonicalBaseUrl && !creatorUrl) creatorUrl = `https://www.youtube.com${avatarEp.canonicalBaseUrl}`;

    const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
    for (const row of rows) {
      for (const part of (row.metadataParts || [])) {
        const label = clean(part.accessibilityLabel || textOf(part.text));
        const txt = textOf(part.text);
        if (!label && !txt) continue;
        const partEp = part.text?.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint;
        if (partEp?.browseId && !creatorId) creatorId = partEp.browseId;
        if (partEp?.canonicalBaseUrl && !creatorUrl) creatorUrl = `https://www.youtube.com${partEp.canonicalBaseUrl}`;
        if (/(visualiza|view|assistindo|watching)/i.test(label)) {
          viewsText = txt || label;
          views = parseCompactNumber(label) ?? parseCompactNumber(txt);
        } else if (/(há |ago|hace |streamed|transmitido)/i.test(label)) {
          publishedText = txt || label;
        } else if (!creator && txt && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(txt)) {
          creator = txt;
        }
      }
    }

    if (!creatorUrl && creatorId) creatorUrl = `https://www.youtube.com/channel/${creatorId}`;

    const ageHours = parseRelativeAgeHours(publishedText);
    const vph = (views !== null && ageHours && ageHours > 0) ? Math.round(views / ageHours) : null;

    const overlays = l.contentImage?.thumbnailViewModel?.overlays || [];
    let duration = '';
    for (const ov of overlays) {
      const badge = ov.thumbnailBottomOverlayViewModel?.badges?.[0]?.thumbnailBadgeViewModel;
      if (badge?.text) {
        duration = clean(badge.text);
        break;
      }
    }

    const sources = l.contentImage?.thumbnailViewModel?.image?.sources || [];
    const thumbnail = sources[sources.length - 1]?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    const isShort = l.contentType === 'LOCKUP_CONTENT_TYPE_SHORT' || duration === 'SHORTS';

    return {
      id,
      platform: 'youtube',
      type: isShort ? 'short' : 'video',
      title,
      creator,
      creatorId,
      creatorUrl,
      views,
      viewsText,
      publishedText,
      ageHours,
      vph,
      duration,
      url: isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
      thumbnail
    };
  }

  function parseShortsLockup(s, defaultCreator = null) {
    const ep = s?.onTap?.innertubeCommand?.reelWatchEndpoint;
    const id = ep?.videoId || s?.entityId?.replace(/^shorts-shelf-item-/, '');
    if (!id) return null;

    const acc = clean(s.accessibilityText);
    const primary = textOf(s.overlayMetadata?.primaryText);
    const secondary = textOf(s.overlayMetadata?.secondaryText);
    const title = primary || acc.split(',')[0] || 'YouTube Short';

    const secParts = secondary ? secondary.split(/\s*[·•]\s*/).map(clean).filter(Boolean) : [];
    const viewsPart = secParts.find(p => /(visualiza|view|assistindo|watching)/i.test(p)) || secParts[0] || '';
    const pubPart = secParts.find(p => /(há |ago|hace |agora|just now)/i.test(p)) || '';

    const views = parseCompactNumber(viewsPart || secondary) ?? parseCompactNumber(acc);
    const ageHours = parseRelativeAgeHours(pubPart || secondary || acc);
    const vph = (views !== null && ageHours && ageHours > 0) ? Math.round(views / ageHours) : null;

    const thumbs = ep?.thumbnail?.thumbnails || s.thumbnail?.sources || [];
    const thumbnail = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/frame0.jpg`;

    return {
      id,
      platform: 'youtube',
      type: 'short',
      title,
      creator: defaultCreator?.name || '',
      creatorId: defaultCreator?.id || '',
      creatorUrl: defaultCreator?.url || '',
      views,
      viewsText: viewsPart || secondary || '',
      publishedText: pubPart,
      ageHours,
      vph,
      duration: 'SHORTS',
      url: `https://www.youtube.com/shorts/${id}`,
      thumbnail
    };
  }

  function parseChannelRenderer(c) {
    if (!c || !c.channelId) return null;
    const id = c.channelId;
    const name = textOf(c.title);
    const handle = textOf(c.subscriberCountText); // YT puts @handle in subscriberCountText on newer layouts, and videoCountText has subscribers!
    const videoOrSub = textOf(c.videoCountText);
    let subscribers = null;
    let handleText = '';

    if (handle.startsWith('@')) {
      handleText = handle;
      subscribers = parseCompactNumber(videoOrSub);
    } else {
      subscribers = parseCompactNumber(handle);
    }

    const canonical = c.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl;
    const url = canonical ? `https://www.youtube.com${canonical}` : `https://www.youtube.com/channel/${id}`;
    const thumbs = c.thumbnail?.thumbnails || [];
    const avatar = thumbs[thumbs.length - 1]?.url || '';
    const description = textOf(c.descriptionSnippet);

    return {
      id,
      platform: 'youtube',
      type: 'channel',
      name,
      handle: handleText,
      subscribers,
      subscribersText: handle.startsWith('@') ? videoOrSub : handle,
      description,
      url: url.startsWith('http') ? url : `https://www.youtube.com${url}`,
      avatar: avatar.startsWith('//') ? `https:${avatar}` : avatar
    };
  }

  function parsePlaylistRenderer(p) {
    if (!p || !p.playlistId) return null;
    const id = p.playlistId;
    const title = textOf(p.title);
    const videoCount = parseCompactNumber(textOf(p.videoCountText) || p.videoCount);
    const creator = textOf(p.longBylineText) || textOf(p.shortBylineText);
    const thumbs = p.thumbnails?.[0]?.thumbnails || [];
    const thumbnail = thumbs[thumbs.length - 1]?.url || '';

    return {
      id,
      platform: 'youtube',
      type: 'playlist',
      title,
      creator,
      videoCount,
      url: `https://www.youtube.com/playlist?list=${id}`,
      thumbnail
    };
  }

  /**
   * Recursively walks ytInitialData to extract videos, shorts, channels, and playlists.
   */
  function parseYouTubeData(data, defaultCreator = null) {
    const videos = new Map();
    const channels = new Map();
    const playlists = new Map();

    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }

      if (node.videoRenderer) {
        const v = parseVideoRenderer(node.videoRenderer, defaultCreator);
        if (v && !videos.has(v.id)) videos.set(v.id, v);
      }
      if (node.gridVideoRenderer) {
        const v = parseVideoRenderer(node.gridVideoRenderer, defaultCreator);
        if (v && !videos.has(v.id)) videos.set(v.id, v);
      }
      if (node.lockupViewModel) {
        const v = parseLockupViewModel(node.lockupViewModel, defaultCreator);
        if (v && !videos.has(v.id)) videos.set(v.id, v);
      }
      if (node.shortsLockupViewModel) {
        const v = parseShortsLockup(node.shortsLockupViewModel, defaultCreator);
        if (v && !videos.has(v.id)) videos.set(v.id, v);
      }
      if (node.reelItemRenderer) {
        const r = node.reelItemRenderer;
        const id = r.videoId;
        if (id && !videos.has(id)) {
          const title = textOf(r.headline) || 'YouTube Short';
          const views = parseCompactNumber(textOf(r.viewCountText));
          const thumbs = r.thumbnail?.thumbnails || [];
          videos.set(id, {
            id,
            platform: 'youtube',
            type: 'short',
            title,
            creator: defaultCreator?.name || '',
            creatorId: defaultCreator?.id || '',
            creatorUrl: defaultCreator?.url || '',
            views,
            viewsText: textOf(r.viewCountText),
            publishedText: '',
            ageHours: null,
            vph: null,
            duration: 'SHORTS',
            url: `https://www.youtube.com/shorts/${id}`,
            thumbnail: thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/frame0.jpg`
          });
        }
      }
      if (node.channelRenderer) {
        const ch = parseChannelRenderer(node.channelRenderer);
        if (ch && !channels.has(ch.id)) channels.set(ch.id, ch);
      }
      if (node.playlistRenderer) {
        const pl = parsePlaylistRenderer(node.playlistRenderer);
        if (pl && !playlists.has(pl.id)) playlists.set(pl.id, pl);
      }

      for (const key of Object.keys(node)) {
        if (key === 'videoRenderer' || key === 'gridVideoRenderer' || key === 'lockupViewModel' || key === 'shortsLockupViewModel' || key === 'channelRenderer' || key === 'playlistRenderer') continue;
        walk(node[key]);
      }
    }

    walk(data);
    return {
      videos: [...videos.values()],
      channels: [...channels.values()],
      playlists: [...playlists.values()]
    };
  }

  function parseChannelHeader(data) {
    const meta = data?.metadata?.channelMetadataRenderer || {};
    const header = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || {};
    const title = clean(meta.title || textOf(header.title));
    const channelId = meta.externalId || '';
    const vanity = meta.vanityChannelUrl || meta.channelUrl || '';
    const avatar = meta.avatar?.thumbnails?.[0]?.url || '';

    let subscribers = null;
    let subscribersText = '';
    const rows = header.metadata?.contentMetadataViewModel?.metadataRows || [];
    for (const row of rows) {
      for (const part of (row.metadataParts || [])) {
        const t = textOf(part.text);
        if (/(inscrito|subscriber|suscriptor)/i.test(t)) {
          subscribersText = t;
          subscribers = parseCompactNumber(t);
        }
      }
    }

    // Fallback for older c4TabbedHeaderRenderer
    const c4 = data?.header?.c4TabbedHeaderRenderer;
    if (c4 && !subscribers) {
      subscribersText = textOf(c4.subscriberCountText);
      subscribers = parseCompactNumber(subscribersText);
    }

    return {
      id: channelId,
      name: title,
      url: vanity || (channelId ? `https://www.youtube.com/channel/${channelId}` : ''),
      avatar,
      subscribers,
      subscribersText
    };
  }

  /**
   * Parses Google Trends RSS XML without DOMParser (safe in MV3 background).
   */
  function parseGoogleTrendsRss(xml) {
    if (!xml) return [];
    const items = [];
    const decode = s => (s || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();

    const itemRegex = /<item>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = itemRegex.exec(xml)) !== null) {
      const block = m[1];
      const tag = name => {
        const r = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`);
        const found = block.match(r);
        return found ? decode(found[1]) : '';
      };
      const title = tag('title');
      if (!title) continue;
      const traffic = tag('ht:approx_traffic');
      const pubDate = tag('pubDate');
      const newsTitle = tag('ht:news_item_title');
      const newsUrl = tag('ht:news_item_url');
      items.push({
        term: title,
        traffic,
        trafficNumeric: parseCompactNumber(traffic) || 0,
        pubDate,
        newsTitle,
        newsUrl
      });
    }
    return items;
  }

  return {
    clean,
    parseCompactNumber,
    parseRelativeAgeHours,
    extractYtInitialData,
    parseYouTubeData,
    parseChannelHeader,
    parseGoogleTrendsRss
  };
})();

if (typeof globalThis !== 'undefined') {
  globalThis.PulseParsers = PulseParsers;
}
