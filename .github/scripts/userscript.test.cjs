'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadUserscript } = require('./userscript-harness.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const data = (t2s = [], s2t = []) => ({ t2s, s2t });
const editorSelector = direction => '[data-editor="' + direction + '"]';
const actionSelector = action => '[data-action="' + action + '"]';

test('full settings export reads current storage and merges legacy exclusions with explicit site choices', async () => {
  const harness = loadUserscript({ whitelist: ['legacy.test', 'example.test'] });
  harness.storage.set('zh-t2s-site-preferences', { 'example.test': 'follow', 'new.test': 's2t' });
  harness.storage.set('zh-t2s-enabled', 'off');
  harness.storage.set('zh-t2s-lastdir', 's2t');
  harness.storage.set('zh-t2s-traditional-style', 'hk');
  harness.storage.set('zh-t2s-shortcut-t2s', { key: 'T', ctrl: true, alt: true, shift: false, meta: false });
  harness.storage.set('zh-t2s-dictionary', data([['新词', '结果']]));
  harness.storage.set('zh-t2s-floatpos', { left: '12.5px', top: '30px' });
  const backup = harness.openBackup();
  await backup.get(actionSelector('export')).click();
  const exported = JSON.parse(await harness.downloads[0].text());
  assert.equal(exported.format, 'zh-t2s-settings');
  assert.equal(exported.schemaVersion, 1);
  assert.equal(exported.settings.state, 'off');
  assert.equal(exported.settings.lastDirection, 's2t');
  assert.equal(exported.settings.traditionalStyle, 'hk');
  assert.equal(exported.settings.shortcuts.t2s.key, 'T');
  assert.equal(exported.settings.shortcuts.t2s.ctrl, true);
  assert.deepEqual(exported.settings.sitePreferences, { 'legacy.test': 'off', 'example.test': 'follow', 'new.test': 's2t' });
  assert.deepEqual(exported.settings.dictionary, data([['新词', '结果']]));
  assert.deepEqual(exported.settings.floatButton, { enabled: false, position: { left: '12.5px', top: '30px' } });
  assert.equal(harness.scans, 0);
  assert.equal(harness.writes.length, 0);
});

test('full settings restore validates first and writes without scans or broadcasts, then reloads once', () => {
  const source = loadUserscript({ state: 'off', sitePreferences: { 'example.test': 's2t' },
    dictionary: data([['原词', '自定义结果']]), whitelist: ['legacy.test'] });
  source.storage.set('zh-t2s-lastdir', 's2t');
  source.storage.set('zh-t2s-traditional-style', 'hk');
  source.storage.set('zh-t2s-floatpos', { left: '100px', top: '200px' });
  const original = plain(source.api.createSettingsBackup());
  const destination = loadUserscript({ whitelist: ['discard.test'] });
  destination.api.restoreSettingsBackup(original);
  assert.deepEqual(plain(destination.api.createSettingsBackup()), original);
  assert.deepEqual(destination.storage.get('zh-t2s-whitelist'), []);
  assert.equal(destination.reloads, 1);
  assert.equal(destination.scans, 0);
  assert.equal(destination.broadcasts.length, 0);
  assert.equal(destination.api.effectiveState(), 't2s'); // 在刷新前不安装部分配置。
});

test('full settings validation rejects invalid fields and never writes them', () => {
  const harness = loadUserscript();
  const base = plain(harness.api.createSettingsBackup());
  const changes = [
    backup => { backup.schemaVersion = 2; },
    backup => { backup.settings.state = 'anything'; },
    backup => { backup.settings.lastDirection = 'off'; },
    backup => { backup.settings.traditionalStyle = 't'; },
    backup => { backup.settings.shortcuts.s2t.ctrl = 'true'; },
    backup => { backup.settings.sitePreferences = { 'bad.test/path': 'off' }; },
    backup => { backup.settings.dictionary = data([['重复', '1'], ['重复', '2']]); },
    backup => { backup.settings.floatButton.enabled = 'false'; },
    backup => { backup.settings.floatButton.position = { left: 'url(bad)', top: '4px' }; }
  ];
  for (const change of changes) {
    const invalid = structuredClone(base);
    change(invalid);
    assert.throws(() => harness.api.restoreSettingsBackup(invalid));
  }
  assert.equal(harness.writes.length, 0);
  assert.equal(harness.reloads, 0);
  const withExtraKeys = structuredClone(base);
  withExtraKeys.settings['arbitrary-storage-key'] = true;
  assert.equal('arbitrary-storage-key' in harness.api.validateSettingsBackup(withExtraKeys).settings, false);
});

test('partial restore failure rolls back all attempted keys and leaves the running converter unchanged', () => {
  const harness = loadUserscript({ dictionary: data([['原词', '旧结果']]) });
  const before = plain(harness.api.createSettingsBackup());
  const next = structuredClone(before);
  next.settings.state = 's2t';
  next.settings.lastDirection = 's2t';
  next.settings.traditionalStyle = 'hk';
  let fail = true;
  harness.failWrites(key => {
    if (key === 'zh-t2s-dictionary' && fail) { fail = false; return new Error('模拟中途写入失败'); }
    return null;
  });
  assert.throws(() => harness.api.restoreSettingsBackup(next), /模拟中途写入失败.*已回滚/);
  assert.deepEqual(plain(harness.api.createSettingsBackup()), before);
  assert.equal(harness.reloads, 0);
  assert.equal(harness.scans, 0);
  assert.equal(harness.api.safeConvert('原词'), '旧结果');
});

test('backup UI requires valid import and confirmation; failed rollback never reports success', async () => {
  const harness = loadUserscript();
  const backup = harness.openBackup();
  const fileInput = backup.get('input[type="file"]');
  const serialized = JSON.stringify(harness.api.createSettingsBackup());
  fileInput.files = [{ size: Buffer.byteLength(serialized), text: async () => serialized }];
  await fileInput.fire('change');
  assert.equal(backup.get(actionSelector('save')).disabled, false);
  assert.equal(harness.writes.length, 0);
  harness.setConfirmation(false);
  await backup.get(actionSelector('save')).click();
  assert.equal(harness.writes.length, 0);
  harness.setConfirmation(true);
  harness.failWrites(new Error('存储不可用'));
  await backup.get(actionSelector('save')).click();
  assert.match(backup.get('.status').textContent, /恢复失败.*回滚失败/);
  assert.equal(backup.get('.status').dataset.error, 'true');
  assert.equal(harness.reloads, 0);
  harness.failWrites(null);
  await backup.get(actionSelector('save')).click();
  assert.equal(harness.reloads, 1);
});

test('oversized, invalid and stale backup imports cannot enable an earlier pending restore', async () => {
  const harness = loadUserscript();
  const backup = harness.openBackup();
  const fileInput = backup.get('input[type="file"]');
  const serialized = JSON.stringify(harness.api.createSettingsBackup());
  let resolveRead;
  fileInput.files = [{ size: 1, text: () => new Promise(resolve => { resolveRead = resolve; }) }];
  const slowImport = fileInput.fire('change');
  fileInput.files = [{ size: 16 * 1024 * 1024 + 1, text: () => assert.fail('超限文件不应读取') }];
  await fileInput.fire('change');
  assert.match(backup.get('.status').textContent, /16 MB/);
  resolveRead(serialized);
  await slowImport;
  assert.equal(backup.get(actionSelector('save')).disabled, true);
  fileInput.files = [{ size: 2, text: async () => '{}' }];
  await fileInput.fire('change');
  assert.match(backup.get('.status').textContent, /导入失败/);
  await backup.get(actionSelector('save')).click();
  assert.equal(harness.writes.length, 0);
  assert.equal(harness.reloads, 0);
});

test('backup export read failure reports an error and creates no download', async () => {
  const harness = loadUserscript();
  const backup = harness.openBackup();
  harness.failReads(new Error('模拟读取失败'));
  await backup.get(actionSelector('export')).click();
  assert.match(backup.get('.status').textContent, /导出失败.*模拟读取失败/);
  assert.equal(backup.get('.status').dataset.error, 'true');
  assert.equal(harness.downloads.length, 0);
});

test('site preferences override global defaults, match exact hosts and survive reload', () => {
  for (const mode of ['follow', 't2s', 's2t', 'off']) {
    const harness = loadUserscript({ state: 'off', sitePreferences: { 'example.test': mode } });
    assert.equal(harness.api.effectiveState(), mode === 'follow' ? 'off' : mode);
    harness.api.setState('t2s');
    assert.equal(harness.api.effectiveState(), mode === 'follow' ? 't2s' : mode);
    assert.equal(harness.api.setSitePreference('s2t'), true);
    assert.equal(harness.storage.get('zh-t2s-enabled'), 't2s');
    const saved = harness.storage.get('zh-t2s-site-preferences');
    assert.equal(loadUserscript({ sitePreferences: saved }).api.effectiveState(), 's2t');
    assert.equal(loadUserscript({ hostname: 'sub.example.test', sitePreferences: saved }).api.effectiveState(), 't2s');
  }
});

test('bootstrap uses the site direction even when the global default is off', () => {
  const { api, document, observations } = loadUserscript({ state: 'off',
    sitePreferences: { 'example.test': 's2t' }, dictionary: data([['ASCII', '错误方向']], [['ASCII', '正確方向']]) });
  const text = document.createTextNode('ASCII');
  document.documentElement.appendChild(text);
  api.start();
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '正確方向');
  assert.equal(observations.length, 1);
});

test('site changes use the correct dictionary and restore original text and attributes', () => {
  const { api, document } = loadUserscript({ dictionary: data([['原文', '全局结果']], [['原文', '站點結果']]) });
  const el = document.createElement('div');
  const text = document.createTextNode('原文');
  el.appendChild(text);
  el.setAttribute('title', '原文');
  document.documentElement.appendChild(el);
  for (const [mode, expected] of [['s2t', '站點結果'], ['t2s', '全局结果'], ['off', '原文'], ['follow', '全局结果']]) {
    api.setSitePreference(mode);
    api.processQueue({ timeRemaining: () => 10 });
    assert.equal(text.nodeValue, expected, mode);
    assert.equal(el.getAttribute('title'), expected, mode);
  }
  api.setSitePreference('s2t');
  api.saveDictionary(data([['原文', '全局结果']], [['原文', '新站點結果']]));
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '新站點結果');
  const before = api.effectiveState();
  api.setTraditionalStyle('hk');
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(api.effectiveState(), before);
  assert.equal(text.nodeValue, '新站點結果');
});

test('site preference save preserves other sites and explicitly overrides legacy exclusions', () => {
  const harness = loadUserscript({ whitelist: ['example.test', 'legacy.test'] });
  harness.storage.set('zh-t2s-site-preferences', { 'other.test': 's2t' });
  harness.api.setSitePreference('follow');
  assert.deepEqual(plain(harness.storage.get('zh-t2s-site-preferences')), {
    'example.test': 'follow', 'legacy.test': 'off', 'other.test': 's2t'
  });
  const reloaded = loadUserscript({ whitelist: ['example.test'],
    sitePreferences: harness.storage.get('zh-t2s-site-preferences') });
  assert.equal(reloaded.api.effectiveState(), 't2s');
  assert.equal(harness.api.setSitePreference('invalid'), false);
});

test('failed site preference save leaves settings and DOM unchanged and allows retry', () => {
  const harness = loadUserscript();
  const before = harness.scans;
  harness.failWrites(new Error('模拟存储失败'));
  assert.equal(harness.api.setSitePreference('s2t'), false);
  assert.equal(harness.api.preference(), 'follow');
  assert.equal(harness.api.effectiveState(), 't2s');
  assert.deepEqual(harness.storage.get('zh-t2s-site-preferences'), {});
  assert.equal(harness.scans, before);
  assert.equal(harness.observations.length, 0);
  const panel = harness.document.createElement('div');
  harness.api.renderSitePreferenceControl(panel);
  assert.match(panel.children[1].textContent, /保存失败/);
  harness.failWrites(null);
  assert.equal(harness.api.setSitePreference('s2t'), true);
  assert.equal(harness.api.effectiveState(), 's2t');
});

test('site preference broadcasts and visibility updates restore and reconvert without rebroadcast', async () => {
  const harness = loadUserscript();
  harness.api.setSitePreference('s2t');
  assert.equal(harness.broadcasts.at(-1).type, 'zh-t2s-site-preference');
  const count = harness.broadcasts.length;
  harness.storage.set('zh-t2s-site-preferences', { 'example.test': 'off' });
  harness.receiveBroadcast({ type: 'zh-t2s-site-preference' });
  assert.equal(harness.api.effectiveState(), 'off');
  harness.storage.set('zh-t2s-site-preferences', { 'example.test': 't2s' });
  harness.document.visibilityState = 'visible';
  await harness.document.fire('visibilitychange');
  assert.equal(harness.api.effectiveState(), 't2s');
  assert.equal(harness.broadcasts.length, count);
  harness.receiveBroadcast({ type: 'zh-t2s-state', state: 's2t' });
  assert.equal(harness.api.effectiveState(), 't2s');
});

test('site preference selector offers the paused option and saves the rest', async () => {
  const { api, document, storage } = loadUserscript();
  const panel = document.createElement('div');
  api.renderSitePreferenceControl(panel);
  const select = panel.children[0].children.find(child => child.nodeName === 'SELECT');
  assert.deepEqual(select.children.map(option => option.value), ['follow', 't2s', 's2t', 'off', 'pause']);
  assert.equal(select.value, 'follow');

  select.value = 'pause'; // 临时暂停：不写存储
  await select.fire('change');
  assert.equal(api.effectiveState(), 'off');
  assert.deepEqual(plain(storage.get('zh-t2s-site-preferences')), {});

  select.value = 't2s'; // 从暂停切到具体方向：解除暂停并保存
  await select.fire('change');
  assert.equal(api.effectiveState(), 't2s');
  assert.equal(storage.get('zh-t2s-site-preferences')['example.test'], 't2s');

  select.value = 'off';
  await select.fire('change');
  assert.equal(api.effectiveState(), 'off');
  assert.equal(storage.get('zh-t2s-site-preferences')['example.test'], 'off');
});

test('switching from pause to the saved preference reconverts the page', async () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const node = h.document.createTextNode('繁體');
  h.document.documentElement.appendChild(node);
  h.api.start();
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(node.nodeValue, '简体');

  const panel = h.document.createElement('div');
  h.api.renderSitePreferenceControl(panel);
  const select = panel.children[0].children.find(child => child.nodeName === 'SELECT');
  select.value = 'pause';
  await select.fire('change');
  assert.equal(node.nodeValue, '繁體', '暂停时还原原文');

  select.value = 'follow'; // 与暂停前保存的偏好相同，仍然要重新转换
  await select.fire('change');
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(node.nodeValue, '简体');
});

test('global selector changes only the global default and explains its scope', async () => {
  const { api, document, storage } = loadUserscript({ sitePreferences: { 'example.test': 's2t' } });
  const panel = document.createElement('div');
  api.renderGlobalPreferenceControl(panel);
  const select = panel.children[0].children.find(child => child.nodeName === 'SELECT');
  assert.equal(select.value, 't2s');
  select.value = 'off';
  await select.fire('change');
  assert.equal(storage.get('zh-t2s-enabled'), 'off');
  assert.equal(api.effectiveState(), 's2t');
  assert.equal(panel.children.length, 1, '作用范围已由“跟随全局”选项表达，不再附提示行');
  const sitePanel = document.createElement('div');
  api.renderSitePreferenceControl(sitePanel);
  assert.match(sitePanel.children[1].textContent, /仅对此网站生效/);
  api.setSitePreference('follow');
  const following = document.createElement('div');
  api.renderSitePreferenceControl(following);
  assert.match(following.children[1].textContent, /当前随全局：不转换/);
});

test('page shortcuts modify the selected scope while global menus retain global defaults', () => {
  const { api, storage } = loadUserscript();
  api.setPageState('s2t');
  assert.equal(storage.get('zh-t2s-enabled'), 's2t');
  api.setSitePreference('t2s');
  api.setPageState('off');
  assert.equal(storage.get('zh-t2s-enabled'), 's2t');
  assert.equal(storage.get('zh-t2s-site-preferences')['example.test'], 'off');
  api.setState('off');
  assert.equal(api.effectiveState(), 'off');
  api.setSitePreference('s2t');
  assert.equal(api.effectiveState(), 's2t');
});

test('missing OpenCC keeps conversion disabled while site preferences remain configurable', () => {
  const harness = loadUserscript({ hasOpenCC: false });
  harness.api.start();
  harness.api.setSitePreference('s2t');
  assert.equal(harness.api.preference(), 's2t');
  assert.equal(harness.api.effectiveState(), 'off');
  assert.equal(harness.observations.length, 0);
  assert.equal(harness.scans, 0);
});

test('reset clears both site preferences and legacy exclusions', () => {
  const harness = loadUserscript({ whitelist: ['legacy.test'],
    sitePreferences: { 'example.test': 's2t', 'other.test': 'off' } });
  harness.storage.set('zh-t2s-lastdir', 's2t');
  harness.api.resetAllSettings();
  assert.equal(harness.storage.get('zh-t2s-lastdir'), 't2s');
  assert.deepEqual(harness.storage.get('zh-t2s-site-preferences'), {});
  assert.deepEqual(harness.storage.get('zh-t2s-whitelist'), []);
  assert.equal(harness.reloads, 1);
});

test('state changes keep whitelisted pages inactive until removed from whitelist', () => {
  const harness = loadUserscript({ whitelist: ['example.test'] });
  for (const direction of ['s2t', 't2s', 'off', 't2s']) {
    harness.api.setState(direction);
    assert.equal(harness.api.effectiveState(), 'off');
    assert.equal(harness.scans, 0);
    assert.equal(harness.observations.length, 0);
  }
  assert.equal(harness.storage.get('zh-t2s-enabled'), 't2s');
  harness.api.setSitePreference('follow');
  assert.equal(harness.api.effectiveState(), 't2s');
  assert.ok(harness.scans > 0);
  assert.equal(harness.observations.length, 1);
});

test('ignore rules follow class changes and moves into and out of ignored ancestors', () => {
  const { api, document } = loadUserscript();
  const parent = document.createElement('div');
  const text = { parentElement: parent };
  assert.equal(api.shouldSkipText(text), false);
  parent.className = 'ignore-opencc';
  assert.equal(api.shouldSkipText(text), true);
  parent.className = '';
  assert.equal(api.shouldSkipText(text), false);
  const ignored = document.createElement('section');
  ignored.className = 'ignore-opencc';
  ignored.appendChild(parent);
  assert.equal(api.shouldSkipText(text), true);
  document.documentElement.appendChild(parent);
  assert.equal(api.shouldSkipText(text), false);
});

test('idle queue rechecks editor focus and ignore rules before writing text', () => {
  for (const change of ['focus', 'ignore', 'move']) {
    const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
    const parent = document.createElement('div');
    const text = { nodeType: 3, nodeValue: '繁體', parentElement: parent, isConnected: true };
    assert.equal(api.shouldSkipText(text), false);
    api.enqueueSubtree(text);
    if (change === 'focus') {
      parent.isContentEditable = true;
      document.activeElement = parent;
    } else if (change === 'ignore') {
      parent.className = 'ignore-opencc';
    } else {
      const ignored = document.createElement('section');
      ignored.className = 'ignore-opencc';
      ignored.appendChild(parent);
    }
    api.processQueue({ timeRemaining: () => 10 });
    assert.equal(text.nodeValue, '繁體', change);
    parent.isContentEditable = false;
    document.activeElement = null;
    parent.className = '';
    document.documentElement.appendChild(parent);
    api.enqueueSubtree(text);
    api.processQueue({ timeRemaining: () => 10 });
    assert.equal(text.nodeValue, '简体', change + ': converts when eligible again');
  }
});

test('full scans preserve nested text and attributes inside excluded tags', () => {
  for (const tag of ['object', 'noscript', 'textarea']) {
    const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
    const excluded = document.createElement(tag);
    const nested = document.createElement('span');
    const text = document.createTextNode('繁體');
    nested.setAttribute('title', '繁體');
    nested.appendChild(text);
    excluded.appendChild(nested);
    document.documentElement.appendChild(excluded);
    api.enqueueSubtree(document.documentElement);
    api.processQueue({ timeRemaining: () => 10 });
    assert.equal(text.nodeValue, '繁體', tag);
    assert.equal(nested.getAttribute('title'), '繁體', tag);
    document.documentElement.appendChild(nested);
    api.enqueueSubtree(document.documentElement);
    api.processQueue({ timeRemaining: () => 10 });
    assert.equal(text.nodeValue, '简体', tag);
    assert.equal(nested.getAttribute('title'), '简体', tag);
    excluded.appendChild(nested);
    api.setState('off');
    assert.equal(text.nodeValue, '繁體', tag + ': restore after move');
    assert.equal(nested.getAttribute('title'), '繁體', tag + ': restore attribute after move');
  }
});

test('excluded tags match regardless of nodeName casing', () => {
  const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  // SVG／MathML 元素与 XHTML 文档的 nodeName 保留原大小写；SVG 内的可见文字仍应转换。
  const style = document.createElement('div');
  style.nodeName = 'style';
  style.setAttribute('title', '繁體');
  const skipped = document.createTextNode('繁體');
  style.appendChild(skipped);
  const svgText = document.createElement('div');
  svgText.nodeName = 'text';
  const converted = document.createTextNode('繁體');
  svgText.appendChild(converted);
  document.documentElement.appendChild(style);
  document.documentElement.appendChild(svgText);
  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(skipped.nodeValue, '繁體');
  assert.equal(style.getAttribute('title'), '繁體');
  assert.equal(converted.nodeValue, '简体');
  // 动态插入的整棵 style 子树也应提前跳过，不进入队列
  const added = document.createElement('div');
  added.nodeName = 'style';
  const addedText = document.createTextNode('繁體');
  added.appendChild(addedText);
  api.enqueueSubtree(added);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(addedText.nodeValue, '繁體');
});

test('open shadow roots convert, observe and restore like document content', () => {
  const harness = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const { api, document, observations } = harness;
  // <x-comment> 的 shadow 树里再嵌一层 <x-body>，模拟 B 站评论区的多层组件。
  const host = document.createElement('x-comment');
  const outer = harness.createShadowRoot();
  const body = document.createElement('x-body');
  const inner = harness.createShadowRoot();
  const text = document.createTextNode('繁體');
  const wrapper = document.createElement('div');
  host.shadowRoot = outer;
  outer.host = host;
  body.shadowRoot = inner;
  inner.host = body;
  body.setAttribute('title', '繁體');
  wrapper.appendChild(text);
  inner.appendChild(wrapper);
  outer.appendChild(body);
  document.documentElement.appendChild(host);

  api.enqueueSubtree(document.documentElement);
  assert.equal(observations.length, 2, '每层 shadow 根各自观察');
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');
  assert.equal(body.getAttribute('title'), '简体');

  // 切换方向与关闭都要经 shadow 根还原，重新开启后再转换一次。
  api.setState('off');
  assert.equal(text.nodeValue, '繁體');
  assert.equal(body.getAttribute('title'), '繁體');
  api.setState('t2s');
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');
  assert.equal(observations.length, 5, '重新开启时文档与两层 shadow 根重新观察');
});

test('detached shadow roots are pruned on the next scan while live ones stay observed', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const live = h.document.createElement('x-live');
  const liveRoot = h.createShadowRoot();
  const liveText = h.document.createTextNode('繁體');
  live.shadowRoot = liveRoot;
  liveRoot.host = live;
  liveRoot.appendChild(liveText);
  h.document.documentElement.appendChild(live);

  const gone = h.document.createElement('x-gone');
  const goneRoot = h.createShadowRoot();
  goneRoot.host = gone;
  gone.shadowRoot = goneRoot;
  h.document.documentElement.appendChild(gone);

  h.api.enqueueSubtree(h.document.documentElement);
  assert.equal(h.api.shadowRootCount(), 2);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(liveText.nodeValue, '简体');

  gone.remove(); // 组件被移除：宿主不再 connected
  const before = h.observations.length;
  h.api.setState('s2t'); // 重写整页时顺带清理
  assert.equal(h.api.shadowRootCount(), 1);
  assert.ok(h.observations.length > before, '清理后重新连接存活的根');
  assert.equal(h.observations.at(-1)[0], liveRoot);
});

test('ignored regions and script UI stay untouched across the shadow boundary', () => {
  const harness = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const { api, document, observations } = harness;
  const ignored = document.createElement('div');
  ignored.className = 'ignore-opencc';
  const host = document.createElement('x-panel');
  const root = harness.createShadowRoot();
  const inner = document.createElement('div');
  const text = document.createTextNode('繁體');
  host.shadowRoot = root;
  root.host = host;
  inner.setAttribute('title', '繁體');
  inner.appendChild(text);
  root.appendChild(inner);
  ignored.appendChild(host);
  document.documentElement.appendChild(ignored);

  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '繁體', 'shadow 树内的文本沿用宿主的 .ignore-opencc');
  assert.equal(inner.getAttribute('title'), '繁體');
  assert.equal(observations.length, 0, '忽略区域内的 shadow 根不登记观察');
});

test('input and textarea convert their display attributes but keep user content intact', () => {
  const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const input = document.createElement('input');
  input.setAttribute('placeholder', '繁體提示');
  input.setAttribute('title', '繁體說明');
  input.setAttribute('aria-label', '繁體標籤');
  input.setAttribute('value', '繁體輸入值');
  const textarea = document.createElement('textarea');
  textarea.setAttribute('placeholder', '繁體佔位');
  const text = document.createTextNode('繁體內容');
  textarea.appendChild(text);
  document.documentElement.appendChild(input);
  document.documentElement.appendChild(textarea);

  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(input.getAttribute('placeholder'), '简体提示');
  assert.equal(input.getAttribute('title'), '简体說明');
  assert.equal(input.getAttribute('aria-label'), '简体標籤');
  assert.equal(input.getAttribute('value'), '繁體輸入值', '输入值不转换');
  assert.equal(textarea.getAttribute('placeholder'), '简体佔位');
  assert.equal(text.nodeValue, '繁體內容', '文本域内容不转换');

  api.setState('off');
  assert.equal(input.getAttribute('placeholder'), '繁體提示');
  assert.equal(textarea.getAttribute('placeholder'), '繁體佔位');
});

test('button-type input converts its value label while text input values stay untouched', () => {
  const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const submit = document.createElement('input');
  submit.setAttribute('type', 'submit');
  submit.setAttribute('value', '繁體送出');
  const text = document.createElement('input');
  text.setAttribute('type', 'text');
  text.setAttribute('value', '繁體輸入值');
  document.documentElement.appendChild(submit);
  document.documentElement.appendChild(text);

  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(submit.getAttribute('value'), '简体送出');
  assert.equal(text.getAttribute('value'), '繁體輸入值');

  api.setState('off');
  assert.equal(submit.getAttribute('value'), '繁體送出');
});

test('tooltip and aria text attributes convert alongside the older display attributes', () => {
  const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const el = document.createElement('div');
  for (const attr of ['data-original-title', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext']) {
    el.setAttribute(attr, '繁體文案');
  }
  document.documentElement.appendChild(el);

  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  for (const attr of ['data-original-title', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext']) {
    assert.equal(el.getAttribute(attr), '简体文案', attr);
  }

  api.setState('off');
  for (const attr of ['data-original-title', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext']) {
    assert.equal(el.getAttribute(attr), '繁體文案', attr + ': restore');
  }
});

test('adding .ignore-opencc to a converted region restores its text and attributes', () => {
  const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const region = document.createElement('div');
  const text = document.createTextNode('繁體文案');
  region.appendChild(text);
  region.setAttribute('title', '繁體標題');
  document.documentElement.appendChild(region);

  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体文案');
  assert.equal(region.getAttribute('title'), '简体標題');

  region.className = 'ignore-opencc'; // 页面动态把该区域标记为忽略
  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '繁體文案');
  assert.equal(region.getAttribute('title'), '繁體標題');
});

test('the observer watches class changes so dynamic ignore regions are rescanned', () => {
  const h = loadUserscript();
  h.api.start();
  const [, options] = h.observations[0];
  assert.ok(options.attributeFilter.includes('class'));
  assert.equal(options.attributeOldValue, true);
});

test('clicks inside the script UI skip the whole-document rescan', async () => {
  const h = loadUserscript();
  const panel = h.document.createElement('div');
  panel.className = 'ignore-opencc';
  const button = h.document.createElement('button');
  panel.appendChild(button);
  h.document.documentElement.appendChild(panel);
  const rescans = () => [...h.timers.values()].filter(timer => timer.delay === 160).length;

  await h.document.fire('click', { target: button });
  assert.equal(rescans(), 0, '面板内点击不重扫');

  await h.document.fire('click', { target: h.document.createElement('div') });
  assert.equal(rescans(), 1, '普通点击仍然重扫');
});

test('unrelated mutations schedule no idle work, while new text does', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  h.api.start();
  h.api.processQueue({ timeRemaining: () => 10 }); // 消费启动扫描排下的空闲任务
  const idleTimers = () => [...h.timers.values()].filter(timer => timer.delay === 0).length;
  const base = idleTimers();

  const target = h.document.createElement('div');
  h.emitMutations([{ type: 'attributes', attributeName: 'class', target, oldValue: 'on' }]);
  assert.equal(idleTimers(), base, '无关的 class 变动不排空闲任务');

  const text = h.document.createTextNode('繁體');
  h.document.documentElement.appendChild(text);
  h.emitMutations([{ type: 'childList', addedNodes: [text], target: h.document.documentElement }]);
  assert.equal(idleTimers(), base + 1, '新增文本排一次空闲任务');

  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(text.nodeValue, '简体');
});

test('converted text moved into an ignored region is restored', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const region = h.document.createElement('div');
  region.className = 'ignore-opencc';
  const text = h.document.createTextNode('繁體');
  h.document.documentElement.appendChild(region);
  h.document.documentElement.appendChild(text);

  h.api.enqueueSubtree(h.document.documentElement);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');

  region.appendChild(text); // 节点被移动进忽略区域，触发新增记录而非类名变化
  h.emitMutations([{ type: 'childList', addedNodes: [text], target: region }]);
  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(text.nodeValue, '繁體');
});

test('adding .ignore-opencc through a mutation still restores the converted subtree', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const region = h.document.createElement('div');
  const text = h.document.createTextNode('繁體');
  region.appendChild(text);
  h.document.documentElement.appendChild(region);

  h.api.enqueueSubtree(h.document.documentElement);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');

  region.className = 'ignore-opencc';
  h.emitMutations([{ type: 'attributes', attributeName: 'class', target: region, oldValue: '' }]);
  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(text.nodeValue, '繁體', '忽略根仍按写入记录还原');
});

test('the click rescan is deferred to one full scan per second instead of being dropped', async () => {
  const h = loadUserscript();
  const page = h.document.createElement('div');
  h.document.documentElement.appendChild(page);

  await h.document.fire('click', { target: page });
  const first = [...h.timers.values()].filter(timer => timer.delay >= 160).at(-1);
  assert.equal(first.delay, 160, '首次点击按防抖延迟扫描');
  for (const [id, timer] of [...h.timers]) if (timer === first) { h.timers.delete(id); timer.fn(); }

  await h.document.fire('click', { target: page });
  const second = [...h.timers.values()].filter(timer => timer.delay >= 160).at(-1);
  assert.ok(second.delay > 160, '刚扫过不足 1s，延后执行而不是丢弃');
  assert.ok(second.delay <= 1000);
});

test('observer options are reused until the id ignore rules change', () => {
  const h = loadUserscript();
  h.api.start();
  const first = h.observations[0][1];
  assert.equal(first.attributeFilter.includes('id'), false);

  h.storage.set('zh-t2s-enabled', 's2t');
  h.api.syncPageSettings(); // 方向变化会重新 observe
  assert.equal(h.observations.at(-1)[1], first, '规则未变时复用同一份选项对象');

  h.api.saveIgnoreRules(['#ad']);
  const updated = h.observations.at(-1)[1];
  assert.notEqual(updated, first, 'id 规则变化后重建选项');
  assert.ok(updated.attributeFilter.includes('id'));
});

test('switching direction rewrites from the original in a single write', () => {
  const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']], [['繁體', '繁体字']]) });
  const el = document.createElement('div');
  const writes = [];
  let value = '繁體文案';
  const text = { nodeType: 3, isConnected: true, parentElement: el };
  Object.defineProperty(text, 'nodeValue', { get: () => value, set: (next) => { writes.push(next); value = next; } });
  const attrWrites = [];
  const setAttribute = el.setAttribute.bind(el);
  el.setAttribute = (name, next) => { attrWrites.push(next); setAttribute(name, next); };
  el.appendChild(text);
  el.setAttribute('title', '繁體文案');
  document.documentElement.appendChild(el);

  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体文案');
  assert.equal(el.getAttribute('title'), '简体文案');

  writes.length = 0;
  attrWrites.length = 0;
  api.setState('s2t');
  assert.deepEqual(writes, ['繁体字文案'], '直接写新方向的结果，不经过原文');
  assert.deepEqual(attrWrites, ['繁体字文案']);
  assert.equal(el.getAttribute('title'), '繁体字文案');

  writes.length = 0;
  api.setState('t2s'); // 原文记录仍保留，可继续按原文重写
  assert.deepEqual(writes, ['简体文案']);

  api.setState('off');
  assert.equal(text.nodeValue, '繁體文案', '关闭仍可还原原文');
});

test('the initial scan converts what is inside the viewport first', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const top = h.document.createElement('div');
  const topTexts = [];
  for (let i = 0; i < 400; i++) {
    const text = h.document.createTextNode('繁體');
    topTexts.push(text);
    top.appendChild(text);
  }
  const bottom = h.document.createElement('p');
  const bottomText = h.document.createTextNode('繁體');
  bottom.appendChild(bottomText);
  h.document.documentElement.appendChild(top);
  h.document.documentElement.appendChild(bottom);

  h.setViewport({ scrollY: 600, at: bottom }); // 用户停在页面中部，视口中心命中底部段落

  h.api.start(); // 启动时同步处理一批，其余交给空闲分片
  assert.equal(bottomText.nodeValue, '简体', '视口内的内容排到队首');
  assert.ok(topTexts.some((text) => text.nodeValue === '繁體'), '屏外内容稍后转换');

  h.api.processQueue({ timeRemaining: () => 10 });
  assert.ok(topTexts.every((text) => text.nodeValue === '简体'));
});

test('the viewport hint stops climbing once an ancestor towers over the screen', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const aside = h.document.createElement('aside');
  const asideText = h.document.createTextNode('繁體');
  aside.appendChild(asideText);

  const main = h.document.createElement('main');
  main.height = 5000; // 远超两屏
  const section = h.document.createElement('section');
  const paragraph = h.document.createElement('p');
  const focusText = h.document.createTextNode('繁體');
  paragraph.appendChild(focusText);
  section.appendChild(paragraph);
  main.appendChild(section);
  const mainTexts = [];
  for (let i = 0; i < 400; i++) {
    const text = h.document.createTextNode('繁體');
    mainTexts.push(text);
    main.appendChild(text);
  }
  h.document.documentElement.appendChild(aside); // 文档里在 main 之前，但不在视口内
  h.document.documentElement.appendChild(main);

  h.setViewport({ scrollY: 500, at: paragraph });
  h.api.start(); // 启动时同步处理一批

  assert.equal(focusText.nodeValue, '简体', '命中元素自身仍然优先');
  assert.equal(asideText.nodeValue, '简体', '没有把整页级容器抢到队首，视口内其他内容照常靠前');
  assert.ok(mainTexts.some((text) => text.nodeValue === '繁體'), '超出两屏的容器靠后处理');
});

test('the viewport hint still runs when only an inner container is scrolled', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const big = h.document.createElement('div');
  const bigTexts = [];
  for (let i = 0; i < 400; i++) {
    const text = h.document.createTextNode('繁體');
    bigTexts.push(text);
    big.appendChild(text);
  }
  const scroller = h.document.createElement('div');
  scroller.scrollTop = 300; // body 没滚动，滚动发生在这个内层容器里
  const inner = h.document.createElement('p');
  const innerText = h.document.createTextNode('繁體');
  inner.appendChild(innerText);
  scroller.appendChild(inner);
  h.document.documentElement.appendChild(big);
  h.document.documentElement.appendChild(scroller);

  h.setViewport({ scrollY: 0, at: inner });
  h.api.start(); // 启动时同步处理一批
  assert.equal(innerText.nodeValue, '简体', '内层容器滚过也算离开顶部');
  assert.ok(bigTexts.some((text) => text.nodeValue === '繁體'));
});

test('the click rescan also starts from the viewport', async () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const big = h.document.createElement('div');
  const bigTexts = [];
  for (let i = 0; i < 400; i++) {
    const text = h.document.createTextNode('繁體');
    bigTexts.push(text);
    big.appendChild(text);
  }
  const tail = h.document.createElement('p');
  const tailText = h.document.createTextNode('繁體');
  tail.appendChild(tailText);
  h.document.documentElement.appendChild(big);
  h.document.documentElement.appendChild(tail);

  h.setViewport({ scrollY: 500, at: tail });
  await h.document.fire('click', { target: h.document.createElement('span') });
  const entry = [...h.timers.entries()].find(([, timer]) => timer.delay === 160);
  assert.ok(entry, '点击后应安排一次兜底重扫');
  h.timers.delete(entry[0]);
  entry[1].fn();

  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(tailText.nodeValue, '简体', '重扫也从视口开始');
  assert.ok(bigTexts.some((text) => text.nodeValue === '繁體'));
});

test('startup converts a batch synchronously instead of waiting for an idle callback', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const paragraph = h.document.createElement('p');
  const text = h.document.createTextNode('繁體');
  paragraph.appendChild(text);
  h.document.documentElement.appendChild(paragraph);

  h.api.start(); // 不触发任何空闲回调
  assert.equal(text.nodeValue, '简体', '首屏在 start 时同步完成');
});

test('the tool dialog follows the dark preference', () => {
  const light = loadUserscript();
  light.api.openToolDialog('标题', '<p>说明</p>');
  assert.equal(light.dialogs.at(-1).style.background, '#fff');

  const dark = loadUserscript();
  dark.setMedia('(prefers-color-scheme: dark)', true);
  dark.api.openToolDialog('标题', '<p>说明</p>');
  const dialog = dark.dialogs.at(-1);
  assert.equal(dialog.style.background, '#1c1f26');
  assert.equal(dialog.style.color, '#e6e8ee');
});

const shortcutEvent = (key, { ctrl = false, alt = false, shift = false, meta = false } = {}) => ({
  key, ctrlKey: ctrl, altKey: alt, shiftKey: shift, metaKey: meta,
  preventDefault() {}, stopPropagation() {},
  stopImmediatePropagation() { this.immediatePropagationStopped = true; }
});

test('recording a shortcut stores it and the new key drives the page', async () => {
  const h = loadUserscript();
  h.api.beginShortcutCapture('t2s');
  assert.equal(h.api.shortcutState(), 't2s');

  await h.document.fire('keydown', shortcutEvent('k', { ctrl: true }));
  assert.deepEqual(plain(h.storage.get('zh-t2s-shortcut-t2s')),
    { key: 'K', ctrl: true, alt: false, shift: false, meta: false }, '单字符键名统一大写后保存');
  assert.equal(h.api.shortcutState(), null, '录制结束后释放键盘');
  assert.equal(h.api.shortcutConfig().t2s.key, 'K');
});

test('unusable or duplicate shortcuts are rejected without ending the recording', async () => {
  const h = loadUserscript();
  h.api.beginShortcutCapture('t2s');

  await h.document.fire('keydown', shortcutEvent('k'));           // 无修饰键的字母
  assert.equal(h.api.shortcutConfig().t2s.key, 'F8', '不覆盖原有快捷键');
  assert.match(h.api.shortcutMessage(), /F1–F12/);
  assert.equal(h.api.shortcutState(), 't2s', '继续等待有效按键');

  await h.document.fire('keydown', shortcutEvent('F9'));          // 与简→繁冲突
  assert.equal(h.api.shortcutConfig().t2s.key, 'F8');
  assert.match(h.api.shortcutMessage(), /另一方向/);

  await h.document.fire('keydown', shortcutEvent('Escape'));      // Esc 取消
  assert.equal(h.api.shortcutState(), null);
  assert.equal(h.api.shortcutMessage(), '');
  assert.equal(h.storage.get('zh-t2s-shortcut-t2s'), undefined, '取消不写存储');
});

test('the recorded shortcut toggles the page and other tabs pick it up', async () => {
  const h = loadUserscript();
  h.api.beginShortcutCapture('t2s');
  await h.document.fire('keydown', shortcutEvent('k', { ctrl: true }));

  await h.document.fire('keydown', shortcutEvent('k', { ctrl: true }));
  assert.equal(h.api.effectiveState(), 'off', '新快捷键立即生效');

  const other = loadUserscript();
  other.storage.set('zh-t2s-shortcut-t2s', { key: 'J', ctrl: true, alt: false, shift: false, meta: false });
  other.receiveBroadcast({ type: 'zh-t2s-shortcuts' });
  assert.equal(other.api.shortcutConfig().t2s.key, 'J', '广播后跟上其他标签页的修改');
});

test('Escape during capture cancels recording without reaching other keydown listeners', () => {
  const h = loadUserscript();
  let panelSawEscape = false;
  // 面板打开时会在 document 上再挂一个 Esc 处理器，这里用同样的方式模拟
  h.document.addEventListener('keydown', (e) => { if (e.key === 'Escape') panelSawEscape = true; });

  h.api.beginShortcutCapture('t2s');
  h.document.fire('keydown', shortcutEvent('Escape'));

  assert.equal(h.api.shortcutState(), null, 'Esc 结束录制');
  assert.equal(h.api.shortcutMessage(), '');
  assert.equal(panelSawEscape, false, '录制期间 Esc 不应传给面板的关闭逻辑');
});

test('the more-tools dialog lists the secondary actions', () => {
  const h = loadUserscript();
  h.api.openMoreTools();
  const root = h.dialogs.at(-1).children[0].shadowRoot;
  for (const label of ['此网站忽略区域', '选中文字转换', '站点偏好管理', '设置备份与恢复', '隐藏浮动按钮', '重置所有设置']) {
    assert.ok(root.innerHTML.includes(label), '缺少入口：' + label);
  }
});

test('closing the more-tools dialog returns to the panel it came from', () => {
  const h = loadUserscript({ floatButton: true });
  h.api.start();
  h.api.openFloatPanel();
  assert.equal(h.api.panelOpen(), true);

  h.api.openMoreTools();
  assert.equal(h.api.panelOpen(), false, '打开弹窗时面板先让位');
  h.dialogs.at(-1).close();
  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(h.api.panelOpen(), true, '关闭子菜单后回到面板');
});

test('a tool picked inside more-tools returns to the panel once its dialog closes', () => {
  const h = loadUserscript({ floatButton: true });
  h.api.start();
  h.api.openFloatPanel();
  h.api.openMoreTools();
  h.api.openSettingsBackup(); // 选中具体工具：替换当前弹窗
  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(h.api.panelOpen(), false, '弹窗链未结束时不把面板塞到后面');

  h.dialogs.at(-1).close(); // 关掉最后一个工具弹窗
  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(h.api.panelOpen(), true);
});

test('the dictionary editor also returns to the panel when closed', () => {
  const h = loadUserscript({ floatButton: true });
  h.api.start();
  h.api.openFloatPanel();
  h.api.openDictionaryEditor();
  assert.equal(h.api.panelOpen(), false);

  h.dialogs.at(-1).close();
  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(h.api.panelOpen(), true);
});

test('hiding the float button from more-tools does not reopen the panel', () => {
  const h = loadUserscript({ floatButton: true });
  h.api.start();
  h.api.openFloatPanel();
  h.api.openMoreTools();
  h.dialogs.at(-1).close();
  h.api.setFloatBtnEnabled(false);
  for (const [, timer] of [...h.timers]) if (timer.delay === 0) timer.fn();
  assert.equal(h.api.panelOpen(), false, '按钮都隐藏了，不能再把面板撑出来');
});

test('opening the dictionary editor syncs like returning to the tab', () => {
  const unchanged = loadUserscript();
  const scans = unchanged.scans;
  unchanged.openEditor();
  assert.equal(unchanged.scans, scans, '设置没变时不重扫');

  const h = loadUserscript({ dictionary: data([['旧词', '旧']]) });
  h.storage.set('zh-t2s-dictionary', data([['新词', '新']]));
  const editor = h.openEditor();
  assert.match(editor.get('[data-editor="t2s"]').value, /新词 => 新/, '打开编辑器即读到其他页面的改动');
  assert.equal(h.api.safeConvert('新词'), '新');
});

test('the dictionary editor switches scope and saves to the selected one', async () => {
  const h = loadUserscript({ dictionary: data([['全域', '全站']]) });
  const editor = h.openEditor();
  const t2sEditor = editor.get('[data-editor="t2s"]');
  assert.match(t2sEditor.value, /全域 => 全站/, '默认编辑全局词典');

  const siteButton = editor.root.querySelectorAll('[data-scope]').find(button => button.dataset.scope === 'site');
  await siteButton.click();
  assert.equal(t2sEditor.value, '', '切到本站后换成站点草稿');
  assert.equal(siteButton.getAttribute('aria-pressed'), 'true');

  t2sEditor.value = '本站 => 站內';
  await editor.get(actionSelector('save')).click();
  assert.deepEqual(plain(h.storage.get('zh-t2s-site-dictionaries')), { 'example.test': { t2s: [['本站', '站內']], s2t: [] } });
  assert.deepEqual(plain(h.storage.get('zh-t2s-dictionary')), { t2s: [['全域', '全站']], s2t: [] }, '全局词典不受影响');
});

test('switching dictionary scope with unsaved edits asks first and can be cancelled', async () => {
  const h = loadUserscript({ dictionary: data([['全域', '全站']]) });
  const editor = h.openEditor();
  const t2sEditor = editor.get('[data-editor="t2s"]');
  t2sEditor.value = '未保存 => 草稿';
  h.setConfirmation(false);

  const siteButton = editor.root.querySelectorAll('[data-scope]').find(button => button.dataset.scope === 'site');
  await siteButton.click();
  assert.equal(t2sEditor.value, '未保存 => 草稿', '取消后仍是原来的草稿');
  assert.equal(siteButton.getAttribute('aria-pressed'), 'false', '作用范围按钮回到全局');
  assert.equal(h.confirmations.length, 1);
});

test('all separators, whitespace and missing separators', () => {
  const { api } = loadUserscript();
  for (const separator of ['=>', '->', '→', '＝＞', '＝>', '\t']) {
    assert.deepEqual(plain(api.splitDictionaryLine(' 原词 ' + separator + ' 结果 '))
      .map(value => value.trim()), ['原词', '结果']);
  }
  assert.equal(api.splitDictionaryLine('没有分隔符'), null);
});

test('JSON import → editor → export/save preserves arrow sources in both directions', async () => {
  const harness = loadUserscript();
  const editor = harness.openEditor();
  const expected = data(
    ['->', '→', '＝＞', '＝>'].map(marker => ['A' + marker + 'B', '结果' + marker + '保留']),
    [['反→向', '結果']]
  );
  const json = JSON.stringify(expected);
  editor.get('input[type="file"]').files = [{ size: Buffer.byteLength(json), text: async () => json }];
  await editor.get('input[type="file"]').fire('change');
  assert.match(editor.get('.status').textContent, /已导入/);
  await editor.get(actionSelector('export')).click();
  assert.deepEqual(JSON.parse(await harness.downloads[0].text()), expected);
  await editor.get(actionSelector('save')).click();
  assert.deepEqual(harness.storage.get('zh-t2s-dictionary'), expected);
  assert.equal(editor.dialog.open, false);
});

test('invalid dictionaries are rejected, while trimming and Unicode are supported', () => {
  const { api } = loadUserscript();
  assert.deepEqual(plain(api.validateDictionary(data([[' 𠀀 ', ' 保留 ']]))), data([['𠀀', '保留']]));
  for (const invalid of [
    {}, data([['', '目标']]), data([['源', '']]), data([['源', 1]]),
    data([['重复', '甲'], ['重复', '乙']]), data([['源\n词', '目标']]),
    data([['源', '目\t标']]), data([['源=>词', '目标']]), data([['源', '目=>标']]),
    data([['长'.repeat(257), '目标']]), data([['源', '长'.repeat(1025)]]),
    data(Array.from({ length: 1001 }, (_, i) => ['源' + i, '目标']))
  ]) assert.throws(() => api.validateDictionary(invalid));
});

test('longest match wins and unmatched segments reach the converter', () => {
  const { api } = loadUserscript();
  const { tries } = api.buildDictionaryTries(data([['甲', '短'], ['甲乙', '长']]));
  const unmatched = [];
  const convert = text => { unmatched.push(text); return '[' + text + ']'; };
  assert.equal(api.applyDictionary('前甲乙中甲后', convert, tries.t2s), '[前]长[中]短[后]');
  assert.deepEqual(unmatched, ['前', '中', '后']);
});

test('replacements are final, identity rules preserve text, directions are independent', () => {
  const { api } = loadUserscript();
  const { tries } = api.buildDictionaryTries(data(
    [['甲', '乙'], ['乙', '丙'], ['保留', '保留']], [['甲', '反向']]
  ));
  assert.equal(api.applyDictionary('甲乙保留', text => text.toUpperCase(), tries.t2s), '乙丙保留');
  assert.equal(api.applyDictionary('甲', text => text, tries.s2t), '反向');
});

test('ASCII and supplementary Han sources pass the page precheck', () => {
  const { api } = loadUserscript({ dictionary: data([['ASCII', '替换'], ['𠀀', '汉字']]) });
  assert.equal(api.mayConvertText('ASCII'), true);
  assert.equal(api.safeConvert('ASCII'), '替换');
  assert.equal(api.mayConvertText('𠀀'), true);
  assert.equal(api.safeConvert('𠀀'), '汉字');
});

test('failed persistence preserves dictionary, compiled tries and non-Han precheck', () => {
  for (const [oldRules, newRules] of [
    [[['ASCII', '旧']], [['汉字', '新']]], [[['汉字', '旧']], [['ASCII', '新']]]
  ]) {
    const harness = loadUserscript({ dictionary: data(oldRules) });
    const before = harness.api.snapshot();
    harness.failWrites(new Error('模拟存储失败'));
    assert.throws(() => harness.api.saveDictionary(data(newRules)), /模拟存储失败/);
    const after = harness.api.snapshot();
    for (const key of Object.keys(before)) assert.equal(after[key], before[key]);
    assert.deepEqual(harness.storage.get('zh-t2s-dictionary'), data(oldRules));
    assert.equal(harness.api.safeConvert(oldRules[0][0]), '旧');
    assert.equal(harness.api.mayConvertText('ASCII'), oldRules[0][0] === 'ASCII');
    assert.equal(harness.scans, 0);
  }
});

test('failed save keeps the dialog and draft; retry installs the new dictionary', async () => {
  const harness = loadUserscript({ dictionary: data([['旧词', '旧结果']]) });
  const editor = harness.openEditor();
  editor.get(editorSelector('t2s')).value = 'ASCII => 新结果';
  harness.failWrites(new Error('模拟存储失败'));
  await editor.get(actionSelector('save')).click();
  assert.equal(editor.dialog.open, true);
  assert.equal(editor.get(editorSelector('t2s')).value, 'ASCII => 新结果');
  assert.match(editor.get('.status').textContent, /保存失败/);
  harness.failWrites(null);
  await editor.get(actionSelector('save')).click();
  assert.equal(editor.dialog.open, false);
  assert.equal(harness.api.mayConvertText('ASCII'), true);
  assert.equal(harness.api.safeConvert('ASCII'), '新结果');
  assert.ok(harness.scans > 0);
});

for (const field of ['t2s', 's2t', 'preview']) {
  test(field + ': composition cancels pending validation and resumes after completion', async () => {
    const harness = loadUserscript();
    const editor = harness.openEditor();
    const rules = editor.get(editorSelector('t2s'));
    const input = editor.get(field === 'preview' ? '[data-preview-input]' : editorSelector(field));
    rules.value = '原词 => 结果';
    await rules.fire('input', { isComposing: false });
    const staleTimer = [...harness.timers.values()].find(timer => timer.delay === 300);
    assert.ok(staleTimer);
    const before = editor.get('.status').textContent;
    await input.fire('compositionstart');
    assert.equal([...harness.timers.values()].filter(timer => timer.delay === 300).length, 0);
    rules.value = '半成品';
    await input.fire('input', { isComposing: true });
    staleTimer.fn(); // 即使回调意外被调用，也不应处理未完成的内容。
    assert.equal(editor.get('.status').textContent, before);
    rules.value = '原词 => 完成';
    await input.fire('compositionend');
    harness.runFeedback();
    assert.match(editor.get('.status').textContent, /已识别 1 条/);
  });
}

test('preview freezes during composition and updates when it ends', async () => {
  const harness = loadUserscript({ dictionary: data([['原词', '预览结果']]) });
  const editor = harness.openEditor();
  const input = editor.get('[data-preview-input]');
  input.value = '原词';
  await input.fire('input', { isComposing: false });
  assert.equal(editor.get('[data-preview-out]').textContent, '预览结果');
  await input.fire('compositionstart');
  input.value = '半成品';
  await input.fire('input', { isComposing: true });
  assert.equal(editor.get('[data-preview-out]').textContent, '预览结果');
  await input.fire('compositionend');
  assert.equal(editor.get('[data-preview-out]').textContent, '半成品');
  assert.deepEqual(harness.storage.get('zh-t2s-dictionary'), data([['原词', '预览结果']]));
});

for (const action of ['save', 'export', 'import']) {
  test(action + ': pending feedback cannot overwrite operation status', async () => {
    const harness = loadUserscript();
    const editor = harness.openEditor();
    const input = editor.get(editorSelector('t2s'));
    input.value = '原词 => 结果';
    await input.fire('input', { isComposing: false });
    if (action === 'save') harness.failWrites(new Error('模拟存储失败'));
    if (action === 'import') {
      const json = JSON.stringify(data([['导入词', '导入结果']]));
      editor.get('input[type="file"]').files = [{ size: Buffer.byteLength(json), text: async () => json }];
      await editor.get('input[type="file"]').fire('change');
    } else {
      await editor.get(actionSelector(action)).click();
    }
    const status = editor.get('.status').textContent;
    assert.match(status, action === 'save' ? /保存失败/ : action === 'import' ? /已导入/ : /已导出/);
    assert.equal([...harness.timers.values()].filter(timer => timer.delay === 300).length, 0);
    harness.runFeedback();
    assert.equal(editor.get('.status').textContent, status);
  });
}


test('website manager releases legacy exclusions without changing other hosts', () => {
  const h = loadUserscript({ whitelist: ['example.test', 'other.test'] });
  h.api.manageSitePreference('example.test', 'follow');
  assert.equal(h.api.effectiveState(), 't2s');
  assert.equal(h.storage.get('zh-t2s-site-preferences')['other.test'], 'off');
});

test('temporary page pause never persists or broadcasts and resumes latest direction', () => {
  const h = loadUserscript();
  h.api.setPagePaused(true);
  assert.equal(h.api.effectiveState(), 'off');
  assert.equal(h.storage.get('zh-t2s-enabled'), 't2s');
  assert.equal(h.broadcasts.length, 0);
  h.storage.set('zh-t2s-enabled', 's2t');
  h.api.syncPageSettings();
  assert.equal(h.api.effectiveState(), 'off');
  h.api.setPagePaused(false);
  assert.equal(h.api.effectiveState(), 's2t');
});

test('paused page keeps the remembered resume direction aligned with the latest setting', () => {
  const harness = loadUserscript();
  harness.api.setPagePaused(true);
  harness.api.setState('s2t');
  assert.equal(harness.api.lastPage(), 's2t'); // 暂停期间切换全局方向
  harness.api.setSitePreference('t2s');
  assert.equal(harness.api.lastPage(), 't2s'); // 暂停期间切换网站方向
  harness.api.setSitePreference('off');
  assert.equal(harness.api.lastPage(), 't2s'); // 关闭不覆盖恢复方向
  harness.storage.set('zh-t2s-enabled', 's2t');
  harness.api.syncPageSettings();
  assert.equal(harness.api.effectiveState(), 'off');
  assert.equal(harness.api.lastPage(), 't2s'); // 网站仍为不转换
  harness.api.setSitePreference('follow');
  assert.equal(harness.api.lastPage(), 's2t'); // 跟随全局后取最新全局方向
});

test('site dictionary overrides identical global sources and survives failed saves', () => {
  const h = loadUserscript({ dictionary: { t2s: [['繁體', 'global'], ['其他', 'other']], s2t: [] } });
  h.api.saveSiteDictionary({ t2s: [['繁體', 'local']], s2t: [] });
  assert.equal(h.api.safeConvert('繁體其他'), 'localother');
  assert.equal(h.api.convertSelectedText('繁體其他', 't2s'), 'localother');
  h.failWrites(new Error('disk'));
  assert.throws(() => h.api.saveSiteDictionary({ t2s: [['繁體', 'bad']], s2t: [] }), /disk/);
  assert.equal(h.api.safeConvert('繁體'), 'local');
  assert.throws(() => h.api.convertSelectedText('字'.repeat(20001), 't2s'), /20000/);
});

test('tag ignore rules match foreign elements whose nodeName keeps its case', () => {
  const { api, document } = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  api.saveIgnoreRules(['svg']);
  const svg = document.createElement('div');
  svg.nodeName = 'svg'; // SVG／MathML 元素的 nodeName 不改写为大写
  const text = document.createTextNode('繁體');
  svg.appendChild(text);
  document.documentElement.appendChild(svg);
  api.enqueueSubtree(document.documentElement);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '繁體');
  api.saveIgnoreRules([]);
  api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');
});

test('ignore rules reject complex selectors and restore queued converted text', () => {
  const h = loadUserscript({ dictionary: { t2s: [['繁體', 'ASCII']], s2t: [] } });
  const parent = h.document.createElement('div');
  const text = h.document.createTextNode('繁體');
  parent.appendChild(text); h.document.documentElement.appendChild(parent);
  h.api.enqueueSubtree(parent); h.api.processQueue();
  assert.equal(text.nodeValue, 'ASCII');
  h.api.saveIgnoreRules(['.quote']);
  h.api.processQueue();
  parent.setAttribute('class', 'quote');
  h.api.enqueueSubtree(parent); h.api.processQueue();
  assert.equal(text.nodeValue, '繁體');
  parent.setAttribute('class', '');
  h.api.enqueueSubtree(parent); h.api.processQueue();
  assert.equal(text.nodeValue, 'ASCII');
  assert.throws(() => h.api.validateIgnoreRules(['div > p']), /每行/);
});

const floatButtonOf = (h) => {
  const button = h.document.documentElement.children.find((el) => (el.className || '').includes('zh-t2s-floatbtn'));
  button.offsetWidth = 60;
  button.offsetHeight = 28;
  return button;
};
const dragFloatButton = async (h, button) => {
  await button.fire('pointerdown', { button: 0, clientX: 10, clientY: 10 });
  await h.document.fire('pointermove', { clientX: 60, clientY: 60 });
  await h.document.fire('pointerup', {});
  return button;
};

test('the click synthesized by a drag does not open the panel', async () => {
  const h = loadUserscript({ floatButton: true });
  h.api.start();
  const button = await dragFloatButton(h, floatButtonOf(h));
  await button.fire('click', { detail: 1, stopPropagation() {} });
  assert.equal(h.api.panelOpen(), false, '拖动后的合成 click 被吞掉');
});

test('a drag that produced no click does not swallow the next real click', async () => {
  const h = loadUserscript({ floatButton: true });
  h.api.start();
  await dragFloatButton(h, floatButtonOf(h)); // 松手在按钮外：没有合成 click
  const button = floatButtonOf(h);
  await button.fire('pointerdown', { button: 0, clientX: 20, clientY: 20 });
  await button.fire('click', { detail: 1, stopPropagation() {} });
  assert.equal(h.api.panelOpen(), true, '新手势的点击照常打开面板');
});

test('a throttled final batch schedules one trailing menu refresh', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const parent = h.document.createElement('p');
  parent.appendChild(h.document.createTextNode('繁體'));
  h.document.documentElement.appendChild(parent);
  h.api.enqueueSubtree(h.document.documentElement);
  h.api.processQueue({ timeRemaining: () => 10 }); // 第一批刷新并记下时间
  const menus = h.menuRegistrations;

  parent.appendChild(h.document.createTextNode('繁體'));
  h.api.enqueueSubtree(parent);
  h.api.processQueue({ timeRemaining: () => 10 }); // 1s 内：被节流
  assert.equal(h.menuRegistrations, menus, '节流窗口内不立即重注册');

  const entry = [...h.timers.entries()].at(-1);
  assert.ok(entry && entry[1].delay > 0 && entry[1].delay <= 1000, '补排一次尾刷新');
  h.timers.delete(entry[0]);
  entry[1].fn();
  assert.equal(h.menuRegistrations, menus + 4, '尾刷新把最终统计写进菜单');
});

test('a shortcut while paused applies the direction in a single pass', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']], [['繁體', '繁体字']]) });
  const parent = h.document.createElement('p');
  const text = h.document.createTextNode('繁體');
  parent.appendChild(text);
  h.document.documentElement.appendChild(parent);
  h.api.enqueueSubtree(h.document.documentElement);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');

  h.api.setPagePaused(true);
  assert.equal(text.nodeValue, '繁體', '暂停会还原原文');
  const before = h.scans;
  h.api.setPageState('s2t');
  assert.equal(h.scans - before, 1, '解除暂停与切换方向合并成一次扫描');
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '繁体字');
});

test('direction changes recount statistics instead of leaving them at zero', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const parent = h.document.createElement('div');
  const text = h.document.createTextNode('繁體');
  parent.appendChild(text);
  h.document.documentElement.appendChild(parent);
  h.api.enqueueSubtree(h.document.documentElement);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(h.api.statistics().chars, 2);

  h.api.setState('s2t');
  assert.equal(text.nodeValue, '繁體');
  assert.equal(h.api.statistics().chars, 2, '切换方向后按新结果重新计数');
});

test('rescans skip text that is already converted and unchanged', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const parent = h.document.createElement('div');
  const text = h.document.createTextNode('繁體');
  parent.appendChild(text);
  h.document.documentElement.appendChild(parent);
  h.api.enqueueSubtree(h.document.documentElement);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');

  h.api.enqueueSubtree(h.document.documentElement);
  assert.equal(h.api.pending(), 0, '已转换且未改动的文本不再入队');

  const fresh = h.document.createTextNode('繁體新');
  parent.appendChild(fresh);
  h.api.enqueueSubtree(h.document.documentElement);
  assert.equal(h.api.pending(), 1, '新文本仍正常入队');
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(fresh.nodeValue, '简体新');
});

test('ignore rule changes rescan without reconverting converted text', () => {
  const h = loadUserscript({ dictionary: data([['繁體', '简体']]) });
  const parent = h.document.createElement('div');
  const text = h.document.createTextNode('繁體');
  parent.appendChild(text);
  h.document.documentElement.appendChild(parent);
  h.api.enqueueSubtree(h.document.documentElement);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体');

  const before = h.conversions;
  h.api.saveIgnoreRules(['.quote']);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(h.conversions, before, '保存规则不重算已有文本');

  parent.setAttribute('class', 'quote');
  h.api.enqueueSubtree(parent);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '繁體', '新覆盖的区域还原原文');

  parent.setAttribute('class', '');
  h.api.enqueueSubtree(parent);
  h.api.processQueue({ timeRemaining: () => 10 });
  assert.equal(text.nodeValue, '简体', '放开的区域重新转换');
});

test('foreground sync merges settings once and unchanged settings do not scan', () => {
  const h = loadUserscript();
  const before = h.scans;
  h.api.syncPageSettings();
  assert.equal(h.scans, before);
  h.storage.set('zh-t2s-enabled', 's2t');
  h.storage.set('zh-t2s-traditional-style', 'hk');
  h.storage.set('zh-t2s-site-dictionaries', { 'example.test': { t2s: [], s2t: [['测试', 'test']] } });
  h.api.syncPageSettings();
  assert.equal(h.api.safeConvert('测试'), 'test');
  assert.equal(h.scans - before, 1); // 重写与补扫合并成一次遍历
  assert.equal(h.broadcasts.length, 0);
});
