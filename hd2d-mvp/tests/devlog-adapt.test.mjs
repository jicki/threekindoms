import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../src/core/game.js';
import { resolveWar, setupWar } from '../src/core/warcore.js';
import { applyScenario, validateScenario } from '../src/core/scenario.js';
import { loadScenario } from '../src/core/scenario-store.js';
import { Tactical } from '../src/core/tactical.js';
import { visualTroop } from '../src/core/troop-looks.js';
import { SPECIAL_TROOPS } from '../src/core/troop-specialties.js';
import { setCity } from '../src/core/saveedit.js';
import release from '../desktop/release-check.cjs';

const base = JSON.parse(readFileSync(new URL('../data/game-data.json', import.meta.url)));
G.setData(base);

test('离开原势力的游将按在野条件招募，未出仕时仍随有效心向', () => {
  const g = G.newGame(2, 1, 7);
  const id = base.officers.find(o => o.name === '徐庶').id, cid = base.cities.find(c => c.name === '荆州').id;
  const [preferred] = Object.entries(base.rules.search_preference).find(([, ids]) => ids.includes(id));
  const f = Number(preferred), ruler = g.factions[f].ruler, city = g.cities[cid], executor = g.factions[g.player].ruler;
  city.faction = g.player; city.officers = [executor];
  for (const o of g.officers) if (o.status === G.UNAPPEARED) o.status = G.DEAD;
  for (const o of g.officers) if (o.status === G.RONIN) o.loc = -1;
  g.year = 194;
  const previous = base.search_outcomes;
  base.search_outcomes = Object.fromEntries(Object.keys(previous).map(key => [key, Array(8).fill(5)]));
  try {
    g.officers[id].status = G.UNAPPEARED;
    assert.equal(G.activeSearchPreference(g, id), f);
    const withRuler = G.search(g, cid, executor);
    assert.match(withRuler.msg, /仁德|拒绝|交情|旧怨/);
    city.officers = [executor];
    g.officers[id].status = G.UNAPPEARED; g.officers[ruler].status = G.DEAD;
    assert.equal(G.activeSearchPreference(g, id), null);
    assert.equal(G.search(g, cid, executor).joined, id);
    g.factions[f].ruler = executor;
    assert.equal(G.activeSearchPreference(g, id), null, '继位者不继承未出仕人才对原君主的心向');
    g.factions[f].ruler = ruler;
    city.officers = [executor];
    g.officers[ruler].status = G.SERVING;
    Object.assign(g.officers[id], { status: G.RONIN, loc: cid });
    assert.equal(G.search(g, cid, executor).joined, id);
  } finally { base.search_outcomes = previous; }
});

test('末城无退路的非主将电脑君主下野，势力解散后可招募', async () => {
  const g = G.newGame(4, 1, 7), attacker = g.player, defender = 2;
  const king = g.factions[defender].ruler, leader = g.factions[attacker].ruler;
  const other = g.officers.find(o => o.status === G.SERVING && !G.isRuler(g, o.id)).id;
  const target = g.cities[12], source = g.cities[G.roads(target.id)[0]];
  for (const c of g.cities) { c.faction = attacker; c.officers = []; }
  for (const f of g.factions) if (f.id !== attacker && f.id !== defender) f.ruler = null;
  const garrison = g.officers.find(o => o.status === G.SERVING && o.id !== other && o.id !== leader && o.id !== king).id;
  target.faction = defender; target.officers = [other, king]; source.officers = [leader, garrison];
  const war = setupWar(g, { from: source.id, to: target.id, ids: [leader], commander: leader, gold: 0, rice: 0 });
  resolveWar(g, war, { loser: 'def', survivors: { att: [leader], def: [king] }, dead: [other],
    captured: { byAtt: [], byDef: [] }, retreated: [], chests: { att: { gold: 0, rice: 0 }, def: { gold: 0, rice: 0 } } });
  await G.checkFactions(g, { event: async () => {}, chooseHeir: async () => null });
  assert.equal(g.factions[defender].ruler, null);
  assert.equal(g.officers[king].status, G.RONIN);
  assert.equal(g.officers[king].loc, target.id);
  assert.equal(G.hire(g, target.id, king, 0).joined, king);
});

test('版本编队外观随实际出战势力，特色兵种优先，兵种数值保持一致', async () => {
  const draft = await loadScenario('builtin-warlords', base), faction = draft.factions[0];
  faction.troops = { soldier: 'spear', cavalry: 'heavycav' };
  assert.equal(validateScenario(draft, base), true);
  const invalid = structuredClone(draft); invalid.factions[0].troops.soldier = 'heavycav';
  assert.throws(() => validateScenario(invalid, base), /兵队外观与兵种不匹配/);
  try {
    G.setData(applyScenario(base, draft), draft.id);
    const g = G.newGame(4, 1, 7), king = g.factions[faction.id].ruler;
    const battle = new Tactical(g, king, g.factions[4].ruler, 1, G.rng(g), { factions: { a: faction.id, d: 4 } });
    assert.equal(visualTroop(battle, { side: 'a', kind: 'inf' }), 'unit-soldier-spear');
    assert.equal(visualTroop(battle, { side: 'a', kind: 'cav' }), 'unit-cavalry-heavy');
    assert.equal(visualTroop(battle, { side: 'a', kind: 'inf', special: SPECIAL_TROOPS.infantry.sprite }), SPECIAL_TROOPS.infantry.sprite);
    assert.equal(visualTroop(battle, { side: 'a', kind: 'cav', special: SPECIAL_TROOPS.lightcav.sprite }), SPECIAL_TROOPS.lightcav.sprite);
    assert.equal(visualTroop(battle, { side: 'd', kind: 'inf' }), null);
    assert.equal(visualTroop(battle, { side: 'a', kind: 'inf', special: 'unit-soldier-heavyspear' }), 'unit-soldier-heavyspear');
    assert.equal(g.officers[king].army, draft.officers.find(o => o.id === king).army);
  } finally { G.setData(base); }
});

test('四种地区外观可覆盖基础主队，其他兵种和默认外观保持原动作', () => {
  const looks = [
    [{ soldier: 'hillman', cavalry: 'elephant' }, { inf: 'regional-soldier-hillman', cav: 'regional-cavalry-elephant' }],
    [{ soldier: 'ashigaru', cavalry: 'steppe' }, { inf: 'regional-soldier-ashigaru', cav: 'regional-cavalry-steppe' }],
  ];
  const battle = { side: { a: {}, d: {} } };
  for (const [troopLooks, regional] of looks) {
    battle.side.a.troopLooks = troopLooks;
    for (const [type, { kind, sprite }] of Object.entries(SPECIAL_TROOPS)) {
      const unit = Object.freeze({ side: 'a', kind, special: sprite, primary: true });
      const key = type === 'infantry' || type === 'lightcav' ? regional[kind] : null;
      assert.equal(visualTroop(battle, unit, 'attacker'), key ?? sprite, type);
      assert.equal(visualTroop(battle, unit, 'defender'), key ? `${key}-red` : sprite, type);
      assert.equal(visualTroop(battle, { ...unit, side: 'd' }, 'defender'), sprite, type);
    }
    assert.equal(visualTroop(battle, { side: 'a', kind: 'arc' }, 'attacker'), null);
  }
});

test('记录编辑上限和正式版本比较采用实际数字', () => {
  const g = G.newGame(4, 1, 7);
  assert.equal(setCity(g, 0, 'reserve', 10001), 10000);
  assert.equal(setCity(g, 0, 'gov', 101), 100);
  assert.deepEqual(release.checkRelease('0.3.9', { tag_name: 'v0.3.10', draft: false, prerelease: false }),
    { current: '0.3.9', latest: '0.3.10', newer: true });
  assert.equal(release.checkRelease('0.4.0', { tag_name: 'v0.3.13', draft: false, prerelease: false }).newer, false);
  for (const tag_name of ['v0.4.1-beta', 'assets-3', 'javascript:0.0.0']) {
    assert.throws(() => release.checkRelease('0.3.13', { tag_name, draft: false, prerelease: false }));
  }
  assert.throws(() => release.checkRelease('0.3.13', { tag_name: 'v0.3.14', draft: true, prerelease: false }));
  const entries = ['assets-4', 'v0.3.9', 'v0.3.14', 'v0.3.10'].map(tag_name => ({ tag_name, draft: false, prerelease: tag_name === 'v0.3.14' }));
  assert.deepEqual(release.latestDesktopRelease('0.3.9', entries), { current: '0.3.9', latest: '0.3.10', newer: true });
});
