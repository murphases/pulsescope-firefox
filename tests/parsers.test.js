const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const parsersCode = fs.readFileSync(path.join(__dirname, '..', 'lib', 'parsers.js'), 'utf8');
const ctx = { globalThis: {} };
vm.runInNewContext(parsersCode, ctx);
const PulseParsers = ctx.globalThis.PulseParsers;

test('parseCompactNumber handles PT/EN/ES numbers and suffixes', () => {
  assert.equal(PulseParsers.parseCompactNumber('1,2 mi'), 1200000);
  assert.equal(PulseParsers.parseCompactNumber('120 mil'), 120000);
  assert.equal(PulseParsers.parseCompactNumber('4.5K'), 4500);
  assert.equal(PulseParsers.parseCompactNumber('18M'), 18000000);
  assert.equal(PulseParsers.parseCompactNumber('2B'), 2000000000);
  assert.equal(PulseParsers.parseCompactNumber('175.229 visualizações'), 175229);
  assert.equal(PulseParsers.parseCompactNumber('sem visualizações'), 0);
  assert.equal(PulseParsers.parseCompactNumber(''), null);
});

test('parseRelativeAgeHours converts PT/EN/ES relative times to hours', () => {
  assert.equal(PulseParsers.parseRelativeAgeHours('há 10 h'), 10);
  assert.equal(PulseParsers.parseRelativeAgeHours('2 days ago'), 48);
  assert.equal(PulseParsers.parseRelativeAgeHours('3 semanas'), 504);
  assert.equal(PulseParsers.parseRelativeAgeHours('1 mês'), 720);
  assert.equal(PulseParsers.parseRelativeAgeHours('30 min'), 0.5);
  assert.equal(PulseParsers.parseRelativeAgeHours('ao vivo'), 0.5);
  assert.equal(PulseParsers.parseRelativeAgeHours('sem data'), null);
});

test('extractYtInitialData parses embedded JSON safely', () => {
  const html = '<script>var ytInitialData = {"contents":{"ok":true}};</script>';
  assert.deepEqual(JSON.parse(JSON.stringify(PulseParsers.extractYtInitialData(html))), { contents: { ok: true } });
  assert.equal(PulseParsers.extractYtInitialData('<html>no data</html>'), null);
});

test('parseYouTubeData extracts videoRenderer with views, age and VPH', () => {
  const data = {
    videoRenderer: {
      videoId: 'vid123',
      title: { runs: [{ text: 'Teste de Vídeo' }] },
      viewCountText: { simpleText: '24 mil visualizações' },
      publishedTimeText: { simpleText: 'há 12 horas' },
      lengthText: { simpleText: '10:15' },
      ownerText: {
        runs: [{
          text: 'Canal Teste',
          navigationEndpoint: { browseEndpoint: { browseId: 'UC123', canonicalBaseUrl: '/@canalteste' } }
        }]
      }
    }
  };
  const parsed = PulseParsers.parseYouTubeData(data);
  assert.equal(parsed.videos.length, 1);
  const v = parsed.videos[0];
  assert.equal(v.id, 'vid123');
  assert.equal(v.views, 24000);
  assert.equal(v.ageHours, 12);
  assert.equal(v.vph, 2000);
  assert.equal(v.creator, 'Canal Teste');
  assert.equal(v.creatorId, 'UC123');
  assert.equal(v.creatorUrl, 'https://www.youtube.com/@canalteste');
});

test('parseYouTubeData handles lockupViewModel with numeric channel names and skips playlists', () => {
  const data = {
    a: {
      lockupViewModel: {
        contentId: 'vLock1',
        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
        metadata: {
          lockupMetadataViewModel: {
            title: { content: 'Notícia Agora' },
            image: {
              decoratedAvatarViewModel: {
                rendererContext: {
                  commandContext: {
                    onTap: { innertubeCommand: { browseEndpoint: { browseId: 'UC_G1', canonicalBaseUrl: '/@g1' } } }
                  }
                }
              }
            },
            metadata: {
              contentMetadataViewModel: {
                metadataRows: [
                  { metadataParts: [{ text: { content: 'G1' } }] },
                  { metadataParts: [{ text: { content: '10 mil visualizações' } }, { text: { content: 'há 5 horas' } }] }
                ]
              }
            }
          }
        }
      }
    },
    b: {
      lockupViewModel: {
        contentId: 'plLock1',
        contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST',
        contentImage: { collectionThumbnailViewModel: {} },
        metadata: { lockupMetadataViewModel: { title: { content: 'Curso Completo' } } }
      }
    }
  };

  const parsed = PulseParsers.parseYouTubeData(data);
  assert.equal(parsed.videos.length, 1);
  assert.equal(parsed.videos[0].id, 'vLock1');
  assert.equal(parsed.videos[0].creator, 'G1');
  assert.equal(parsed.videos[0].creatorId, 'UC_G1');
  assert.equal(parsed.videos[0].vph, 2000);
});

test('parseYouTubeData extracts Shorts age/VPH when present and leaves null when absent', () => {
  const data = {
    s1: {
      shortsLockupViewModel: {
        entityId: 'shorts-shelf-item-sh1',
        overlayMetadata: {
          primaryText: { content: 'Short com idade' },
          secondaryText: { content: '1,2 mil visualizações · há 6 h' }
        }
      }
    },
    s2: {
      shortsLockupViewModel: {
        entityId: 'shorts-shelf-item-sh2',
        overlayMetadata: {
          primaryText: { content: 'Short sem idade' },
          secondaryText: { content: '206 mil visualizações' }
        }
      }
    }
  };
  const parsed = PulseParsers.parseYouTubeData(data);
  assert.equal(parsed.videos.length, 2);
  assert.equal(parsed.videos[0].views, 1200);
  assert.equal(parsed.videos[0].ageHours, 6);
  assert.equal(parsed.videos[0].vph, 200);
  assert.equal(parsed.videos[1].views, 206000);
  assert.equal(parsed.videos[1].ageHours, null);
  assert.equal(parsed.videos[1].vph, null);
});

test('parseYouTubeData parses channelRenderer and parseChannelHeader', () => {
  const data = {
    metadata: { channelMetadataRenderer: { title: 'Canal Exemplo', externalId: 'UC999', vanityChannelUrl: 'https://www.youtube.com/@exemplo' } },
    header: { c4TabbedHeaderRenderer: { subscriberCountText: { simpleText: '1,5 mi de inscritos' } } },
    channelRenderer: {
      channelId: 'UC999',
      title: { simpleText: 'Canal Exemplo' },
      subscriberCountText: { simpleText: '@exemplo' },
      videoCountText: { simpleText: '1,5 mi de inscritos' }
    }
  };
  const header = PulseParsers.parseChannelHeader(data);
  assert.equal(header.subscribers, 1500000);
  const parsed = PulseParsers.parseYouTubeData(data);
  assert.equal(parsed.channels.length, 1);
  assert.equal(parsed.channels[0].handle, '@exemplo');
  assert.equal(parsed.channels[0].subscribers, 1500000);
});

test('parseGoogleTrendsRss parses items and decodes CDATA/entities', () => {
  const xml = `
    <rss><channel>
      <item>
        <title><![CDATA[Inteligência & IA]]></title>
        <ht:approx_traffic>50K+</ht:approx_traffic>
        <pubDate>Sat, 5 Dec 2026 20:10:00 -0800</pubDate>
        <ht:news_item_title>Matéria &amp; Teste</ht:news_item_title>
        <ht:news_item_url>https://example.com/news</ht:news_item_url>
      </item>
    </channel></rss>`;
  const items = PulseParsers.parseGoogleTrendsRss(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].term, 'Inteligência & IA');
  assert.equal(items[0].trafficNumeric, 50000);
  assert.equal(items[0].newsTitle, 'Matéria & Teste');
});
