const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createBackgroundEnv(fetchImpl) {
  const store = {};
  let messageListener = null;

  const browser = {
    storage: {
      local: {
        async get(keys) {
          if (typeof keys === 'string') return { [keys]: store[keys] };
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) out[k] = store[k];
            return out;
          }
          return { ...store };
        },
        async set(obj) {
          Object.assign(store, obj);
        },
        async remove(keys) {
          const arr = Array.isArray(keys) ? keys : [keys];
          for (const k of arr) delete store[k];
        }
      }
    },
    runtime: {
      getURL: p => `moz-extension://test/${p}`,
      sendMessage: async () => ({}),
      onMessage: {
        addListener(fn) { messageListener = fn; }
      }
    },
    tabs: {
      create: async opts => ({ id: 1, ...opts })
    }
  };

  const ctx = {
    console,
    Date,
    Math,
    URL,
    URLSearchParams,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Promise,
    browser,
    fetch: fetchImpl || (async () => ({ ok: false, status: 404, text: async () => '', json: async () => ({}) })),
    globalThis: {}
  };

  const parsersCode = fs.readFileSync(path.join(__dirname, '..', 'lib', 'parsers.js'), 'utf8');
  const bgCode = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  vm.runInNewContext(parsersCode, ctx);
  ctx.PulseParsers = ctx.globalThis.PulseParsers;
  vm.runInNewContext(bgCode, ctx);

  async function sendMessage(msg) {
    return new Promise(resolve => {
      messageListener(msg, {}, resolve);
    });
  }

  return { ctx, store, sendMessage };
}

test('computeDeltaVph requires 2 snapshots >= 60s apart with view change', () => {
  const { ctx } = createBackgroundEnv();
  const t0 = 1_700_000_000_000;
  assert.equal(ctx.computeDeltaVph({ snapshots: [{ views: 100, at: t0 }] }), null);
  assert.equal(ctx.computeDeltaVph({ snapshots: [{ views: 100, at: t0 }, { views: 150, at: t0 + 30_000 }] }), null);
  assert.equal(ctx.computeDeltaVph({ snapshots: [{ views: 100, at: t0 }, { views: 100, at: t0 + 3_600_000 }] }), null);
  assert.equal(ctx.computeDeltaVph({ snapshots: [{ views: 100, at: t0 }, { views: 400, at: t0 + 3_600_000 }] }), 300);
});

test('computeLocalOutlier requires at least 3 videos from the same creator', () => {
  const { ctx } = createBackgroundEnv();
  const mk = (id, views) => ({ id, platform: 'youtube', creator: 'CriadorA', snapshots: [{ views, at: 1000 }] });
  const two = [mk('1', 100), mk('2', 300)];
  assert.equal(ctx.computeLocalOutlier(two[1], two), null);

  const three = [mk('1', 100), mk('2', 100), mk('3', 400)];
  // avg = 200, 400 / 200 = 2.00
  assert.equal(ctx.computeLocalOutlier(three[2], three), 2);
});

test('record and getLocalData preserve isLikesFallback and clearData removes records', async () => {
  const { sendMessage } = createBackgroundEnv();
  const res = await sendMessage({
    action: 'record',
    items: [{
      id: 'ig1',
      platform: 'instagram',
      type: 'post',
      title: 'Foto IG',
      creator: '@perfil',
      views: 520,
      likes: 520,
      isLikesFallback: true,
      url: 'https://www.instagram.com/p/ig1/'
    }]
  });
  assert.equal(res.ok, true);

  const local = await sendMessage({ action: 'getLocalData' });
  assert.equal(local.items.length, 1);
  assert.equal(local.items[0].isLikesFallback, true);
  assert.equal(local.items[0].views, 520);

  await sendMessage({ action: 'clearData' });
  const afterClear = await sendMessage({ action: 'getLocalData' });
  assert.equal(afterClear.items.length, 0);
});

test('risingKeywords filters unrelated Google Trends when query is provided', async () => {
  const rssXml = `
    <rss><channel>
      <item><title>Futebol Hoje</title><ht:approx_traffic>50K+</ht:approx_traffic></item>
      <item><title>Edição de Vídeo IA</title><ht:approx_traffic>10K+</ht:approx_traffic></item>
    </channel></rss>`;

  const { sendMessage } = createBackgroundEnv(async url => {
    if (url.includes('trends.google.com')) {
      return { ok: true, status: 200, text: async () => rssXml };
    }
    if (url.includes('suggestqueries.google.com')) {
      return { ok: true, status: 200, json: async () => ['edição', ['edição de video', 'edição capcut']] };
    }
    return { ok: true, status: 200, text: async () => '' };
  });

  const filtered = await sendMessage({ action: 'risingKeywords', query: 'edição', gl: 'BR' });
  const terms = filtered.keywords.map(k => k.term);
  assert.ok(!terms.includes('Futebol Hoje'));
  assert.ok(terms.includes('Edição de Vídeo IA'));
  assert.ok(terms.includes('edição de video'));
});
