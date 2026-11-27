// Game shell: renderer and screens (title → setup → strategy ⇄ war ⇄ cut-in), the HUD, and the
// io bridge the rules core (core/game.js run loop) calls for events, AI turns, wars and the player turn.
import * as THREE from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { terrainTextures, unitTex } from './pixel.js';
import { createPost } from './post.js';
import { createQuality, savedQuality, warView } from './quality.js';
import { interfaceScale } from './ui-scale.js';
import { frameCap, pacer } from './framecap.js';
import { loadManifest, loadPixelTexture, equipIcon, packSpriteStrip, loadGridMotion } from './assets.js';
import { readResource } from './resource.js';
import { authoredGridWeapon, replacementWeaponMotion, riderStrip, equippedWeaponStyle, marchWeaponMotion, marchStrip } from './weapon-motion.js';
import { Audio } from './audio.js';
import { SPECIAL_TROOPS, officerMainTroop, officerSpecialty, officerSquadLimit, officerTroopLabel, officerTroopType } from './core/troop-specialties.js';
import { isRegionalTroop, visualTroop } from './core/troop-looks.js';
import { playVignette, sceneFor, cueFor, sceneFrame, vignettesOn, setVignettes, recordText } from './vignette.js';
import { playUnification, playFall } from './ending.js';
import { sortiePreview } from './sortie-preview.js';
import { officerMotionPreview } from './officer-motion-preview.js';
import { createStrategy, colorOf } from './strategy.js';
import { createStrategyFlat } from './strategyflat.js';
import { createStrategyShell } from './strategyshell.js';
import { loadSandtable } from './sandtable.js';
import { createTitle } from './titlescreen.js';
import { bootSplash } from './bootsplash.js';
import { createTacticalView } from './tacticalview.js';
import { createDuelView } from './duelview.js';
import { runTactical, resetFormations } from './tacticalhud.js';
import { createWarView } from './warview.js';
import { createWarNav } from './warnav.js';
import { loadWarGround } from './warplate.js';
import { FLAT_INSET } from './warmap2d.js';
import { PHONE, ANDROID_TABLET, TOUCH_BATTLE, hint } from './phone.js';
import { CORNER_LAYOUT_REVISION } from './core/regional-battlefields.js';
import { unitCard } from './warcard.js';
import * as G from './core/game.js';
import { NONE } from './core/game.js';
import { listScenarios, selectScenario } from './core/scenario-store.js';
import { ORIGINAL_SCENARIO } from './core/scenario.js';
import { EXPANDED_MAP_ID } from './core/expanded-map.js';
import { SOVEREIGN_SCENARIO_ID, SOVEREIGN_SCENARIO_NAME, visualUrl } from './core/visuals.js';
import { abilityDuel, abilityStrategy, abilityStrategyIds, famousLabel, strategySpecs } from './core/famous-skills.js';
import { describeRulerPassive } from './core/ruler-passives.js';
import { officerRelationships } from './core/relationships.js';
import { aiTurn, aiDomestic } from './core/ai.js';
import { suspend, peekSuspend, suspendToken, futureSuspend, dropSuspend, withSuspendLock } from './core/suspend.js';
import { warFate } from './warreport.js';
import { setupWar, occupyEmpty, resolveWar, loserQueue, winnerQueue, retreatOptions, defenseCandidates, joinDefense, supportSettlement } from './core/warcore.js';
import { chooseRaid, startRaid, resolveRaid, finishRaid, resolveAiRaid, registerRaidTemplates } from './core/raids.js';
import { Field, STRAT_INFO } from './core/field.js';
import { battleEntryDirection } from './core/battlefields.js';
import { advancedBattle, battleWeather, fullStrategyWeather, WEATHER_NAMES, officerPassive } from './core/battle-rules.js';
import { cityIntel, compactMap, invalidateCityIntel, scoutCityIntel } from './core/strategy-intel.js';
import { warlikeName, WARLIKE_TIP } from './core/warlike.js';
import { $, $$, keyName, h, pressable, clear, root, layer, modal, message, toast, banner, officerRow, officerTable, pickOfficers, sliders, confirmBox, face, avatar, figure, setHalfbody, setPortraits, setFaces, blocking } from './ui.js';
import { MONTH_NAMES, SEASON_OF, WEATHER_OF } from './seasons.js';
import { ORIGINAL, PACES, paceSpeed, paceLabel, setPace, paced, hold } from './pace.js';
import { shakeLevel, setShakeLevel, onShake } from './fx.js';
import { controls, quickSaveKey } from './controls.js';
import { createPad, sendKey, walk, focusFirst, firstIn, focusables, isControl, shown, glyphOf } from './pad.js';
import { fresh as freshInput, padPressed, GUARD } from './commitguard.js';

const { name, cityName } = G;
const factionName = (f) => G.factionName(g, f);
const serverVersions = location.protocol === 'http:' || location.protocol === 'https:';
// Everything the title waits for is asked for at once; each optional list fails on its own (an empty list), as when they were
// fetched one after another, and is applied in the same order (the portrait list over the manifest's).
const json = (url) => readResource(url, (r) => r.json(), { cache: 'no-store' });
const optional = (p) => p.catch(() => null);
// 头像索引失败会令整批人物退回同一张图，短暂网络故障时先重试一次。
const artIndex = async (url) => {
  const read = async () => {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 2500);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const list = await response.json();
      if (!Array.isArray(list)) throw new Error('头像索引格式无效');
      return list;
    } finally { clearTimeout(timer); }
  };
  try { return await read(); }
  catch { await new Promise((resolve) => setTimeout(resolve, 200)); return read(); }
};
const gameData = G.loadData().catch((error) => {
  const retry = h('button', { class: 'btn primary', onclick: () => location.reload() }, '重新加载');
  const reset = h('button', { class: 'btn', onclick: () => { selectScenario(ORIGINAL_SCENARIO); location.reload(); } }, '切换到原版');
  document.body.replaceChildren(h('main', { class: 'boot-error', role: 'alert' },
    h('h1', {}, '游戏版本无法读取'), h('p', {}, error.message), h('div', {}, retry, reset)));
  return new Promise(() => {});
});
const [D, files, portraitList, faceList, halfbodyList, titleArt, officerList, duelList, marchList, troopList] = await Promise.all([
  gameData, loadManifest(),
  optional(artIndex('assets/ai/portraits/index.json')), optional(artIndex('assets/ai/faces/index.json')), optional(artIndex('assets/ai/halfbody/index.json')),
  readResource('assets/ai/title.webp', () => true, { method: 'HEAD', timeout: 2500 }).catch(() => false),
  optional(json('assets/ai/sprites/officers/index.json')), optional(json('assets/ai/sprites/duel/index.json')),
  optional(json('assets/ai/sprites/march/index.json')), optional(json('assets/ai/sprites/troops/index.json')),
]);
try { for (const id of portraitList) files.portraits[id] = `assets/ai/portraits/${id}.webp`; } catch {}
setPortraits(files.portraits);
// Expression busts, listed as "<id>-<mood>"; officers without them fall back to the original pixel expressions.
try { const faces = {}; for (const k of faceList) { const [id, mood] = k.split('-'); (faces[id] ||= {})[mood] = `assets/ai/faces/${k}.webp`; } setFaces(faces); } catch {}
// Standard waist-up portraits (tools/build_halfbody.py), for the large slots; listed by officer id.
try { const hb = {}; for (const id of halfbodyList) hb[id] = `assets/ai/halfbody/${id}.webp`; setHalfbody(hb); } catch {}
if (titleArt) files.titleArt = 'assets/ai/title.webp';
const T = terrainTextures();
const audio = new Audio(files.audio, files.music);
// ?mute: silent page for development and automated tests (AGENTS.md).
if (new URLSearchParams(location.search).has('mute')) audio.setMuted(true, false);
const sprites = {};
// Star officers' own battle sprites (tools/gen_sprites_codex.sh); loaded when they take the field.
const officerSprites = Array.isArray(officerList) ? officerList : [];
// 单挑 action strips (tools/slice_duel_frames.py): star officers' own, plus the two generic generals'.
const duelKeys = Array.isArray(duelList) ? duelList : duelList?.keys;
const duelStrips = Array.isArray(duelKeys) ? duelKeys : [];
const duelLoads = new Map(), duelExtras = new WeakMap(), duelNativeKeys = new WeakMap();
let extraStrips = null;
function duelDetails() {
  extraStrips ??= json('assets/ai/sprites/duel/extra.json').then(list => {
    if (!Array.isArray(list)) throw new Error('单挑特写索引格式无效');
    return list;
  }).catch(error => {
    if (error.status === 404) return [];
    extraStrips = null;
    return undefined;
  });
  return { index: extraStrips, attempts: new Map() };
}
const stripSource = async (dir, key, root = `assets/ai/sprites/${dir}/${key}`) => {
  const extension = dir === 'duel' && duelList?.format === 'webp' ? 'webp' : 'png';
  const [meta, tex] = await Promise.allSettled([readResource(`${root}.json`, r => r.json(), { timeout: 3500 }), loadPixelTexture(`${root}.${extension}`)]);
  if (meta.status === 'rejected') { if (tex.status === 'fulfilled') tex.value.dispose(); throw meta.reason; }
  if (tex.status === 'rejected') throw tex.reason;
  return { meta: meta.value, tex: tex.value };
};
async function loadDuelStrip(key, details = null, sprite = `duel-${key}`) {
  key = String(key);
  if (!duelStrips.includes(key)) return;
  const asset = (k) => stripSource('duel', k).then(pack => packSpriteStrip(pack)).catch(() => null);
  // 白兵只用侧面与正背动作，掉头和胜负特写在真正进入单挑时读取。
  if (!sprites[sprite]) {
    if (!duelLoads.has(sprite)) duelLoads.set(sprite, Promise.all([asset(key), asset(`${key}-turn`)]).then(([side, turn]) => {
      if (side) { sprites[sprite] = { ...side, turn }; duelNativeKeys.set(sprites[sprite], key); }
      else turn?.tex.dispose();
    }).finally(() => duelLoads.delete(sprite)));
    await duelLoads.get(sprite);
  }
  const strip = sprites[sprite];
  if (!details || duelNativeKeys.get(strip) !== key) return strip;
  // undefined 允许下次单挑重试，null 表示素材清单明确未提供该帧。
  const optionalStrip = (k) => {
    if (!details.attempts.has(k)) details.attempts.set(k, stripSource('duel', k).then(packSpriteStrip)
      .catch(error => error.status === 404 ? null : undefined));
    return details.attempts.get(k);
  };
  if (!duelExtras.has(strip) && (strip.wheel === undefined || strip.extra === undefined)) {
    duelExtras.set(strip, Promise.all([
      strip.wheel === undefined ? optionalStrip(`${key}-wheel`) : strip.wheel,
      strip.extra === undefined ? details.index.then(list => list?.includes(key) ? optionalStrip(`${key}-c`) : list ? null : undefined) : strip.extra,
    ]).then(([wheel, extra]) => Object.assign(strip, { wheel, extra })).finally(() => duelExtras.delete(strip)));
  }
  await duelExtras.get(strip);
  return strip;
}

let guoJiaDuelLoad;
async function loadGuoJiaDuel(details) {
  await loadConfiguredMotion(24, details);
  if (motionBindings.get(24) === 'b-guojia-motion') return sprites['duel-24'];
  guoJiaDuelLoad ??= stripSource('duel', 'guojia-v2').then(packSpriteStrip).catch(() => {
    guoJiaDuelLoad = null;
    return null;
  });
  // 新旧郭嘉是两套不同装束。重制图缺失时整套回退，避免落马或掉头时突然换装。
  return (await guoJiaDuelLoad) ?? loadDuelStrip(24, details, 'duel-guojia-original');
}

// War-map march strips: each side's general from the side, three-quarter front and three-quarter back,
// standing and walking (tools/slice_march_frames.py); star officers ride in their own, built from their
// 单挑 strips (tools/build_officer_march.py) and loaded when they take the field.
const loadMarch = async (key) => {
  if (sprites[`march-${key}`]) return;
  const officer = G.data().officers[key];
  try {
    sprites[`march-${key}`] = String(key) === '38' && officer?.name === '关羽' && !officer.clone
      ? await stripSource('march', key, 'assets/portrait-refresh/guanyu-march').catch(() => stripSource('march', key))
      : await stripSource('march', key);
  } catch (error) { console.warn('行军素材无法读取，使用通用动作', error); }
};
const marchStrips = Array.isArray(marchList) ? marchList : [];
const configuredMotion = new Map();
const motionBindings = new Map();
const officerMotion = (id) => {
  const officer = G.data().officers[id];
  return officer?.clone ? null : officer?.visual?.motion ?? (id === 24 && officer?.name === '郭嘉' ? 'b-guojia-motion' : null);
};
async function loadConfiguredMotion(id, details) {
  const ref = officerMotion(id);
  // 新人物和旧记录的动态武将可能共用编号，动作缓存按素材来源切换。
  if (motionBindings.has(id) && motionBindings.get(id) !== ref) {
    delete sprites[`march-${id}`];
    delete sprites[`duel-${id}`];
    motionBindings.delete(id);
  }
  if (!ref) return;
  const existing = /^o-(\d+)$/.exec(ref);
  if (existing) {
    const key = existing[1];
    if (marchStrips.includes(key) && !sprites[`march-${key}`]) await loadMarch(key);
    await loadDuelStrip(key, details);
    if (officerMotion(id) !== ref) return;
    if (sprites[`march-${key}`]) sprites[`march-${id}`] = sprites[`march-${key}`];
    if (sprites[`duel-${key}`]) sprites[`duel-${id}`] = sprites[`duel-${key}`];
    motionBindings.set(id, ref);
    return;
  }
  const url = ref === 'b-guojia-motion' ? 'assets/portrait-refresh/guojia-motion.png' : visualUrl(ref); if (!url) return;
  if (!configuredMotion.has(ref)) configuredMotion.set(ref, loadGridMotion(url, {
    builtinSize: /^b-(?:gongsun|yuanshu|liubiao)-motion$/.test(ref),
    mirrorSide: /^b-(?:tianyu|qiaorui|huangzu|liuqi|xunyou|qianzhao|huangshi|zhurong)-motion$/.test(ref),
    weapon: authoredGridWeapon(ref) ?? 'blade',
  }));
  try {
    const { march, duel } = await configuredMotion.get(ref);
    if (officerMotion(id) !== ref) return;
    sprites[`march-${id}`] = march; sprites[`duel-${id}`] = duel;
    motionBindings.set(id, ref);
  } catch (error) {
    configuredMotion.delete(ref);
    console.warn('动作素材无法读取，使用默认动作', error);
  }
}
const loadOfficerMarch = async (ids, game, onReady) => {
  await Promise.all(ids.map(id => loadConfiguredMotion(id)));
  await Promise.all(ids.filter((id) => marchStrips.includes(String(id)) && !sprites[`march-${id}`]).map(loadMarch));
  if (game) {
    const styles = new Set(ids.map(id => marchWeaponMotion(game, game.officers[id], sprites[`march-${id}`])).filter(Boolean));
    if (!styles.size) return;
    // 通用装备图可用已有阵营动作回退。继续后台加载，避免冷缓存拖住布阵。
    let timer;
    try {
      const prepared = Promise.all([...styles].map(loadBattleWeapon));
      if (onReady) void prepared.then(onReady);
      await Promise.race([prepared, new Promise((resolve) => { timer = setTimeout(resolve, 650); })]);
    } finally { clearTimeout(timer); }
  }
};
// 兵队只在进入白兵前加载，特色兵队失败时保留普通素材回退。
const specialKeys = new Set(Object.values(SPECIAL_TROOPS).map((troop) => troop.sprite)), troopLoads = new Map();
async function troopStrip(key) {
  if (!isRegionalTroop(key)) return stripSource('troops', key);
  const strip = await stripSource('troops', key, `assets/regional/troops/${key}`);
  const packed = strip.tex.image.width > 2048 ? packSpriteStrip(strip) : strip;
  packed.tex.name = key;
  return packed;
}
async function loadTroop(key) {
  const loaded = sprites[`troop-${key}`];
  const customLook = specialKeys.has(key) || isRegionalTroop(key);
  if (loaded && (!customLook || loaded.turn)) return;
  if (!troopLoads.has(key)) {
    const pending = (async () => {
      try {
        const [side, turn] = await Promise.all([loaded ?? troopStrip(key).catch(() => null), troopStrip(`${key}-turn`).catch((error) => {
          if (customLook) console.warn(`特色兵队转向素材无法读取，使用侧面动作：${key}`, error);
          return null;
        })]);
        if (!side) { turn?.tex.dispose(); return false; }
        sprites[`troop-${key}`] = { ...side, turn }; return !!turn || !customLook;
      } catch (error) {
        if (customLook) console.warn(`特色兵队素材无法读取，使用默认动作：${key}`, error);
        return false;
      }
    })();
    troopLoads.set(key, pending);
    pending.then((ok) => { if (!ok && troopLoads.get(key) === pending) troopLoads.delete(key); });
  }
  await troopLoads.get(key);
}
const loadTroops = () => Promise.all((Array.isArray(troopList) ? troopList : []).filter((key) => !specialKeys.has(key)).map(loadTroop));
const loadSpecialTroops = (ids, game) => Promise.all([...new Set(ids.map((id) => officerSpecialty(D, game, id)?.sprite).filter(Boolean))].map(loadTroop));
const battleSides = ['attacker', 'defender'];
const loadSharedSprites = (entries) => Promise.all(entries.map(async ([key, file]) => {
  if (!files.sprites[file] || sprites[key]) return;
  try { sprites[key] = await loadPixelTexture(files.sprites[file]); }
  catch (error) { console.warn(`战斗素材无法读取，使用备用素材：${file}`, error); }
}));
let fieldSprites, tacticalSprites;
const loadFieldSprites = () => fieldSprites ??= Promise.all([
  loadSharedSprites(battleSides.map(side => [side, `${side}-general`])), ...battleSides.map(loadMarch),
]).finally(() => { fieldSprites = null; });
const loadTacticalSprites = () => tacticalSprites ??= Promise.all([
  loadFieldSprites(), loadTroops(),
  loadSharedSprites(battleSides.flatMap(side => ['soldier', 'archer', 'cavalry'].map(kind => {
    const key = `${side}-${kind}`;
    return [key, key];
  }))),
]).finally(() => { tacticalSprites = null; });
const squadSprite = { inf: 'soldier', arc: 'archer', cav: 'cavalry' };
async function loadBattleTroops(battle, looks) {
  const normal = new Set(), special = new Map();
  // 白兵此时尚未打开布阵界面，先由同一套编队规则列出双方所需的兵类。
  if (!battle.units.length) battle.deploy();
  for (const u of battle.units) {
    const appearance = visualTroop(battle, u, looks[u.side]);
    if (appearance) {
      if (u.special && u.special !== appearance) special.set(appearance, u.special);
      else if (!special.has(appearance)) special.set(appearance, null);
    }
    if (squadSprite[u.kind]) normal.add(`${looks[u.side]}-${squadSprite[u.kind]}`);
  }
  // 单挑背景的观战士兵，以及两种阵营实际出场的兵队。
  for (const side of Object.values(looks)) normal.add(`${side}-soldier`);
  const specialLoads = Array.from(special, async ([appearance, fallback]) => {
    await loadTroop(appearance);
    if (fallback && !sprites[`troop-${appearance}`]) await loadTroop(fallback);
  });
  await Promise.all(specialLoads.concat([...normal].map(async (key) => {
    await Promise.all([key, `${key}-v2`].filter((variant) => Array.isArray(troopList) && troopList.includes(variant)).map(loadTroop));
    if (!sprites[`troop-${key}`] && !sprites[`troop-${key}-v2`]) await loadSharedSprites([[key, key]]);
  })));
}
const weaponMotionLoads = new Map();
async function loadBattleWeapon(style) {
  if (!weaponMotionLoads.has(style)) {
    const pending = loadGridMotion(`assets/characters/action-${style}/motion.png`, { weapon: style })
      .then(({ march, duel }) => {
        march.tex.name = `march-weapon-${style}`; duel.tex.name = `weapon-${style}`;
        sprites[`march-weapon-${style}`] = march; sprites[`weapon-${style}`] = duel;
      })
      .catch((error) => {
        weaponMotionLoads.delete(style);
        console.warn('武器动作素材无法读取，使用普通动作', error);
      });
    weaponMotionLoads.set(style, pending);
  }
  await weaponMotionLoads.get(style);
}
async function loadOfficerCombatSprite(id, game, details) {
  await loadConfiguredMotion(id, details);
  await loadDuelStrip(id, details);
  const style = replacementWeaponMotion(game, id, G.weaponGroup(game?.officers[id]?.weapon), sprites[`duel-${id}`]);
  if (style) await loadBattleWeapon(style);
  if (!sprites[`duel-${id}`] && officerSprites.includes(id) && !sprites[`officer-${id}`]) {
    try { sprites[`officer-${id}`] = await loadPixelTexture(`assets/ai/sprites/officers/${id}.png`); }
    catch (error) { console.warn('武将战斗立姿无法读取，使用通用动作', error); }
  }
}
async function loadOfficerSprites(ids, game = g, battle, looks) {
  const details = battle ? null : duelDetails();
  const officers = ids.map(id => loadOfficerCombatSprite(id, game, details));
  await Promise.all([loadFieldSprites(), battle ? loadBattleTroops(battle, looks) : loadTacticalSprites(),
    ...(!battle ? [loadSpecialTroops(ids, game)] : []), ...officers, ...battleSides.map(side => loadDuelStrip(side, details))]);
}

// ---------- Renderer ----------
const renderer = (() => {
  try { return new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' }); }
  catch (error) {
    document.body.replaceChildren(h('main', { class: 'boot-error', role: 'alert' },
      h('h1', {}, '无法启动显卡绘图'),
      h('p', {}, '请开启浏览器的硬件加速，更新浏览器或显卡驱动，然后重新加载游戏。'),
      h('div', {}, h('button', { class: 'btn primary', onclick: () => location.reload() }, '重新加载'))));
    throw error;
  }
})();
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15; // 1.05 in 0.1.0 read as too dark
// Ground seen at a grazing angle stays sharp instead of smearing or sparkling.
for (const t of Object.values(T)) t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
$('#stage').appendChild(renderer.domElement);
// A GPU process that crashes takes the WebGL context with it (a Windows player's AMD driver, 2026-11-08: the war map went
// white for good after the second crash). three asks for it back and rebuilds its programs and targets itself; the desktop
// build stops Chromium from refusing a page that crashed the GPU (desktop/main.js). Meanwhile the player is told, and if
// the picture does not come back he may reload (the records are kept; only what came after the last one is lost).
// The two console.warn lines land in the desktop's startup.log.
{
  let lostAt = 0, wait = 0, closeStuck = null;
  renderer.domElement.addEventListener('webglcontextlost', () => {
    lostAt = performance.now(); console.warn('webgl: context lost');
    toast('<em>显卡驱动重置</em>，正在恢复画面…', 6000);
    clearTimeout(wait);
    wait = setTimeout(() => {
      if (!lostAt || closeStuck) return;
      modal('画面未能恢复', (close) => {
        closeStuck = close;
        return [h('p', {}, '显卡驱动重置后，画面没有恢复。可以继续等待，或重新载入游戏：已有的记录都在，上次记录之后的进度会丢失。'),
          h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(false) }, '继续等待'), h('button', { class: 'btn primary', onclick: () => close(true) }, '重新载入'))];
      }, { forced: true }).then((reload) => { closeStuck = null; if (reload) location.reload(); });
    }, 8000);
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    console.warn(`webgl: context restored after ${Math.round(performance.now() - lostAt)} ms`);
    lostAt = 0; clearTimeout(wait); closeStuck?.(false);
    toast('<strong>画面已恢复</strong>', 2000);
  });
}
const labels = new CSS2DRenderer(); labels.domElement.className = 'labels'; $('#stage').appendChild(labels.domElement);
const post = createPost(renderer, new THREE.Scene(), new THREE.PerspectiveCamera());
const preference = (key, value) => { try { if (value === undefined) return localStorage.getItem(key); localStorage.setItem(key, value ? '1' : '0'); } catch {} return null; };
if (preference('hd2d-post') === '0') post.setEnabled(false);
const togglePost = () => { post.setEnabled(!post.enabled); preference('hd2d-post', post.enabled); syncHd2dRow(); };
let mode = null, g = null, sel = null, war = null;
let warNav = null; // the 3D war map's minimap, edge markers and edge scrolling (src/warnav.js); none on the flat map
// The 战略地图's UI colours turn with the map's month (ui.css body[data-season]): a new season eases in with it, unless the
// map jumps to it. Other screens keep their own colours, whatever is set here.
let seasonTurn = 0;
function seasonUi(month, instant) {
  const s = `s${Math.floor(month / 3)}`, b = document.body;
  if (b.dataset.season === s) return;
  clearTimeout(seasonTurn); b.classList.toggle('season-turning', !instant && !!b.dataset.season);
  seasonTurn = setTimeout(() => b.classList.remove('season-turning'), 2600);
  b.dataset.season = s;
}
// ?flat pins both flat maps, whatever the 画质 (the tests and tools open them so).
const PIN_FLAT = new URLSearchParams(location.search).has('flat');
const strategy = await createStrategyShell({
  // A city picked on the map with the mouse (its model or its tag) comes out from under the HUD (D53).
  ctx: { data: D, renderer, onCity: (cid) => { onCity(cid); if (cid != null && sel === cid) keepClear(cid); }, onSeason: seasonUi },
  start: PIN_FLAT || savedQuality() === 'low' ? 'flat' : '3d', fallback3d: !PIN_FLAT,
  flat: createStrategyFlat,
  // At boot, no sand table means the procedural board as ever; a map already up stays rather than give way to that.
  // Mid-game the download may come in at any time, but the build is one long task: it waits for a map with nothing running on it, or it would freeze a war or a 白兵.
  load3d: async (c) => {
    const sand = await loadSandtable();
    if (c.month != null) {
      if (!sand) throw new Error('no sand table');
      while (!mapCalm()) await sleep(120);
    }
    return createStrategy({ ...c, T, sand });
  },
  stage: stageMap,
  home: () => (g ? sel ?? g.factions[g.player]?.city ?? null : null),
  onFail: (kind) => toast(kind === 'flat' ? `<em>平面地图加载失败</em>${PIN_FLAT ? '' : '，改用3D地图'}` : '<em>3D地图加载失败</em>，继续使用平面地图', 4000),
});
strategy.roads(preference('hd2d-roads') === '1');
strategy.territory(preference('hd2d-territory') === '1');
const tview = createTacticalView(T, sprites);
const dview = createDuelView(T, sprites, audio);

// The flat war map's layer and HUD (body.flat2d) show only while it is the mode on screen, not under a 白兵 cut-in; the same for the flat 战略地图's layer (body.flatmap), which keeps the map's usual HUD.
function setMode(m) {
  // The map coming back (under the fade that brought it) takes up the 画质 chosen while it was away; a 退却 pick is still the war.
  if (m === strategy && document.body.dataset.screen !== 'war') strategy.use(mapKind(), { cut: true });
  mode = m; document.body.classList.toggle('flat2d', !!m.flatHud); document.body.classList.toggle('flatmap', !!m.flat && !m.flatHud); $('#tip').hidden = true; post.setView(m.scene, m.camera); setProfile(); labels.domElement.replaceChildren(); resize(); syncHd2dRow();
}
// Post profile per scene (post.js PROFILES); the title shares the strategy scene, so the screen decides.
let profileKey = '';
function setProfile() {
  const k = mode === dview ? 'duel' : mode === tview ? 'skirmish' : mode === strategy ? (document.body.dataset.screen === 'title' ? 'title' : 'strategy') : 'war';
  if (k !== profileKey) { profileKey = k; post.setProfile(k); }
}
let fitPixels = () => {}; // quality.fit, once the presets are up: the 3D canvas's pixel ratio for this window size
function resize() {
  interfaceScale.refresh();
  const sizeRow = $('[data-interface-size]'); if (sizeRow) sizeRow.textContent = interfaceScale.title;
  const w = innerWidth, hh = innerHeight;
  fitPixels();
  renderer.setSize(w, hh); labels.setSize(w, hh);
  // 平面地图用独立 Canvas，释放上一个 3D 场景的全尺寸后处理缓冲。
  const ratio = renderer.getPixelRatio();
  if (mode?.flat) post.setSize(1, 1);
  else post.setSize(w * ratio, hh * ratio);
  for (const m of [strategy, tview, dview, war]) if (m) { m.camera.aspect = w / hh; m.camera.updateProjectionMatrix(); }
}
addEventListener('resize', resize);
const quality = createQuality({ renderer, post, resize, onChange: settleMap });
fitPixels = quality.fit;
const fade = (on) => new Promise((r) => { $('#fade').classList.toggle('on', on); setTimeout(r, 450); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Which 战略地图 ----------
const mapKind = () => (PIN_FLAT || quality.level === 'low' ? 'flat' : '3d');
function settleMap() { strategy.retry(); if (mode === strategy && document.body.dataset.screen !== 'war') strategy.use(mapKind()); }
// A switch waits for the map to be on screen with nothing running on it: no command, dialog or map pick is broken off, an AI turn's war
// plays out on the map it began on, and the start of the player's turn (its month's events, on <body> and not blocking(), then the banner)
// and 欣赏模式 are left alone. Then a fade over it, the player's input held; on the title its art covers the map, so no fade.
const mapCalm = () => mode === strategy && !commandOpen() && !$('#fade.on') && (document.body.dataset.screen === 'title' || (document.body.dataset.screen === 'strategy' && !!g && g.current === g.player && !!endPlayer && !scenic && !$('.banner')));
async function stageMap(swap, still) {
  while (still() && !mapCalm()) await sleep(120);
  if (!still()) return;
  if (document.body.dataset.screen === 'title') { swap(); setMode(strategy); return; }
  busy = true;
  try { await fade(true); swap(); setMode(strategy); } finally { await fade(false); busy = false; }
}

// ---------- Input ----------
const ndc = (e) => new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
let drag = null;
const canvas = renderer.domElement;
// 画布也需要参与浏览器的触控命中，避免贴近工具栏的地格被当成按钮。地格操作仍在 pointerup 处理。
if (PHONE) canvas.addEventListener('click', (e) => { if (e.pointerType === 'touch') e.preventDefault(); });
// Any click starts the sound, including on the title screen's overlay above the canvas.
addEventListener('pointerdown', () => audio.unlock(), { capture: true });
// A touch only counts as the gesture that may start sound when the finger lifts (pointerup, touchend, click), so those unlock it too.
for (const t of ['pointerup', 'touchend', 'click']) addEventListener(t, () => audio.unlock(), { capture: true });
// A phone's browser keeps a hidden page's sound playing (another app in front, the screen locked): the sound stops with the page and comes back with it.
if (PHONE) document.addEventListener('visibilitychange', () => { const c = audio.ctx; if (!c) return; if (document.hidden) c.suspend?.().catch(() => {}); else c.resume?.().catch(() => {}); });
// 自动续玩 (phone): a phone's browser may throw a hidden page away (another app in front for a while) and the campaign with it.
// As the page goes out of sight the game is put down where 中断战斗 or a record would put it: the war in progress as a suspended
// battle, the 战略地图 on the player's turn as the auto record (src/core/game.js). Both are dropped when the page comes back,
// so they are there only for a page that never did; nothing is spent and nothing can be loaded twice.
let autoHeld = null, autoRecord = null;
function autoPut() {
  try {
    if (!g) return;
    if (inWar()) {
      if (!suspendBlocked()) suspend(g, warCtx.w, warCtx.field, { ...warCtx, yaw: war.yaw, expected: null, onSaved: (token) => { autoHeld = token; } });
      return;
    }
    if (document.body.dataset.screen === 'strategy' && g.current === g.player && !busy && !blocking()) G.saveAuto(g, (token) => { autoRecord = token; });
  } catch { /* storage full or closed: the page may still come back */ }
}
function autoTake() {
  G.dropAuto(autoRecord); autoRecord = null;
  if (autoHeld) { dropSuspend(autoHeld); autoHeld = null; }
}
if (PHONE) { document.addEventListener('visibilitychange', () => (document.hidden ? autoPut() : autoTake())); addEventListener('pagehide', autoPut); addEventListener('pageshow', (e) => { if (e.persisted) autoTake(); }); }
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// A drag lives from pointerdown to its own pointerup. The canvas captures the pointer so a release outside
// the window or over a dialog still ends it, and a cancel, a lost capture, a blur or a move that no longer
// holds the drag's button drops it, so the camera never keeps turning with a released mouse.
const DRAG_BIT = { 0: 1, 1: 4, 2: 2 };
// How far a press may wander and still be a click: a mouse 6 px of path; a finger, which rolls as it lands and lifts, 10 px
// from where it came down (its path alone would turn most taps into drags).
const SLOP = (d) => (d.touch ? 10 : 6);
const endDrag = () => { if (drag && canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id); if (drag) mode?.turnEnd?.(); drag = null; };
// tag: the 战略地图 city tag the press began on (D52): a drag from it moves the map as from the ground beside it, and a press
// that stays put is a click on the tag, given on release; the browser's own click that follows is swallowed, wherever it lands.
let swallowClick = false;
// 城签抬手可打开弹窗，浏览器有时不再派发该次原生点击。下一次真实按下应独立处理。
addEventListener('pointerdown', () => { swallowClick = false; }, { capture: true });
function startDrag(e, tag = null) {
  audio.unlock(); $('#tip').hidden = true; hoverAt = null; swallowClick = false;
  if (drag) endDrag(); // a second button mid-drag starts over with the new one
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, b: e.button, moved: 0, tag, x0: e.clientX, y0: e.clientY, touch: e.pointerType === 'touch' };
  try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
}
// Phone: two fingers on the map zoom it about the point between them. The drag under way ends with no click, and the
// finger left on the glass afterwards neither drags nor clicks.
const fingers = new Map(); let pinch = null, pinchFrame = 0;
const onBoard = (e) => e.target === canvas || !!e.target.closest?.('.ctag')
  || (document.body.dataset.screen === 'war' && !!e.target.closest?.('.tag, .vtag'));
const span = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(b.x - a.x, b.y - a.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || !onBoard(e)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 2) { endDrag(); pinch = span(); pinch.zoomBase = pinch.d; $('#tip').hidden = true; }
}, { capture: true });
function applyPinch() {
  cancelAnimationFrame(pinchFrame); pinchFrame = 0;
  if (!pinch || fingers.size !== 2 || dialogOpen()) return;
  const n = span();
  if (n.d !== pinch.d) {
    const at = new THREE.Vector2((n.x / innerWidth) * 2 - 1, -(n.y / innerHeight) * 2 + 1);
    if (ANDROID_TABLET && mode === war && !war.flat) {
      const steps = Math.trunc(Math.log(n.d / pinch.zoomBase) / Math.log(1.5));
      if (steps) {
        for (let i = 0; i < Math.abs(steps); i++) war.zoom(-Math.sign(steps) * 120, at);
        pinch.zoomBase *= 1.5 ** steps;
      }
    } else mode?.zoom?.(-Math.log(n.d / pinch.d) * 1000, at);
  }
  if (n.x !== pinch.x || n.y !== pinch.y) mode?.slide?.(n.x - pinch.x, n.y - pinch.y);
  n.zoomBase = pinch.zoomBase;
  pinch = n;
}
addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  // 同一帧中两根手指会分别上报位置，合在一起再计算距离与中心点。
  if (pinch && fingers.size === 2 && !pinchFrame) pinchFrame = requestAnimationFrame(applyPinch);
}, { capture: true });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => {
  if (!fingers.has(e.pointerId)) return;
  if (pinchFrame) applyPinch();
  fingers.delete(e.pointerId);
  if (fingers.size === 2) { pinch = span(); pinch.zoomBase = pinch.d; }
  else if (fingers.size < 2 && pinch) { pinch = null; if (drag) endDrag(); }
}, { capture: true });
addEventListener('blur', () => { fingers.clear(); pinch = null; });
canvas.addEventListener('pointerdown', (e) => { if (!pinch) startDrag(e); });
document.addEventListener('pointerdown', (e) => {
  const tag = mode === strategy && (e.button === 0 || e.button === 2) && e.target.closest?.('.ctag');
  if (tag && !pinch) startDrag(e, tag);
});
document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('.ctag')) e.preventDefault(); });
addEventListener('click', (e) => { if (swallowClick && e.isTrusted && e.detail > 0) { swallowClick = false; e.preventDefault(); e.stopPropagation(); } }, { capture: true });
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', (e) => { if (drag?.id === e.pointerId) { mode?.turnEnd?.(); drag = null; } });
addEventListener('blur', endDrag);
canvas.addEventListener('pointermove', (e) => {
  if (drag && (e.pointerId !== drag.id || !(e.buttons & (DRAG_BIT[drag.b] ?? 1)))) endDrag();
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = drag.touch ? Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0)) : drag.moved + Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
    // The left button slides the map (the war map's orbit is its slide), the right one turns it: the 3D war map about its
    // quarter turns, the 3D 战略地图 round and up and down (D52); a flat picture never turns. Elsewhere either drag orbits.
    // The first 6 px of a left press only tell a drag from a click.
    if (drag.b === 2) { if (mode?.turn) mode.turn(dx); else if (!mode?.flat) mode?.orbit?.(dx, dy); }
    else if (drag.b === 0 && drag.moved > SLOP(drag)) { if (mode?.slide) mode.slide(dx, dy); else mode?.orbit?.(dx, dy); }
  } else {
    if (!hoverAt) requestAnimationFrame(hoverNow);
    hoverAt = e;
  }
});
// The pointer leaving the map (onto the HUD or out of the window) takes the war map's hovered cell with it, so
// a general thinned out over that cell (src/warview.js, src/warmap2d.js, F04) comes back and no route preview is left behind.
canvas.addEventListener('pointerleave', (e) => { if (mode === war && !drag && e.pointerType !== 'touch') { hoverAt = null; war.hoverCell(null); $('#tip').hidden = true; } });
// Hover picks once a frame with the latest position: a mouse reports moves faster than the display refreshes,
// and each pick casts a ray and may rebuild a route preview. A press in between drops the pending hover.
let hoverAt = null;
// A dialog over the map (人物志, a city's officers, a confirm…). A map pick's own panel sits on the dialog layer
// too, but it asks the player to point at cities, so it alone does not count.
const dialogOpen = () => layer().childElementCount > (mapPick ? 1 : 0);
// A dialog that opens takes the hover tip with it, however it was opened (key, button, a city's talent note):
// the tip sits above the dialog layer and would cover the dialog.
new MutationObserver(() => { if (dialogOpen()) { $('#tip').hidden = true; hoverAt = null; setScenic(false); } }).observe(layer(), { childList: true });
function hoverNow() {
  const e = hoverAt; hoverAt = null;
  if (!e || drag || scenic) return;
  showTip(mode?.hover?.(ndc(e)), e);
}
// The hover tip for what the pointer, or the gamepad's cursor (at: its spot on screen), is on.
function showTip(hit, e) {
  const tip = $('#tip');
  if (mode === strategy && g && hit && document.body.dataset.screen === 'strategy' && !dialogOpen()) {
    if (mapPick && document.body.dataset.input === 'mouse') mapPick.preview(mapPick.cids.has(hit.id) ? hit.id : null);
    const c = g.cities[hit.id];
    tip.hidden = false;
    const info = !compactMap(g) || cityIntel(g, c, NONE) ? `${c.officers.length}将　兵${G.troopsOf(g, c)}` : '未侦察';
    tip.replaceChildren(h('b', {}, cityName(c.id)), ' ', h('span', { style: { color: colorOf(c.faction) } }, factionName(c.faction)), h('br'), info,
      ...(c.faction === g.player ? [h('br'), `金${c.gold} 米${c.rice}`] : []));
    placeTip(tip, e);
  } else if (mode === war && hit?.tip && !blocking()) {
    tip.hidden = false; tip.innerHTML = hit.tip; placeTip(tip, e);
  } else {
    if (!hit && mapPick && document.body.dataset.input === 'mouse') mapPick.preview(null);
    tip.hidden = true;
  }
}
// Below right of the pointer, else the first other corner that stays on screen and clear of the unit's action
// menu and the unit cards (near the right edge the tip used to squeeze into a column over the 计略 buttons).
function placeTip(tip, e) {
  const w = tip.offsetWidth, ht = tip.offsetHeight, vw = innerWidth, vh = innerHeight;
  const keep = [...document.querySelectorAll('.unitacts, .unitpanel, .warzoom')].map((el) => el.getBoundingClientRect());
  const spots = [[e.clientX + 16, e.clientY + 12], [e.clientX - 16 - w, e.clientY + 12], [e.clientX + 16, e.clientY - 12 - ht], [e.clientX - 16 - w, e.clientY - 12 - ht]];
  const fits = ([x, y]) => x >= 4 && y >= 4 && x + w <= vw - 4 && y + ht <= vh - 4;
  const clear = ([x, y]) => keep.every((r) => x + w <= r.left || x >= r.right || y + ht <= r.top || y >= r.bottom);
  const [x, y] = spots.find((p) => fits(p) && clear(p)) ?? spots.find(fits) ?? spots[0];
  const left = Math.max(4, Math.min(x, vw - w - 4)), top = Math.max(4, Math.min(y, vh - ht - 4));
  const zoom = $('.warzoom')?.getBoundingClientRect();
  if (zoom && left + w > zoom.left && left < zoom.right && top + ht > zoom.top && top < zoom.bottom) { tip.hidden = true; return; }
  tip.style.left = `${left}px`; tip.style.top = `${top}px`;
}
canvas.addEventListener('pointerup', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.tag) { swallowClick = true; if (drag.b === 0 && drag.moved <= SLOP(drag) && drag.tag.isConnected) drag.tag.click(); endDrag(); return; }
  // A release over a dialog that opened mid-press is not a click on the field beneath it.
  if (drag.b === 0 && drag.moved <= SLOP(drag) && !dialogOpen() && document.elementFromPoint(e.clientX, e.clientY) === canvas) mode?.click?.(ndc(e), e);
  // A right click on the war map backs out (the 攻击 prompt, a 计略 target choice), as Esc does.
  if (drag.b === 2 && drag.moved <= SLOP(drag) && mode === war && !dialogOpen() && !war.dismissOverview()) war.cancel?.();
  endDrag();
});
// A double click on a general's card brings him to the middle of the picture, at the step it has (第 2 期): the camera only. Not a
// double click on the map: the board sliding under the pointer would put a third click on another cell (S10).
document.addEventListener('dblclick', (e) => {
  if (mode !== war || war.flat || e.target.closest?.('button, .acts')) return;
  const card = e.target.closest?.('.unitpanel'); if (!card) return;
  const u = card.classList.contains('compare') ? war.st.peek : war.st.sel;
  if (u && !u.gone) war.centreOn?.(u.x, u.y);
});
const preciseWheelAt = new WeakMap();
addEventListener('wheel', (e) => {
  if (!onBoard(e) || dialogOpen()) return;
  e.preventDefault();
  const scale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1;
  const at = performance.now();
  if (war && mode === war && e.deltaY && (e.ctrlKey || (e.deltaMode === 0
    && (Math.abs(e.deltaY) < 50 || at - (preciseWheelAt.get(war) ?? -Infinity) < 140)))) {
    if (!e.ctrlKey) preciseWheelAt.set(war, at);
    war.zoomGesture(e.deltaY * scale * (e.ctrlKey ? 2 : 1), ndc(e));
    return;
  }
  mode?.zoom?.(e.deltaY * scale, ndc(e));
}, { passive: false });
// Safari 桌面用 GestureEvent 上报触控板捏合。iOS 仍走现有的双指 PointerEvent。
let trackpadPinch = null;
addEventListener('gesturestart', (e) => {
  if (TOUCH_BATTLE || !war || mode !== war || !onBoard(e) || dialogOpen()) return;
  e.preventDefault(); trackpadPinch = { war, scale: 1 };
}, { passive: false });
addEventListener('gesturechange', (e) => {
  if (!trackpadPinch || trackpadPinch.war !== mode || dialogOpen() || !Number.isFinite(e.scale) || e.scale <= 0) return;
  e.preventDefault();
  const at = Number.isFinite(e.clientX) ? ndc(e) : new THREE.Vector2();
  war.zoomGesture(-Math.log(e.scale / trackpadPinch.scale) / 0.003, at);
  trackpadPinch.scale = e.scale;
}, { passive: false });
for (const event of ['gestureend', 'blur']) addEventListener(event, () => { trackpadPinch = null; });
// WASD pans while held, scaled by frame time in the loop (key repeat stepped the view in jerks).
const held = new Set();
addEventListener('keyup', (e) => held.delete(keyName(e)));
addEventListener('blur', () => { held.clear(); document.body.classList.remove('alt-held'); });
// Holding Alt shows the exact numbers on every unit tag (war map and 白兵; N09).
for (const t of ['keydown', 'keyup']) addEventListener(t, (e) => { if (e.key === 'Alt') { e.preventDefault(); document.body.classList.toggle('alt-held', t === 'keydown'); } });
// Holding T, or the 地形 button on the war dock (pinned until pressed again), shows the ground under the generals
// on the war map, flat or 3D (playtest of 2026-10-31, F04): they fade to ghosts and the cells they cover name their terrain.
// (The flat map reads the body class; the 3D view is told, war.setTerrainView.) Not under the straight-down overview, which has roundels.
let terrainHeld = false, terrainPinned = false;
const terrainView = () => { const on = terrainHeld || terrainPinned; document.body.classList.toggle('terrain-view', on); $('.wardock .terrainbtn')?.setAttribute('aria-pressed', String(terrainPinned)); war?.setTerrainView?.(on); };
addEventListener('keydown', (e) => { if (keyName(e) === 't' && !e.repeat && mode === war && war && !war.viewState?.()?.tactical && !e.target.closest?.('input, .shade')) { terrainHeld = true; terrainView(); } });
addEventListener('keyup', (e) => { if (keyName(e) === 't' && terrainHeld) { terrainHeld = false; terrainView(); } });
addEventListener('blur', () => { terrainHeld = false; terrainView(); });
// The enemy's threat range (第 3 期): R held, or the 威胁 button pinned, shows the cells any one enemy general could strike when his
// side next acts (core/field.js threat); with the pointer on an enemy, his alone. A view only: nothing is rolled or changed.
let threatHeld = false, threatPinned = preference('hd2d-threat') === '1';
const threatView = () => { const on = threatHeld || threatPinned; document.body.classList.toggle('threat-view', on); $('.wardock .threatbtn')?.setAttribute('aria-pressed', String(threatPinned)); war?.setThreatView?.(on); };
const toggleThreat = () => { threatPinned = !threatPinned; preference('hd2d-threat', threatPinned); threatView(); };
addEventListener('keydown', (e) => { if (keyName(e) === 'r' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && mode === war && war && !e.target.closest?.('input, .shade')) { threatHeld = true; threatView(); } });
addEventListener('keyup', (e) => { if (keyName(e) === 'r' && threatHeld) { threatHeld = false; threatView(); } });
addEventListener('blur', () => { threatHeld = false; threatView(); });
// [ and ]: the previous and the next of our generals, as LB / RB on a pad (padCycle), on the commands step only: while a target is
// being chosen or an attack or 计略 is asked about, the keys do nothing (D32 §5).
function nextWarOfficer(mine, selected, d) {
  const i = mine.indexOf(selected);
  return mine[i < 0 ? (d > 0 ? 0 : mine.length - 1) : (i + d + mine.length) % mine.length];
}
function keyCycle(d) {
  if (mode !== war || blocking()) return;
  const f = war.field, st = war.st, mine = f.alive.filter(u => f.controls(u)); if (!mine.length || st.busy) return;
  if (st.cast != null || st.confirm || st.strike || st.atkList || st.menu) return;
  if (!(f.turn === f.human || st.deploying)) return;
  const u = nextWarOfficer(mine, st.sel, d);
  if (st.sel && st.sel !== u && !st.deploying) war.cancel?.();
  Promise.resolve(war.clickCell(u.x, u.y)).finally(() => war.keepInView?.(u));
}
async function chooseWarOfficer() {
  const current = war;
  const available = () => mode === current && !blocking() && !current.st.busy && !current.field.over
    && (current.st.deploying || current.field.turn === current.field.human);
  const choosing = () => current.st.cast != null || current.st.confirm || current.st.strike || current.st.atkList || current.st.menu;
  if (!current || !available()) return;
  if (choosing()) { toast('请先完成或取消当前指令'); return; }
  const mine = current.field.alive.filter((u) => current.field.controls(u));
  if (!mine.length) return;
  const chosen = await modal('选择我军武将', (close) => [
    h('p', { class: 'hint' }, '选择武将后可在战场上继续行动。'),
    h('div', { class: 'war-roster' }, mine.map((u) => h('button', {
      class: `btn${current.st.sel === u ? ' on' : ''}`, 'aria-pressed': String(current.st.sel === u),
      onclick: () => close(u),
    }, h('b', {}, `${u.commander ? '★' : ''}${name(u.id)}`), h('small', {}, `兵 ${current.field.O(u.id).soldiers}　体 ${current.field.O(u.id).hp}`)))),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消')),
  ]);
  if (!chosen || !available() || choosing()) return;
  await focusWarOfficer(current, chosen);
}
async function focusWarOfficer(current, chosen) {
  if (!current || mode !== current || blocking() || dialogOpen() || current.st.busy || current.field.over
    || (!current.st.deploying && current.field.turn !== current.field.human)
    || current.st.cast != null || current.st.confirm || current.st.strike || current.st.atkList || current.st.menu
    || !current.field.alive.includes(chosen) || !current.field.controls(chosen)) return;
  current.dismissOverview?.();
  if (current.st.sel !== chosen) {
    if (current.st.sel && !current.st.deploying) current.cancel?.();
    await current.clickCell(chosen.x, chosen.y);
  }
  current.keepInView?.(chosen);
}
// Intercept before the ordinary input handler and before a modal can consume the key. In the desktop game
// F5 must not refresh even when saving is blocked; modified browser shortcuts keep their own meaning.
addEventListener('keydown', (e) => {
  if (e.code !== quickSaveKey && e.code !== 'F8') return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  e.preventDefault();
  if (e.repeat || e.isComposing || e.target.closest?.('input, textarea, select, [contenteditable="true"]') || blocking()) return;
  if (e.code === quickSaveKey) quickRecord(); else quickLoad();
}, true);
addEventListener('keydown', (e) => {
  audio.unlock();
  if (e.target.tagName === 'INPUT' || $('.shade')) return;
  const k = keyName(e);
  // 欣赏模式: V or Esc leaves it; only the view's own keys (pan, turn, reset, HD-2D, roads) work while the HUD is away.
  if (scenic) { if (k === 'v' || k === 'escape') { e.preventDefault(); setScenic(false); return; } if (!/^[wasdqehgc]$/.test(k)) return; }
  else if (k === 'v' && !e.repeat) setScenic(true);
  if (k === 'q') mode?.rotate?.(-1); if (k === 'e') mode?.rotate?.(1);
  if (k === 'c' && !e.repeat) resetCamera();
  // Tab: the war map's straight-down overview (the 3D map only); with a dialog or the 计略 menu up it keeps its focus job.
  // (the 系统 menu keeps Tab for its buttons)
  if (e.key === 'Tab' && mode === war && war.tactical && !dialogOpen() && !e.target.closest?.('.actpanel') && !$('.sysmenu-list:not([hidden])') && !e.target.closest?.('.sysmenu-list, .sysmenu-btn')) { e.preventDefault(); if (!e.repeat) war.tactical(); }
  if (/^[wasd]$/.test(k)) held.add(k);
  if (k === 'h' && !hd2dMoot()) togglePost();
  if (k === 'r' && g && document.body.dataset.screen === 'strategy' && !blocking()) roster();
  if (k === 'g' && mode === strategy && document.body.dataset.screen === 'strategy') toggleRoads();
  if (mode === war && k === 'z') war.undo();
  if (mode === war && ['+', '=', '-'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !blocking()) {
    e.preventDefault(); war.zoom(e.key === '-' ? 240 : -240);
  }
  if (mode === war && (e.key === '[' || e.key === ']') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) keyCycle(e.key === ']' ? 1 : -1);
  if (mode === war && k === 'm' && !e.repeat && !blocking()) warNav?.toggleMini();
  // F: the selected general's 计略 list; X: 再施, the 计略 he cast last; L: 定位目标 while a 计略's target is chosen. They press the
  // buttons, so they do what the buttons do, when they do.
  if (mode === war && (k === 'f' || k === 'x' || k === 'l') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !blocking()) $(`:is(.unitpanel .acts, .actpanel) [data-key="${k}"]:not(:disabled)`)?.click();
  // With a 攻击 or a 计略 asked about, Enter answers it (its button shows ⏎) and Esc steps back; otherwise Enter ends the day.
  // A focused button of the panel keeps its own Enter, so 返回 never strikes.
  // (The gamepad's A is not an Enter here: it acts on the cell under its cursor, src/pad.js.)
  if (mode === war && k === 'enter' && !e.fromPad) {
    if (e.target.closest?.('.actpanel, .unitpanel .acts')) { /* the button's own */ }
    // The cast waits for its confirmation: Enter gives it, if it is a new press (src/commitguard.js), never a held one.
    else if (war.st?.confirm) { e.preventDefault(); war.commitCast(e); }
    // The same for the 攻击 asked about: Enter enters the 白兵, a new press only.
    else if (war.st?.strike) { e.preventDefault(); war.commitAttack(e); }
    else if (war.st?.cast != null || war.st?.menu || war.st?.atkList) { /* a 计略, its target or the one to strike is being chosen: Enter belongs to the panel's rows, never to the day */ }
    // Enter ends the day on a new press only: not one held through the 白兵's report or the enemy's turn (D32 §9.3, S09).
    else if (freshInput(e) && !e.target.closest?.('.warzoom')) war.endTurn();
  }
  if (mode === war && k === 'escape') {
    if (war.overviewActive()) { if (!e.repeat) war.dismissOverview(); e.preventDefault(); return; }
    if (!e.repeat) war.cancel?.();
  }
  // 1–5: a group of the city's commands. Not while a command is being carried out (its map pick and windows have no
  // shade), under any window or the 系统 menu, nor again and again from a held key.
  if (mode === strategy && document.body.dataset.screen === 'strategy' && /^[1-5]$/.test(k) && $('.dock') && !e.repeat && !busy && !layer().lastElementChild && !$('.sysmenu-list:not([hidden])')) commandDock.toggle?.(Object.keys(TABS)[Number(k) - 1], { focus: true });
  // Esc puts the command list away, the keys back on its group: not a dialog's Esc (a command's own, or any other on top).
  if (mode === strategy && k === 'escape' && tabOpen && !busy && !layer().lastElementChild && $('.dock')) commandDock.close?.({ focus: true });
});

// ---------- Gamepad (src/pad.js; docs/手柄操作可行性方案_2026-11-08.md) ----------
// What each button does where. The input goes to one of three places (padZone):
//   'map'  — the cursor on the 战略地图 (it snaps from city to city) or on the war map (cell by cell, "up" always up the screen
//            whichever way the board is turned); A acts on what it is on, as a click there would.
//   a menu — a dialog, the 系统 menu, the 计略 list, the 白兵 console, the title, or the map's HUD once the focus is in it:
//            the directions walk the focus, A presses, B backs out.
//   'keys' — a presentation that answers keys only (an ending, a 命令演出): A is Enter, B is Esc.
// Controls name their button with data-pad (data-pad="x": X presses it; "y-hold": a long Y, its glyph filling up meanwhile),
// so the bindings sit beside the buttons they press and the glyphs follow them (ui.css body[data-input=pad]).
const cur = { cid: null, cell: null, hit: null }; // the map cursor: a city, or a war-map cell and what its tip says
let padZoneWas = null, padZoneAt = 0, padFocus = null, lookLatch = 0, padAlt = false, padTerrain = false;
const padRing = h('div', { class: 'padcursor', 'aria-hidden': 'true' }); document.body.append(padRing);
const onMap = () => !scenic && ((mode === strategy && document.body.dataset.screen === 'strategy' && !!g) || (!!war && mode === war && document.body.dataset.screen === 'war'));
const inBattle = () => mode === tview || mode === dview;
function padZone() {
  if ($('.ending') || $('.vig.floating')) return 'keys';
  const top = layer().lastElementChild;
  if (top) return top;
  const sys = $('.sysmenu-list:not([hidden])'); if (sys) return sys;
  if (inBattle()) return $('.tq') ?? document.body;
  if (scenic) return 'scenic';
  if (onMap()) { const a = document.activeElement; return isControl(a) && root().contains(a) ? root() : 'map'; }
  return document.body;
}
// The control bound to button k in this zone (the HUD's for the map), if one is showing and enabled.
function padBound(zone, k) {
  const scope = zone instanceof Element ? zone : zone === 'map' ? root() : zone === 'scenic' ? document.body : null;
  return scope && [...scope.querySelectorAll(`[data-pad~="${k}"]`)].find((el) => !el.disabled && shown(el)) || null;
}
const confirmText = () => `手柄确定键 ${pad.confirm === 'east' ? '右' : '下'}（${padKey('a')}）`;
// A button's label on the pad in hand (Xbox A, PlayStation ✕, Nintendo B…), for text that names it.
const padKey = (k) => glyphOf(pad.family, pad.confirm === 'east', k);
// Text naming buttons, as nodes: each button a <kbd data-glyph> showing its painted glyph (its label until they load).
const padText = (f) => f((k) => `\u0000${k}\u0000`).split('\u0000').map((t, i) => (i % 2 ? h('kbd', { class: 'pg', 'data-glyph': t, 'data-label': padKey(t) ?? '' }) : t));
const padKbd = (k) => `<kbd class="pg" data-glyph="${k}" data-label="${padKey(k) ?? ''}"></kbd>`; // the same, as HTML (a toast)
const padPress = (b) => { b.click(); b.classList.add('padhit'); setTimeout(() => b.classList.remove('padhit'), 160); };
const PAD_RECORD_KEY = 'hd2d-pad-records';
const recordButtons = ['lt', 'rt', 'x', 'view', 'l3', 'r3', 'lb', 'rb'];
const recordActions = { save: '记录进度', load: '读取记录', quickSave: '快捷存档', quickLoad: '快捷读档' };
const recordHints = { save: '记录', load: '读档', quickSave: '快存', quickLoad: '快读' };
let recordBindings = {};
try {
  const saved = JSON.parse(localStorage.getItem(PAD_RECORD_KEY));
  for (const key of Object.keys(recordActions)) {
    if (recordButtons.includes(saved?.[key]) && !Object.values(recordBindings).includes(saved[key])) recordBindings[key] = saved[key];
  }
} catch {}
function padRecordHints() {
  return Object.entries(recordHints).flatMap(([action, label]) => {
    const key = recordBindings[action];
    return key ? [h('span', {}, ...padText((glyph) => `${glyph(key)}${label}`))] : [];
  });
}
function padRecordSetup() {
  return modal('手柄记录快捷键', (close) => {
    const draft = { ...recordBindings };
    const selects = new Map();
    const rows = Object.entries(recordActions).map(([action, name]) => {
      const input = h('select', { 'aria-label': name, onchange: () => {
        const key = input.value;
        for (const [other, control] of selects) if (other !== action && key && draft[other] === key) {
          delete draft[other]; control.value = '';
        }
        if (key) draft[action] = key; else delete draft[action];
      } }, h('option', { value: '' }, '未设置'), ...recordButtons.map((key) => h('option', { value: key }, padKey(key))));
      input.value = draft[action] ?? '';
      selects.set(action, input);
      return h('label', { class: 'pad-record-row' }, name, input);
    });
    return [h('p', { class: 'hint' }, '仅在己方战略回合生效。若同一个键已有记录用途，将转给本次选择的操作。'),
      ...rows, h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消'),
        h('button', { class: 'btn primary', onclick: () => {
          try { localStorage.setItem(PAD_RECORD_KEY, JSON.stringify(draft)); }
          catch { toast('无法保存手柄快捷键，请检查浏览器存储', 3000); return; }
          recordBindings = draft; $('.pad-record-hints')?.replaceChildren(...padRecordHints()); close(true);
        } }, '保存'))];
  });
}
function padRecordAction(key, zone) {
  if (mode !== strategy || document.body.dataset.screen !== 'strategy' || g?.current !== g?.player || !endPlayer) return false;
  const action = Object.keys(recordBindings).find((name) => recordBindings[name] === key);
  if (!action || (zone !== 'map' && zone !== root() && !(zone instanceof Element && zone.matches('.mappick')))) return false;
  if (!mapCalm()) toast('请先完成或取消当前命令', 3000);
  else if (action === 'save') recordProgress();
  else if (action === 'load') loadRecord();
  else if (action === 'quickSave') quickRecord();
  else quickLoad();
  return true;
}
function closePadTree(el) {
  const detail = el?.closest?.('.otree details[open]');
  const summary = detail?.querySelector(':scope > summary');
  if (!summary) return false;
  detail.open = false; summary.focus(); return true;
}
const pad = createPad({
  onActivate() {
    // Picked up after the mouse: a button the mouse left focused on the HUD would take the directions from the map.
    const a = document.activeElement;
    if (onMap() && isControl(a) && root().contains(a)) a.blur();
    $('#tip').hidden = true; hoverAt = null;
    cursorShow();
  },
  // Unplugged or out of battery while in use: a 白兵 under way stops for it, as it would on a console.
  onLost() {
    toast('手柄已断开', 3000);
    const b = mode === tview && !$('.tq-start') && $('.tq [data-pad~="start"]:not(.on)');
    if (b && shown(b) && !b.disabled) b.click();
  },
  onButton(k, phase) {
    audio.unlock();
    const zone = padZone();
    if (phase === 'hold') {
      const b = padBound(zone, `${k}-hold`); if (b) return padPress(b);
      if (k === 'view' && ((mode === war && zone === 'map') || inBattle())) { padAlt = true; document.body.classList.add('alt-held'); } // the exact numbers, as Alt held
      return;
    }
    if (phase === 'release') {
      if (k === 'view' && padAlt) { padAlt = false; document.body.classList.remove('alt-held'); }
      if (k === 'l3' && padTerrain) { padTerrain = false; terrainHeld = false; terrainView(); }
      return;
    }
    if (phase === 'tap') {
      if (k === 'view' && mode === war && zone === 'map' && war.tactical && !padBound(zone, 'view')) war.tactical();
      // A short Y on the war map: the enemy's threat range, pinned and unpinned (the 威 button, R held on the keys). The long Y ends the day.
      if (k === 'y' && mode === war && zone === 'map' && !blocking() && !war.st.deploying) toggleThreat(); // (not while deploying: Y there is 布阵完成 alone)
      return;
    }
    // A press.
    padPressed(); // src/commitguard.js: this press began now, after whatever step is on screen
    // 「按任意键」(the opening held for a first input) takes any button; Start skips a presentation as A does.
    if ($('.boot-press.on, .tt-press.on') || (k === 'start' && (zone === 'keys' || $('.boot')))) { sendKey('Enter'); return; }
    if (k === 'a') return padConfirm(zone);
    if (k === 'b') return padCancel(zone);
    if (padRecordAction(k, zone)) return;
    const b = padBound(zone, k);
    if (b) {
      padPress(b);
      // On the war map the cursor follows: 撤销 takes the general back, and the cell's preview is the new day's.
      if (zone === 'map' && mode === war) requestAnimationFrame(() => { const s = war?.st.sel; if (k === 'x' && s && !s.gone) setCell(s); else if (cur.cell && padZone() === 'map') setCell(cur.cell); });
      return;
    }
    if (k === 'start') { if (zone instanceof Element && zone.matches('.sysmenu-list')) return padCancel(zone); const s = !blocking() && $('.sysmenu-btn'); if (s && shown(s)) { s.click(); requestAnimationFrame(() => focusFirst($('.sysmenu-list'))); } return; }
    if (k === 'r3' && (zone === 'map' || zone === 'scenic')) return resetCamera();
    if (k === 'l3') {
      if (zone === 'scenic') return setScenic(false);
      if (zone === 'map' && mode === strategy && !mapPick) return setScenic(true);
      if (zone === 'map' && mode === war && !war.viewState?.()?.tactical) { padTerrain = true; terrainHeld = true; terrainView(); }
      return;
    }
    if ((k === 'lb' || k === 'rb') && zone instanceof Element && zone.querySelector('.ctl-tabs')) { // the help's 操作 page: the scene tabs
      const t = [...zone.querySelectorAll('.ctl-tabs .btn')], i = t.findIndex((b) => b.classList.contains('on')), n = t[(i + (k === 'rb' ? 1 : t.length - 1)) % t.length];
      if (n) padPress(n);
      return;
    }
    if ((k === 'lb' || k === 'rb') && (zone === 'map' || zone === root())) return padCycle(k === 'rb' ? 1 : -1);
    if ((k === 'lt' || k === 'rt') && inBattle()) { // the 白兵 speed, a step slower or faster
      const sp = $$('.tq-speed .tq-btn'), i = sp.findIndex((x) => x.classList.contains('on')), n = sp[i + (k === 'rt' ? 1 : -1)];
      if (n) padPress(n);
      return;
    }
    if ((k === 'lt' || k === 'rt') && zone === 'map' && mode === war) return war.zoom?.(k === 'lt' ? 100 : -100);
  },
  onDir(dx, dy) {
    const zone = padZone();
    if (zone === 'keys') return;
    if (zone === 'map') return cursorStep(dx, dy);
    if (zone === 'scenic') return;
    const el = document.activeElement;
    if (zone.contains(el) && dx && !dy && el?.closest?.('.otree')) {
      if (dx < 0 && closePadTree(el)) return;
      if (dx > 0 && el.matches('details > summary') && !el.parentElement.open) { el.parentElement.open = true; return; }
    }
    // Right out of the action panel's list of targets: to the map, its cursor on the one the list was on, to pick there instead.
    if (zone === root() && mode === war && dx > 0 && !dy && el?.matches?.('.actpanel [data-target]')) {
      const u = war.field.alive.find((x) => x.id === Number(el.dataset.target));
      el.blur(); if (u) setCell(u); else cursorShow();
      return;
    }
    // Up and down in the city's command list go round its ends, as the keys do (the dock's own handler): from the first command ↑ is the
    // last (记录, feedback D61), not the roster that happens to lie above it.
    if (zone.contains(el) && dy && !dx && el?.matches?.('.dock .acts .cmd') && sendKey(dy > 0 ? 'ArrowDown' : 'ArrowUp')) return;
    if (zone.contains(el) && dx && !dy) {
      // Across a range or an amount, left and right set the value (as the arrow keys do); a list steps through its options.
      if (el.matches('input[type=range]')) { if (!sendKey(dx > 0 ? 'ArrowRight' : 'ArrowLeft')) { dx > 0 ? el.stepUp() : el.stepDown(); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } return; }
      if (el.matches('input.amount')) { sendKey(dx > 0 ? 'ArrowUp' : 'ArrowDown'); return; }
      if (el.matches('select')) { const i = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + dx)); if (i !== el.selectedIndex) { el.selectedIndex = i; el.dispatchEvent(new Event('change', { bubbles: true })); } return; }
    }
    walk(zone, dx, dy);
  },
  onLook(rx, ry, dt) {
    const zone = padZone();
    if (zone instanceof Element && zone !== root()) { // a long dialog scrolls under the right stick
      if (!ry) return;
      const box = [zone, ...zone.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY));
      box?.scrollBy(0, ry * dt * 900);
      return;
    }
    if (zone !== 'map' && zone !== 'scenic' && zone !== root()) return;
    if (mode === war) {
      // A flick turns the board a quarter (as Q / E); up and down step the zoom.
      if (!war.rotate) return;
      if (lookLatch && Math.hypot(rx, ry) < 0.3) lookLatch = 0;
      if (!lookLatch && Math.abs(rx) > 0.75) { lookLatch = 1; war.rotate(rx > 0 ? 1 : -1); }
      else if (!lookLatch && Math.abs(ry) > 0.75) { lookLatch = 1; war.zoom?.(ry > 0 ? 100 : -100); }
      return;
    }
    if (mode !== strategy || (!rx && !ry)) return;
    if (strategy.flat) mode.slide?.(-rx * dt * 700, -ry * dt * 700); else mode.orbit?.(rx * dt * 380, ry * dt * 260);
  },
  onFrame(t, dt, holding, move) {
    const zone = padZone();
    if (zone !== padZoneWas) { padZoneWas = zone; padZoneAt = performance.now(); padFocus = null; cursorShow(); }
    if (!pad.active) { padTip.hidden = true; return; }
    // A menu always has the focus on one of its controls while the pad is in use: one that comes up (or fills in after it came,
    // as the 白兵's 阵形 cards) takes it to its default answer, and one drawn again (the 白兵 console, a city's page) to the same
    // button in the new one, else the nearest. A dialog holds the focus on itself, not its 确定, against an Enter held from the
    // message before; a pad press is one edge, and A is not taken for 160 ms after the focus lands.
    const a = document.activeElement;
    if (zone instanceof Element && zone !== root()) {
      if (isControl(a) && zone.contains(a)) padFocus = { el: a, key: `${a.className}|${a.textContent.trim().slice(0, 24)}`, r: a.getBoundingClientRect() };
      else {
        const all = focusables(zone);
        if (all.length) {
          const same = padFocus && all.find((el) => `${el.className}|${el.textContent.trim().slice(0, 24)}` === padFocus.key);
          const near = same ?? (padFocus ? all.sort((p, q) => dist(p, padFocus.r) - dist(q, padFocus.r))[0] : firstIn(zone));
          if (!same && !padFocus) padZoneAt = performance.now();
          near?.focus();
        }
      }
    }
    // The long press, filling up on its glyph.
    for (const el of $$('[data-pad~="y-hold"]')) el.style.setProperty('--hold', holding('y').toFixed(3));
    // The 战略地图 zooms while a trigger is held (the war map steps on each press).
    if ((zone === 'map' || zone === 'scenic') && mode === strategy) {
      const bound = zone === 'map' && g?.current === g?.player && endPlayer ? Object.values(recordBindings) : [];
      const z = Number(pad.isDown('lt') && !bound.includes('lt')) - Number(pad.isDown('rt') && !bound.includes('rt'));
      if (z) mode.zoom?.(z * dt * 900);
    }
    // 欣赏模式 has no cursor to follow: the left stick slides the view itself, as W A S D do.
    if (zone === 'scenic' && mode === strategy && (move.x || move.y)) mode.pan?.(move.x * dt * 14, move.y * dt * 14);
    cursorFrame(dt, zone); padTipFrame(zone);
  },
});
onShake((k) => pad.rumble(k));
// What a control's title says (the 系统 rows, the 战术, a 单挑 command…), the pointer's tooltip, shown under the pad's focus
// instead. The city menu and the 计略 list tell theirs in their own foot.
const padTip = h('div', { class: 'padtip', role: 'status', hidden: true }); document.body.append(padTip);
function padTipFrame(zone) {
  const a = document.activeElement;
  const text = zone instanceof Element && isControl(a) && !a.closest('.dock .acts, .actpanel .strats') ? (a.getAttribute('title') ?? '').trim() : '';
  if (!text) { padTip.hidden = true; return; }
  if (padTip.dataset.text !== text) { padTip.dataset.text = text; padTip.textContent = text; }
  padTip.hidden = false;
  // Beside the menu it is in (left, else right) so it never covers the row the focus goes to next; else under or over the control.
  const r = a.getBoundingClientRect(), m = (a.closest('.sysmenu-list, .panel, .tq-console, .tq-duel-acts') ?? a).getBoundingClientRect(), w = padTip.offsetWidth, ht = padTip.offsetHeight;
  const midY = Math.max(6, Math.min(innerHeight - ht - 6, r.top + r.height / 2 - ht / 2));
  let x, y;
  if (m.left - 10 - w >= 6) { x = m.left - 10 - w; y = midY; } else if (m.right + 10 + w <= innerWidth - 6) { x = m.right + 10; y = midY; }
  else { x = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2)); y = r.bottom + 8 + ht <= innerHeight - 6 ? r.bottom + 8 : Math.max(6, r.top - 8 - ht); }
  padTip.style.left = `${x}px`; padTip.style.top = `${y}px`;
}
const dist = (el, r) => { const b = el.getBoundingClientRect(); return Math.hypot(b.left + b.width / 2 - r.left - r.width / 2, b.top + b.height / 2 - r.top - r.height / 2); };

function padConfirm(zone) {
  if (performance.now() - padZoneAt < 160) return; // a menu that came up under the thumb is not answered by the same press
  if (sendKey('Enter')) return; // taken: a message, a presentation beat, the title's opening, an amount box
  if (zone === 'keys' || zone === 'scenic') return;
  if (zone === 'map') return mapConfirm();
  const el = document.activeElement;
  if (isControl(el) && zone.contains(el)) { if (!el.matches('input, select, textarea')) padPress(el); return; }
  focusFirst(zone);
}
function padCancel(zone) {
  if (zone instanceof Element && zone.contains(document.activeElement) && closePadTree(document.activeElement)) return;
  // In the action panel B is its 返回 (which shows it): one step back each press, as Esc (D32 §5), wherever the focus is.
  if (zone === root() && mode === war && document.activeElement?.closest?.('.actpanel')) { war.cancel?.(); return; }
  // The strategy command list closes first, the focus back on its group; the next B leaves the HUD.
  if (zone === root() && mode === strategy && tabOpen && $('.dock')?.contains(document.activeElement)) { commandDock.close?.({ focus: true }); return; }
  if (zone === root()) { cmdFocus = null; document.activeElement?.blur?.(); cursorShow(); return; } // out of the HUD, back to the map
  if (zone instanceof Element && zone.matches('.sysmenu-list')) { $('.sysmenu-btn')?.click(); $('.sysmenu-btn')?.blur(); return; }
  if (zone === 'map' && mode === strategy && sel != null && !mapPick) { onCity(null); return; } // the city put away
  sendKey('Escape');
}

// The cursor on the map. A city of the 战略地图 is lit as the pointer lights it; a war-map cell gets its route preview and
// the foe's card as a hovered cell does, and the 3D map's cursor box. The tip stands beside it, and the view follows it.
const cityOnScreen = (id) => strategy.screenOfCity?.(id) ?? null;
function cursorShow() {
  const on = pad.active && padZone() === 'map';
  padRing.hidden = !(on && mode === strategy && cur.cid != null);
  if (!on) { if (mode === war && cur.cell && war) war.hoverCell(null); if (mode === strategy && pad.active) strategy.hoverId?.(null); if (pad.active) $('#tip').hidden = true; cur.hit = null; return; }
  if (mode === strategy) { if (cur.cid == null || !g?.cities[cur.cid]) cur.cid = sel ?? g?.factions[g.player]?.city ?? null; if (cur.cid != null) setCity(cur.cid); }
  else if (mode === war) { const f = war.field, s = war.st.sel; if (!cur.cell || !f.inside(cur.cell.x, cur.cell.y)) { const u = s && !s.gone ? s : f.alive.find(u => f.controls(u)) ?? f.alive[0]; cur.cell = u ? { x: u.x, y: u.y } : { x: 0, y: 0 }; } setCell(cur.cell); }
}
function setCity(cid) {
  cur.cid = cid; strategy.hoverId?.(cid);
  const p = cityOnScreen(cid); if (p) showTip({ id: cid }, { clientX: p.x, clientY: p.y + 14 });
  padRing.hidden = false;
}
function setCell(c) {
  cur.cell = { x: c.x, y: c.y }; cur.hit = war.hoverCell(cur.cell, true);
  const p = war.screenOf(c.x, c.y);
  if (cur.hit?.tip && !blocking()) showTip(cur.hit, { clientX: p.x + p.cw / 4, clientY: p.y + 10 }); else $('#tip').hidden = true;
}
function cursorStep(dx, dy) {
  if (mode === strategy) {
    const from = cur.cid; if (from == null) return cursorShow();
    const a = cityOnScreen(from); if (!a) return;
    // The nearest city that way (within 60° of it), a straighter one preferred over a nearer one off to the side.
    let best = null, bs = Infinity;
    for (const c of D.cities) {
      if (c.id === from) continue;
      const b = cityOnScreen(c.id); if (!b || b.off) continue;
      const vx = b.x - a.x, vy = b.y - a.y, d = Math.hypot(vx, vy), cos = (vx * dx + vy * dy) / (d * Math.hypot(dx, dy));
      if (cos < 0.5) continue;
      const score = d * (1 + 2.2 * (1 - cos));
      if (score < bs) { bs = score; best = c.id; }
    }
    if (best != null) { setCity(best); audio.sfx?.('sfx-cursor'); }
    return;
  }
  if (mode !== war) return;
  const f = war.field; if (!cur.cell) return cursorShow();
  // Of the eight cells round it, the one whose place on screen lies most nearly that way: on a board turned to a corner, up the
  // screen is a diagonal of the grid.
  // (By the board's plane at its height, not the neighbours' tops: across a cliff two of them would look the same way.)
  const { x, y } = cur.cell, ax = war.screenAxes(x, y), L = Math.hypot(dx, dy);
  let best = null, bc = 0.4;
  for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
    if ((!ox && !oy) || !f.inside(x + ox, y + oy)) continue;
    const vx = ox * ax.x[0] + oy * ax.y[0], vy = ox * ax.x[1] + oy * ax.y[1], cos = (vx * dx + vy * dy) / (Math.hypot(vx, vy) * L);
    if (cos > bc) { bc = cos; best = { x: x + ox, y: y + oy }; }
  }
  if (best) setCell(best);
}
// Each frame: the ring and the tip stay on the cursor as the view moves, and the view slides to keep the cursor clear of the edges and the HUD.
function cursorFrame(dt, zone) {
  if (zone !== 'map') { if (!padRing.hidden) padRing.hidden = true; return; }
  const p = mode === strategy ? (cur.cid != null ? cityOnScreen(cur.cid) : null) : mode === war && cur.cell ? war.screenOf(cur.cell.x, cur.cell.y) : null;
  if (!p) return;
  if (mode === strategy) { padRing.hidden = false; padRing.style.transform = `translate(${p.x}px, ${p.y}px)`; }
  const tip = $('#tip'); if (!tip.hidden) placeTip(tip, { clientX: p.x + (p.cw ?? 0) / 4, clientY: p.y + 14 });
  const top = mode === war ? ($('.warbar')?.getBoundingClientRect().bottom ?? 0) + 40 : innerHeight * 0.14;
  const low = mode === war ? Math.min(innerHeight, ...$$('.unitpanel:not(.compare), .wardock').filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().top)) - 40 : innerHeight * 0.72;
  // Faster the further out it is, so a city across the map comes in at once and one at the edge creeps in.
  const L = innerWidth * 0.14, R = innerWidth * 0.86, out = (v, a, b) => (v < a ? (v - a) : v > b ? (v - b) : 0) / 120;
  const sx = out(p.off ? innerWidth / 2 : p.x, L, R), sy = out(p.y, top, low);
  if ((sx || sy) && !drag) { const k = (v) => Math.sign(v) * Math.min(6, 1 + Math.abs(v)); mode.pan?.(sx && k(sx) * dt * 14, sy && k(sy) * dt * 14); }
}
function mapConfirm() {
  if (mode === strategy) {
    const cid = cur.cid; if (cid == null) return cursorShow();
    // A second press on the city in hand goes into its menu (a city of another faction: its officers).
    if (cid === sel && !mapPick && $('.citypanel')) { const list = tabOpen && $('.dock .acts'), b = (list && firstIn(list)) || firstIn($('.dock .tabs') ?? $('.citypanel')); /* no dock in another's turn, though the list was open */ if (b) { $('#tip').hidden = true; b.focus(); } return; }
    onCity(cid); return;
  }
  if (mode === war && war.dismissOverview()) return;
  const c = cur.cell; if (!c || !war) return cursorShow();
  const st = war.st, s = st.sel;
  // A second press on the general in hand goes into his commands (计略, 退却, the village's shop or clinic).
  if (s && !s.gone && s.x === c.x && s.y === c.y && s.side === war.field.human && st.cast == null && !st.deploying) {
    // In his card (D32: the same place whoever he is).
    const b = [$('.unitpanel:not(.compare) .acts'), $('.actpanel .ap-body')].map((el) => el && firstIn(el)).find(Boolean);
    if (b) { $('#tip').hidden = true; b.focus(); return; }
  }
  Promise.resolve(war.clickCell(c.x, c.y)).finally(() => { if (padZone() === 'map' && cur.cell) setCell(cur.cell); });
  setCell(c);
}
// LB / RB: the city menu's page; with no menu, the next of the player's cities; on the war map, the next of his generals.
function padCycle(d) {
  if (mode === strategy) {
    const tabs = $$('.dock .tabs .btn');
    if (tabs.length) { commandDock.cycle?.(d); return; }
    const mine = G.holdingsOf(g, g.player).map((c) => c.id).sort((p, q) => p - q); if (!mine.length) return;
    const i = mine.indexOf(cur.cid), next = mine[(i + d + mine.length) % mine.length];
    setCity(next); onCity(next);
    return;
  }
  if (mode !== war) return;
  // Not while a 计略, its target or an attack is being chosen or asked about, as the keys' [ and ] (keyCycle, D32 §5): the step
  // on screen is his, and a click on another of ours there would be taken as a target or drop the step.
  const f = war.field, st = war.st, mine = f.alive.filter(u => f.controls(u)); if (!mine.length || blocking()) return;
  if (st.cast != null || st.confirm || st.strike || st.atkList || st.menu) return;
  const u = nextWarOfficer(mine, st.sel, d);
  setCell(u); // the cursor goes to him even while the enemy acts or a move plays out: only the selecting waits
  if (!st.busy && (f.turn === f.human || st.deploying)) Promise.resolve(war.clickCell(u.x, u.y)).finally(() => padZone() === 'map' && setCell(u));
}

// The war camera frames units between the top bar and the bottom panels, measured as they change.
let insetTick = 0;
// The foe's compare card is a transient strip floating over the bottom band (pointer-events: none): counting it would slide the board each time the pointer crosses an enemy.
function frameWar() {
  const bar = $('.warbar'), lows = $$('.unitpanel:not(.compare), .wardock').filter((e) => e.offsetParent);
  const top = bar?.offsetParent ? bar.getBoundingClientRect().bottom : 0;
  // His commands in the card come and go with the step (the 计略 steps put them away): the board is fitted as if they were not there.
  const scale = interfaceScale.value;
  const topOf = (e) => { const d = e.querySelector(':scope > .acts'); return e.getBoundingClientRect().top + (d?.childElementCount ? (d.offsetHeight + 10) * scale : 0); };
  const bottom = lows.length ? innerHeight - Math.min(...lows.map(topOf)) : 0;
  // The action panel's column (D32) is always kept out of the 3D frame on the war map, panel up or not, so the camera never
  // shifts as it comes and goes; in a cut-in the HUD is away and the frame is the whole screen.
  const left = war.flat || document.body.classList.contains('cine') ? 0 : panelWidth() * scale + 20;
  war.setInsets(top, bottom, left);
}

// 待机·结束本日 by touch (phone): one tap under the thumb that has just been moving generals would hand the day to the enemy with no
// way back, so it asks first, with what would be left unused. (A pad holds the button; a mouse and the keys act at once.)
async function endDay() {
  if (!war) return;
  if (PHONE) {
    const f = war.field, pool = f.pool[f.human];
    if (!(await confirmBox('结束本日', `我军机动力还剩 ${pool}。结束后轮到敌军行动，不能撤回。`))) return;
  }
  war?.endTurn();
}

// 战报 (phone): the log box is put away there and its lines pass as toasts; this is the whole of it, newest first.
function logBook() {
  const lines = $$('.logbox > p').slice(0, 60).map((p) => h('p', { html: p.innerHTML }));
  return modal('战报', (close) => [h('div', { class: 'logbook' }, ...(lines.length ? lines : [h('p', { class: 'hint' }, '还没有战报')])), h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => close() }, '关闭'))]);
}

// ---------- Frame loop ----------
// Drawn at most 60 times a second unless 系统 → 帧率 says 不限 (src/framecap.js). The desktop shell keeps timers running
// behind other windows (backgroundThrottling off), so a hidden window still moves the game on, 30 times a second, but draws nothing.
// The title screen (.tt) is opaque over the whole window: the map under it goes on turning but is drawn only once for each scene,
// window size and 画质, so its shaders, render targets and shadow maps are ready the moment the title goes (as strategyflat.js, which
// paints nothing under it).
// A new 3D scene (a war, a 白兵 field, a 单挑) compiles its shaders before its first frame, in parallel where the browser can, while
// the fade or the cut-in still covers the screen; the frame loop draws nothing meanwhile, so no frame stops to compile them
// (PERF-05: 26–27 programs, a 115–175 ms frame, at each war and 白兵). Capped: a slow compile never holds the game.
let warming = 0;
async function prewarm(m) {
  if (!m?.scene || m.flat) return;
  warming++;
  try { await Promise.race([post.compile(m.scene, m.camera), sleep(2000)]); } catch (e) { console.warn('prewarm', e); } finally { warming--; }
}
const clock = new THREE.Clock(), focusV = new THREE.Vector3(), due = pacer();
let warmedUnder = '';
const coveredFrameDue = () => {
  const key = `${mode.scene.uuid} ${innerWidth}x${innerHeight}@${renderer.getPixelRatio()} ${quality.level}`;
  if (key === warmedUnder) return false;
  warmedUnder = key; return true;
};
renderer.setAnimationLoop((t) => {
  const titleOn = document.body.dataset.screen === 'title';
  if (!mode || !due(t, document.hidden || titleOn ? 30 : undefined)) return;
  const dt = Math.min(0.05, clock.getDelta());
  if (held.size) { const v = dt * 14, k = (c) => (held.has(c) ? 1 : 0); mode.pan?.((k('d') - k('a')) * v, (k('s') - k('w')) * v); }
  mode.update(dt); setProfile();
  if (mode === war) warNav?.update(dt, { blocked: blocking() || dialogOpen() });
  if (mode === war && ++insetTick % 15 === 0) frameWar();
  if (mode === war && !war.flat) for (const el of $$('.unitacts')) el.place?.(false); // the 3D camera moves: the commands follow their general
  if (mode === strategy && titleOn) strategy.orbit(-dt * 18, 0);
  if (scenic && !scenicStillFits()) setScenic(false);
  if (mode.flat || document.hidden) return; // the flat war map draws itself on its own canvas (src/warmap2d.js): no 3D frame at all
  if (warming) return; // a scene's shaders compiling (prewarm): a frame now would wait for them on the main thread
  if (!document.querySelector('.tt')) warmedUnder = '';
  else if (!coveredFrameDue()) return;
  const dof = mode.dof?.(); if (dof) post.setDof(dof);
  mode.camera.updateMatrixWorld();
  post.setFocus(-focusV.copy(mode.focusPoint()).applyMatrix4(mode.camera.matrixWorldInverse).z);
  post.render(); labels.render(mode.scene, mode.camera);
});

async function help() {
  const build = await window.desktopControls?.version?.().catch(() => null);
  return modal(build ? `说明 · 版本 ${build.version}${build.commit ? `（${build.commit}）` : ''}` : '说明', () => h('div', { class: 'help' },
    h('h4', {}, '操作'), controls({ input: pad.active ? 'pad' : 'keys', family: pad.family, east: pad.confirm === 'east', label: padKey }),
    h('h4', {}, '战略'), h('p', {}, '一个势力行动一轮为一个月。每月按占城数发放命令书（1–3城3张……28–30城13张），点击己方城市，在下方菜单下令；命令书用完即结束本月。4月收税金，10月收米；统治度低于50易生暴乱；5–6月洪水、8–9月旱灾，防灾可减损。'),
    D.expandedMap ? h('p', {}, `扩展地图共有${G.cityCount()}城及${D.cities.length - G.cityCount()}处关隘。关隘可驻军和储存补给，但不计城数、税收或统一目标；关内不征兵，须从城市运输军资。`) : null,
    g?.enhancedDisasters ? h('p', {}, '本局的旱灾与洪水至少损失金、米各50及土地、产业各5；不足时最多扣除现有数量。防灾越高，资源和建设损失越少；相邻月份连续受灾时，第二次的额外损失减半。') : null,
    g?.cityRaids ? h('p', {}, '本局可能遭遇山贼或近海海贼守城战，内陆暴乱也可能引来山贼；首年及势力受灾当月不会发生，城市粮草需足够约20日，同一势力与城市至少间隔18个月。普通守将受到致命伤或被擒后下野，君主阵亡则游戏失败；开启不战死时君主仍受保护。') : null,
    h('p', {}, '武将到史实卒年后一年比一年易病逝；开局或「☰ 系统」可选「武将不老」，「武将不战死」（体力归零改为被俘，体力回复至30；君主不超过体力上限，无法安置时下野），「三顾模式」（同一位人才在该城至多搜索3次必定出仕），「武将不能读书」（敌我都不能入学问所提高智力），以及「免费记录」（存档不消耗命令书）。进度不会自动保存：城市菜单「城 → 记录」或「☰ 系统 → 记录进度」存入八个记录位置之一（消耗一张命令书，免费记录除外），「☰ 系统 → 读取记录」或标题画面读取。战争中可「☰ 系统 → 中断战斗」回到标题，之后从标题「继续战斗」接着打（不占记录位置，只能继续一次）。'),
    h('p', {}, `快捷存档（${quickSaveKey}）另有一个位置，不占八个普通记录；与普通记录一样，默认消耗一张命令书，开启免费记录后不消耗。己方回合的战略地图可存档，F8 快捷读档；在我军回合的战场读取会放弃当前战斗。快捷记录可以反复读取，不是只能继续一次的战场中断。`),
    h('p', {}, '武将不会自然回复体力、也不会自然增加忠诚，可通过医馆和赏赐补充。每将最多带1000兵，征兵每百人20金，再用「分兵」分配。'),
    h('h4', {}, '战争'), h('p', {}, '出阵时选武将、总大将并携带金米。攻方先行动，机动力全军共用，按总兵数每天恢复。金色轮廓围出的范围可移动（指向其中一格会画出行军箭头和消耗）、橙框为城、四角红框的敌将可攻击（2机动力）、四角紫框为计略目标；按住 R（3D 战场也可点右下的「威」）显示敌军威胁范围（红色斜纹：敌军下次行动时任何一名敌将单独能打到的格子，指着敌将只看他一人）；[ 和 ] 切换我方武将；点名牌等于点这名武将，被山挡住的武将点他的剪影；选了计略后镜头会移到目标处，也可以直接在目标名单里点名字；拖动可平移。攻方踏上城格即胜；总大将阵亡/被俘/退却即败；30日未决或米尽则败。'),
    h('p', {}, advancedBattle(g) ? `计略按智力和等级习得。夹攻需要另一名友军贴近目标，破阵削弱目标接下来一场白兵。雨天林地和部分水域行军较慢，火计削弱、乱水与水攻增强。雪天加重行军消耗，白兵骑兵每回合少行动一次。${fullStrategyWeather(g) ? '计略面板会显示每项计策受到的天气影响。' : ''}`
      : '智力越高可用计略越多（40/60/75/85分档，诸葛亮等名士随等级解锁特殊计）。命中率看双方智力、等级与距离（通常最远5格）。'),
    h('h4', {}, '白兵与单挑'), h('p', {}, '攻击会进入16×10的白兵战场：先选阵形（长蛇、雁行、锥行、鱼鳞），每100兵一队，按步→弓→骑→将的顺序行动。交战中可分别给将、骑、弓、步下令前进、后退、待机或包围（「全军」一栏可一次令各兵种待机或包围），并用战术点施展咒缚、挑发、强弩、士气向上、火矢、爆炎；也可暂停、变速、交给自动或全军撤退。'),
    h('p', {}, '新版本中的弓将可向同一行或列两格远的敌军射击，地形和友军会遮挡；远射时战力和武器攻击分别按 55% 和 60% 计算，近身遇敌将仍进入单挑。强弩和火矢作用于弓兵，不改变弓将的射程或箭矢。'),
    h('p', {}, advancedBattle(g) ? '新版战役为每名武将分配一项被动，可在人物资料查看。野战编队中枪盾居前，弓兵靠后。枪兵克骑兵、骑兵克弓兵，盾兵能抵御弓箭。'
      : '启用专属技能的旧战役中，计略使用次数随战场中断保存，单挑技每场单挑最多使用一次。'),
    // Rules players asked about (feedback F13, F22a, F23, 2026-11-02).
    h('p', {}, advancedBattle(g)
      ? '白兵战术点按智力发放，电脑随难度额外获得1至3点。振军被动可有限回复战术点。爆炎需12点，即使有战术正在生效也可施展。'
      : '战术点每场按智力给出（智力×13÷100，用掉不回复）。爆炎需12点，即智力93以上。己方战术生效期间不能再用其他战术，只有爆炎可以照常施放。'),
    h('p', {}, '第4回合起，敌将体力低于45／40／30（LEVEL 1／2／3）且有两队以上与他相邻时，每回合有机会将他擒获。忠诚100的君主不会被围捕，开启不战死后体力归零仍会被俘。'),
    h('p', {}, '两将相邻即进入单挑，我方武将单挑时可选择攻击、牵制、舍身、说得、骂倒或退却，也可查看资料；体力归零通常阵亡，开启不战死后被俘。在单挑中斩杀君主有50%得到龙牙刀，全局只此一把；曹操、董卓、马腾、刘备各有专属宝物与条件。宝物只在单挑中斩杀时得到，俘虏、白兵中击杀或对方退却都不会得到；宝物会替换胜者原有的装备。'),
    h('p', {}, `${FLAT_RULE}：用左键拖动平移、滚轮缩放，H不起作用。${WAR_RULE}。君主列传新版战场支持「＋ / −」和全图，平面战场支持拖动和缩放。`),
    // What the help used to leave out (feedback R11, 2026-11-02) is in the 操作 page's 键鼠 tabs (src/controls.js).
    h('p', {}, '节奏：电脑回合、AI之间的战争、计略与白兵默认按原版时长播放；「☰ 系统 → 游戏速度」可改为快速（2倍）或最快（4倍），演出中按 Enter／空格可跳过当前一段。')), { wide: true });
}

// ---------- Title ----------
// The flat 战略地图 is a picture with no post effects to switch; the 白兵 and 单挑 scenes still have them, so the setting itself stays as it is.
// The row follows the map on screen, in a menu left open through a switch too (setMode).
const FLAT_RULE = '画质「低」时战略地图是平面画面，不能旋转';
const WAR_RULE = '战场是平面还是3D看「☰ 系统 → 战场」：随画质（默认）时画质「低」为平面战场，也可固定为平面或3D';
const hd2dMoot = () => mode === strategy && !!strategy.flat;
const hd2dText = () => (hd2dMoot() ? 'HD-2D 不可用' : `HD-2D ${post.enabled ? '开' : '关'}`);
function syncHd2dRow(rows = $$('.hd2d-row')) {
  for (const b of rows) {
    b.disabled = hd2dMoot(); b.textContent = hd2dText();
    if (b.disabled) b.title = FLAT_RULE; else b.removeAttribute('title');
  }
}
const hd2dRow = (b) => { b.classList.add('hd2d-row'); syncHd2dRow([b]); return b; };
const SHAKES = [[1, '标准'], [0.4, '减弱'], [0, '关']], shakeText = () => (SHAKES.find(([v]) => v === shakeLevel()) ?? SHAKES[0])[1];
// 镜头复位 (系统 menu, or C): on the strategy map the city in play (the map's own selection is cleared while an AI war plays), else the ruler's.
const resetCamera = () => mode?.resetView?.(mode === strategy ? sel ?? g?.factions[g.player]?.city : undefined);
// Low-frequency switches live behind one 系统 button so they never sit over the field or a unit label.
let sysTab = null; // the phone's 系统 menu: the tab last looked at
const AUTO_UPDATE_CHECK = 'hd2d-check-update-at-start';
let checkedOnStart = false;
function updateDialog() {
  return modal('检查更新', (close) => {
    const desktop = window.desktopControls;
    const status = h('p', { role: 'status' }, '正在检查正式版本……');
    const downloads = h('button', { class: 'btn primary', onclick: () => void desktop.openReleases().catch(() => {
      status.textContent = '未能打开浏览器。可稍后重试。';
    }) }, '打开发布页');
    void desktop.checkUpdate().then(result => {
      if (!result) throw new Error('无法读取版本');
      status.textContent = result.newer ? `已有新版本 ${result.latest}，当前为 ${result.current}。`
        : `当前版本 ${result.current}，最新正式版 ${result.latest}。`;
    }).catch(() => { status.textContent = '未能读取最新正式版。请检查网络后重试。'; });
    return [status, h('label', {}, h('input', { type: 'checkbox', checked: preference(AUTO_UPDATE_CHECK) === '1',
      onchange: (e) => preference(AUTO_UPDATE_CHECK, e.target.checked) }), ' 启动时检查更新'),
    h('div', { class: 'foot' }, downloads, h('button', { class: 'btn', onclick: () => close() }, '关闭'))];
  });
}

function sysButtons() {
  const list = h('div', { class: 'sysmenu-list', role: 'menu', hidden: true });
  const item = (label, f, title) => h('button', { class: 'btn', role: 'menuitem', title, onclick: (e) => { e.stopPropagation(); f(e.currentTarget); } }, label());
  const sizeItem = () => {
    const row = item(() => interfaceScale.title, (b) => { interfaceScale.cycle(); resize(); placeStrategyHud(); b.textContent = interfaceScale.title; },
      '标准随大屏放大；中、大按可用窗口调整；小始终为100%');
    row.dataset.interfaceSize = '';
    return row;
  };
  const close = () => { list.hidden = true; removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (!wrap.contains(e.target)) close(); };
  // A rule between groups; rows the current screen does not offer leave no empty group behind.
  // Each group has a name: on a phone the menu shows one group at a time under a row of tabs (src/phone.css), the tab last
  // looked at first. Every row is built either way and stays in the list, so what looks a row up by its text still finds it.
  const group = (tab, ...rows) => { rows = rows.filter(Boolean); return rows.length ? h('div', { class: 'sysmenu-group', role: 'group', 'data-tab': tab, 'aria-label': tab }, ...rows) : ''; };
  const showTab = (t) => { sysTab = t; for (const el of list.querySelectorAll('[data-tab]')) el.classList.toggle('on', el.dataset.tab === t); for (const b of list.querySelectorAll('.sysmenu-tabs .btn')) b.setAttribute('aria-selected', String(b.dataset.tab === t)); };
  const tabs = () => {
    if (!PHONE) return;
    const names = [...list.querySelectorAll('.sysmenu-group')].map((el) => el.dataset.tab);
    list.prepend(h('div', { class: 'sysmenu-tabs', role: 'tablist' }, ...names.map((t) => h('button', { class: 'btn', role: 'tab', 'data-tab': t, onclick: (e) => { e.stopPropagation(); showTab(t); } }, t))));
    showTab(names.includes(sysTab) ? sysTab : names[0]);
  };
  // A volume: on a phone − and ＋ stand beside the slider (a thumb drags a short slider badly); each is one of its steps.
  const nudge = (d) => (PHONE ? h('button', { class: `btn mini nudge ${d < 0 ? 'less' : 'more'}`, 'aria-label': d < 0 ? '减小' : '增大', onclick: (e) => { e.preventDefault(); e.stopPropagation(); const i = e.currentTarget.parentNode.querySelector('input'); d < 0 ? i.stepDown() : i.stepUp(); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); } }, d < 0 ? '−' : '＋') : null);
  const column = (...groups) => h('div', { class: 'sysmenu-col' }, ...groups);
  // Two columns: the window's settings on the left, this game's rules and records on the right. One column of 21 rows
  // ran off the bottom of a 1280x800 window (and more of it in a war, where the menu starts lower).
  const fill = () => (list.replaceChildren(column(
    group('画面',
    window.desktopControls ? item(() => '全屏', async () => { const on = await window.desktopControls.toggleFullscreen(); if (on) toast('按 F11 或 Alt+Enter 返回窗口', 3500); }, '切换全屏；F11 或 Alt+Enter 也可切换') : '',
    item(() => `地名 ${G.placeNames() ? '考据' : '原版'}`, () => {
      G.setPlaceNames(!G.placeNames()); close();
      if (mode === strategy) { strategy.refresh(g ?? G.newGame(4, 1, 7)); if (g) hud(); }
      toast(`地名已切换为${G.placeNames() ? '考据' : '原版'}；北平、陈留、许昌为便于辨认采用的知名地名。`, 4500);
    }, '切换显示名称，不改变城池编号、地图路线或存档；与扩展据点重名时保留原名'),
    mode?.resetView ? item(() => '镜头复位（C）', () => { resetCamera(); close(); }, '回到默认视角（选中的城市或武将居中）（C）') : '',
    !TOUCH_BATTLE ? sizeItem() : '',
    item(() => interfaceScale.labels, (b) => { interfaceScale.cycleLabels(); b.textContent = interfaceScale.labels; }, '调整城名、武将名牌与战斗地形信息'),
    g && document.body.dataset.screen === 'strategy' ? item(() => '城池与关隘总览', () => { close(); mapOverview(); }, '按归属筛选并定位城市或关隘') : '',
    // The 3D war map's minimap, put away or brought back (M; its own button is the mouse's). A pad has no button left on the war map
    // for it, so the row is here, and only once a pad has been used: the list is at its height at 1024x600 without it.
    warNav && pad.seen && mode === war ? item(() => `小地图 ${warNav.open ? '开' : '关'}`, (b) => { warNav.toggleMini(); b.textContent = `小地图 ${warNav.open ? '开' : '关'}`; }, '收起或显示战场右下角的小地图（M）') : '',
    hd2dRow(item(hd2dText, togglePost)),
    item(qualityText, (b) => {
      const was = [mapLabel(), nextWarLabel()]; quality.cycle(); syncQualityRows();
      const mapTo = mapLabel() !== was[0] ? mapLabel() : null, warTo = nextWarLabel() !== was[1] ? nextWarLabel() : null;
      if (!mapTo && !warTo) return;
      if (inWar()) toast([mapTo ? `回到战略地图后改用${mapTo}地图` : '', warTo ? `本场仍为${warViewLabel()}战场，下一场战争起为${warTo}战场` : ''].filter(Boolean).join('；'), 4500);
      // A map still to be built, or a screen it must wait for, does not change as he clicks: the toast must be true of what he sees.
      else if (!mapTo) toast(`战场从下一场战争起为${warTo}画面`, 3500);
      else {
        const now = strategy.built(mapKind()) && mapCalm(), held = `战场仍为${nextWarLabel()}（「战场」设为${warView.label}）`;
        toast(now ? (warTo ? `战略地图和战场改用${mapTo}画面，战场从下一场战争起生效` : `战略地图改用${mapTo}画面；${held}`)
          : `正在准备${mapTo}画面，稍后切换；${warTo ? '战场从下一场战争起生效' : held}`, 3500);
      }
    }, `高：完整效果　中：降低内部分辨率与遮蔽精度，更流畅　低：关闭环境遮蔽，适合核显。${FLAT_RULE}，随即切换。${WAR_RULE}`),
    item(warViewText, () => {
      warView.cycle(); syncQualityRows();
      if (inWar() && nextWarLabel() !== warViewLabel()) toast(`本场仍为${warViewLabel()}战场，下一场战争起为${nextWarLabel()}战场`, 4500);
    }, '随画质：低画质用平面，中、高画质用3D。平面画面适合核显，君主列传新版支持缩放。3D可旋转与缩放。切换从下一场战争起生效。'),
    item(() => `帧率 ${frameCap.label}`, (b) => { frameCap.toggle(); b.textContent = `帧率 ${frameCap.label}`; },
      '60：每秒最多绘制60帧，在120Hz等高刷新率屏幕上更省电、风扇更安静　不限：按屏幕刷新率绘制。动作与计时快慢不受影响'),
    // Shown once a pad has been used here: which face button confirms (the other cancels).
    pad.seen ? item(confirmText, (b) => { pad.setConfirm(pad.confirm === 'east' ? 'south' : 'east'); b.textContent = confirmText(); },
      '手柄上哪个键确定（另一个取消）　下：Xbox／PlayStation 欧美习惯　右：任天堂与日式习惯。默认按手柄型号') : '',
    item(() => '手柄记录快捷键', () => { close(); padRecordSetup(); }, '设置记录进度、读取记录、快捷存档和快捷读档的手柄按键'),
    ), group('声音',
    h('div', { class: 'sysmenu-pair' }, item(() => `声音 ${audio.muted ? '关' : '开'}`, (b) => { audio.unlock(); audio.setMuted(!audio.muted); b.textContent = `声音 ${audio.muted ? '关' : '开'}`; }),
      audio.sets.length > 1 ? item(() => `曲目 ${audio.sets.find((t) => t.id === audio.set).label}`, (b) => {
        const i = audio.sets.findIndex((t) => t.id === audio.set), next = audio.sets[(i + 1) % audio.sets.length];
        audio.unlock(); audio.setMusicSet(next.id); b.textContent = `曲目 ${next.label}`;
      }, `切换背景音乐版本：${audio.sets.map((t) => t.label).join('／')}`) : ''),
    h('label', { class: 'btn sysrange', title: '背景音乐音量（音效另调）' }, h('span', {}, '音乐'),
      h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(audio.volume * 100), 'aria-label': '音乐音量', oninput: (e) => { audio.unlock(); audio.setVolume(e.target.value / 100); e.target.nextSibling.textContent = `${e.target.value}%`; } }),
      h('small', {}, `${Math.round(audio.volume * 100)}%`), nudge(-1), nudge(1)),
    h('label', { class: 'btn sysrange', title: '音效音量（背景音乐另调）' }, h('span', {}, '音效'),
      h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(audio.sfxVolume * 100), 'aria-label': '音效音量', oninput: (e) => { audio.unlock(); audio.setSfxVolume(e.target.value / 100); e.target.nextSibling.textContent = `${e.target.value}%`; }, onchange: () => audio.sfx('sfx-clash') }),
      h('small', {}, `${Math.round(audio.sfxVolume * 100)}%`), nudge(-1), nudge(1)),
    ), group('演出',
    item(() => `游戏速度 ${paceLabel()}`, (b) => { const i = PACES.findIndex(([v]) => v === paceSpeed()); setPace(PACES[(i + 1) % PACES.length][0]); b.textContent = `游戏速度 ${paceLabel()}`; },
      '原版：电脑回合、AI之间的战争、计略与白兵按原版时长播放　快速：2倍　最快：4倍（玩家自己的操作不受影响；演出中按 Enter／空格可跳过当前一段）'),
    item(() => `演出 ${vignettesOn() ? '开' : '关'}`, (b) => { setVignettes(!vignettesOn()); b.textContent = `演出 ${vignettesOn() ? '开' : '关'}`; }, '执行命令时播放的小动画（点击画面可跳过）'),
    item(() => `震屏 ${shakeText()}`, (b) => { const i = SHAKES.findIndex(([v]) => v === shakeLevel()); setShakeLevel(SHAKES[(i + 1) % SHAKES.length][0]); b.textContent = `震屏 ${shakeText()}`; },
      '重击、爆炎与标题箭矢的画面震动　标准：原样　减弱：四成　关：不震（顿帧、火花与闪光照旧）'),
    )), column(
    group('规则',
    g ? item(() => `登场情报 ${TALENT_MODES[talentMode]}`, (b) => { const ks = Object.keys(TALENT_MODES); setTalentMode(ks[(ks.indexOf(talentMode) + 1) % ks.length]); b.textContent = `登场情报 ${TALENT_MODES[talentMode]}`; },
      '人物志与城市面板显示多少武将来历　关：只记自己的搜索　已登场：已登场武将的出仕年份与地点　全部：含未登场武将与各城搜索队列（剧透）') : '',
    g ? item(() => `武将寿命 ${g.ageless ? '不老' : '原版'}`, (b) => { g.ageless = !g.ageless; b.textContent = `武将寿命 ${g.ageless ? '不老' : '原版'}`; },
      '原版：武将到史实卒年后一年比一年易病逝　不老：各势力武将都不会因年老病逝（战死、斩首照旧）。随本局记录保存') : '',
    g ? item(() => `战场生死 ${g.noWarDeath ? '不战死' : '原版'}`, (b) => { g.noWarDeath = !g.noWarDeath; b.textContent = `战场生死 ${g.noWarDeath ? '不战死' : '原版'}`; },
      '原版：体力归零的武将阵亡　不战死：白兵、单挑和计略的致命伤改为被俘并恢复体力至30；电脑战争中的伤亡改为被俘，君主也恢复体力至30（不超过上限）。君主无路可退时优先被俘，无法安置时下野。病逝由武将不老控制。随本局记录保存') : '',
    g ? item(() => `人才寻访 ${g.sangu ? '三顾' : '原版'}`, (b) => { g.sangu = !g.sangu; b.textContent = `人才寻访 ${g.sangu ? '三顾' : '原版'}`; refreshTalentNote(); },
      '原版：人才是否出仕看搜索结果与他心向的君主　三顾：某城的下一位人才可寻访时，在该城第3次搜索他必定出仕，不论他心向哪位君主。只对玩家的搜索有效，随本局记录保存') : '',
    g ? item(warlikeLabel, (b) => {
      if (!g.warlike) g.warlikeTiers = true;
      g.warlike = !g.warlike; b.textContent = warlikeLabel();
    }, `${WARLIKE_TIP} 旧档的旧版好战在关闭并重新开启后切换为对应难度的新档位。随本局记录保存。`) : '',
    g ? item(() => `武将读书 ${g.noStudy ? '不能' : '原版'}`, (b) => { g.noStudy = !g.noStudy; b.textContent = `武将读书 ${g.noStudy ? '不能' : '原版'}`; markNoStudy(); },
      '原版：智力80以下的武将可在学问所学习，电脑也会让武将学习　不能：敌我武将都不能读书提高智力，城市菜单的「学问所」变灰。随本局记录保存') : '',
    g ? item(() => `记录消耗 ${g.freeSave ? '免费' : '原版'}`, (b) => { g.freeSave = !g.freeSave; b.textContent = `记录消耗 ${g.freeSave ? '免费' : '原版'}`; markFreeSave(); },
      '原版：每次记录消耗一张命令书　免费：记录不消耗命令书。随本局记录保存') : '',
    g && D.rulerPassives ? item(() => `君主被动 ${g.enhancedRulerPassives ? '增强' : '原有'}`, (b) => {
      if (inWar() || document.body.dataset.screen !== 'strategy' || g.current !== g.player) return toast('请在己方战略回合切换君主被动', 3000);
      g.enhancedRulerPassives = !g.enhancedRulerPassives; b.textContent = `君主被动 ${g.enhancedRulerPassives ? '增强' : '原有'}`;
    }, g.focusedRulerPassives ? '增强：每名君主获得一种基础效果与专属效果。原有：沿用旧版数值。敌我相同，设置随本局记录保存，己方战略回合可切换。'
      : '增强：提高每月资源，并为全军提供战斗武力、战术智力、计策成功率和战场每日机动力增益；部分君主延长己方增益战术。原有：沿用旧版数值。敌我相同，设置随本局记录保存，己方战略回合可切换。') : '',
    g && D.battleRulerPassives && g.focusedRulerPassives ? item(() => `被动方案 ${g.battleRulerPassives ? '战场' : '旧版'}`, (b) => {
      if (inWar() || document.body.dataset.screen !== 'strategy' || g.current !== g.player) return toast('请在己方战略回合切换被动方案', 3000);
      g.battleRulerPassives = !g.battleRulerPassives; b.textContent = `被动方案 ${g.battleRulerPassives ? '战场' : '旧版'}`;
    }, '启用增强时，战场方案不增加金米；旧版保留此前的精简效果。敌我同时切换，设置随记录保存。') : '',
    ), group('记录',
    g ? h('div', { class: 'sysmenu-pair' },
      item(() => '记录进度', () => { close(); recordProgress(); }, '在己方战略回合保存当前进度'),
      item(() => '读取记录', () => { close(); loadRecord(); }, '从记录中的月份继续游戏')) : '',
    document.body.dataset.screen === 'strategy' && G.campaignUpgradeAvailable(g)
      ? item(() => '升级当前战役', () => { close(); upgradeCampaignRules(); }, '在原有进度上启用最新战场规则。确认后可另存到一个记录位置。') : '',
    g && inWar() ? item(() => '中断战斗', () => { close(); suspendWar(); },
      '保存战斗并回到标题。在标题画面选择「继续战斗」，战场准备完成后清除中断档，恢复失败可重试。不占记录位置，不消耗命令书。己方回合内无动作进行时可用') : '',
    (g || G.hasQuick()) ? h('div', { class: 'sysmenu-quick' },
      g ? item(() => `快捷存档 ${quickSaveKey}`, () => { close(); quickRecord(); },
        `存入独立的快捷记录，不占八个普通位置；消耗遵循「记录消耗」设置，己方回合、战略地图上可用（${quickSaveKey}）`) : '',
      item(() => '快捷读档 F8', () => { close(); quickLoad(); }, '读取快捷记录，当前未记录的进度将不保留（F8）')) : '',
    g ? item(() => '回到标题', () => { close(); backToTitle(); }, '结束本局回到标题画面（记录编辑在那里打开）。未记录的进度会丢失，可先记录') : '',
    window.desktopControls ? item(() => '退出游戏', () => { close(); window.desktopControls.quit(); }, '退出前会确认未保存的游戏') : '',
    ), group('其他',
    !g && window.desktopControls?.checkUpdate ? item(() => '检查更新', () => { close(); updateDialog(); }, '查询 GitHub 正式版本') : '',
    g ? item(() => '欣赏模式', () => { close(); if (!canScenic()) return toast('<em>欣赏模式在己方回合的战略地图上可用</em>', 2500); setScenic(true); }, `隐藏界面欣赏地图与音乐，地图仍可${strategy.flat ? '' : '旋转、'}缩放、平移；按 V 或 Esc 恢复（V）`) : '',
    !g ? item(() => `游戏版本 ${D.scenarioName ?? '原版'}`, () => { close(); chooseScenario(); }, '选择内置或服务器已发布的游戏版本；各版本的记录分开保存') : '',
    !g && serverVersions ? item(() => '版本管理', () => { close(); location.replace(`admin.html${location.search}`); }, '创建并发布新的游戏版本') : '',
    // The save editor (save-editor.html, same origin, so the same record slots) is opened from the title only, where no
    // unsaved game is lost; the title's opening is skipped on the way back.
    !g ? item(() => '记录编辑', () => { close(); try { sessionStorage.setItem('hd2d-title-seen', '1'); } catch {} location.replace(`save-editor.html${location.search}`); },
      '修改记录中武将、城市与同盟的数值，或为某份记录打开原版漏洞（阿会喃复制）。改完「写回记录」，回到游戏「读取记录」接着玩') : '',
    PHONE && g ? item(() => '战报', () => { close(); logBook(); }, '最近的战报') : '',
    item(() => '说明', () => { close(); help(); })))), tabs());
  const wrap = h('div', { class: 'sysbtns' },
    h('button', { class: 'btn sysmenu-btn', 'aria-haspopup': 'menu', title: '系统（镜头复位、画面、声音、音乐、演出、说明）', onclick: () => { if (list.hidden) { fill(); list.hidden = false; addEventListener('pointerdown', outside, true); } else close(); } }, '☰ 系统', h('kbd', { class: 'pad-only', 'data-glyph': 'start' })),
    list);
  return wrap;
}
async function chooseScenario() {
  let versions = [], unavailable = false;
  if (serverVersions) {
    try { versions = await listScenarios(); }
    catch { unavailable = true; }
  }
  if (!Array.isArray(versions)) return toast('<em>游戏版本列表无效</em>', 3500);
  const options = [{ id: ORIGINAL_SCENARIO, name: '原版' }, { id: EXPANDED_MAP_ID, name: SOVEREIGN_SCENARIO_NAME },
    ...versions.filter((v) => /^v-[a-f0-9]{32}$/.test(v?.id) && typeof v.name === 'string')];
  const activeVersion = G.currentScenario() === SOVEREIGN_SCENARIO_ID ? EXPANDED_MAP_ID : G.currentScenario();
  const choice = await modal('选择游戏版本', (close) => [
    h('p', {}, '各版本的存档分开保存。切换版本后可在标题画面开始新游戏或读取该版本的记录。'),
    unavailable ? h('p', {}, '无法读取服务器版本，仍可选择原版和内置版本。') : null,
    versions.skipped ? h('p', {}, `有 ${versions.skipped} 个已发布版本无法读取，请联系管理员。`) : null,
    h('div', { class: 'slots scenario-choices' }, options.map((v) => h('button', { class: `btn slot${v.id === activeVersion ? ' on' : ''}`, 'aria-current': v.id === activeVersion ? 'true' : null, onclick: () => close(v.id) },
      h('b', {}, v.name), h('span', {}, v.id === activeVersion ? '当前版本' : '选择此版本')))),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消'))]);
  if (!choice || choice === activeVersion) return;
  changeScenario(choice);
}
function changeScenario(id) {
  try { selectScenario(id); sessionStorage.setItem('hd2d-title-seen', '1'); location.reload(); }
  catch { toast('<em>无法切换游戏版本</em>', 3500); }
}
const sovereignMap = () => [SOVEREIGN_SCENARIO_ID, EXPANDED_MAP_ID].includes(G.currentScenario());
const warlikeLabel = () => `电脑进攻 ${g.warlike ? `好战 · ${g.warlikeTiers ? warlikeName(g.level) : '旧规则'}` : '原版'}`;
// ---------- Records (save slots) ----------
// 系统 → 记录进度 runs the city menu's 记录 (one 命令书, as the original) from wherever the player is on the 战略地图, and says
// why not elsewhere (feedback F03, 2026-11-02: players found only 读取 in 系统 and lost their progress closing the window).
const inWar = () => !!g && document.body.dataset.screen === 'war';
const saveCity = () => (sel != null && mineCity(sel) ? sel : g.factions[g.player].city);
async function upgradeCampaignRules() {
  if (!mapCalm()) return toast('请在己方战略回合完成当前操作后升级', 3500);
  const campaign = g;
  const mechanics = g.campaignRevision >= 8 ? ''
    : g.campaignRevision === 7 ? '新版人物被动'
    : g.campaignRevision === 6 ? '地图情报、新版选城和新版人物被动'
    : g.campaignRevision === 5 ? '普通步兵守城新编队与地图情报'
    : g.campaignRevision === 4 ? '新版兵种配置及守城编队'
    : fullStrategyWeather(g) ? '主辅兵种编队' : advancedBattle(g) ? '计策天气及主辅兵种编队' : '新版战场、计策天气、同盟援军、人物被动及主辅兵种编队';
  const additions = [mechanics, g.campaignRevision >= 9 ? '' : '新版城防与布阵', g.scenarioId === EXPANDED_MAP_ID ? '新增名将名臣与地方武器' : ''];
  const confirmed = await confirmBox('升级当前战役',
    `启用${additions.filter(Boolean).join('、')}。保留进度、兵力、装备及已有设置。升级后可另存一格，保留原记录。`);
  if (!confirmed) return;
  if (g !== campaign || !mapCalm()) return toast('当前战役状态已变化，请重新选择升级', 3500);
  if (!G.upgradeCampaign(g)) return toast('当前战役无法安全升级，仍可按原规则继续', 4500);
  strategy.refresh(g); hud();
  toast('战役已升级，请通过「记录进度」或「快捷存档」保存', 5000);
}

function saveBlocked() {
  if (inWar()) return '战争中不能记录：可用「☰ 系统 → 中断战斗」暂离，或战后回到战略地图，在己方回合记录';
  if (g.over || document.body.dataset.screen !== 'strategy') return '现在不能记录';
  if (g.current !== g.player || !endPlayer) return '电脑行动中：到己方回合再记录';
  if (busy || mapPick || blocking()) return '请先完成当前命令';
  if (g.books <= 0) return '本月命令书已用完：下月己方回合再记录';
  return null;
}
function recordProgress() {
  const why = saveBlocked();
  if (why) return toast(`<em>${why}</em>`, 3500);
  return runCommand(saveCity(), '记录');
}
// A record holds the game with this command's 命令书 already spent, as the original; 免费记录 (g.freeSave, an option off
// by default and absent from older records) spends none.
async function saveWithConflict(write) {
  let acceptedConflict, acceptedPending;
  for (let i = 0; i < 3; i++) {
    let conflict, pending;
    const result = await write({ acceptedConflict, acceptedPending, onConflict: (token) => { conflict = token; }, onPending: (value) => { pending = value; } });
    if (result === 'pending' && pending) {
      if (!(await confirmBox('记录写入未完成', '此前的写入尚未确认。继续可能覆盖其中一份记录，确定继续吗？'))) return 'declined';
      acceptedPending = pending.id; acceptedConflict = pending.token; continue;
    }
    if (result !== 'changed' || (conflict !== null && typeof conflict !== 'string')) return result;
    if (!(await confirmBox('记录冲突', '检测到不同版本的记录。继续可能覆盖其中一份，确定继续吗？'))) return 'declined';
    acceptedConflict = conflict;
  }
  return 'changed';
}
const writeRecord = async ({ n, token }) => {
  const game = g, free = !!g.freeSave;
  let original, snapshot;
  try { original = JSON.stringify(game); snapshot = JSON.parse(original); } catch { return { result: 'failed', free }; }
  if (!free) snapshot.books--;
  const result = await saveWithConflict((options) => G.saveChecked(game, n, token, { ...options, snapshot, isCurrent: () => g === game && JSON.stringify(g) === original }));
  return { result, free };
};
const recordWriteError = (result) => ({ changed: '记录已改变，请重新选择', cancelled: '本局状态已改变，请重新记录', busy: '记录正在使用，请稍后再试',
  unavailable: '当前环境暂不能安全写入记录', pending: '记录有未完成的写入，请稍后再试', newer: '记录来自更新版本，不能覆盖',
  'wrong-scenario': '记录不属于当前游戏版本' }[result] ?? '记录失败：浏览器存储不可用或已满');
const SLOT_NAMES = '一二三四五六七八九十';
const stamp = (t) => { if (!t) return '旧版记录'; const d = new Date(t), p = (n) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`; };
const recordLine = (s) => `${s.year}年${s.month + 1}月 · ${G.recordOfficerName(s,s.factions[s.player].ruler)} · ${G.citiesOf(s, s.player).length}城`;
const recordName = (n) => n === 'quick' || n == null ? '快捷存档' : `记录${SLOT_NAMES[n - 1]}`;
const recordAt = (n) => n === 'quick' ? G.loadQuick({preview:true}) : G.load(n,{preview:true});
// 'load' picks a filled slot to resume; 'save' picks any slot to write, and asks before overwriting another record.
function pickSlot(mode, list, current = null) {
  const rows = list.map((s, i) => ({ s, n: i + 1, token: mode === 'save' ? (s ? G.loadedSlotToken(s) : G.slotToken(i + 1)) : null, newer: G.futureSlot(i + 1) }));
  if (mode === 'load') rows.unshift({ s: G.loadQuick({preview:true}), n: 'quick' });
  return modal(mode === 'save' ? '记录' : '读取记录', (close) => [
    mode === 'save' ? h('p', {}, g.freeSave ? '选择记录位置（免费记录：不消耗命令书）' : '选择记录位置（消耗一张命令书，与原版相同）') : null,
    h('div', { class: 'slots' }, rows.map(({ s, n, token, newer }) => h('button', { class: `btn slot ${s ? '' : 'empty'} ${n === current ? 'on' : ''}`, disabled: (mode === 'load' && !s) || (mode === 'save' && newer),
      onclick: async () => {
        if (mode === 'save') {
          if (token === undefined) return toast('<em>无法读取记录，请检查浏览器存储</em>', 3500);
          if (G.slotToken(n) !== token) return toast('<em>记录已改变，请重新选择</em>', 3500);
          if (token !== null && !G.currentSlot(g, n, token) && !(await confirmBox('覆盖记录', `${recordName(n)}（${s ? recordLine(s) : '无法读取的记录'}）将被覆盖，确定吗？`))) return;
          if (G.slotToken(n) !== token) return toast('<em>记录已改变，请重新选择</em>', 3500);
        }
        close(mode === 'load' ? { n, record: s } : { n, token });
      } },
      h('b', {}, recordName(n)), s ? [h('span', {}, recordLine(s)), h('small', {}, `${s.ageless ? '武将不老 · ' : ''}${s.noWarDeath ? '不战死 · ' : ''}${s.sangu ? '三顾 · ' : ''}${s.warlike ? '电脑好战 · ' : ''}${s.noStudy ? '不能读书 · ' : ''}${s.freeSave ? '免费记录 · ' : ''}${stamp(s.savedAt)}`)] : h('span', {}, newer ? '来自更新版本' : (n === 'quick' && G.hasQuick()) || (mode === 'save' && token != null) ? '无法读取' : '空')))),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消'))]);
}

// Loading during a campaign starts the page over and opens the record on boot: the running month (AI turns,
// a war, its 白兵 and their timers) ends with the page, so nothing from the old game can write into the new one.
const LOAD_KEY = G.scenarioKey('haou-hd2d-load');
let quickLoading = false, quickCostExplained = false;
async function restartWithRecord(n, rec, { alwaysConfirm = false } = {}) {
  const token = suspendToken(), held = peekSuspend(token);
  const loss = g ? (inWar() ? '当前战斗和未记录的进度将丢失。' : '当前未记录的进度将丢失。') : '';
  const warLoss = held ? `中断的${cityName(held.war.city)}之战（第${held.field.day}日）也将放弃。` : '';
  if ((g || held || alwaysConfirm) && !(await confirmBox('读取记录', `读取${recordName(n)}（${recordLine(rec)} · ${stamp(rec.savedAt)}）？${loss}${warLoss}`))) return;
  // Another tab may have replaced the record while the confirmation was open. Never discard the game to
  // load a different record from the one the player just saw and approved.
  const current = recordAt(n);
  if (!current || JSON.stringify(current) !== JSON.stringify(rec)) return toast('<em>记录已改变，请重新选择</em>', 3500);
  if (suspendToken() !== token) return toast('<em>中断战斗已改变，请重新读档</em>', 3500);
  // Carry the exact record through the fade/reload; the shared slot can change after confirmation.
  // The suspended battle is not removed until that snapshot has been read and validated at the new boot.
  const pending = { kind: n, record: rec, backup: G.restored(rec), held: held ? token : 'null' };
  try { sessionStorage.setItem(LOAD_KEY, JSON.stringify(pending)); } catch { return toast('<em>无法读取记录</em>'); }
  await fade(true); location.reload();
}
async function loadRecord() {
  const list = G.saves();
  if (!list.some(Boolean) && !G.loadQuick({preview:true})) return toast(Array.from({ length: G.SLOTS }, (_, i) => G.futureSlot(i + 1)).some(Boolean)
    ? '<em>记录来自更新版本，当前版本无法读取</em>' : '<em>还没有记录</em>');
  const pick = await pickSlot('load', list, g?.slot);
  if (!pick) return;
  await restartWithRecord(pick.n, pick.record);
}
async function quickRecord() {
  if (!g) return toast('<em>进入游戏后才能快捷存档</em>');
  const why = saveBlocked(); if (why) return toast(`<em>${why}</em>`, 3500);
  if (!mapCalm()) return toast('<em>请先完成当前动作</em>', 3000);
  await runCommand(saveCity(), '快捷记录');
}
async function quickLoad() {
  if (quickLoading || (starting && document.body.dataset.screen === 'title')) return;
  const screen = document.body.dataset.screen;
  if (blocking() || $('#fade.on') || $('.banner')) return toast('<em>请先完成当前动作</em>', 3000);
  if (screen === 'title') { if (!$('.tt.done, .tt.instant, .tt.menu-on')) return; }
  else if (screen === 'strategy') { if (!g || !mapCalm()) return toast('<em>请在己方回合完成当前命令后读档</em>', 3000); }
  else if (screen === 'war') { if (suspendBlocked()) return toast('<em>请在我军回合完成当前动作后读档</em>', 3000); }
  else return toast('<em>现在不能快捷读档</em>', 3000);
  const rec = G.loadQuick({preview:true});
  if (!rec) return toast(G.hasQuick() ? '<em>快捷存档已损坏或来自更新版本</em>' : '<em>还没有快捷存档</em>', 3500);
  quickLoading = true;
  try { await restartWithRecord('quick', rec, { alwaysConfirm: true }); } finally { quickLoading = false; }
}
// Leaving also starts the page over, for the same reason, with the title's opening skipped as on the way back from
// 记录编辑. Nothing is left until the player says so: 取消, Esc, a failed record and backing out of the slots all stay.
async function backToTitle() {
  const why = saveBlocked();
  const act = await modal('回到标题', (close) => [
    h('p', {}, '未记录的进度会丢失。确定回到标题画面吗？'),
    why ? h('p', { class: 'hint' }, `现在不能先记录：${why}`) : null,
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消'),
      h('button', { class: 'btn', onclick: () => close('leave') }, '不记录，回到标题'),
      why ? null : h('button', { class: 'btn primary', onclick: () => close('save') }, '先记录'))]);
  if (!act) return;
  if (act === 'save') {
    const choice = await pickSlot('save', G.saves(), g.slot); if (!choice) return;
    const { result } = await writeRecord(choice);
    if (result === 'declined') return;
    if (result !== 'saved') return toast(`<em>${recordWriteError(result)}，仍在本局</em>`, 3500);
  }
  try { sessionStorage.setItem('hd2d-title-seen', '1'); } catch {}
  await fade(true); location.reload();
}
async function pendingLoad() {
  let raw = null;
  try { raw = sessionStorage.getItem(LOAD_KEY); } catch { return null; }
  if (!raw) return null;
  const discardPending = () => { try { if (sessionStorage.getItem(LOAD_KEY) === raw) sessionStorage.removeItem(LOAD_KEY); } catch {} };
  // A pending slot number from an older version still opens normally after upgrading the game.
  if (raw === 'quick' || /^[1-8]$/.test(raw)) {
    discardPending();
    const state = raw === 'quick' ? G.loadQuick() : G.load(Number(raw));
    return state ? { state, keepSuspend: false } : null;
  }
  let pending; try { pending = JSON.parse(raw); } catch { discardPending(); return null; }
  if (!(pending?.kind === 'quick' || (Number.isInteger(pending?.kind) && pending.kind >= 1 && pending.kind <= G.SLOTS)) || typeof pending.held !== 'string') { discardPending(); return null; }
  const state = G.loadSnapshot(pending.record, { quick: pending.kind === 'quick', backup: !!pending.backup });
  if (!state) { discardPending(); return null; }
  // Another page may replace a numbered slot at any point after confirmation. The confirmed snapshot
  // remains playable, but its next write to any occupied slot must be explicitly approved again.
  if (pending.kind !== 'quick') state.slot = null;
  return { state, keepSuspend: true, pendingRaw: raw, expectedHeld: pending.held, source: pending.kind };
}

let titleSeen = (() => { try { const v = sessionStorage.getItem('hd2d-title-seen') === '1'; sessionStorage.removeItem('hd2d-title-seen'); return v; } catch { return false; } })(); // back from 记录编辑
async function title() {
  document.body.dataset.screen = 'title'; g = null; sel = null;
  try {
    const demo = G.newGame(4, 1, 7); strategy.refresh(demo); strategy.select(null);
    setMode(strategy);
  } catch (error) { console.error('标题背景地图初始化失败', error); }
  audio.playBgm('bgm-title');
  clear();
  const list = G.saves(), quick = G.loadQuick({preview:true}), auto = PHONE ? G.loadAuto({preview:true}) : null; // auto: what a page the phone threw away left behind (自动续玩 below)
  const records = [...list, quick, auto].filter(Boolean), saved = G.latest(records), count = records.filter((r) => r !== auto).length;
  const token = suspendToken(), held = peekSuspend(token);
  // The opening (arrow, flash, band) plays once per visit; coming back from 选择君主 shows the finished title.
  const screen = createTitle({ audio, intro: !titleSeen, sys: sysButtons(),
    menu: [held ? h('button', { class: 'btn', onclick: (e) => {
        if (starting || e.currentTarget.disabled) return;
        e.currentTarget.disabled = true; audio.unlock();
        if (suspendToken() !== token) { title(); return toast('<em>中断战斗已改变，请重新选择</em>', 3500); }
        begin(held.g, true, held, { resumeToken: token });
      } }, '继续战斗',
        h('small', {}, `${cityName(held.war.city)}之战 · 第${held.field.day}日 · ${held.g.year}年${held.g.month + 1}月 · ${G.recordOfficerName(held.g,held.g.factions[held.g.player].ruler)}`)) : null,
      saved ? h('button', { class: 'btn', onclick: () => { audio.unlock(); begin(saved, true); } }, saved.auto ? '继续上次' : '继续记录', h('small', {}, `${saved.auto ? '离开时的进度' : recordName(saved.slot)} · ${saved.year}年${saved.month + 1}月 · ${G.recordOfficerName(saved,saved.factions[saved.player].ruler)}`)) : null,
      (count > 1 || (saved?.auto && count > 0)) ? h('button', { class: 'btn', onclick: async () => {
        if (starting || blocking()) return;
        audio.unlock(); const pick = await pickSlot('load', list, saved.slot); if (!pick) return;
        const current = recordAt(pick.n);
        if (!current || JSON.stringify(current) !== JSON.stringify(pick.record)) return toast('<em>记录已改变，请重新选择</em>', 3500);
        begin(pick.record, true);
      } }, '读取记录') : null,
      h('button', { class: 'btn', onclick: () => { if (!starting) { audio.unlock(); setup(); } } }, '新的征程')],
    footnote: [h('p', {}, '原作《三国志II 霸王的大陆》© 1992 NAMCO · 以FC日版规则为准 · 立绘由AI生成 · ' +
        (audio.sets.length > 1 ? `曲目可在「☰ 系统 → 曲目」切换 ${audio.sets.map((t) => t.label).join('／')}` : `音乐：${audio.sets[0]?.label ?? '合成音'}`))] });
  titleSeen = true;
  root().append(screen.el);
  if (!checkedOnStart && window.desktopControls?.checkUpdate && preference(AUTO_UPDATE_CHECK) === '1') {
    checkedOnStart = true;
    void window.desktopControls.checkUpdate().then(result => {
      if (result?.newer && document.body.dataset.screen === 'title') toast(`已发布 ${result.latest}，可通过「系统 → 检查更新」查看。`, 5500);
    }).catch(() => { /* 启动检查失败时仍可在系统中手动重试。 */ });
  }
}

async function setup() {
  clear(); document.body.dataset.screen = 'setup'; audio.playBgm('bgm-select');
  const savedOptions = (() => { try { return JSON.parse(localStorage.getItem('hd2d-setup-options') || '{}'); } catch { return {}; } })();
  let level = 1, ruler = null, cheat = false, ageless = savedOptions?.ageless === true, noWarDeath = savedOptions?.noWarDeath === true, sangu = savedOptions?.sangu === true, freeSave = savedOptions?.freeSave === true, warlike = savedOptions?.warlike === true, noStudy = savedOptions?.noStudy === true;
  const saveOptions = () => { try { localStorage.setItem('hd2d-setup-options', JSON.stringify({ ageless, noWarDeath, sangu, freeSave, warlike, noStudy })); } catch {} };
  const levels = h('div', { class: 'levels' });
  const keep = (box, draw) => { const i = [...box.children].indexOf(document.activeElement); draw(); if (i >= 0) box.children[i]?.focus(); };
  // LEVEL 1 also offers the original's 秘技 (G.maxRulerCity); it only applies while LEVEL 1 is chosen.
  // The original rings 98×3 the frame the 秘技 goes in (bank9 $DB30; original-audio-trace/cheat.json), not a victory phrase.
  const setCheat = (on) => { cheat = on; if (on) { level = 0; audio.sfx('sfx-chime'); } keep(levels, drawLevels); paintWarlike(); };
  const drawLevels = () => levels.replaceChildren(...['LEVEL 1', 'LEVEL 2', 'LEVEL 3'].map((t, i) => h('div', { class: `panel level ${level === i ? 'on' : ''}`, 'aria-pressed': level === i ? 'true' : 'false', ...pressable(() => { level = i; keep(levels, drawLevels); paintWarlike(); }) },
    h('b', {}, t), h('span', { class: 'lv-name' }, ['初阵', '群雄', '霸王'][i]), h('small', {}, ['收入较多，电脑190年起进攻', '标准难度', '收入较少，电脑开局即进攻'][i]),
    i === 0 ? h('button', { class: `cheat ${cheat && level === 0 ? 'on' : ''}`, 'aria-pressed': cheat && level === 0 ? 'true' : 'false', title: '原版秘技：选君主时按住START输入↑↓←→三次。君主所在城的金、米、人口、土地、后备兵为9999，产业999，防灾、统治、宝为99',
      onclick: (e) => { e.stopPropagation(); setCheat(!(cheat && level === 0)); }, onkeydown: (e) => e.stopPropagation() },
      h('i', {}), '秘技 · 君主城金米9999') : null)));
  drawLevels();
  const agelessBtn = h('button', { class: `cheat opt${ageless ? ' on' : ''}`, 'aria-pressed': String(ageless),
    title: '原版：武将到史实卒年后一年比一年易病逝，六年后必逝。开启后各势力武将都不会因年老病逝（战死、斩首照旧）。游戏中也可在「☰ 系统」切换。',
    onclick: () => { ageless = !ageless; agelessBtn.classList.toggle('on', ageless); agelessBtn.setAttribute('aria-pressed', String(ageless)); saveOptions(); } },
    h('i', {}), '武将不老 · 不会因年老病逝');
  const noDeathBtn = h('button', { class: `cheat opt${noWarDeath ? ' on' : ''}`, 'aria-pressed': String(noWarDeath),
    title: '原版：体力归零的武将阵亡　不战死：白兵、单挑和计略的致命伤改为被俘并恢复体力至30；电脑战争中的伤亡改为被俘，君主也恢复体力至30（不超过上限）。君主无路可退时优先被俘，无法安置时下野。病逝由武将不老控制；游戏中也可在「☰ 系统」切换。',
    onclick: () => { noWarDeath = !noWarDeath; noDeathBtn.classList.toggle('on', noWarDeath); noDeathBtn.setAttribute('aria-pressed', String(noWarDeath)); saveOptions(); } },
    h('i', {}), '武将不战死 · 体力归零改为被俘');
  const sanguBtn = h('button', { class: `cheat opt${sangu ? ' on' : ''}`, 'aria-pressed': String(sangu),
    title: '原版：人才是否出仕看搜索结果与他心向的君主　三顾：某城的下一位人才可寻访时，在该城第3次搜索他必定出仕，不论他心向哪位君主。只对玩家的搜索有效；游戏中也可在「☰ 系统」切换。',
    onclick: () => { sangu = !sangu; sanguBtn.classList.toggle('on', sangu); sanguBtn.setAttribute('aria-pressed', String(sangu)); saveOptions(); } },
    h('i', {}), '三顾模式 · 第3次搜索必定出仕');
  const warlikeBtn = h('button', { class: `cheat opt${warlike ? ' on' : ''}`, 'aria-pressed': String(warlike),
    title: WARLIKE_TIP,
    onclick: () => { warlike = !warlike; paintWarlike(); saveOptions(); } });
  const paintWarlike = () => {
    warlikeBtn.classList.toggle('on', warlike);
    warlikeBtn.setAttribute('aria-pressed', String(warlike));
    warlikeBtn.replaceChildren(h('i'), `电脑好战 · ${warlikeName(level)}`);
  };
  paintWarlike();
  const noStudyBtn = h('button', { class: `cheat opt${noStudy ? ' on' : ''}`, 'aria-pressed': String(noStudy),
    title: '原版：智力80以下的武将可在学问所学习，电脑也会让武将学习　不能读书：敌我武将都不能读书提高智力，城市菜单的「学问所」变灰。游戏中也可在「☰ 系统」切换。',
    onclick: () => { noStudy = !noStudy; noStudyBtn.classList.toggle('on', noStudy); noStudyBtn.setAttribute('aria-pressed', String(noStudy)); saveOptions(); } },
    h('i', {}), '武将不能读书 · 敌我都不能学习');
  const freeSaveBtn = h('button', { class: `cheat opt${freeSave ? ' on' : ''}`, 'aria-pressed': String(freeSave),
    title: '原版：每次记录消耗一张命令书　免费：记录不消耗命令书。游戏中也可在「☰ 系统」切换。',
    onclick: () => { freeSave = !freeSave; freeSaveBtn.classList.toggle('on', freeSave); freeSaveBtn.setAttribute('aria-pressed', String(freeSave)); saveOptions(); } },
    h('i', {}), '免费记录 · 存档不消耗命令书');
  // Phone: a switch's full explanation is its tooltip on a desktop; here a tap on it shows the same text for a while.
  // It drops down from under the row of switches (over the heading and the top of the rulers), so the switches stay in sight.
  const optNote = PHONE ? h('div', { class: 'setup-note', 'aria-live': 'polite' }) : null;
  let optNoteT = 0;
  if (PHONE) for (const b of [agelessBtn, noDeathBtn, sanguBtn, warlikeBtn, noStudyBtn, freeSaveBtn]) b.addEventListener('click', () => {
    optNote.replaceChildren(h('p', { onclick: () => optNote.replaceChildren() }, h('b', {}, b.classList.contains('on') ? '已开启　' : '已关闭　'), b.title));
    clearTimeout(optNoteT); optNoteT = setTimeout(() => optNote.replaceChildren(), 6000);
  });
  // The original input as a hidden shortcut: ↑↓←→ three times on this screen turns the 秘技 on.
  const code = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], typed = [];
  const onCode = (e) => {
    if (!levels.isConnected) return removeEventListener('keydown', onCode);
    typed.push(e.key); if (typed.length > 12) typed.shift();
    if (typed.length === 12 && typed.every((k, i) => k === code[i % 4])) { typed.length = 0; if (!(cheat && level === 0)) { setCheat(true); toast('<strong>秘技成立：君主所在城 金米全满</strong>'); } }
  };
  addEventListener('keydown', onCode);
  const rulers = h('div', { class: 'rulers' });
  const passiveNote = D.rulerPassives ? h('p', { class: 'hint setup-passive', 'aria-live': 'polite' }, '选择君主后查看其被动技能。') : null;
  const start = h('button', { class: 'btn primary', disabled: true, style: { fontSize: '20px', padding: '10px 40px', letterSpacing: '8px' }, onclick: () => { if (start.disabled) return; start.disabled = true; const ng = G.newGame(ruler.faction, level, undefined, { ruler: ruler.officer }); if (cheat && level === 0) G.maxRulerCity(ng); if (ageless) ng.ageless = true; if (noWarDeath) ng.noWarDeath = true; if (sangu) ng.sangu = true; if (freeSave) ng.freeSave = true; ng.warlikeTiers = true; if (warlike) ng.warlike = true; if (noStudy) ng.noStudy = true; begin(ng, false); } }, '开始');
  const factionOrder = [...[4, 2, 3, 1, 6, 5, 0], ...D.factions.slice(7).map((f) => f.id)];
  const choices = factionOrder.flatMap((faction) => [D.factions[faction].ruler,
    ...(D.rulerCandidates ?? []).filter((candidate) => candidate.faction === faction).map((candidate) => candidate.officer)].map((officer) => ({ faction, officer })));
  const drawRulers = () => rulers.replaceChildren(...choices.map(({ faction: f, officer }) => {
    const fac = D.factions[f], cs = D.cities.filter((c) => c.faction === f), offs = cs.reduce((a, c) => a + c.officers.length, 0);
    const o = D.officers[officer], on = ruler?.faction === f && ruler?.officer === officer;
    return h('div', { class: `panel ruler ${on ? 'on' : ''}`, style: { '--c': colorOf(f) }, 'aria-pressed': on ? 'true' : 'false', title: on ? '再次点击开始' : `选择${name(officer)}`,
      ...pressable(() => { if (on) return start.click(); ruler = { faction: f, officer }; start.disabled = false; start.textContent = `${name(officer)} · 出征`;
        if (passiveNote) {
          const p = describeRulerPassive(o, D.enhancedRulerPassives, D.campaignRules, D.focusedRulerPassives, D.battleRulerPassives), w = D.equipment[o.weapon];
          passiveNote.textContent = `君主被动 · ${p.name}：${p.text}${w?.exclusiveRuler === officer ? `；专属武器：${w.name}（攻${w.atk}）` : ''}`;
        }
        keep(rulers, drawRulers); }) },
      figure(officer), h('i', { class: 'chip' }),
      h('div', { class: 'meta' }, h('b', {}, name(officer)),
        h('div', { class: 'rstat' }, h('span', {}, '武', h('em', {}, o.war)), h('span', {}, '智', h('em', {}, o.int)), h('span', {}, '德', h('em', {}, o.virtue))),
        h('small', {}, `${cs.length}城 · ${offs}将${officer === fac.ruler ? '' : ` · ${name(fac.ruler)}势力`}`), h('small', { class: 'towns' }, cs.map((c) => cityName(c.id)).join(' · '))));
  }));
  drawRulers();
  root().append(sysButtons(), files.titleArt ? h('div', { class: 'title-art', style: { backgroundImage: `url(${files.titleArt})`, position: 'fixed', filter: 'blur(3px) brightness(.55)' } }) : null, h('div', { class: 'setup' },
    h('h2', {}, '选择难度'), levels, h('div', { class: 'setup-opts' }, agelessBtn, noDeathBtn, sanguBtn, warlikeBtn, noStudyBtn, freeSaveBtn), optNote, h('h2', {}, '选择君主'), passiveNote, rulers,
    h('div', { class: 'setup-foot' }, h('button', { class: 'btn', onclick: title }, '返回'), start)));
}

// ---------- Game ----------
// resume: a suspended war (src/core/suspend.js) to take up first; its game keeps its seed, as it never stopped.
let starting = false;
async function begin(state, loaded, resume = null, options) {
  if (starting) return;
  starting = true;
  try { await beginGame(state, loaded, resume, options); }
  finally { starting = false; }
}
async function beginGame(state, loaded, resume, { keepSuspend = false, notice = null, pendingRaw = null, expectedHeld = null, source = state.slot, resumeToken = null } = {}) {
  const autoAtStart = G.autoToken();
  // 确认先于初始化，实际放弃战斗须等记录可玩，避免读档失败将两份进度一起丢失。
  if (!resume && !keepSuspend) {
    expectedHeld = await confirmLeaveSuspend();
    if (expectedHeld === false) return title();
  }
  delete state.auto;
  quickCostExplained = false;
  let resumeNotice = '战斗恢复失败，可从标题重试';
  const resumeFailed = async (error) => {
    console.error('中断战斗恢复失败', error);
    warCtx = null;
    warNav?.dispose(); warNav = null;
    war?.dispose?.(); war = null;
    await title(); await fade(false);
    toast(`<em>${resumeNotice}</em>`, 6000);
  };
  try {
    focusedFaction = null; strategy.focusTerritoryFaction(null);
    g = loaded && !resume && !new URLSearchParams(location.search).has('fixedseed') ? G.reseed(state) : state;  // ?fixedseed: replay a record exactly
    G.registerClones(g);
    if (resume?.war.raid && !registerRaidTemplates(g, resume.war)) throw new Error('无效的守城中断名册');
    await fade(true);
    document.body.dataset.screen = 'strategy';
    setMode(strategy); strategy.refresh(g); sel = null; playerPose = null;
    hud.log = [];  // the log belongs to this game: not to one finished or left before it (title → 继续记录 after an ending)
    resetFormations(); // the formations deployed last belong to this game too (src/tacticalhud.js)
    strategy.resetView(); strategy.focusCity(g.factions[g.player].city);
    hud(); audio.playBgm('bgm-strategy');
  } catch (error) {
    if (resume) return resumeFailed(error);
    // An unexpected initialization failure must not strand the player in a reload loop or discard a battle.
    try { if (pendingRaw && sessionStorage.getItem(LOAD_KEY) === pendingRaw) sessionStorage.removeItem(LOAD_KEY); } catch {}
    console.error('战役初始化失败', error);
    await title(); await fade(false);
    toast(`<em>${loaded ? '读取失败' : '开始战役失败'}，已返回标题，可重试${peekSuspend() ? '；中断战斗仍保留' : ''}</em>`, 6000);
    return;
  }
  // A confirmed load remains recoverable until its snapshot has initialized. Only then can the exact
  // suspended battle that was approved for removal be discarded, under the same lock as other tabs.
  if (!resume && expectedHeld != null) {
    const result = expectedHeld === 'null' ? (peekSuspend() ? 'changed' : 'none') : await withSuspendLock(() => dropSuspend(expectedHeld), { legacyFallback: !pendingRaw });
    if (result === 'changed') notice = '中断战斗已改变，已为您保留';
    else if (result !== 'dropped' && result !== 'none') notice = '中断战斗未能放弃，已为您保留';
    if (!keepSuspend && expectedHeld !== 'null' && notice) {
      await title(); await fade(false);
      toast(`<em>${notice}，请重新选择</em>`, 3500);
      return;
    }
    try { if (pendingRaw && sessionStorage.getItem(LOAD_KEY) === pendingRaw) sessionStorage.removeItem(LOAD_KEY); } catch {}
  }
  if (!resume) {
    G.dropAuto(autoAtStart);
    const notices = [];
    if (loaded && G.restored(state)) notices.push(`${recordName(source)}已损坏，读取的是这一格上一次的记录`);
    if (notice) notices.push(notice);
    if (notices.length) toast(`<em>${notices.join('；')}</em>`, 6000);
    await fade(false); // a resumed war fades in on its own field (fieldWar)
  }
  if (!loaded) await message('出征', `${g.year}年，天下大乱。${name(g.factions[g.player].ruler)}于${cityName(g.factions[g.player].city)}起兵，志在一统${G.unificationGoal()}。<br>每月君主领取<b>命令书</b>，按占城数发放；用尽即结束本月行动。<br>进度<b>不会自动保存</b>：在己方城市选「城 → 记录」，或「☰ 系统 → 记录进度」存档（消耗一张命令书）。`, g.factions[g.player].ruler);
  if (loaded) g.endTurn = false;
  try {
    if (resume) await resumeWar(resume, async () => {
      const result = await withSuspendLock(() => dropSuspend(resumeToken), { legacyFallback: true });
      if (result !== 'dropped') {
        if (result === 'changed' || result === 'newer') resumeNotice = '中断战斗已改变，请重新选择';
        throw new Error(resumeNotice);
      }
      resumeToken = null;
      G.dropAuto(autoAtStart);
    });
    await G.run(g, io);
  } catch (e) {
    if (resumeToken !== null) return resumeFailed(e);
    console.error(e); await message('错误', String(e.stack || e));
  }
  await ending();
}

// Phone: the log box is put away (src/phone.css); each line shows as a toast instead, and the whole log is under ☰ 系统.
const log = (html) => {
  const box = $('.logbox'), row = h('p', { html }), fold = box?.querySelector('.logfold');
  if (fold) fold.after(row); else box?.prepend(row);
  if (PHONE && !/^<small|^\s*$/.test(html)) toast(html, 2400);
};
const bookPips = () => h('span', { class: 'books' }, Array.from({ length: G.books(g, g.player) }, (_, i) => h('i', { class: i < G.books(g, g.player) - g.books ? 'used' : '' })));
let mapFocus = false, focusedFaction = null;
let collapsedLog = preference('hd2d-log-collapsed') === '1';
function toggleFactionFocus(faction) {
  focusedFaction = focusedFaction === faction ? null : faction;
  strategy.focusTerritoryFaction(focusedFaction);
  for (const button of $$('.legend [data-faction]')) button.setAttribute('aria-pressed', String(Number(button.dataset.faction) === focusedFaction));
}
function toggleLog(event) {
  collapsedLog = !collapsedLog; preference('hd2d-log-collapsed', collapsedLog);
  const button = event.currentTarget;
  button.setAttribute('aria-expanded', String(!collapsedLog));
  button.textContent = collapsedLog ? '展开消息' : '收起消息';
  button.parentElement.classList.toggle('collapsed', collapsedLog);
}
function toggleMapFocus() {
  mapFocus = !mapFocus; document.body.classList.toggle('map-focus', mapFocus);
  const b = $('.mapfocusbtn'); b?.classList.toggle('on', mapFocus); b?.setAttribute('aria-pressed', String(mapFocus)); if (b) b.textContent = mapFocus ? '展开' : '简洁';
  placeStrategyHud();
}

function hud() {
  if (!g || document.body.dataset.screen !== 'strategy') return;
  if (focusedFaction != null && g.factions[focusedFaction]?.ruler == null) {
    focusedFaction = null;
    strategy.focusTerritoryFaction(null);
  }
  // Once the player's faction has fallen (its ruler cleared) there is no realm to show; ending() takes over.
  if (g.factions[g.player].ruler == null) { clear(); root().append(sysButtons()); return; }
  const pf = g.player, mine = G.holdingsOf(g, pf), towns = G.citiesOf(g, pf);
  const sum = (k) => mine.reduce((a, c) => a + c[k], 0);
  const troops = mine.reduce((a, c) => a + G.troopsOf(g, c), 0);
  const turnF = g.current;
  invalidateCityIntel(g);
  const compact = compactMap(g);
  if (focusedFaction != null && g.factions[focusedFaction]?.ruler == null) {
    focusedFaction = null; strategy.focusTerritoryFaction(null);
  }
  clear();
  root().append(
    sysButtons(),
    h('div', { class: 'panel topbar' },
      h('span', { class: 'date' }, `${g.year}年 ${g.month + 1}月`, h('span', { class: `season s${Math.floor(g.month / 3)}`, title: `${MONTH_NAMES[g.month]}　${WEATHER_OF(g.month)}` }, SEASON_OF(g.month), h('small', {}, WEATHER_OF(g.month)))),
      h('span', { class: 'who' }, h('i', { class: 'dot', style: { background: colorOf(turnF ?? pf) } }), turnF === pf ? `${name(g.factions[pf].ruler)}的回合` : turnF == null ? '准备中' : `${factionName(turnF)}军行动中`),
      turnF === pf ? h('span', { class: 'who' }, '命令书', bookPips(), h('b', {}, g.books)) : null,
      h('span', { class: 'res' }, h('span', {}, '城 ', h('b', {}, towns.length)), h('span', {}, '将 ', h('b', {}, mine.reduce((a, c) => a + c.officers.length, 0))),
        h('span', { 'data-k': '兵' }, '兵 ', h('b', {}, troops)), h('span', { 'data-k': '金' }, '金 ', h('b', {}, sum('gold'))), h('span', { 'data-k': '米' }, '米 ', h('b', {}, sum('rice')))),
      h('span', { class: 'tbtns' }, h('button', { class: `btn roadsbtn ${strategy.roadsOn ? 'on' : ''}`, 'aria-pressed': String(strategy.roadsOn), title: '道路总览：加亮全部道路，城名全部常显（G）', 'data-pad': 'view', onclick: toggleRoads }, '道路', h('kbd', { class: 'pad-only' })),
      h('button', { class: `btn terrbtn ${strategy.territoryOn ? 'on' : ''}`, 'aria-pressed': String(strategy.territoryOn), title: '势力范围：按归属给地面着色', onclick: toggleTerritory }, '势力'),
      h('button', { class: 'btn wikibtn', title: '人物志：查询武将的所属、所在与出仕来历（R）', 'data-pad': 'x', onclick: () => roster() }, '人物志', h('kbd', { class: 'pad-only' }))),
      turnF === pf ? h('span', { class: 'pad-record-hints' }, ...padRecordHints()) : null),
    // Log and faction standings share one column so the standings never float loose when the log is short.
    h('div', { class: `rightcol${compact ? ' compact-map' : ''}` },
      h('div', { class: `panel logbox${compact && collapsedLog ? ' collapsed' : ''}` }, compact ? h('button', { class: 'btn logfold', 'aria-expanded': String(!collapsedLog), onclick: toggleLog }, collapsedLog ? '展开消息' : '收起消息') : null,
        ...(hud.log || []).slice(-40).reverse().map((x) => h('p', { html: x }))),
      h('div', { class: 'panel legend' }, ...g.factions.filter((f) => f.ruler != null).sort((a, b) => G.citiesOf(g, b.id).length - G.citiesOf(g, a.id).length).map((f) =>
        h(compact ? 'button' : 'div', { class: `lg ${f.id === g.player ? 'me' : ''} ${f.id === g.current ? 'now' : ''}`, title: `${factionName(f.id)}：${G.citiesOf(g, f.id).length}城${f.id === g.current ? '（行动中）' : ''}`,
          ...(compact ? { 'data-faction': f.id, 'aria-pressed': String(focusedFaction === f.id), onclick: () => toggleFactionFocus(f.id) } : {}) }, avatar(f.ruler), h('i', { style: { background: colorOf(f.id) } }),
          h('span', {}, factionName(f.id)), h('b', {}, G.citiesOf(g, f.id).length), g.factions[g.player].alliance[f.id] ? h('em', {}, '盟') : null)))),
  );
  if (sel != null) cityPanel(sel);
  if (turnF === pf && !g.over) root().append(h('div', { class: 'endturn' }, h('button', { class: 'btn', 'data-pad': 'y-hold', onclick: endTurn }, '结束本月行动', h('kbd', { class: 'pad-only' }))));
  placeStrategyHud();
}
// The strategy HUD's panels make way for each other at any window size (feedback D47, 2026-11-12: at the 1024×600 the
// desktop window allows, the dock covered the end of the city panel's officer rows). The city panel and the columns on
// the right start under the top bar however many rows it wraps to; the dock stays centred where it can, else slides
// right into the room between the city panel and 结束本月行动; only when even that is too narrow does the city panel
// stop short of the dock, its roster scrolling. Widths are measured, as the dock's changes with the page and the pad.
const visibleRect = (el) => (el && el.getClientRects().length ? el.getBoundingClientRect() : null);
const hudWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => placeStrategyHud()) : null;
let hudWatched = [];
function placeStrategyHud() {
  if (document.body.dataset.screen !== 'strategy') return;
  const GAP = 10, EDGE = 12, W = innerWidth;
  const bar = $('.topbar'), panel = $('.citypanel'), dock = $('.dock'), end = $('.endturn');
  const els = [bar, panel, dock, end].filter(Boolean);
  if (hudWatch && (els.length !== hudWatched.length || els.some((e, i) => e !== hudWatched[i]))) { hudWatch.disconnect(); for (const e of els) hudWatch.observe(e); hudWatched = els; }
  const top = visibleRect(bar);
  if (top) document.body.style.setProperty('--hud-top', `${Math.round(top.bottom + 12)}px`); else document.body.style.removeProperty('--hud-top');
  if (panel) panel.style.maxHeight = '';
  if (PHONE) { if (dock) dock.style.left = ''; return; } // src/phone.css places the dock and its list
  const d = visibleRect(dock);
  if (!d) return;
  const p0 = visibleRect(panel), p = p0 && p0.bottom > d.top - GAP ? p0 : null, e = visibleRect(end), half = d.width / 2;
  const lo = (p ? p.right + GAP : EDGE) + half, hi = (e && e.bottom > d.top ? e.left - GAP : W - EDGE) - half;
  const fits = lo <= hi, x = fits ? Math.min(Math.max(W / 2, lo), hi) : Math.min(Math.max(W / 2, EDGE + half), Math.max(EDGE + half, hi));
  const scale = interfaceScale.value;
  dock.style.left = `${Math.round(x / scale)}px`;
  if (!fits && p) panel.style.maxHeight = `${Math.max(160, Math.floor((d.top - GAP - p.top) / scale))}px`;
  placeFly();
}
// The open command list (commandDock) stands over its group's button where it can: within the screen, right of the city
// panel and left of the log and the standings where they reach down to it (rather over those two than over the officers'
// numbers, where both cannot be kept clear). Its notch stays on the button. The still of a command goes on the side with
// room for it, the left first, and is left out where neither has.
function placeFly() {
  const dock = $('.dock'), fly = dock && $('.acts', dock), on = dock && $('.tabs .btn.on', dock);
  if (PHONE || !fly || fly.hidden || !on || !dock.getClientRects().length) return;
  const scale = interfaceScale.value;
  const GAP = 10, EDGE = 12, STILL = 346 * scale, d = dock.getBoundingClientRect(), o = on.getBoundingClientRect(), w = fly.offsetWidth * scale;
  const cx = o.left + o.width / 2, y1 = d.top - 12 * scale, y0 = y1 - fly.offsetHeight * scale, reaches = (r) => r && r.bottom > y0 && r.top < y1;
  let lo = EDGE, hi = innerWidth - EDGE;
  const p = visibleRect($('.citypanel')); if (reaches(p)) lo = Math.max(lo, p.right + GAP);
  for (const el of $$('.rightcol > *')) { const r = visibleRect(el); if (reaches(r)) hi = Math.min(hi, r.left - GAP); }
  const left = Math.round(hi - lo < w ? lo : Math.min(Math.max(cx - w / 2, lo), hi - w));
  fly.style.setProperty('--fly-x', `${(left - d.left) / scale - dock.clientLeft}px`);
  fly.style.setProperty('--fly-caret', `${Math.round(Math.min(Math.max((cx - left) / scale, 16), fly.offsetWidth - 16))}px`);
  const pv = $('.cmd-preview', fly), onLeft = left - lo >= STILL, onRight = hi - (left + w) >= STILL;
  pv?.classList.toggle('flip', !onLeft && onRight); pv?.classList.toggle('none', !onLeft && !onRight);
}
addEventListener('resize', () => placeStrategyHud());
hud.log = [];
function addLog(x) { hud.log.push(x); if (hud.log.length > 80) hud.log.shift(); log(x); }

// 欣赏模式 (feedback F07, 2026-11-02: to listen to the music over the map): the HUD, the city tags and the hover tip go,
// the map still turns, zooms and pans. Only on the player's own turn on the 战略地图 with nothing open, where nothing
// moves on by itself; it gives way at once if a dialog, another screen or someone else's turn comes up all the same, so
// the 命令书 and the date are never out of sight while anything can happen. Clicks on the map pick nothing meanwhile.
let scenic = null;
const canScenic = () => !!g && mode === strategy && document.body.dataset.screen === 'strategy' && g.current === g.player && !!endPlayer && !commandOpen();
function setScenic(on) {
  if (on === !!scenic || (on && !canScenic())) return;
  document.body.classList.toggle('scenic', on);
  strategy.scenic?.(on);
  if (on) {
    $('#tip').hidden = true; strategy.highlight(null); strategy.select(null);
    scenic = h('button', { class: 'btn scenic-exit', title: '恢复界面（V 或 Esc）', onclick: () => setScenic(false) }, '退出欣赏', h('kbd', { 'data-glyph': 'l3' }, 'V'));
    document.body.append(scenic); setTimeout(() => scenic?.classList.add('dim'), 3000);
  } else {
    scenic.remove(); scenic = null;
    if (sel != null) strategy.select(sel);
  }
}
const scenicStillFits = () => document.body.dataset.screen === 'strategy' && mode === strategy && g?.current === g?.player && !blocking();

// 道路 overview (T15): every road lit and every city tag solid, until turned off again.
function toggleRoads() {
  strategy.roads(!strategy.roadsOn);
  preference('hd2d-roads', strategy.roadsOn);
  const b = $('.roadsbtn'); b?.classList.toggle('on', strategy.roadsOn); b?.setAttribute('aria-pressed', String(strategy.roadsOn));
}
function toggleTerritory() {
  strategy.territory(!strategy.territoryOn);
  preference('hd2d-territory', strategy.territoryOn);
  const b = $('.terrbtn'); b?.classList.toggle('on', strategy.territoryOn); b?.setAttribute('aria-pressed', String(strategy.territoryOn));
}

async function mapOverview() {
  if (!g || busy || mapPick || blocking() || document.body.dataset.screen !== 'strategy') return;
  const current = g, selected = await modal('城池与关隘总览', (close) => {
    const filter = h('select', { 'aria-label': '筛选据点' },
      ...[['all', '全部'], ['mine', '己方'], ['enemy', '敌方'], ['neutral', '无主'], ['front', '己方前线']].map(([value, label]) => h('option', { value }, label)));
    const list = h('div', { class: 'map-overview-list' });
    const draw = () => {
      const f = filter.value, player = current.player;
      const match = (c) => {
        if (f === 'mine') return c.faction === player;
        if (f === 'neutral') return c.faction === NONE;
        if (f === 'enemy') return c.faction !== player && c.faction !== NONE && !current.factions[player].alliance[c.faction];
        if (f === 'front') return c.faction === player && G.roads(c.id).some((n) => {
          const owner = current.cities[n].faction;
          return owner !== player && owner !== NONE && !current.factions[player].alliance[owner];
        });
        return true;
      };
      const cities = current.cities.filter(match);
      list.replaceChildren(...(cities.length ? cities.map((c) => {
        const mine = c.faction === player, troops = mine ? G.troopsOf(current, c) : 0;
        const warnings = mine ? [!troops ? '兵力空虚' : '', troops && c.rice < Math.floor(troops * 4 / 1000) * 30 ? '军粮不足' : '',
          !G.isPass(c.id) && c.gov < 50 ? '统治偏低' : '', !G.isPass(c.id) && c.disaster < 50 ? '防灾偏低' : ''].filter(Boolean) : [];
        return h('button', { class: 'btn', onclick: () => close(c.id) },
          h('b', {}, `${cityName(c.id)}${G.isPass(c.id) ? ' · 关隘' : ''}`),
          h('small', {}, `${G.factionName(current, c.faction)} · ${!compactMap(current) || cityIntel(current, c, NONE) ? `${c.officers.length}将${mine ? ` · ${troops}兵` : ''}` : '未侦察'}`),
          warnings.length ? h('small', { class: 'overview-warning' }, warnings.join(' · ')) : null);
      }) : [h('p', { class: 'hint' }, '没有符合条件的据点')]));
    };
    filter.addEventListener('change', draw); draw();
    return [h('div', { class: 'map-overview-filter' }, h('label', {}, '显示 ', filter), h('span', { class: 'hint' }, '选择据点后定位到地图')), list,
      h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '关闭'))];
  }, { wide: true, light: true });
  if (selected == null || g !== current || busy || mapPick || blocking() || document.body.dataset.screen !== 'strategy') return;
  onCity(selected); strategy.focusCity(selected); keepClear(selected);
}

// D53 (猫污染@devblog): a city the mouse picks is kept where it can be seen: if it or its tag would sit under the HUD (its own panel
// included, measured once it is up) or near the window's edge, the map slides the least that brings it clear, at the turn, tilt and
// distance the player left it at; one already clear stays put, so picking cities side by side never sets the map swimming.
// A single change of where the view is going: a drag meanwhile simply carries on from it, nothing holds the city or springs back.
function keepClear(cid) {
  requestAnimationFrame(() => {
    if (mode !== strategy || sel !== cid || drag || mapPick || !strategy.screenAtRest) return;
    const p = strategy.screenAtRest(cid); if (p.off) return;
    const now = strategy.screenOfCity(cid), t = strategy.tagOf?.(cid)?.getBoundingClientRect();
    const box = { x0: p.x - 60, x1: p.x + 60, y0: p.y - 25, y1: p.y + 40 }; // its ring and model round the spot
    if (t?.width && !now.off) { const ox = p.x - now.x, oy = p.y - now.y; box.x0 = Math.min(box.x0, t.left + ox); box.x1 = Math.max(box.x1, t.right + ox); box.y0 = Math.min(box.y0, t.top + oy); box.y1 = Math.max(box.y1, t.bottom + oy); }
    const shift = clearShift(box, $$('#ui .panel, #ui .endturn, .sysmenu-btn').map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height), innerWidth, innerHeight);
    if (shift && (shift[0] || shift[1])) strategy.nudge(cid, ...shift);
  });
}
// The least shift [sx, sy] that takes box clear of every rect and inside the window (a margin round each), or null if none does:
// out past one side of what it overlaps, then, from there, past whatever that put it over.
function clearShift(box, rects, w, h, pad = 12, edge = 32) {
  const hits = (s) => rects.filter((r) => box.x1 + s[0] > r.left - pad && box.x0 + s[0] < r.right + pad && box.y1 + s[1] > r.top - pad && box.y0 + s[1] < r.bottom + pad);
  const inside = (s) => [Math.max(0, edge - box.x0 - s[0]) || Math.min(0, w - edge - box.x1 - s[0]), Math.max(0, edge - box.y0 - s[1]) || Math.min(0, h - edge - box.y1 - s[1])];
  const fits = (s) => box.x0 + s[0] >= edge - 0.5 && box.x1 + s[0] <= w - edge + 0.5 && box.y0 + s[1] >= edge - 0.5 && box.y1 + s[1] <= h - edge + 0.5;
  const all = [];
  let front = [[0, 0]];
  for (let round = 0; round < 3; round++) {
    const next = [];
    for (const s of front) {
      const e = inside(s); next.push([s[0] + e[0], s[1] + e[1]]);
      for (const r of hits(s)) next.push([r.left - pad - box.x1, s[1]], [r.right + pad - box.x0, s[1]], [s[0], r.top - pad - box.y1], [s[0], r.bottom + pad - box.y0]);
    }
    all.push(...front); front = next;
  }
  all.push(...front);
  return all.filter((s) => fits(s) && !hits(s).length).sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0] ?? null;
}

function onCity(cid) {
  if (scenic) return;
  if (mapPick) { if (cid != null && mapPick.cids.has(cid)) mapPick.done(cid); return; }
  if (!g || document.body.dataset.screen !== 'strategy' || blocking() || busy) return;
  // Phone: every slide of the map starts as a possible tap, and a tap on open country put the city, its panel and its commands away.
  // There it only closes the open command list; another city is still chosen by tapping it.
  if (PHONE && cid == null && sel != null) { commandDock.close?.(); return; }
  sel = cid; strategy.select(cid); hud();
}

// 搜索 never reveals who is left to find; the city remembers only what the player's own searches turned up,
// so an empty city is not searched again by mistake and a fruitful one is not forgotten.
function noteSearch(cid, what) { (g.searched ||= {})[cid] = { at: g.year * 12 + g.month, what }; }
function searchNote(cid) {
  const s = g.searched?.[cid]; if (!s) return null;
  return h('p', { class: 'hint searchnote' }, `上次搜索　${Math.floor(s.at / 12)}年${(s.at % 12) + 1}月：${s.what}`);
}

// 登场情报 (N22): how much the 人物志 and the city panel tell about where officers come from. 'seen' (default)
// covers officers already in play; 'all' opens every 搜索 queue and arrival; 'off' keeps the original's silence.
const TALENT_MODES = { off: '关', seen: '已登场', all: '全部' };
let talentMode = (() => { try { return localStorage.getItem('hd2d-talent'); } catch { return null; } })();
if (!TALENT_MODES[talentMode]) talentMode = 'seen';
function setTalentMode(m) {
  talentMode = m; try { localStorage.setItem('hd2d-talent', m); } catch {}
  refreshTalentNote();
}
function refreshTalentNote() {
  const panel = $('.citypanel'); // refresh in place, so the open 系统 menu stays open
  if (panel && sel != null && $('.stats', panel)) { $('.talentnote', panel)?.remove(); const n = talentNote(sel); if (n) $('.roster', panel).before(n); }
}
const debutShown = (id) => talentMode === 'all' || (talentMode === 'seen' && g.officers[id].status !== G.UNAPPEARED);

// Where an officer came from, and (still to come) what he is waiting for.
function debutText(id) {
  const d = G.debutInfo(id);
  if (d.kind === 'initial') return `开局 · ${cityName(d.city)}`;
  if (d.kind === 'phantom') return '流落自王莆';
  if (d.kind === 'search') return `${cityName(d.city)}搜索${talentMode === 'all' ? (d.priority ? ' 优先' : ` 第${G.searchOrder(g, d.city).indexOf(id) + 1}`) : ''}`;
  return `自动出仕 · ${factionName(d.faction)}军`;
}
function waitText(id) {
  const d = G.debutInfo(id);
  if (d.kind === 'auto' && g.factions[d.faction].ruler == null) return ['势力已灭', 'bad'];
  if (d.priority && g.year < d.year) return [`${d.year}年起优先`, ''];
  const list = d.kind === 'search' ? G.searchOrder(g, d.city) : G.joinQueue(d.faction), head = G.queueHead(g, list);
  if (head?.id !== id) return [`前有 ${list.slice(0, list.indexOf(id)).filter((i) => g.officers[i].status === G.UNAPPEARED).length} 人`, ''];
  if (!head.ready) return [`${d.year}年起`, ''];
  if (d.kind === 'search') return g.cities[d.city].officers.length >= 10 ? ['城已满10人', 'bad'] : ['可寻访', 'go'];
  const c = g.cities[g.factions[d.faction].city];
  return c.faction === d.faction && c.officers.length < 10 ? ['即将出仕', 'go'] : ['都城已满', 'bad'];
}

// One line under the city's numbers: what 搜索 can still turn up here (opens the 人物志 on this city).
function talentNote(cid) {
  if (talentMode === 'off') return null;
  const t = G.cityTalent(g, cid), c = g.cities[cid], parts = [];
  if (talentMode === 'all') {
    if (t.head) {
      const pf = G.debutInfo(t.head.id).prefer, lean = pf != null && pf !== c.faction ? `（心向${factionName(pf)}）` : '';
      parts.push(t.head.ready ? `可寻访 <b>${name(t.head.id)}</b>${lean}` : `<b>${name(t.head.id)}</b> ${D.officers[t.head.id].year}年起可寻访${lean}`);
      if (t.left > 1) parts.push(`其后尚有 ${t.left - 1} 人`);
    } else parts.push('已无人才可寻访');
  } else parts.push(!t.head ? '已无人才可寻访' : t.head.ready ? '城中似有<b>贤才</b>可寻访' : '眼下无人可寻访');
  if (t.head?.ready && t.full) parts.push('<span class="bad">城已满10人，寻不到人</span>');
  else if (t.head?.ready && g.sangu) parts.push(`三顾 ${g.visits?.[t.head.id] || 0}/${G.SANGU_VISITS}`);
  if (t.ronin.length) parts.push(`附近在野 ${t.ronin.slice(0, 3).map(name).join('、')}${t.ronin.length > 3 ? ` 等${t.ronin.length}人` : ''}`);
  return h('p', { class: 'hint talentnote', title: '打开人物志，查看与此城有关的武将', ...pressable(() => roster({ city: cid })) },
    h('span', { class: 'k' }, '人才'), h('span', { class: 'parts' }, ...parts.map((x) => h('span', { html: x }))), h('span', { class: 'go' }, '人物志 ›'));
}

// 人物志: every officer in one table — search by name, filter by state, faction and city, sort by column.
// opts.city: start filtered to one city (its officers now, and in 'seen'/'all' those who came or will come from it).
const STATES = [['all', '全部'], [G.SERVING, '仕官'], [G.RONIN, '在野'], [G.UNAPPEARED, '未登场'], [G.DEAD, '已故']];
async function roster({ city = null } = {}) {
  const f = { q: '', st: 'all', fac: 'all', city: city ?? 'all' };
  let sortBy = null;
  const statusOf = (id) => g.officers[id].status;
  const placeOf = (id) => { const o = g.officers[id]; return o.status === G.SERVING ? G.officerCity(g, id)?.id ?? null : o.status === G.RONIN ? o.loc : null; };
  const debutCity = (id) => G.debutInfo(id).city ?? null;
  const rank = (id) => { const st = statusOf(id), fc = G.factionOf(g, id); return st === G.SERVING ? (fc === g.player ? 0 : 1 + fc) - (G.isRuler(g, id) ? 0.5 : 0) : st === G.RONIN ? 10 : st === G.UNAPPEARED ? 20 : 30; };
  const COLS = [
    ['武', (id) => g.officers[id].war], ['智', (id) => g.officers[id].int], ['德', (id) => g.officers[id].virtue],
    ['体力上限', (id) => G.maxHp(g.officers[id], id)],
    ['登场', (id) => -D.officers[id].year, (id) => (debutShown(id) ? `${D.officers[id].year}年` : '—'), () => talentMode !== 'off'],
  ];
  const visible = (id) => statusOf(id) !== G.UNAPPEARED || talentMode === 'all';
  const all = g.officers.map((o) => o.id).filter(visible); // the record's cast, 阿会喃 copies included
  const counts = Object.fromEntries(STATES.map(([k]) => [k, k === 'all' ? all.length : all.filter((id) => statusOf(id) === k).length]));
  const hidden = g.officers.length - all.length;
  const table = h('table', { class: 'otable wikitable' }), total = h('span', { class: 'hint count' });
  const chips = h('div', { class: 'tabs wikistates' }), fsel = h('select', { 'aria-label': '势力', onchange: (e) => { f.fac = e.target.value; draw(); } },
    h('option', { value: 'all' }, '全部势力'), ...g.factions.map((x) => h('option', { value: x.id }, `${factionName(x.id)}${x.ruler == null ? '（已灭）' : ''}`)));
  const csel = h('select', { 'aria-label': '城市', onchange: (e) => { f.city = e.target.value === 'all' ? 'all' : Number(e.target.value); draw(); } },
    h('option', { value: 'all' }, '全部城市'), ...D.cities.map((c) => h('option', { value: c.id, selected: c.id === city ? true : null }, cityName(c.id))));
  const q = h('input', { type: 'search', placeholder: '武将名', 'aria-label': '查找武将', oninput: (e) => { f.q = e.target.value.trim(); draw(); } });
  const draw = () => {
    chips.replaceChildren(...STATES.filter(([k]) => counts[k] || k === f.st).map(([k, t]) => h('button', { class: `btn ${f.st === k ? 'on' : ''}`, onclick: () => { f.st = k; draw(); } }, t, h('small', {}, counts[k]))));
    let ids = all.filter((id) => (f.st === 'all' || statusOf(id) === f.st)
      && (f.fac === 'all' || (statusOf(id) === G.SERVING && G.factionOf(g, id) === Number(f.fac)) || (statusOf(id) === G.UNAPPEARED && G.debutInfo(id).faction === Number(f.fac)))
      && (f.city === 'all' || placeOf(id) === f.city || (debutShown(id) && debutCity(id) === f.city))
      && (!f.q || name(id).includes(f.q) || D.officers[id].jp?.includes(f.q) || D.officers[id].courtesy?.includes(f.q)));
    ids = sortBy == null ? ids.sort((a, b) => rank(a) - rank(b) || D.officers[a].year - D.officers[b].year || a - b)
      : ids.sort((a, b) => COLS[sortBy][1](b) - COLS[sortBy][1](a) || a - b);
    const cols = COLS.filter((c) => !c[3] || c[3]());
    table.replaceChildren(
      h('thead', {}, h('tr', {}, h('th', { class: 'nm' }, '武将'), ...cols.map((c) => { const i = COLS.indexOf(c); return h('th', { class: sortBy === i ? 'on' : '', title: `按${c[0]}排序`, ...pressable(() => { sortBy = sortBy === i ? null : i; draw(); }) }, c[0]); }),
        h('th', { class: 'tx' }, '所属'), h('th', { class: 'tx' }, '所在'), talentMode !== 'off' ? h('th', { class: 'tx' }, '来历') : null)),
      h('tbody', {}, ...ids.map((id) => {
        const st = statusOf(id), fc = G.factionOf(g, id), at = placeOf(id), d = G.debutInfo(id);
        const wait = st === G.UNAPPEARED ? waitText(id) : null;
        return h('tr', { class: st === G.DEAD ? 'dead' : st === G.UNAPPEARED ? 'yet' : '', 'data-id': id, ...pressable(() => officerCard(id, { preview: true })) },
          h('td', { class: 'nm' }, avatar(id), name(id), G.isRuler(g, id) ? h('em', {}, '君主') : null),
          ...cols.map((c) => h('td', {}, c[2] ? c[2](id) : c[1](id))),
          h('td', { class: 'tx' }, st === G.SERVING ? h('span', { class: 'fac' }, h('i', { class: 'dot', style: { background: colorOf(fc) } }), factionName(fc))
            : h('span', { class: 'dim' }, { [G.RONIN]: '在野', [G.UNAPPEARED]: '未登场', [G.DEAD]: '已故' }[st])),
          h('td', { class: 'tx' }, at != null ? cityName(at) : '—'),
          talentMode !== 'off' ? h('td', { class: 'tx src' }, debutShown(id) ? debutText(id) : '—',
            wait ? h('em', { class: wait[1] }, wait[0]) : null,
            debutShown(id) && d.prefer != null ? h('small', {}, `心向${factionName(d.prefer)}`) : null) : null);
      })));
    if (!ids.length) table.append(h('tbody', {}, h('tr', { class: 'none' }, h('td', { colspan: 9 }, '没有符合条件的武将'))));
    total.innerHTML = `共 <b>${ids.length}</b> 人${hidden ? `　另有 ${hidden} 人尚未登场${talentMode === 'all' ? '' : '（系统菜单「登场情报」设为「全部」可查看）'}` : ''}`;
  };
  draw();
  await modal('人物志', (close) => h('div', { class: 'wiki' },
    h('div', { class: 'wikibar' }, chips, h('span', { style: { flex: 1 } }), q, fsel, csel),
    h('div', { class: 'otable-wrap' }, table),
    h('div', { class: 'foot' }, total, h('span', { style: { flex: 1 } }), h('span', { class: 'hint' }, '点选武将查看详情　点表头排序'), h('button', { class: 'btn', onclick: () => close() }, '关闭'))), { wide: true });
}

function cityStats(c) {
  const army = compactMap(g) ? [['武将', c.officers.length], ['正规军', G.troopsOf(g, c)]] : [];
  if (G.isPass(c.id)) return h('div', { class: 'stats' }, ...[['金', c.gold], ['米', c.rice], ['宝', c.treasure], ...army].map(([k, v]) => h('div', { 'data-k': k }, h('span', {}, k), h('b', {}, v))));
  return h('div', { class: 'stats' },
    ...[['金', c.gold], ['米', c.rice], ['宝', c.treasure], ['人口', c.pop * 100], ['土地', c.land], ['产业', c.industry], ['统治', c.gov], ['防灾', c.disaster], ['预备兵', c.reserve], ...army]
      .map(([k, v]) => h('div', { 'data-k': k }, h('span', {}, k), h('b', {}, v))));
}

function cityPanel(cid) {
  if (cid !== tabCity) { tab = '城'; tabOpen = false; cmdFocus = null; tabCity = cid; } // the command menu's group, and its list closed (below)
  const c = g.cities[cid], dc = D.cities[cid], own = c.faction === g.player, f = D.cities[cid].facilities;
  const showDetail = cityIntel(g, c, NONE), compact = compactMap(g);
  const ruler = c.faction !== NONE ? g.factions[c.faction].ruler : null;
  const panel = h('div', { class: 'panel citypanel' },
    h('header', {}, h('h2', {}, cityName(cid)), G.cityOrigName(cid) ? h('span', { class: 'hint origname' }, `原版 ${G.cityOrigName(cid)}`) : null, G.isPass(cid) ? h('span', { class: 'hint' }, '关隘') : null, h('span', { class: 'owner', style: { background: colorOf(c.faction) } }, factionName(c.faction)),
      (!compact || showDetail) && ruler != null && c.officers.includes(ruler) ? h('span', { class: 'hint' }, '君主所在') : null,
      h('button', { class: `btn mapfocusbtn ${mapFocus ? 'on' : ''}`, 'aria-pressed': String(mapFocus), title: '简洁地图：收起城市详情与势力列表，保留命令', onclick: (e) => { e.stopPropagation(); toggleMapFocus(); } }, mapFocus ? '展开' : '简洁')),
    showDetail ? cityStats(c) : h('p', { class: 'hint city-intel', style: { padding: '8px 14px' } }, compact ? '未侦察。使用「侦察」可查看城中兵力和武将。' : PHONE ? `敌方城市：${c.officers.length}将，兵 ${G.troopsOf(g, c)}。使用「侦察」可查看详细情报。` : '敌方城市。使用「侦察」可查看详细情报。'),
    h('div', { class: 'facs' }, ...[['weapons', '武器屋'], ['school', '学问所'], ['market', compact ? '市集' : '米市'], ['hospital', '医馆']].filter(([k]) => f[k]).map(([key, t]) =>
      h('i', {}, compact && key === 'market' ? `${t} · 买${dc.rice_rate[1]}／卖${dc.rice_rate[0]}` : t)),
      !compact && dc.rice_rate[1] ? h('i', {}, `米价 买${dc.rice_rate[1]}/卖${dc.rice_rate[0]}`) : null),
    G.isPass(cid) ? h('p', { class: 'hint pass-note' }, '关隘可驻军、储存补给，不计城数和税收；君主驻守时，土地、统治和预备兵被动不生效。') : null,
    own && !G.isPass(cid) ? searchNote(cid) : null,
    showDetail && !G.isPass(cid) ? talentNote(cid) : null,
    // With the pad, the way from the menu to these rows is not to be guessed (feedback D62, 2026-11-14): told above them.
    own && !PHONE && c.officers.length ? h('p', { class: 'roster-tip hint' }, ...padText((k) => `命令分组上推 ← 选武将，${k('a')} 看资料`)) : null,
    h('div', { class: 'roster' }, ...(showDetail ? c.officers : []).map((id, i) => officerRow(g, id, {
      extra: [id === ruler ? '君主' : i === 0 ? '太守' : '', officerTroopLabel(D, g, id)].filter(Boolean).join(' · '),
      onclick: () => officerCard(id),
    }))),
    mapPick?.inspect && !c.officers.length ? h('p', { class: 'hint scout-empty' }, '这座城没有武将。') : null,
  );
  root().append(panel);
  if (own && g.current === g.player && !g.over && !mapPick?.inspect) root().append(commandDock(cid));
}

// Officer sheet: portrait, attribute meters (0–100), troops, gear.
// Experience as the original shows it (raw / 50, research/experience-evidence.md) with the next level's mark,
// so a player can see who is close to a level; 等级 8 is the last.
const expText = (o) => o.level >= 8 ? `${Math.floor(o.exp / 50)}（满级）` : `${Math.floor(o.exp / 50)}／${D.rules.level_exp[o.level - 1] / 50}`;
// One officer's particulars: the 人物志 card, and the 白兵 / 单挑 资料, where `live` carries the battle's own 体力 and
// soldiers (written back to the record only when the battle ends) and `foot` is left out.
function officerSheet(id, { live = null, foot = null } = {}) {
  const o = g.officers[id], d = D.officers[id], eq = D.equipment, f = live?.faction ?? G.factionOf(g, id), w = eq[o.weapon], a = eq[24 + o.armor];
  const hp = live?.hp ?? o.hp, soldiers = live?.soldiers ?? o.soldiers;
  const strategies = abilityStrategyIds(D,g,id).map((skillId) => abilityStrategy(D,g,strategySpecs(D,g).find((skill) => skill.id === skillId))).filter(Boolean);
  const duelSkill = abilityDuel(D,g,id), famous = famousLabel(D,g,id);
  const strategyText = (skill) => {
    const effects = [skill.soldiers ? `损兵${skill.soldiers}` : '', skill.hp ? `伤体力${skill.hp}` : '', skill.stop ? `限制移动${skill.stop}日` : '', skill.rice ? `损米${skill.rice}` : ''].filter(Boolean);
    const conditional = g.campaignRules === true ? { fortress:'中央城格施策额外损兵25', frontier:'目标距己方主将两格内额外限制移动1日', interdict:'目标兵力至少400时额外损米30' }[skill.effectProfile] : null;
    return `${skill.name}（机动力${skill.cost}；${effects.join('、')}${conditional ? `；${conditional}` : ''}${skill.maxUses ? `；每场${skill.maxUses}次` : ''}）`;
  };
  const rulerFaction = g.factions.find((fac) => fac.ruler === id)?.id;
  const passive = rulerFaction == null ? null : G.rulerPassive(g, rulerFaction);
  const personal = officerPassive(D, g, id);
  const relations = live ? [] : officerRelationships(D, g).filter(r => r.from === id || r.to === id);
  const mainTroop = officerMainTroop(D, g, id), specialty = mainTroop?.current ?? officerSpecialty(D, g, id);
  const troopLabel = officerTroopLabel(D, g, id, mainTroop), targetTroop = SPECIAL_TROOPS[officerTroopType(D, g, id)];
  const nextTroop = targetTroop && targetTroop !== specialty ? `；${targetTroop.level}级可用${targetTroop.name}` : '';
  const meter = (k, v, max = 100, cls = '') => h('div', { class: `meter ${cls}` }, h('span', {}, k), h('div', { class: 'track' }, h('i', { style: { width: `${Math.max(0, Math.min(100, (100 * v) / max))}%` } })), h('b', {}, max === 100 ? v : `${v}/${max}`));
  return h('div', { class: 'ocard' },
    face(id),
    h('div', { class: 'ocard-info' },
      live ? h('h4', { class: 'ocard-name' }, name(id)) : null,
      h('div', { class: 'ocard-tags' },
        live?.side ? h('span', { class: `tagc ocard-side ${live.mine ? 'me' : 'foe'}` }, `${live.mine ? '我军' : '敌军'} · ${live.side === 'a' ? '攻方' : '守方'}`) : null,
        o.status === G.SERVING ? h('span', { class: 'owner', style: { background: colorOf(f) } }, o.raidEnemy ? (g.raidBattle?.kind === 'pirate' ? '海贼' : '山贼') : factionName(f)) : h('span', { class: 'owner' }, { [G.RONIN]: '在野', [G.UNAPPEARED]: '未登场', [G.DEAD]: '已故' }[o.status]),
        G.isRuler(g, id) ? h('span', { class: 'tagc' }, '君主') : null, famous ? h('span', { class: 'tagc' }, famous) : null,
        troopLabel ? h('span', { class: 'tagc main-troop' }, `${mainTroop ? '主兵种' : '兵种'} · ${troopLabel}`) : null,
        h('span', { class: 'tagc' }, `${o.army}军`), h('span', { class: 'tagc' }, `等级 ${o.level}`)),
      meter('体力', hp, G.maxHp(o, id), hp < G.maxHp(o, id) / 2 ? 'low' : ''), meter('武力', o.war, 100, 'war'), meter('智力', o.int, 100, 'int'), meter('人德', o.virtue, 100, 'vir'), meter('忠诚', o.loyalty, 100, o.loyalty < 60 ? 'low' : 'loy'),
      h('div', { class: 'stats ocard-gear' },
        h('div', {}, h('span', {}, '兵数'), h('b', {}, soldiers)), h('div', {}, h('span', {}, '经验'), h('b', {}, expText(o))),
        h('div', {}, h('span', {}, '武器'), h('b', {}, w ? h('img', { class: 'eqi', src: equipIcon(o.weapon), alt: '' }) : null, `${w?.name ?? '—'}${w?.exclusiveRuler === id ? ' · 专属' : w?.grade ? ` · ${w.grade}级` : ''}`, w ? h('small', {}, ` 攻${w.atk}`) : null)),
        h('div', {}, h('span', {}, '防具'), h('b', {}, a ? h('img', { class: 'eqi', src: equipIcon(24 + o.armor), alt: '' }) : null, `${a?.name ?? '—'}${a?.grade ? ` · ${a.grade}级` : ''}`, a ? h('small', {}, ` 防${a.dfn}`) : null))),
      live ? null : h('p', { class: 'hint' }, d.birthYear != null ? `${d.birthYear}年出生　·　` : '', d.birthCity != null ? `出生于${cityName(d.birthCity)}　·　` : '', `${d.year}年登场`, debutShown(id) ? `　·　${debutText(id)}` : '', o.status === G.UNAPPEARED && talentMode === 'all' ? `　·　${waitText(id)[0]}` : ''),
      !live && d.bio ? h('p', { class: 'hint' }, d.courtesy ? `字${d.courtesy}。` : '', d.bio) : null,
      strategies.length ? h('p', { class: 'hint' }, `战场计略：${strategies.map(strategyText).join('、')}`) : null,
      duelSkill ? h('p', { class: 'hint' }, `单挑技：${duelSkill.name}（命中阈值${duelSkill.hit >= 0 ? '+' : ''}${duelSkill.hit}；伤害${duelSkill.damage}%；每次单挑1次）`) : null,
      mainTroop ? h('p', { class: 'hint' }, `可编入${specialty.name} · ${specialty.text}${specialty !== mainTroop.basic ? `（精锐最多${officerSquadLimit(D, g, id, specialty)}队）` : ''}${nextTroop}`)
        : specialty ? h('p', { class: 'hint' }, `特色兵队：${specialty.name} · ${specialty.text}（当前最多${officerSquadLimit(D, g, id, specialty)}队）${nextTroop}`) : null,
      passive ? h('p', { class: 'hint' }, `君主被动：${passive.name} · ${passive.text}`) : null,
      personal ? h('p', { class: 'hint' }, `人物被动：${personal.name} · ${personal.text}`) : null,
      relations.length ? h('p', { class: 'hint' }, '人物关系：',
        relations.map((r) => `${r.kind} ${name(r.from === id ? r.to : r.from)}`).join('　·　')) : null,
      foot));
}
async function loadPreviewMotion(game, id, scene) {
  const look = G.factionOf(game, id) === game.player ? 'attacker' : 'defender';
  const standing = () => sprites[`officer-${id}`] || sprites[look] || unitTex(look);
  if (scene === 'march') {
    await Promise.all([loadFieldSprites(), loadOfficerMarch([id], game)]);
    return { strip: marchStrip(sprites, game, game.officers[id], look) || { tex: standing() } };
  }
  await Promise.all([loadFieldSprites(), loadOfficerCombatSprite(id, game), loadDuelStrip(look)]);
  // 郭嘉的单挑使用重新绘制的比例，白兵和行军使用各自的格图。
  const personal = scene === 'duel' && id === 24 && officerMotion(id) === 'b-guojia-motion' ? await loadGuoJiaDuel() : undefined;
  const wgrp = G.weaponGroup(game.officers[id].weapon);
  const strip = riderStrip(sprites, game, { id, eq: { wgrp } }, look, personal);
  return { strip: strip || { tex: standing() }, style: equippedWeaponStyle(game, wgrp) };
}
async function showOfficerMotion(id) {
  const game = g, officer = game.officers[id];
  const personal = officerPassive(D, game, id);
  const faction = game.factions.find(fac => fac.ruler === id);
  const ruler = faction ? G.rulerPassive(game, faction.id) : null;
  const summary = [
    [`武器 ${D.equipment[officer.weapon]?.name ?? '—'}`, officerTroopLabel(D, game, id)].filter(Boolean).join(' · '),
    ...[personal, ruler].filter(Boolean).map(({ name, text }) => `${name} · ${text}`),
  ];
  const preview = officerMotionPreview(scene => loadPreviewMotion(game, id, scene), summary);
  try { await modal(`${name(id)} · 动作预览`, close => [preview.element,
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close() }, '关闭'))]); }
  finally { preview.dispose(); }
}
async function officerCard(id, { preview = false } = {}) {
  await modal(name(id), (close) => officerSheet(id, { foot: h('div', { class: 'foot' },
    preview ? h('button', { class: 'btn', onclick: () => showOfficerMotion(id) }, '动作预览') : null,
    h('button', { class: 'btn', onclick: () => close() }, '关闭')) }), { wide: true });
}
// The 白兵 / 单挑 资料 (feedback R09, 2026-11-02; the original's 单挑 menu has it): both generals side by side in the order given
// (tacticalhud.js: the attacker left, the defender right, as they stand on the screen), each marked 我军 / 敌军 and 攻 / 守.
// `factions` maps each general to the house he fights for: a marching army has left its city, so the record alone
// would call him 无主 (feedback 2026-11-07).
function battleProfiles(list, factions = {}) {
  return modal('资料', (close) => [h('div', { class: 'ocard-pair' }, ...list.map(({ id, hp, soldiers, side, mine }) => officerSheet(id, { live: { hp, soldiers, faction: factions[id], side, mine } }))),
    h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => close() }, '返回', h('kbd', { 'data-glyph': 'b' }, 'Esc')))], { wide: true });
}

// ---------- Commands (命令书) ----------
const TABS = { 城: ['开发', '防灾', '搜索', '委任', '记录'], 军: ['出阵', '征兵', '分兵', '移动', '侦察', '任命'], 仓: ['运输', '赏赐', '施舍'], 町: ['买米', '卖米', '卖宝', '病院', '学问所', '武器屋'], 谋: ['同盟', '诱纳', '离间'] };
const CMD_LABEL = { 学问所: '书馆', 武器屋: '铁铺', 移动: '调遣', 施舍: '赈济', 病院: '医馆' };
const DESC = {
  开发: '提高土地、产业或人口；智力影响费用与成效', 防灾: '修筑堤防，减轻洪水与旱灾的损失', 移动: '把武将调往相邻的己方城或空城', 搜索: '在城中寻访人才、金或米', 记录: '保存当前进度',
  出阵: '率军进攻相邻的敌城或空城', 征兵: '每100兵20金，征得的兵进入预备兵', 分兵: '把预备兵分给武将，每将最多1000', 侦察: '消耗一张命令书，连续查看各城情报', 任命: '更换此城的太守',
  运输: '沿己方道路运送金、米、宝', 委任: '每月自动防灾、征兵或储粮', 赏赐: '赏金或赐宝，提高武将忠诚', 施舍: '向百姓发放金米，提高统治度',
  买米: '在米市用金买米', 卖米: '在米市卖米换金', 卖宝: '每件宝物换100金', 病院: '花50金为武将治伤', 学问所: '智力80以下的武将可在此学习', 武器屋: '为武将购买武器与防具',
  同盟: '遣使与他国结盟，或废除现有同盟', 诱纳: '劝诱敌将投奔我军', 离间: '散布流言，降低敌将忠诚',
};
// The command list's rows are one line each: a shorter note where DESC does not fit (it stays the row's tooltip in full).
const NOTE = { 开发: '提高土地、产业或人口', 防灾: '修筑堤防，减轻水旱损失', 征兵: '每100兵20金，进预备兵', 分兵: '把预备兵分给武将', 侦察: '连续查看各城情报', 同盟: '遣使结盟，或废除同盟' };
const FREE = new Set(['分兵', '任命', '委任']);
const freeAct = (a) => FREE.has(a) || (a === '记录' && g.freeSave);
// The switch sits in 系统, which stays open over the dock: only the 记录 row's mark changes (when its list is open).
function markFreeSave() {
  const b = $('.dock .acts .cmd[data-act="记录"]'), mark = b?.querySelector('.free');
  if (g.freeSave && b && !mark) b.append(h('em', { class: 'free' }, '免')); else if (!g.freeSave) mark?.remove();
}
function dispatchRoom(cid, to) {
  const dest = g.cities[to];
  if (dest.faction !== g.player && dest.faction !== NONE) return 0;
  return Math.min(10 - dest.officers.length, g.cities[cid].officers.length - Number(G.mustGuardLastCity(g, cid, to)));
}
// 武将不能读书 is switched the same way, in 系统 over the dock: the 学问所 row (when its list is open) and the 町
// group's dimming follow at once, without drawing the dock again.
function markNoStudy() {
  const cid = tabCity, b = $('.dock .acts .cmd[data-act="学问所"]');
  if (cid == null || !g.cities[cid]) return;
  const why = blocked(cid, '学问所');
  if (b) { b.disabled = !!why; b.title = why ? `${DESC['学问所']}（${why}）` : DESC['学问所']; b.querySelector('small').textContent = why ?? DESC['学问所']; }
  $$('.dock .tabs .btn').find((x) => x.textContent === '町')?.classList.toggle('dim', TABS['町'].every((x) => blocked(cid, x)));
}
// Why a command cannot run here right now (null when it can), so the dock can grey it out up front.
function blocked(cid, act) {
  const c = g.cities[cid], f = D.cities[cid].facilities, [sell, buy] = D.cities[cid].rice_rate;
  const near = (pred) => G.roads(cid).some((n) => pred(g.cities[n]));
  if (G.isPass(cid) && !['移动', '记录', '出阵', '分兵', '侦察', '任命', '运输', '赏赐', '同盟', '诱纳', '离间'].includes(act)) return '关隘不提供此项城市内政';
  if (!freeAct(act) && g.books <= 0) return '命令书已用完';
  switch (act) {
    case '移动': return near((n) => dispatchRoom(cid, n.id) > 0) ? null : '没有可接收武将的相邻据点';
    case '出阵': return near((n) => n.faction !== g.player) ? null : '没有相邻的敌城或空城';
    case '征兵': return G.conscriptMax(c) ? null : '金不足或预备兵已满';
    case '运输': return G.transportRoutes(g, cid).size ? null : '没有连通的己方据点';
    case '买米': return f.market && buy ? null : '此城没有米市';
    case '卖米': return f.market && sell ? (c.rice ? null : '城中无米') : '此城没有米市';
    case '卖宝': return c.treasure ? null : '没有宝物';
    case '病院': return !f.hospital ? '此城没有医馆' : c.officers.some((id) => g.officers[id].hp < G.maxHp(g.officers[id])) ? null : '没有负伤的武将';
    case '学问所': return g.noStudy ? G.NO_STUDY : !f.school ? '此城没有学问所' : c.officers.some((id) => g.officers[id].int < 80) ? null : '没有可以学习的武将';
    case '武器屋': return f.weapons ? null : '此城没有武器屋';
  }
  return null;
}
// The menu page stays put while the same city's HUD is drawn again (after a command, a month), and goes back to 城 for
// another city, however it was chosen: a click, the map, 侦察, a war (feedback R06, 2026-11-02).
// The dock is one row of groups; a group opens its commands in a list above it (方案 2026-11-14). tabOpen: whether that
// list is up. It opens only when asked: closed for a newly chosen city and at the start of a month, and kept through the
// same city's redraws, so a run of commands does not open it again each time.
let tab = '城', tabCity = null, tabOpen = false, cmdFocus = null; // cmdFocus: where the keys were in the menu (commandDock)
// The field last picked for 开发: the picker and the 武将 / 确认 dialogs after it hand the focus back to the 开发
// row, whose still must then be that field's, not always 土地 (feedback 2026-11-07).
let devField = null;
function commandDock(cid) {
  const acts = h('div', { class: 'panel acts', role: 'menu', hidden: true }), tabs = h('div', { class: 'tabs' });
  // Pointing at a command shows a still of its 命令演出 above the dock; the animated scene still plays only
  // when the command is carried out. Hidden with the 演出 switch off and for commands without a scene.
  const frame = h('div', { class: 'vig-frame' }), preview = h('div', { class: 'cmd-preview', 'aria-hidden': 'true' }, frame);
  let want = null;
  const show = async (a) => {
    want = a;
    const scene = vignettesOn() && sceneFor(a, a === '开发' ? devField : undefined), cv = h('canvas');
    if (!scene) return preview.classList.remove('on');
    const text = a === '记录' ? recordText(g.year, g.month, name(g.factions[g.player].ruler)) : undefined;
    if ((await sceneFrame(scene, text ? 2.95 : 1.2, cv, text)) && want === a) { frame.replaceChildren(cv); preview.classList.add('on'); }
  };
  const hide = () => { want = null; preview.classList.remove('on'); };
  // A press anywhere else closes the list: not while a command is being carried out (its dialogs are not "elsewhere",
  // and the focus comes back to its row), nor under a dialog of another kind.
  const outside = (e) => {
    if (!dock.isConnected) return unwatch();
    if (!busy && !layer().lastElementChild && !dock.contains(e.target)) { cmdFocus = null; commandDock.close(); }
  };
  const unwatch = () => removeEventListener('pointerdown', outside, true);
  const names = Object.keys(TABS), tabBtn = (t) => tabs.children[names.indexOf(t)], rows = () => $$('.cmd:not(:disabled)', acts);
  // The groups' buttons are made once, so the one that holds the focus keeps it while its list opens and closes. A press
  // by the keys or the pad (a click without a pointer: detail 0) goes on into the list; the mouse's does not, as the first
  // row's still would come up unasked.
  tabs.append(...names.map((t, i) => h('button', { class: 'btn', 'data-tab': t, title: `${t}（${i + 1}）`, 'aria-haspopup': 'menu', onclick: (e) => commandDock.toggle(t, { focus: e.detail === 0 }) }, t)));
  const draw = () => {
    for (const t of names) {
      const b = tabBtn(t), on = tabOpen && tab === t;
      b.classList.toggle('on', on); b.classList.toggle('dim', TABS[t].every((a) => blocked(cid, a))); b.setAttribute('aria-expanded', String(on));
    }
    // Each row: the command, what it does or (greyed) why it cannot be done here, and 免 where it spends no 命令书.
    acts.replaceChildren(...(tabOpen ? TABS[tab] : []).filter(a => a !== '委任' || advancedBattle(g)).map((a) => {
      const why = blocked(cid, a);
      return h('button', { class: 'cmd', 'data-act': a, role: 'menuitem', disabled: !!why, title: why ? `${DESC[a]}（${why}）` : DESC[a], onclick: () => runCommand(cid, a),
        onmouseenter: () => show(a), onmouseleave: hide, onfocus: () => show(a), onblur: hide },
        h('b', {}, CMD_LABEL[a] ?? a), h('small', {}, why ?? NOTE[a] ?? DESC[a]), freeAct(a) ? h('em', { class: 'free' }, '免') : null);
    }), preview);
    acts.hidden = !tabOpen; acts.setAttribute('aria-label', tab);
    hide(); unwatch(); if (tabOpen) addEventListener('pointerdown', outside, true);
    placeFly();
  };
  // focus: the keys go into the list (its first command that can be done; the group's button when none can).
  commandDock.open = (t, { focus = false } = {}) => { if (!TABS[t]) return; tab = t; tabOpen = true; draw(); if (focus) (rows()[0] ?? tabBtn(t)).focus({ preventScroll: true }); };
  // focus: the keys go back to the group's button.
  commandDock.close = ({ focus = false } = {}) => { if (!tabOpen) return; tabOpen = false; draw(); if (focus) tabBtn(tab).focus({ preventScroll: true }); };
  commandDock.toggle = (t, opts) => tabOpen && tab === t ? commandDock.close(opts) : commandDock.open(t, opts);
  // LB / RB: the group before or after, open, the focus in its list.
  commandDock.cycle = (d) => commandDock.open(names[(names.indexOf(tab) + d + names.length) % names.length], { focus: true });
  // The show plays the same picture large in the middle: the still goes until the player points at a command again
  // (the focus the confirm hands back must not bring it back under or after the show).
  commandDock.hide = hide;
  const dock = h('div', { class: 'panel dock' }, tabs, acts);
  // ↑ ↓ walk the commands that can be done, round the ends; from the group's button (a list the mouse opened) they go
  // into it, ↑ to the row nearest the button.
  dock.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !tabOpen) return;
    const r = rows(), i = r.indexOf(document.activeElement), d = e.key === 'ArrowDown' ? 1 : -1; if (!r.length) return;
    e.preventDefault(); e.stopPropagation();
    r[i < 0 ? (d > 0 ? 0 : r.length - 1) : (i + d + r.length) % r.length].focus({ preventScroll: true });
  });
  // Where the keys are in the menu ('tab:城', or a command's name), for the next drawing of this city's HUD: a command's
  // result draws it all again, and the focus its dialog hands back would be on a button that is gone.
  dock.addEventListener('focusin', (e) => { const b = e.target.closest?.('.cmd, .tabs .btn'); if (b) cmdFocus = b.matches('.cmd') ? b.dataset.act : `tab:${b.dataset.tab}`; });
  commandDock.unwatch?.(); commandDock.unwatch = unwatch; // the dock before this one may have left its listener (no press came to clear it)
  draw();
  // Never under a window: a result told in one (搜索, 同盟, 诱纳…) is up as the HUD is drawn, so the focus waits for it to go.
  const refocus = () => {
    if (!cmdFocus || !dock.isConnected) return;
    if (layer().lastElementChild) { const mo = new MutationObserver(() => { if (!dock.isConnected) mo.disconnect(); else if (!layer().lastElementChild) { mo.disconnect(); queueMicrotask(refocus); } }); mo.observe(layer(), { childList: true }); return; }
    if (document.activeElement && document.activeElement !== document.body) return;
    const b = cmdFocus.startsWith('tab:') ? tabBtn(cmdFocus.slice(4)) : $$('.cmd', acts).find((x) => x.dataset.act === cmdFocus);
    (b && !b.disabled ? b : tabOpen ? tabBtn(tab) : null)?.focus({ preventScroll: true });
  };
  if (cmdFocus) queueMicrotask(refocus);
  return dock;
}

let endPlayer = null, playerPose = null; // playerPose: the strategy view the player last left (strategy.pose()), restored on their next turn
// The command being run (set by runCommand) picks the 命令演出 scene; 开发 passes its field as `sub`.
let curAct = null;
// Book-spending commands play the 命令演出 in the middle of the screen before the HUD shows the new
// numbers; onBook ticks the counter at the halfway beat, as the original does.
// books: how many the command spends (a run of several 开发 or 防灾 spends one each, and shows one picture).
function cmdVignette(caption, cid, sub, onShow, part, books = 1) {
  const text = curAct === '记录' ? recordText(g.year, g.month, name(g.factions[g.player].ruler)) : null;
  return playVignette({ scene: sceneFor(curAct, sub), caption, audio, text, onShow, part, books, onBook: () => {
    for (const pip of [...$$('.topbar .books i:not(.used)')].slice(-books)) pip.classList.add('used', 'burn');
    const n = $('.topbar .books + b'); if (n) n.textContent = Math.max(0, g.books - books);
  } });
}
// voice { title, text = res.msg, who, mood }: the original tells this result in a window, with the speaker's
// face set by the outcome ($00A4, research/assets-music.md). It stands in for the toast, once the picture is done.
async function spend(res, cid, sub, voice) {
  if (!res) return;
  const book = res.ok && !res.noBook;
  // Its phrase, then the theme from the top (T13), from the picture's first frame; with no picture, at once.
  const k = book ? cueFor(curAct, sub) : null, cue = () => { if (k) audio.cue(k); };
  // res.plain: no picture, as the original's 废除同盟.
  // res.part: how far the picture goes when the mission has not (yet) succeeded (src/vignette.js story).
  // res.quiet: the next control appears immediately in the toast's place (侦察's city picker).
  if (book && !res.plain) commandDock.hide?.();
  const shown = book && !res.plain && await cmdVignette(`${cityName(cid)} · ${CMD_LABEL[curAct] ?? curAct}`, cid, sub, cue,
    res.part ?? (res.failed ? 'attempt' : undefined), res.books ?? 1);
  if (!shown) cue();
  addLog(`${cityName(cid)}：${res.msg}`);
  if (book) g.books -= res.books ?? 1;
  strategy.refresh(g); hud();
  if (voice) await message(voice.title, voice.text ?? res.msg, voice.who, voice.mood);
  else if (!res.quiet) toast(res.ok ? `<strong>${res.msg}</strong>` : `<em>${res.msg}</em>`);
}
// Cities are chosen on the map itself, as in the original: the candidates glow, the rest dim, the view
// frames them; a small panel names them too (hover points the city out) and Esc or 取消 backs out.
let mapPick = null;
// required: the pick cannot be put off (a forced retreat), so there is no 取消 and Esc does nothing.
function pickOnMap(title, cids, describe = () => '', { from = null, note = '点选地图上发光的城市', required = false, routes = null, compact = false, inspect = null } = {}) {
  return new Promise((resolve) => {
    strategy.pickMode(cids, from); strategy.frame(from != null ? [...cids, from] : cids);
    const ui = root(), before = document.activeElement, blockedEvents = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu'];
    const collapsible = compact && compactMap(g) && !PHONE;
    let listOverride = false;
    const updateList = () => {
      const mouse = document.body.dataset.input === 'mouse';
      const choosing = names.contains(document.activeElement) || names.querySelector('button:hover');
      const show = !collapsible || listOverride || !mouse || (!names.hidden && !!choosing);
      if (names.hidden === show) {
        if (!show && names.contains(document.activeElement)) toggle.focus({ preventScroll: true });
        names.hidden = !show;
      }
      toggle?.setAttribute('aria-expanded', String(show));
      if (toggle) {
        toggle.hidden = !mouse;
        toggle.textContent = show ? '收起列表' : '选择列表';
      }
    };
    const inputWatch = collapsible ? new MutationObserver(updateList) : null;
    // The HUD remains visible over the map, so it must absorb a click rather than passing it through to a city.
    const blockHud = (e) => {
      if (inspect && e.target.closest('.citypanel :is(header, .roster)') && !e.target.closest('.mapfocusbtn')) return;
      e.preventDefault(); e.stopPropagation();
    };
    const done = (v) => {
      mapPick = null; document.body.classList.remove('picking', 'scouting'); strategy.pickMode(null); strategy.highlight(null); strategy.supplyRoute(null); panel.remove();
      inputWatch?.disconnect();
      removeEventListener('keydown', keys, true); for (const type of blockedEvents) ui.removeEventListener(type, blockHud, true);
      if (before?.isConnected && !before.disabled) before.focus?.({ preventScroll: true }); resolve(v);
    };
    const keys = (e) => {
      if (panel !== layer().lastElementChild) return; // a dialog above the picker gets its own Esc and Tab
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!required) done(null); return; }
      if (e.key === 'Tab') {
        updateList();
        const controls = [...$$('button:not(:disabled)', panel), ...(inspect ? $$('.citypanel .roster [tabindex="0"]') : [])];
        const buttons = controls.filter((b) => b.offsetParent), i = buttons.indexOf(document.activeElement);
        e.preventDefault(); e.stopPropagation();
        if (buttons.length) buttons[e.shiftKey ? (i <= 0 ? buttons.length - 1 : i - 1) : (i + 1) % buttons.length].focus();
        else panel.focus({ preventScroll: true });
      } else if (ui.contains(e.target) && !(inspect && e.target.closest('.citypanel .roster'))) {
        e.preventDefault(); e.stopPropagation(); panel.focus({ preventScroll: true });
      }
    };
    let previewed = null;
    const preview = (c) => {
      if (previewed === c) return;
      previewed = c; strategy.highlight(c); if (routes) strategy.supplyRoute(routes.get(c) ?? null);
    };
    const point = (c) => ({ onmouseenter: () => preview(c), onmouseleave: () => preview(null), onfocus: () => preview(c), onblur: () => preview(null) });
    const choose = inspect ?? done;
    const names = h('div', { class: 'mp-candidates', id: 'map-pick-candidates' }, ...cids.map((c) => {
      const detail = describe(c);
      return h('button', { class: 'btn', onclick: () => choose(c), ...point(c) }, cityName(c), detail ? h('small', {}, detail) : null);
    }));
    const toggle = collapsible ? h('button', { class: 'btn ghost map-list-toggle', 'aria-controls': names.id, onclick: () => { listOverride = names.hidden; updateList(); } }) : null;
    const panel = h('div', { class: 'panel mappick', role: 'dialog', tabindex: '-1', 'aria-label': title },
      h('div', { class: 'mp-head' }, h('h4', {}, title), h('span', { class: 'hint mp-pointer-note' }, note),
        compact && compactMap(g) ? h('span', { class: 'hint mp-pad-note' }, ...padText((key) => `方向键选据点 · ${key('a')} 确定`)) : null),
      h('div', { class: 'chips' }, names, toggle,
        required ? null : h('button', { class: 'btn ghost', onclick: () => done(null) }, inspect ? '结束侦察' : '取消', h('kbd', { 'data-glyph': 'b' }, 'Esc'))));
    mapPick = { cids: new Set(cids), done: choose, preview, inspect }; document.body.classList.add('picking');
    if (inspect) document.body.classList.add('scouting');
    for (const type of blockedEvents) ui.addEventListener(type, blockHud, true);
    layer().append(panel); updateList();
    inputWatch?.observe(document.body, { attributes: true, attributeFilter: ['data-input'] });
    addEventListener('keydown', keys, true); panel.focus({ preventScroll: true });
  });
}
const pickCityMap = (title, cids, describe, compact = false) => pickOnMap(title, cids, describe, { from: sel, compact });
// A scouting session remains open while the player reads a city and its officers. Esc/backdrop returns to
// the city picker; only an explicit 结束侦察 ends the session (and, on the last book, the turn).
async function scoutCity(cid) {
  const c = g.cities[cid], ruler = c.faction !== NONE ? g.factions[c.faction].ruler : null;
  const next = await modal(`侦察：${cityName(cid)}`, (close) => [
    h('p', { class: 'hint' }, `${factionName(c.faction)}　·　${c.officers.length}名武将${c.officers.length ? '　·　点击武将查看详情，滚动可查看全部' : ''}`),
    cityStats(c),
    c.officers.length ? h('div', { class: 'otable-wrap scout-roster' }, officerTable(g, c.officers, {
      onPick: (id) => officerCard(id), extra: (id) => (id === ruler ? '君主' : id === c.officers[0] ? '太守' : null),
    })) : h('p', { class: 'hint' }, '这座城没有武将。'),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(false) }, '结束侦察'),
      h('button', { class: 'btn primary', onclick: () => close(true) }, '继续侦察')),
  ], { wide: true, light: true });
  return next !== false;
}
// 诱纳 / 离间: every enemy officer in one tree — faction, then city, then the officers with their numbers —
// instead of a city list followed by a second list; hovering a city points it out on the map.
const lastDiplomaticTargets = new WeakMap();
function pickEnemyOfficer(act, from) {
  const near = (cid) => (G.roads(from).includes(cid) ? 0 : 1);
  const remembered = lastDiplomaticTargets.get(g)?.[act];
  return modal(`${act}：选择对象`, (close) => {
    const tree = h('div', { class: 'otree' });
    for (const f of g.factions.filter((x) => x.ruler != null && x.id !== g.player)) {
      const cities = G.holdingsOf(g, f.id).filter((c) => c.officers.length).sort((a, b) => near(a.id) - near(b.id));
      if (!cities.length) continue;
      const grp = h('details', { class: 'tf', open: true }, h('summary', {}, h('i', { class: 'dot', style: { background: colorOf(f.id) } }), factionName(f.id), h('small', {}, `${cities.length}${D.expandedMap ? '据点' : '城'} ${cities.reduce((a, c) => a + c.officers.length, 0)}将`)));
      for (const c of cities) {
        const active = c.officers.includes(remembered) && !G.isRuler(g, remembered);
        const details = h('details', { class: 'tc', name: 'diplomacy-city', open: active, onmouseenter: () => strategy.highlight(c.id), onmouseleave: () => strategy.highlight(null) },
          h('summary', {}, cityName(c.id), near(c.id) === 0 ? h('em', {}, '邻接') : null, h('small', {}, `${c.officers.length}将`)));
        const mount = () => {
          if (details.querySelector('table')) return;
          details.append(officerTable(g, c.officers, { selected: active ? new Set([remembered]) : null,
            onPick: (id) => {
              const targets = lastDiplomaticTargets.get(g) ?? {};
              targets[act] = id; lastDiplomaticTargets.set(g, targets); close(id);
            }, extra: (id) => [c.officers[0] === id ? '太守' : null, remembered === id ? '上次' : null].filter(Boolean).join(' · '),
            disabled: (id) => G.isRuler(g, id) ? '君主' : null }));
        };
        details.addEventListener('toggle', () => {
          if (!details.open) return;
          for (const other of tree.querySelectorAll('.tc[open]')) if (other !== details) other.open = false;
          mount();
        });
        if (active) { mount(); requestAnimationFrame(() => details.querySelector('tr.on')?.scrollIntoView({ block: 'nearest' })); }
        grp.append(details);
      }
      tree.append(grp);
    }
    return [h('p', { class: 'hint' }, `${act === '诱纳' ? '劝诱敌将投奔我军' : '散布流言，降低敌将忠诚'}；忠诚越低越容易成功。点表头可排序。`), tree,
      h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消'))];
  }, { wide: true, light: true }).finally(() => strategy.highlight(null));
}
// The shared 是/否 before a command spends its book (`$D5BD`): 取消 costs nothing.
const sure = (act, text) => confirmBox(act, `${text}（消耗一张命令书）`);
// Who carried each command out last in each city (`${cid}:${act}` → officer id): the list opens on him, marked 上次, so the same
// errand again is one more press (devblog #70 希洛-唯). 任命 names a new 太守 each time and keeps no such memory.
const lastWho = new Map();
async function executor(c, title, ids = c.officers) {
  const k = `${c.id}:${curAct}`, got = await pickOfficers(g, title, ids, { last: curAct === '任命' ? null : lastWho.get(k) });
  if (got?.[0] != null) lastWho.set(k, got[0]);
  return got?.[0];
}
// The 是/否 before 开发 and 防灾, with how many times in a row to carry it out: each is a command of its own (its own cost and gain
// rolled when its turn comes, its own 命令书), told in one picture. cost: this first one's, already rolled; [lo, hi]: what a later one
// can cost. The most offered is what the books and the gold surely cover. Resolves the count, or null.
function confirmRun(act, what, cost, [lo, hi], gold) {
  const max = Math.max(1, Math.min(g.books, 1 + Math.floor((gold - cost) / hi)));
  let n = 1;
  return modal(act, (close) => {
    const text = h('p', {}), num = h('b', {}, '1');
    const less = h('button', { class: 'btn', 'aria-label': '少一次', onclick: () => set(n - 1) }, '−'), more = h('button', { class: 'btn', 'aria-label': '多一次', onclick: () => set(n + 1) }, '＋');
    const set = (v) => {
      n = Math.max(1, Math.min(max, v)); num.textContent = n; less.disabled = n <= 1; more.disabled = n >= max;
      text.replaceChildren(n === 1 ? `${what}，需要金 ${cost}。` : `${what}，连续 ${n} 次：第一次需要金 ${cost}，之后每次 ${lo}–${hi}，共用 ${n} 张命令书。`,
        ...(n >= g.books ? [h('em', { class: 'runout' }, '命令书将用完，本月行动随之结束。')] : []));
    };
    set(1);
    return [text,
      max > 1 ? h('div', { class: 'runtimes', role: 'group', 'aria-label': '连续执行次数', onkeydown: (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (d) { e.preventDefault(); set(n + d); } } },
        h('span', {}, '连续执行'), less, num, more, h('span', {}, `次（最多 ${max}）`), h('button', { class: 'btn ghost', onclick: () => set(n === max ? 1 : max) }, '最多')) : null,
      h('div', { class: 'foot', onkeydown: (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (d && max > 1) { e.preventDefault(); set(n + d); } } },
        h('button', { class: 'btn', onclick: () => close(null) }, '取消'), h('button', { class: 'btn primary runok', onclick: () => close(n) }, '确定'))];
  }, { focus: (box) => box.querySelector('.runok') });
}
// Carries a command out n times in a row: run(cost) is one go ({ ok, gain, msg }), the first at the cost already shown, each later one at
// a cost rolled then (roll()). It stops at the first that cannot be done (金不足, 已经达到上限). One go is told as it always was; several
// as their sum, with how many were done and why it stopped short if it did.
function runTimes(n, cost, roll, run, sum) {
  let done = 0, gain = 0, stop = null;
  for (let i = 0; i < n; i++) { const r = run(i ? roll() : cost); if (n === 1) return r; if (!r.ok) { stop = r; break; } done++; gain += r.gain; }
  if (!done) return stop;
  return { ok: true, books: done, gain, msg: `${sum(gain)}（${done} 次${stop ? `，${stop.msg}，其余未执行` : ''}）` };
}

async function chooseRuns(act, description, max) {
  const chosen = await sliders(act, [{ key: 'n', label: '次数', min: 1, max: Math.max(1, max), value: 1 }],
    { note: `${description}每次消耗一张命令书，最多 ${max} 次；遇到限制时提前停止。` });
  return chosen?.n ?? null;
}

// 每次仍执行原命令，累计命令书并在资源不足、达到上限或没有进展时停止。
async function runOfficerBatch(act, cid, ids, { eligible, cost, treasure = false, done, value, run, voice = false }) {
  const maxBooks = g.books;
  let mode;
  do {
    const others = eligible.filter((id) => !ids.includes(id));
    mode = await modal(act, (close) => [h('p', {}, `已选：${ids.map(name).join('、')}。每次${treasure ? '消耗1件宝物' : `至多花费${cost}金`}；最多使用 ${maxBooks} 张命令书、${treasure ? `${maxBooks}件宝物` : `${maxBooks * cost}金`}。`),
      h('p', { class: 'hint' }, `每人一次最多 ${Math.min(ids.length, maxBooks)} 次；做到满为止将在资源、命令书不足或没有进展时停止。`),
      h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消'),
        h('button', { class: 'btn', disabled: !others.length || ids.length >= maxBooks, onclick: () => close('add') }, '一并'),
        h('button', { class: 'btn', onclick: () => close('once') }, '每人一次'), h('button', { class: 'btn primary', onclick: () => close('full') }, '做到满为止'))]);
    if (mode === 'add') { const extra = await pickOfficers(g, '一并选择武将', others, { max: Math.min(others.length, maxBooks - ids.length) }); if (extra) ids.push(...extra); }
  } while (mode === 'add');
  if (!mode) return;
  let books = 0, stop = '', lines = [];
  for (const id of ids) {
    while (books < maxBooks && !done(id)) {
      const before = value(id), res = run(id);
      if (!res.ok) { stop = res.msg; break; }
      books++; lines.push(res.msg);
      if (mode === 'once') break;
      if (value(id) <= before) { stop = `${name(id)}没有提升`; break; }
    }
    if (stop || books >= maxBooks) break;
  }
  if (!books) return toast(`<em>${stop || '没有可执行的命令'}</em>`);
  if (!stop && books >= maxBooks) stop = '命令书已用完';
  return spend({ ok: true, books, msg: `${lines.join('；')}（共${books}次${stop ? `，${stop}` : ''}）` }, cid, undefined,
    voice && books === 1 ? { title: '赏赐', who: ids[0], mood: 'joy' } : null);
}

// A command (and any dialog it chains, e.g. 征兵 → 分兵) runs to completion before the last book
// hands the turn over, so no dialog stays open while the AI moves.
let busy = false;
// What a command changed, so the HUD can show it: city stats, the realm's totals, each officer.
function snapshot(cid) {
  const c = g.cities[cid], mine = G.holdingsOf(g, g.player);
  return {
    city: { 金: c.gold, 米: c.rice, 宝: c.treasure, 人口: c.pop * 100, 土地: c.land, 产业: c.industry, 统治: c.gov, 防灾: c.disaster, 预备兵: c.reserve },
    realm: { 金: mine.reduce((a, x) => a + x.gold, 0), 米: mine.reduce((a, x) => a + x.rice, 0), 兵: mine.reduce((a, x) => a + G.troopsOf(g, x), 0) },
    offs: Object.fromEntries(c.officers.map((id) => { const o = g.officers[id]; return [id, { 兵: o.soldiers, 体: o.hp, 忠: o.loyalty, 智: o.int }]; })),
    books: g.books,
  };
}
const badge = (el, d) => { if (!el || !d) return; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash', d > 0 ? 'up' : 'down');
  (el.querySelector('b') || el).append(h('i', { class: `delta ${d > 0 ? 'up' : 'down'}` }, `${d > 0 ? '+' : ''}${d}`)); };
// City stats roll from the old value to the new one while flashing green or red.
function countTo(el, from, to) {
  const b = el?.querySelector('b'); if (!b) return;
  el.classList.remove('flash', 'up', 'down'); void el.offsetWidth; el.classList.add('flash', to > from ? 'up' : 'down');
  const t0 = performance.now(), step = (t) => { const k = Math.min(1, (t - t0) / 650); b.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1 && b.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function showDeltas(cid, before) {
  const after = snapshot(cid);
  let changed = false;
  for (const [k, v] of Object.entries(after.city)) { const d = v - before.city[k]; if (d && cid === sel) countTo($(`.citypanel .stats [data-k="${k}"]`), before.city[k], v); changed ||= !!d; }
  for (const [k, v] of Object.entries(after.realm)) badge($(`.topbar [data-k="${k}"]`), v - before.realm[k]);
  for (const [id, o] of Object.entries(after.offs)) {
    const b = before.offs[id], row = $(`.citypanel .roster [data-id="${id}"]`);
    if (!b) { row?.classList.add('flash', 'up'); changed = true; continue; }
    const parts = Object.entries(o).map(([k, v]) => [k, v - b[k]]).filter(([, d]) => d);
    if (parts.length && row) { row.classList.add('flash', parts[0][1] > 0 ? 'up' : 'down'); row.querySelector('.nm')?.append(...parts.map(([k, d]) => h('i', { class: `delta ${d > 0 ? 'up' : 'down'}` }, `${k}${d > 0 ? '+' : ''}${d}`))); changed = true; }
  }
  if (after.books < before.books && !vignettesOn()) $$('.topbar .books i.used').slice(-(before.books - after.books)).forEach((p) => p.classList.add('burn'));
  if (changed) strategy.pulse?.(cid, colorOf(g.player));
}
// Only inside the player's open turn. The lock holds through the hand-off (the 命令书用尽 banner), so no
// command (分兵 is free) can open while the turn is being passed to the AI. A command that ends the game
// (the last city lost in our own war, or the thirtieth taken) releases the turn whatever books are left, so
// run() reaches ending().
async function runCommand(cid, act) {
  if (busy || !endPlayer || g.over || g.current !== g.player) return;
  busy = true;
  try {
    const before = snapshot(cid);
    curAct = act;
    try { await command(cid, act); } finally { curAct = null; }
    // 扩展地图中敌方君主可能在关隘；诱纳最后一城的守将后要立即处理该势力灭亡。
    if (D.expandedMap && act === '诱纳' && !g.over) { await G.checkFactions(g, io); strategy.refresh(g); hud(); }
    if (g.over || G.citiesOf(g, g.player).length === G.cityCount()) { const f = endPlayer; endPlayer = null; f?.(); return; }
    if (g.cities[cid]) showDeltas(cid, before);
    if (g.books <= 0 && endPlayer) {
      const f = endPlayer; endPlayer = null;
      document.body.classList.add('handoff'); // the dock and 结束本月行动 show they are closed
      await sleep(900); await banner('命令书用尽　本月行动结束', colorOf(g.player)); f();
    }
  } finally { busy = false; document.body.classList.remove('handoff'); }
}
async function command(cid, act) {
  const c = g.cities[cid], f = D.cities[cid].facilities;
  const near = (pred) => G.roads(cid).filter((n) => pred(g.cities[n]));
  switch (act) {
    case '开发': {
      const was = devField, FIELD = { land: '土地', industry: '产业', pop: '人口' };
      // The keys start on the field developed last (marked 上次), so the same again is one press.
      const field = await modal('开发', (close) => [h('div', { class: 'cities' }, ...Object.entries(FIELD).map(([k, t]) => h('button', { class: 'btn', 'data-k': k, onclick: () => { devField = k; close(k); } }, `${t}（${k === 'pop' ? c.pop * 100 : c[k]}）`, k === was ? h('i', { class: 'lasttag' }) : null))),
        PHONE ? h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消')) : null], // no Esc on a phone
        { focus: (box) => (was ? box.querySelector(`[data-k="${was}"]`) : null) });
      if (!field) return;
      const id = await executor(c, '选择执行的武将（智力影响费用与成效）'); if (id == null) return;
      const cost = G.devCost(g, id);
      const n = await confirmRun('开发', `${name(id)} 开发${FIELD[field]}`, cost, G.devCostRange(g, id), c.gold); if (!n) return;
      return spend(runTimes(n, cost, () => G.devCost(g, id), (k) => G.develop(g, cid, id, field, k), (a) => `${FIELD[field]} +${field === 'pop' ? a * 100 : a}`), cid, field);
    }
    case '防灾': {
      const id = await executor(c, '选择执行的武将'); if (id == null) return;
      const cost = G.disasterCost(g, id);
      const n = await confirmRun('防灾', `${name(id)} 修筑堤防`, cost, G.disasterCostRange(g, id), c.gold); if (!n) return;
      return spend(runTimes(n, cost, () => G.disasterCost(g, id), (k) => G.prevent(g, cid, id, k), (a) => `防灾 +${a}`), cid);
    }
    case '移动': {
      const dests = near((n) => dispatchRoom(cid, n.id) > 0);
      if (!dests.length) return toast('<em>没有可接收武将的相邻据点</em>');
      const available = (to) => 10 - g.cities[to].officers.length;
      const to = await pickCityMap('调遣到哪座城？', dests, (n) => `可进${available(n)}人`, true); if (to == null) return;
      const max = dispatchRoom(cid, to), keep = G.mustGuardLastCity(g, cid, to);
      if (max < 1) return toast('<em>该据点已无法接收武将</em>');
      const ids = await pickOfficers(g, `调遣至${cityName(to)}`, c.officers, { max, note: `${cityName(to)}还可进 ${available(to)} 人。本次最多调遣 ${max} 人。${keep ? '最后一座城市须留守至少一名武将。' : ''}` }); if (!ids?.length) return;
      if (!(await sure('调遣', `${ids.map(name).join('、')} 前往${cityName(to)}${ids.length === c.officers.length ? `，${cityName(cid)}将成为空城` : ''}。`))) return;
      const res = G.moveOfficers(g, cid, to, ids); await spend(res, cid); if (res.ok && !g.cities[cid].officers.length) { sel = to; hud(); }
      return;
    }
    case '搜索': {
      const id = await executor(c, '派谁去搜索？'); if (id == null) return;
      const count = await chooseRuns('搜索', `${name(id)} 在${cityName(cid)}寻访人才与钱粮。`, g.books); if (!count) return;
      let res, done = 0; const lines = [];
      for (; done < count;) {
        res = G.search(g, cid, id); if (!res.ok) break;
        done++; lines.push(res.msg);
        if (res.offer != null || res.joined != null || res.refused != null) break;
      }
      if (!done) return spend(res, cid);
      if (done > 1) res.msg = `${lines.join('；')}（共${done}次）`;
      if (res.offer != null) {
        await cmdVignette(`${name(res.offer)} 求见`, cid, undefined, undefined, 7, done); // up to the talk: whether he joins is still to be asked
        g.books -= done; strategy.refresh(g); hud();
        await message('搜索', `${done > 1 ? `此前：${lines.slice(0, -1).join('；')}。<br>` : ''}发现了一位颇有可取之处的武将——${name(res.offer)}。`, id, 'joy');
        const ok = await confirmBox('求仕', `${name(res.offer)}愿意出仕，但要求 ${res.price} 金。是否支付？`);
        const r2 = ok ? G.hire(g, cid, res.offer, res.price) : null;
        noteSearch(cid, r2?.ok ? `${name(res.offer)}出仕` : `${name(res.offer)}求见后离去`);
        if (ok) { await spend({ ...r2, noBook: true }, cid); if (r2.ok) await message('出仕', `${name(res.offer)}加入了我军。`, res.offer, 'joy'); }
        else await spend({ ok: true, msg: `${name(res.offer)}离去了`, noBook: true }, cid);
        return;
      }
      noteSearch(cid, res.joined != null ? `${name(res.joined)}出仕` : res.msg === '什么也没有找到' ? '一无所获' : res.msg);
      // Whoever went out reports back: found something, 喜; nothing, 忧 (bank 27 $A906 / $A931). One who says no speaks for himself.
      // Only one who joins has the picture's whole story; one who says no opens his door, and coin or nothing is the road.
      await spend({ ...res, books: done, part: res.joined != null ? undefined : res.refused != null ? 5 : 'attempt' }, cid, undefined, res.joined != null ? null
        : res.refused != null ? { title: '搜索', text: '我还没有侍奉他人的打算，今天就请回吧。', who: res.refused, mood: 'calm' }
        : res.msg === '什么也没有找到' ? { title: '搜索', text: '很遗憾，什么也没找到。', who: id, mood: 'grief' }
        : { title: '搜索', text: `${res.msg}。`, who: id, mood: 'joy' });
      if (res.joined != null) await message('出仕', res.msg, res.joined, 'joy');
      return;
    }
    case '记录': {
      const choice = await pickSlot('save', G.saves(), g.slot); if (!choice) return;
      const { result, free } = await writeRecord(choice), ok = result === 'saved';
      if (result === 'declined') return;
      return spend({ ok, noBook: free, msg: ok ? `已记录于记录${SLOT_NAMES[choice.n - 1]}` : recordWriteError(result) }, cid);
    }
    case '快捷记录': {
      const token = G.quickToken();
      if (token === undefined) return toast('<em>记录失败：浏览器存储不可用</em>', 3500);
      if (G.futureQuick(token)) return toast('<em>快捷存档来自更新版本，不能覆盖</em>', 3500);
      const previous = G.loadQuick({preview:true});
      const other = !!token && (!previous?.quickId || G.restored(previous) || !g.quickId || previous.quickId !== g.quickId);
      const free = !!g.freeSave, lastBook = !free && g.books === 1;
      const explainCost = !free && !quickCostExplained;
      if (other || lastBook || explainCost) {
        const old = previous && !G.restored(previous) ? `快捷存档（${recordLine(previous)} · ${stamp(previous.savedAt)}）属于另一局或无法确认，保存将覆盖它。` : '已有快捷存档已损坏或无法确认归属，保存将覆盖它。';
        const cost = free ? '本次免费记录。' : `本次消耗一张命令书。${lastBook ? '这是最后一张，保存后本月行动结束。' : ''}`;
        if (!(await confirmBox('快捷存档', `${other ? old : ''}${cost}确定保存吗？`))) return;
      }
      const game = g;
      let original, snapshot;
      try { original = JSON.stringify({ ...game, freeSave: free }); snapshot = JSON.parse(original); }
      catch { return toast('<em>记录失败：无法准备记录</em>', 3500); }
      snapshot.freeSave = free; snapshot.books -= free ? 0 : 1;
      const result = await saveWithConflict((options) => G.saveQuickChecked(snapshot, token, { ...options,
        isCurrent: () => g === game && JSON.stringify({ ...g, freeSave: free }) === original,
      }));
      if (result === 'declined') return;
      if (result === 'changed') return toast('<em>快捷存档已改变，请重新保存</em>', 3500);
      if (result === 'cancelled') return toast('<em>本局状态已改变，请重新记录</em>', 3500);
      if (result === 'busy') return toast('<em>快捷存档正在使用，请稍后再试</em>', 3500);
      if (result === 'pending') return toast('<em>快捷存档有未完成的写入，请稍后再试</em>', 3500);
      if (result === 'newer') return toast('<em>快捷存档来自更新版本，不能覆盖</em>', 3500);
      if (result === 'unavailable') return toast('<em>当前环境暂不能快捷存档或安全写入普通记录</em>', 3500);
      const ok = result === 'saved';
      if (ok) { g.quickId = snapshot.quickId; quickCostExplained = true; }
      return spend({ ok, noBook: free, plain: true, msg: ok ? `快捷存档成功${free ? '（免费记录）' : '（消耗一张命令书）'}` : '记录失败：浏览器存储不可用或已满' }, cid);
    }
    case '出阵': return expedition(cid);
    case '征兵': {
      const max = G.conscriptMax(c); if (!max) return toast('<em>金不足或预备兵已满</em>');
      const capacity = c.officers.reduce((sum, id) => sum + Math.max(0, 1000 - g.officers[id].soldiers), 0);
      const need = Math.max(0, capacity - c.reserve);
      const v = await sliders('征兵', [{ key: 'n', label: '百人', min: 1, max, value: Math.max(1, Math.min(max, Math.ceil(need / 100))) }], { note: `城中武将还能携带${capacity}兵，扣除现有预备兵后缺额${need}；按金和预备兵上限本次最多征${max * 100}兵。每100兵需金20，征得的兵进入预备兵。` }); if (!v) return;
      await spend(G.conscript(g, cid, v.n), cid); return troopsDialog(cid);
    }
    case '分兵': return troopsDialog(cid);
    case '侦察': {
      if (!(await sure('侦察', '开始侦察，可连续查看各城。'))) return;
      await spend({ ok: true, msg: '开始侦察各城', quiet: true }, cid);
      const inspect = (target) => {
        if (g.cities[target].faction !== g.player && g.cities[target].faction !== NONE) {
          scoutCityIntel(g, g.cities[target]); strategy.refresh(g);
        }
        sel = target; strategy.select(target); hud();
      };
      if (compactMap(g)) {
        await pickOnMap('侦察哪座城？', g.cities.map((x) => x.id), undefined, { from: cid, compact: true, inspect, note: '点选城市，在城池面板查看情报' });
        hud();
        return;
      }
      while (true) {
        const target = await pickCityMap('侦察哪座城？', g.cities.map((x) => x.id), undefined, true);
        if (target == null) {
          if (await confirmBox('结束侦察', '结束本次侦察？已消耗的命令书不会返还。')) return;
          continue;
        }
        inspect(target);
        if (!(await scoutCity(target))) return;
      }
    }
    case '任命': {
      const id = await executor(c, '任命太守'); if (id == null) return;
      return spend(G.appoint(g, cid, id), cid);
    }
    case '委任': {
      if (!advancedBattle(g) || G.isPass(cid)) return;
      const current = g.governorOrders?.[cid], tasks = { prevent: '防灾', recruit: '征兵', rice: '储粮' };
      const task = await modal('太守委任', close => [
        h('p', { class: 'hint' }, `当前：${tasks[current?.task] ?? '亲自管理'}。每月最多执行两条委任，全军至少保留一张命令书。`),
        h('div', { class: 'cities' }, ...Object.entries(tasks).map(([id, label]) => h('button', { class: 'btn', onclick: () => close(id) }, label)),
          h('button', { class: 'btn', onclick: () => close('clear') }, '取消委任'))]);
      if (!task) return;
      const v = task === 'clear' ? { gold: 0 } : await sliders('委任储备', [{ key: 'gold', label: '保留金', min: 0, max: 9999, value: current?.reserve ?? 100, step: 10 }]);
      if (v && G.setGovernorOrder(g, cid, task === 'clear' ? null : task, v.gold)) toast(task === 'clear' ? '委任已取消' : `太守将负责${tasks[task]}`);
      return;
    }
    case '运输': {
      const routes = G.transportRoutes(g, cid); if (!routes.size) return toast('<em>没有连通的己方据点</em>');
      const to = await pickOnMap('运往哪座城？', [...routes.keys()], n => routes.get(n).slice(1).map(cityName).join(' → '), { from: cid, routes, compact: true }); if (to == null) return;
      const b = g.cities[to];
      const v = await sliders('运输', [{ key: 'gold', label: '金', min: 0, max: Math.min(c.gold, 9999 - b.gold), step: 10 }, { key: 'rice', label: '米', min: 0, max: Math.min(c.rice, 9999 - b.rice), step: 10 }, { key: 't', label: '宝', min: 0, max: Math.min(c.treasure, 99 - b.treasure) }], { note: routes.get(to).map(cityName).join(' → '), validate: (x) => x.gold + x.rice + x.t > 0 }); if (!v) return;
      return spend(G.transport(g, cid, to, v.gold, v.rice, v.t), cid);
    }
    case '赏赐': {
      const eligible = c.officers.filter((id) => g.officers[id].loyalty < 90);
      if (!eligible.length) return toast('<em>忠诚已高，无需赏赐</em>');
      const id = await executor(c, '赏赐哪位武将？（忠诚90以上无法赏赐）', eligible); if (id == null) return;
      const ids = [id];
      const kind = await modal('赏赐', (close) => [h('div', { class: 'cities' }, h('button', { class: 'btn', disabled: c.gold < 10, onclick: () => close('gold') }, '赏金'), h('button', { class: 'btn', disabled: c.treasure < 1, onclick: () => close('t') }, '赐宝'))]); if (!kind) return;
      if (kind === 't') return runOfficerBatch('赐宝', cid, ids, { eligible, cost: 0, treasure: true, voice: true, done: (who) => g.officers[who].loyalty >= 90, value: (who) => g.officers[who].loyalty, run: (who) => G.reward(g, cid, who, 0, true) });
      const v = await sliders('赏金', [{ key: 'gold', label: '金', min: 10, max: Math.min(100, Math.floor(c.gold / 10) * 10), step: 10, value: 50 }]); if (!v) return;
      return runOfficerBatch('赏金', cid, ids, { eligible, cost: v.gold, voice: true, done: (who) => g.officers[who].loyalty >= 90, value: (who) => g.officers[who].loyalty, run: (who) => G.reward(g, cid, who, v.gold) });
    }
    case '施舍': {
      const v = await sliders('赈济', [{ key: 'gold', label: '金', min: 0, max: Math.min(100, Math.floor(c.gold / 10) * 10), step: 10 }, { key: 'rice', label: '米', min: 0, max: Math.min(100, Math.floor(c.rice / 10) * 10), step: 10 }], { note: '提高统治度，效果取决于太守的人德。', validate: (x) => x.gold + x.rice > 0 }); if (!v) return;
      const max = Math.min(g.books, v.gold ? Math.floor(c.gold / v.gold) : Infinity, v.rice ? Math.floor(c.rice / v.rice) : Infinity);
      const count = await chooseRuns('赈济', `每次消耗金 ${v.gold}、米 ${v.rice}。`, max); if (!count) return;
      let done = 0, res, stop; const lines = [];
      for (; done < count;) { const before = c.gov; res = G.charity(g, cid, v.gold, v.rice); if (!res.ok) { stop = res.msg; break; } done++; lines.push(res.msg); if (c.gov <= before || c.gov >= 100) { stop = c.gov >= 100 ? '统治度已满' : '统治度没有提高'; break; } }
      return spend(done ? { ok: true, books: done, msg: `${lines.join('；')}（共${done}次${stop ? `，${stop}` : ''}）` } : res, cid);
    }
    case '买米': case '卖米': {
      const sell = G.riceSellRate(g, cid), [, buy] = D.cities[cid].rice_rate;
      if (!f.market || !(act === '买米' ? buy : sell)) return toast('<em>此城没有米市</em>');
      const max = act === '买米' ? Math.min(Math.ceil((c.gold * buy) / 100), 9999 - c.rice) : c.rice;
      const v = await sliders(act, [{ key: 'q', label: '米', min: 1, max, step: 1, value: Math.min(max, 100) }], { note: act === '买米' ? `100金可买米 ${buy}` : `卖100米得金 ${sell}` }); if (!v) return;
      return spend(act === '买米' ? G.buyRice(g, cid, v.q) : G.sellRice(g, cid, v.q), cid);
    }
    case '卖宝': {
      if (!c.treasure) return toast('<em>没有宝物</em>');
      const v = await sliders('卖宝', [{ key: 'n', label: '件', min: 1, max: c.treasure }], { note: '每件100金' }); if (!v) return;
      return spend(G.sellTreasure(g, cid, v.n), cid);
    }
    case '病院': {
      if (!f.hospital) return toast('<em>此城没有医馆</em>');
      const hurt = c.officers.filter((id) => g.officers[id].hp < G.maxHp(g.officers[id])); if (!hurt.length) return toast('没有负伤的武将');
      const id = await executor(c, '治疗哪位武将？（每次50金）', hurt); if (id == null) return;
      return runOfficerBatch('医馆', cid, [id], { eligible: hurt, cost: 50, done: (who) => g.officers[who].hp >= G.maxHp(g.officers[who]), value: (who) => g.officers[who].hp, run: (who) => G.heal(g, cid, who) });
    }
    case '学问所': {
      if (g.noStudy) return toast(`<em>${G.NO_STUDY}</em>`);
      if (!f.school) return toast('<em>此城没有学问所</em>');
      const ok = c.officers.filter((id) => g.officers[id].int < 80); if (!ok.length) return toast('没有可以学习的武将');
      const id = await executor(c, '谁去学习？（智力80以下）', ok); if (id == null) return;
      return runOfficerBatch('学问所', cid, [id], { eligible: ok, cost: 30, done: (who) => g.officers[who].int >= 80, value: (who) => g.officers[who].int, run: (who) => G.study(g, cid, who) });
    }
    case '同盟': {
      const facs = g.factions.filter((x) => x.ruler != null && x.id !== g.player).map((x) => x.id);
      const ally = (x) => g.factions[g.player].alliance[x];
      const target = await modal('同盟：选择势力', (close) => [h('p', { class: 'hint' }, '选未结盟的势力遣使结盟；选同盟中的势力可废除同盟。'), h('div', { class: 'cities' }, ...facs.map((x) => h('button', { class: 'btn', onclick: () => close(x) }, h('i', { class: 'dot', style: { background: colorOf(x), display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', marginRight: '6px' } }), `${factionName(x)}（${G.citiesOf(g, x).length}城）${ally(x) ? ` 同盟中${ally(x)}月 · 可废除` : ''}`)))]);
      if (target == null) return;
      // An ally: the original goes straight to the book's 是/否 (bank 28 $CD0A), no envoy.
      if (ally(target)) {
        if (!(await sure('废除同盟', `与${factionName(target)}的同盟还剩${ally(target)}个月。废除后即可进攻${factionName(target)}的城池。`))) return;
        return spend(G.breakAlliance(g, g.player, target), cid);
      }
      const id = await executor(c, '派谁出使？（智力、人德越高越容易成功）'); if (id == null) return;
      if (!(await sure('同盟', `派${name(id)}出使${factionName(target)}。`))) return;
      const res = G.allianceOffer(g, cid, id, target);
      // The envoy reports a refusal with 忧 (bank 28 $CE35).
      // The picture stops at the letter: terms come next, and the treaty is sealed only when they are paid.
      await spend({ ...res, part: 'attempt' }, cid, undefined, res.quote != null ? null : { title: '同盟', text: `很遗憾，${factionName(target)}拒绝了同盟的请求。`, who: id, mood: 'grief' });
      if (res.quote != null) {
        const pay = await confirmBox('同盟', `${factionName(target)}要求${res.kind === 'gold' ? '金' : '米'} ${res.quote}作为盟约之礼。是否支付？（城中现有${res.kind === 'gold' ? '金' + c.gold : '米' + c.rice}）`);
        if (pay) { const done = G.payAlliance(g, cid, target, res.kind, res.quote); if (done.ok) await playVignette({ scene: 'ally', caption: done.msg, audio, part: 'after' }); await spend(done, cid, undefined, done.ok ? { title: '同盟', text: `可喜可贺，与${factionName(target)}的同盟已经成立。`, who: id, mood: 'joy' } : null); }
      }
      return;
    }
    case '诱纳': case '离间': {
      const tid = await pickEnemyOfficer(act, cid); if (tid == null) return;
      const id = await executor(c, '派谁执行？'); if (id == null) return;
      const count = await chooseRuns(act, `派${name(id)}对${name(tid)}${act === '诱纳' ? '进行劝诱' : '散布流言'}。`, g.books); if (!count) return;
      let res, done = 0; const lines = [];
      for (; done < count;) {
        res = act === '诱纳' ? G.lure(g, cid, id, tid) : G.sow(g, id, tid);
        if (!res.ok) break; done++; lines.push(res.msg);
        if (res.joined != null || (act === '离间' && g.officers[tid].loyalty <= 0)) break;
      }
      if (done > 1) res = { ...res, books: done, msg: `${lines.join('；')}（共${done}次）` };
      // The one sent reports: failed, 忧; 离间 took, 喜 (bank 28 $D0C5 / $D0BD).
      await spend(res, cid, undefined, !res.ok || res.joined != null ? null
        : res.failed ? { title: act, text: '抱歉，策略失败了。', who: id, mood: 'grief' }
        : { title: act, text: `呵呵呵，${name(tid)}与君主的关系肯定变坏了吧。（${res.msg}）`, who: id, mood: 'joy' });
      if (res.joined != null) await message('诱纳成功', res.msg, res.joined, 'joy');
      return;
    }
    case '武器屋': {
      if (!f.weapons) return toast('<em>此城没有武器屋</em>');
      // Each one's weapon and armour stand in the list, so the buyer sees who needs what (feedback R08, 2026-11-02).
      const gear = (eq, k, t) => h('span', { class: 'gearcell' }, eq ? [equipIcon(eq.id) ? h('img', { class: 'eqi', src: equipIcon(eq.id), alt: '' }) : null, `${eq.name}${eq.grade ? ` · ${eq.grade}级` : ''} ${t}+${eq[k]}`] : '—');
      const cols = [['武器', (o) => D.equipment[o.weapon]?.atk ?? 0, (o) => gear(D.equipment[o.weapon], 'atk', '攻')],
        ['防具', (o) => D.equipment[24 + o.armor]?.dfn ?? 0, (o) => gear(D.equipment[24 + o.armor], 'dfn', '防')]];
      const ids = await pickOfficers(g, '为谁购买装备？', c.officers, { cols }); if (!ids?.length) return;
      const id = ids[0], item = await equipShop(id, G.equipmentStock(g, cid, 'shop'), { gold: c.gold, purse: '城金', block: (e) => G.equipBlock(g, id, e) });
      if (item == null) return;
      const warning = D.equipment[item].kind === 'weapon' && G.boundRulerWeapon(g, id) ? '更换后当前专属武器消失，无法再次获得。' : '';
      if (!(await sure('武器屋', `为${name(id)}购买${D.equipment[item].name}，需要金 ${D.equipment[item].price}。${warning}`))) return;
      return spend(G.buyEquip(g, cid, id, item), cid);
    }
  }
}

function troopsDialog(cid) {
  const c = g.cities[cid];
  return modal('分兵', (close) => {
    const list = h('div', {}), top = h('p', { class: 'hint' });
    const draw = () => {
      top.innerHTML = `预备兵 <b>${c.reserve}</b>　每将最多1000兵　（不消耗命令书）`;
      list.replaceChildren(...c.officers.map((id) => h('div', { class: 'row' },
        h('span', { style: { minWidth: '80px', fontWeight: 600 } }, name(id)),
        h('button', { class: 'btn', onclick: () => { G.assignTroops(g, cid, id, -1); draw(); } }, '−100'),
        h('span', { class: 'val' }, g.officers[id].soldiers),
        h('button', { class: 'btn', onclick: () => { G.assignTroops(g, cid, id, 1); draw(); } }, '+100'),
        h('button', { class: 'btn', onclick: () => { for (let k = 0; k < 10; k++) G.assignTroops(g, cid, id, 1); draw(); } }, '补满'),
        h('small', { class: 'hint' }, `${g.officers[id].army}军 武${g.officers[id].war}`))));
    };
    draw();
    return [top, list, h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => { close(true); strategy.refresh(g); hud(); } }, '完成'))];
  });
}

async function expedition(cid) {
  const c = g.cities[cid];
  const targets = G.roads(cid).filter((n) => g.cities[n].faction !== g.player);
  if (!targets.length) return toast('<em>没有相邻的敌城或空城</em>');
  const to = await pickCityMap('进攻哪座城？', targets, (n) => {
    const target = g.cities[n];
    if (target.faction === NONE) return '空城';
    const info = !compactMap(g) || cityIntel(g, target, NONE) ? `${target.officers.length}将` : '未侦察';
    return `${factionName(target.faction)} ${info}`;
  }, true);
  if (to == null) return;
  const t = g.cities[to];
  if (t.faction !== NONE && g.factions[g.player].alliance[t.faction] > 0) return toast('<em>与该势力有同盟</em>　可在「谋 → 同盟」中废除', 4000);
  const keep = G.mustGuardLastCity(g, cid, to), max = Math.min(10, c.officers.length - (keep ? 1 : 0));
  if (max < 1) return toast('<em>前往关隘时须在最后一座城市留守至少一名武将</em>', 3500);
  const ids = await pickOfficers(g, `出阵${cityName(to)}：选择武将（最多10人）`, c.officers, { max, preview: sortiePreview(D, g, cid, to),
    note: keep ? '前往关隘时须在最后一座城市留守至少一名武将。' : '留守城中的武将将继续守城；全部出阵则此城成为空城。',
    summary: (sel) => { const troops = (ids) => ids.reduce((a, id) => a + g.officers[id].soldiers, 0), stay = c.officers.filter((id) => !sel.includes(id));
      return `出阵兵力 <b>${troops(sel)}</b>　留守 ${stay.length ? `${stay.length}将 ${troops(stay)}兵` : '<em>无（空城）</em>'}`; } });
  if (!ids?.length) return;
  // The original skips this choice when one officer goes, or when the first chosen in roster order is the
  // ruler (`bank27:$B1E3`): a ruler who takes the field commands it himself.
  const lead = c.officers.find((id) => ids.includes(id)), byRuler = ids.length > 1 && G.isRuler(g, lead);
  const cmd = ids.length === 1 || byRuler ? lead : (await pickOfficers(g, '任命总大将（总大将败走则全军败北）', ids))?.[0];
  if (cmd == null) return;
  const entry = battleEntryDirection(D, to, cid), conditions = battleWeather(g, to);
  const left = c.officers.filter(id => !ids.includes(id));
  const preview = advancedBattle(g) ? `${cityName(cid)} → ${cityName(to)}${entry ? ` · 从${{ n: '北', s: '南', w: '西', e: '东' }[entry]}入场` : ''} · 天气${WEATHER_NAMES[conditions]} · 留守${left.length}将${left.reduce((n, id) => n + g.officers[id].soldiers, 0)}兵。` : '';
  const v = await sliders('携带军资', [{ key: 'gold', label: '金', min: 0, max: c.gold, step: 10, value: Math.min(c.gold, 100) }, { key: 'rice', label: '米', min: 0, max: c.rice, step: 10, value: Math.min(c.rice, ids.length * 150) }],
    { note: preview + '米尽即败北；金用于战场村落（买米、治疗），米店也可卖米换金。', ok: '出阵',
      live: (x) => { const per = Math.floor((ids.reduce((a, id) => a + g.officers[id].soldiers, 0) * 4) / 1000), days = per ? Math.floor(x.rice / per) : Infinity;
        return `每日耗米约 <b>${per}</b>，可支撑 <b class="${days < 10 ? 'bad' : days < 30 ? 'warn' : 'good'}">${days >= 30 ? '30日以上' : `${days}日`}</b>（战事最长30日）　城中留金 ${c.gold - x.gold}　米 ${c.rice - x.rice}`; } });
  if (!v) return;
  g.books--;
  addLog(`${byRuler ? '君主亲征：' : ''}${name(cmd)} 率 ${ids.length} 将出阵${cityName(to)}`);
  if (t.faction === NONE && !t.officers.length) {
    occupyEmpty(g, { from: cid, to, ids, gold: v.gold, rice: v.rice });
    strategy.refresh(g); sel = to; strategy.select(to);
    await banner(`占领${cityName(to)}`, colorOf(g.player));
    addLog(`<strong>无血占领${cityName(to)}</strong>`);
    hud();
    return;
  }
  // The original shows the commander's angry face as the army marches (expression selector 2).
  loadFieldSprites();
  audio.prepareBgm('bgm-battle');
  audio.cue('cue-sortie');
  await message('出阵', `${name(cmd)}率${ids.length}将，向${cityName(to)}进军！`, cmd, 'angry');
  const w = setupWar(g, { from: cid, to, ids, commander: cmd, gold: v.gold, rice: v.rice });
  joinDefense(g, w, defenseCandidates(g, w.attacker, w.defender, w.city, w.def.ids.length)[0]);
  if (w.support) toast(`守方援军：${factionName(w.support.faction)}自${cityName(w.support.city)}派出${w.support.ids.map(name).join('、')}`);
  await fieldWar(w, 'att');
}

// ---------- Field war ----------
// Which war map this battle is on: the 低 preset (or ?flat) opens it on the flat painted map, chosen once as it opens, so a
// change of 画质 mid-battle only decides the next war. The war bar and 系统 menu say so (feedback F02, 2026-11-02:
// players upgraded, kept 低 from before, and took the flat map for the new version missing its 3D board).
// Since 2026-11-13 the 系统 menu's 战场 row (quality.js warView) can hold the war map flat or 3D whatever the 画质 (晚风和远方丶@bilibili).
let warFlat = false, flatToldThisRun = false;
const FLAT_WHY = '本场为平面战场（画质「低」）。「☰ 系统 → 战场」改为3D后，下一场战争起为3D战场';
const warViewLabel = () => (warFlat ? '平面' : '3D');
const mapLabel = () => (mapKind() === 'flat' ? '平面' : '3D');
const qualityText = () => `画质 ${quality.label}`;
const warViewText = () => `战场 ${warView.label}${warView.value === 'auto' ? `（${nextWarLabel()}）` : ''}${inWar() ? `　本场${warViewLabel()}` : ''}`;
const nextWarFlat = () => PIN_FLAT || warView.flat(quality.level);
const nextWarLabel = () => (nextWarFlat() ? '平面' : '3D');
// The 画质 row changes what 随画质 means, and the war bar's notice changes the 战场 row: an open menu follows both.
function syncQualityRows() {
  for (const b of $$('.sysmenu-list button')) {
    const t = b.textContent;
    if (t.startsWith('战场 ')) b.textContent = warViewText(); else if (t.startsWith('画质 ')) b.textContent = qualityText();
  }
}
function flatInfo() {
  const pinned = warView.value === 'flat', next3d = !nextWarFlat();
  return modal('平面战场', (close) => [
    h('p', {}, pinned ? '「☰ 系统 → 战场」设为「平面」，战场使用平面画面。' : '画质为「低」且「战场」为「随画质」时使用平面画面。'),
    war?.field.siege?.revision >= CORNER_LAYOUT_REVISION ? h('p', {}, '可拖动地图，用滚轮、双指或「＋ / −」调整远近。查看全图后，点地图或按 Esc 返回。') : null,
    h('p', { html: next3d ? '<b>下一场战争起</b>为3D战场；本场保持平面，进度不受影响。'
      : '「战场」改为「3D」后，<b>下一场战争起</b>为可旋转、缩放的3D战场，战略地图仍随画质；本场保持平面，进度不受影响。' }),
    h('div', { class: 'foot' },
      h('button', { class: 'btn', onclick: () => close() }, '关闭'),
      next3d || PIN_FLAT ? null : h('button', { class: 'btn primary', onclick: () => { warView.set('3d'); syncQualityRows(); toast('战场改为3D：下一场战争起为3D战场', 3000); close(); } }, '战场改为3D'))]);
}
// ---------- 战场中断 (src/core/suspend.js) ----------
// The war being fought, as 中断 needs it: its war, the player's side, the ledger's opening soldiers, what follows it and its field.
let warCtx = null;
function suspendBlocked() {
  if (!warCtx || !war || !inWar()) return '现在不能中断';
  if (war.st.deploying) return '布阵完成后才能中断';
  if (mode !== war) return '白兵结束后才能中断';
  if (!war.myTurn) return '敌军行动中：到我军行动时再中断';
  if (war.st.busy || mapPick || blocking()) return '请先完成当前动作';
  return null;
}
async function suspendWar() {
  const why = suspendBlocked(); if (why) return toast(`<em>${why}</em>`, 3000);
  const { w, field } = warCtx, token = suspendToken(), held = peekSuspend(token);
  if (futureSuspend(token)) return toast('<em>中断战斗来自更新版本，不能覆盖</em>', 3500);
  const ok = await modal('中断战斗', (close) => [
    h('p', {}, `保存${cityName(w.city)}之战（第${field.day}日）的进行状态，回到标题画面。之后在标题画面选「继续战斗」，从我军这一回合接着打。`),
    h('p', { class: 'hint' }, '中断战斗不占记录位置，也不消耗命令书。战场恢复成功后会清除这份中断记录。'),
    held ? h('p', { class: 'hint' }, `已有中断的${cityName(held.war.city)}之战（第${held.field.day}日）；中断本场将覆盖它。`) : null,
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(false) }, '取消'), h('button', { class: 'btn primary', onclick: () => close(true) }, '中断并回到标题'))]);
  if (!ok) return;
  const still = suspendBlocked(); if (still) return toast(`<em>${still}</em>`, 3000);
  const result = await withSuspendLock(() => {
    if (warCtx?.w !== w || warCtx?.field !== field || suspendBlocked()) return 'busy';
    if (suspendToken() !== token) return 'changed';
    return suspend(g, warCtx.w, warCtx.field, { ...warCtx, yaw: war.yaw, expected: token }) ? 'saved' : 'failed';
  }, { legacyFallback: true });
  if (result === 'busy') return toast('<em>战斗状态已改变，请完成当前动作后再中断</em>', 3500);
  if (result === 'changed') return toast('<em>中断战斗已改变，请重新操作</em>', 3500);
  if (result !== 'saved') return toast('<em>中断失败：浏览器存储不可用或已满，仍在战斗中</em>', 3500);
  try { sessionStorage.setItem('hd2d-title-seen', '1'); } catch {}
  await fade(true); location.reload();
}
// The suspended war taken up from the title (begin): the war, then what came after it in the unbroken game. An attack of the
// player's returns to the player's turn (G.run), as runCommand would; an AI attack finishes that AI's turn (ai.js aiDomestic)
// and the month goes on from the next faction.
async function resumeWar(rec, onReady) {
  await fieldWar(rec.war, rec.side, { field: rec.field, start: rec.start, after: rec.after, yaw: rec.yaw, onReady });
  if (g.over || G.citiesOf(g, g.player).length === G.cityCount()) return;
  if (rec.after.kind === 'def') { aiDomestic(g, rec.after.faction, rec.after.pts); g.books = 0; strategy.refresh(g); hud(); }
  else if (rec.after.kind !== 'raid' && g.books <= 0) await banner('命令书用尽　本月行动结束', colorOf(g.player));
}
// Before a new game or a record replaces it: a suspended war is given up only when the player says so.
async function confirmLeaveSuspend() {
  const token = suspendToken(), s = peekSuspend(token); if (!s) return 'null';
  const yes = await confirmBox('放弃中断的战斗', `还有一场中断的${cityName(s.war.city)}之战（第${s.field.day}日）没有继续。开始后它将被放弃，确定吗？`);
  if (!yes) return false;
  if (suspendToken() === token) return token;
  toast('<em>中断战斗已改变，请重新选择</em>', 3500);
  return false;
}
const WHY = { castle: '攻占了城池', commander: '总大将失去了战斗能力', retreat: '总大将撤退', timeout: '战事持续30日未分胜负', rice: '军粮耗尽' };
// opts.after: what follows once the war is settled, kept for 中断 (suspendWar). opts.field / opts.start: a suspended war
// taken up again (resumeWar), its field and the soldiers each general opened it with (the result's ledger).
async function fieldWar(w, humanSide, { after = { kind: humanSide === 'att' ? 'att' : 'def', faction: w.attacker, pts: 0 }, field: snap = null, start: start0 = null, yaw = null, onReady } = {}) {
  const start = start0 ?? Object.fromEntries([...w.att.ids, ...w.def.ids].map((id) => [id, g.officers[id].soldiers]));
  const field = snap ? Field.restore(g, w, snap) : new Field(g, w, humanSide);
  warFlat = nextWarFlat();
  const fading = fade(true);
  // 素材下载与淡出并行，音乐就绪与否不影响布阵或中断恢复。
  const resources = Promise.all([
    loadWarGround(g.month, w.city, { flat: warFlat, siege: !!field.siege, refined: !!field.approaches?.barriers })
      .catch((e) => { console.warn('战场材质无法读取，使用备用地形', e); return null; }),
    loadFieldSprites(), loadOfficerMarch(field.alive.map((u) => u.id), field.g, () => {
      if (war?.field === field) war.queueMarchRefresh();
    }),
  ]);
  audio.prepareBgm('bgm-battle');
  const [[ground]] = await Promise.all([resources, fading]);
  document.body.dataset.screen = 'war'; clear();
  warCtx = { w, side: humanSide, start, after, field };
  strategy.setSeason(g.month, true); // the shared season uniforms on this month before the battle scenes read them
  const ui = warUi(field);
  war = createWarView({ T, audio, ui, sprites, ground, flat: warFlat, yaw,
    autoEnd: () => !!(field.human && !field.pool[field.human] && field.turn === field.human
      && !war.st.deploying && !war.st.busy && war.st.cast == null && !war.st.confirm && !war.st.strike
      && !war.st.menu && !war.st.atkList && !war.st.moveAsk
      && field.siege?.revision >= CORNER_LAYOUT_REVISION && mode === war && !blocking() && !dialogOpen()),
    prepareSkirmish: (res) => prepareSkirmish(field, res.pending),
    onSkirmish: (a, d, res, terrain, ready) => cutIn(field, a, d, res, terrain, ready) }, field);
  warNav?.dispose(); warNav = war.flat ? null : createWarNav(war, document.body); // on <body>: a HUD redraw clears #ui
  await prewarm(war); // under the fade
  tview.setPlace({ month: g.month, city: w.city, battleWeather: field.weather }); // 进入战场后在后台预取当地白兵地形。
  terrainPinned = false; terrainView(); // each battle opens with its generals shown
  threatHeld = false; threatView();
  const wasBusy = war.st.busy;
  if (onReady) war.st.busy = true;
  try {
    setMode(war); if (field.siege?.revision >= 2) frameWar(); audio.playBgm('bgm-battle');
    if (onReady) await onReady();
  } finally {
    if (onReady) war.st.busy = wasBusy;
  }
  await fade(false);
  const battleName = `${w.raid ? `${cityName(w.city)}守卫战` : `${cityName(w.city)}之战`}${field.sceneProfile ? ` · ${field.sceneProfile.label}` : ''}`;
  const sideName = (side) => w.raid && side === 'att' ? (w.raid.kind === 'pirate' ? '海贼' : '山贼') : `${factionName(side === 'att' ? w.attacker : w.defender)}军`;
  await banner(snap ? `${battleName}　第${field.day}日` : battleName, colorOf(w.attacker));
  // The first war of this browser says where the controls are told (feedback R11, 2026-11-02).
  // The first flat war of a run says why it is flat, after the controls notice if both are due (one toast shows at a time).
  let helpFirst = false;
  try { if (!localStorage.getItem('hd2d-war-help')) { localStorage.setItem('hd2d-war-help', '1'); helpFirst = true; toast(pad.active ? `全部操作见「☰ 系统 → 说明」：按住 ${padKbd('l3')} 看地形，${padKbd('view')} 俯瞰，${padKbd('b')} 取消` : PHONE ? '单指拖动、双指缩放战场；点金格看路线，再点一次移动' : '全部操作见「☰ 系统 → 说明」：T 看地形，Tab 俯瞰，Esc／右键取消', 6000); } } catch {}
  if (warFlat && !flatToldThisRun && !PIN_FLAT && !PHONE && warView.value === 'auto') { flatToldThisRun = true; setTimeout(() => document.body.dataset.screen === 'war' && toast(FLAT_WHY, 7000), helpFirst ? 6000 : 0); }
  const over = await war.finished;
  warCtx = null; // settled from here on: nothing left to break off
  const res = field.result();
  const before = { att: [...w.att.ids], def: [...w.def.ids] };
  if (!w.raid) { res.placement = await settleMenu(w, res, humanSide); res.placementSide = humanSide; }
  const out = w.raid ? resolveRaid(g, w, res) : resolveWar(g, w, res);
  const win = (over.loser === 'att' ? 'def' : 'att') === humanSide;
  audio.sfx(win ? 'sfx-victory' : 'sfx-horn'); audio.playBgm('bgm-result');
  const ledger = (side) => h('div', { class: `ledger ${side === humanSide ? 'me' : 'foe'}` },
    h('h4', {}, h('i', { class: 'dot', style: { background: colorOf(side === 'att' ? w.attacker : w.defender) } }), sideName(side), h('small', {}, side === humanSide ? (w.support && side === 'def' ? '守方联军' : '我军') : (w.support && side === 'def' ? '敌方联军' : '敌军'))),
    ...before[side].map((id) => { const [t, cls, dead] = warFate(g, w, res, id), now = dead ? 0 : g.officers[id].soldiers, lost = start[id] - now;
      return h('div', { class: 'lrow' }, avatar(id, side === over.loser ? 'grief' : 'joy'), h('span', { class: 'nm' }, `${id === before[side][0] ? '★' : ''}${name(id)}`, w.support?.ids.includes(id) ? h('em', {}, '援军') : null),
        h('span', { class: 'tr' }, `${start[id]} → ${now}`, lost > 0 ? h('em', {}, ` −${lost}`) : null), h('span', { class: `fate ${cls}` }, t)); }));
  await modal('', (close) => [
    h('div', { class: `result ${win ? 'win' : 'lose'}` }, h('h2', {}, win ? '胜　利' : '败　北'), h('p', {}, `${battleName}　第${field.day}日　${WHY[over.why]}`)),
    h('div', { class: 'ledgers' }, ledger(humanSide), ledger(humanSide === 'att' ? 'def' : 'att')),
    h('p', { class: 'hint', style: { textAlign: 'center' } }, `${cityName(w.city)}归属：${factionName(g.cities[w.city].faction)}`),
    h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => close(true) }, '返回大地图'))], { wide: true, label: win ? '胜利' : '败北' });
  await fade(true);
  warNav?.dispose(); warNav = null; war?.dispose?.(); war = null; document.body.dataset.screen = 'strategy'; setMode(strategy);
  if (w.raid) finishRaid(g, w);
  strategy.refresh(g); sel = w.city; strategy.select(w.city); strategy.focusCity(w.city); audio.playBgm('bgm-strategy'); hud();
  await fade(false);
  if (!w.raid || !g.over) await G.checkFactions(g, io);
  strategy.refresh(g); hud();
  addLog(`${battleName}：${win ? '<strong>我军胜利</strong>' : '<em>我军败北</em>'}`);
  void out;
}

// Post-war settlement (`$CE9E`). A human loser sends each surviving officer (and our prisoners) to one of the
// neighbouring own / ownerless cities or 下野 (never the ruler). A human winner gets the same menu only when
// survivors and prisoners outnumber the battle city's 10 places (`$D2E1`: up to 10 go in directly), with
// the battle city first. With nowhere to go there is no menu; settlement applies the selected survival rule.
async function settleMenu(w, res, side) {
  const lost = res.loser === side, f = side === 'att' ? w.attacker : w.defender;
  if (w.support && side === 'def' && f !== g.player) return null;
  const returning = side === 'def' ? supportSettlement(w, res) : [];
  const queue = (lost ? loserQueue(res) : winnerQueue(res)).filter(id => !returning.includes(id));
  const opts = lost ? retreatOptions(g, w, f) : [w.city, ...retreatOptions(g, w, f)];
  if (!queue.length || !opts.length || (!lost && queue.length <= 10)) return null;
  const base = Object.fromEntries(opts.map((n) => [n, (n === w.city ? 0 : g.cities[n].officers.length) + res.retreated.filter((x) => x.city === n).length]));
  if (!opts.some((n) => base[n] < 10)) return null; // every road leads to a full city: the no-retreat rule applies
  const pick = {}, used = { ...base };
  const protectedRuler = (id) => G.isRuler(g, id) && (g.noWarDeath || res.sparedRulers?.includes(id));
  const order = [...opts].sort((a, b) => (b === w.city) - (a === w.city) || (b === w.from) - (a === w.from) || (g.cities[b].faction === f) - (g.cities[a].faction === f) || base[a] - base[b]);
  for (const id of queue) { const n = order.find((c) => used[c] < 10); pick[id] = n ?? (protectedRuler(id) ? 'auto' : G.isRuler(g, id) ? order[0] : 'ronin'); if (n != null) used[n]++; }
  const cmd = lost && res.retreated.find((x) => x.id === w[res.loser].ids[0]);
  const verb = (c) => (c === w.city ? `入${cityName(c)}` : `${lost ? '退往' : '前往'}${cityName(c)}`);
  return modal('战后安置', (close) => {
    const sum = h('div', { class: 'settle-sum' }), warn = h('p', { class: 'settle-warn' }), ok = h('button', { class: 'btn primary', onclick: () => close(pick) }, '确定');
    const count = () => { const n = { ...base }; for (const v of Object.values(pick)) if (typeof v === 'number') n[v]++; return n; };
    const draw = () => {
      const n = count();
      // A won city needs at least one officer to hold it.
      const bare = !lost && n[w.city] === 0;
      sum.replaceChildren(...opts.map((c) => h('span', { class: n[c] > 10 || (c === w.city && bare) ? 'over' : '' }, `${cityName(c)} ${n[c]}/10`)));
      warn.textContent = bare ? `${cityName(w.city)}须至少留一人驻守` : opts.some((c) => n[c] > 10) ? '有城市超过10人' : '';
      ok.disabled = bare || opts.some((c) => n[c] > 10);
    };
    const rows = queue.map((id) => h('div', { class: 'lrow settle' }, avatar(id, lost ? 'grief' : 'joy'),
      h('span', { class: 'nm' }, name(id), G.isRuler(g, id) ? h('em', {}, '君主') : null), h('span', { class: 'tr' }, `兵 ${g.officers[id].soldiers}`),
      h('select', { 'aria-label': `${name(id)}的去向`, onchange: (e) => { pick[id] = ['ronin', 'auto'].includes(e.target.value) ? e.target.value : Number(e.target.value); draw(); } },
        ...opts.map((c) => h('option', { value: c, selected: pick[id] === c }, `${verb(c)}${g.cities[c].faction === NONE && c !== w.city ? '（空城）' : ''}`)),
        protectedRuler(id) ? h('option', { value: 'auto', selected: pick[id] === 'auto' }, '自动安置（无处可去时下野）') : null,
        G.isRuler(g, id) ? null : h('option', { value: 'ronin', selected: pick[id] === 'ronin' }, '下野'))));
    draw();
    const hint = lost ? `${cmd ? `总大将已退往${cityName(cmd.city)}。` : ''}为战场上的武将选择退路，每城最多10人。`
      : `${cityName(w.city)}最多容纳10人，请为其余武将与俘虏选择去处。`;
    return [h('p', { class: 'hint' }, hint), h('div', { class: 'ledger me' }, ...rows), sum, h('div', { class: 'foot' }, warn, ok)];
  }, { label: '战后安置', forced: true }); // like the original's menu (B does not leave it), only 确定 ends it
}

// 武器屋 / 战场武器店: weapons and armour in their own tables, each with its stat set against what he
// carries now. Resolves to the chosen equipment id, or null.
function equipShop(id, stock, { gold, purse, block, title = '武器屋' }) {
  const eq = stock.map((e) => D.equipment[e]), o = g.officers[id];
  const now = { weapon: D.equipment[o.weapon], armor: D.equipment[24 + o.armor] };
  return modal(title, (close) => [h('p', { class: 'hint' }, `${name(id)} 现装备：${now.weapon?.name}（攻${now.weapon?.atk ?? 0}）/ ${now.armor?.name}（防${now.armor?.dfn ?? 0}）　${purse} ${gold}`),
    ...[['weapon', '武器', 'atk', '攻'], ['armor', '防具', 'dfn', '防']].map(([kind, title, k, label]) => {
      const list = eq.filter((e) => e.kind === kind).sort((a, b) => a[k] - b[k]);
      if (!list.length) return null;
      return h('div', { class: 'shop' }, h('h4', {}, title),
        h('div', { class: 'shop-row head' }, h('span', {}, '名称'), h('span', {}, label), h('span', {}, '比较'), h('span', {}, '重'), h('span', {}, '价格'), h('span', {})),
        ...list.map((e) => { const why = block(e.id), dv = e[k] - (now[kind]?.[k] ?? 0);
          return h('button', { class: 'shop-row', disabled: gold < e.price || !!why, title: why || null, onclick: () => close(e.id) },
            h('span', { class: 'nm' }, h('img', { class: 'eqi', src: equipIcon(e.id), alt: '' }), `${e.name}${e.grade ? ` · ${e.grade}级` : ''}`), h('span', {}, e[k]), h('span', { class: dv > 0 ? 'up' : dv < 0 ? 'down' : '' }, dv > 0 ? `+${dv}` : dv || '—'), h('span', {}, e.weight), h('span', {}, `${e.price}金`), h('small', {}, why || (gold < e.price ? '金不足' : ''))); }));
    }),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消'))], { wide: true });
}

// A three-quarter arc with its arrowhead, turning left (-1) or right (1): the font's ⟲ ⟳ fall back to a glyph too small to read.
const TURN_ICON = (dir) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" style="display:block${dir > 0 ? ';transform:scaleX(-1)' : ''}"><path d="M5.5 9.5A7.5 7.5 0 1 1 6 16.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 4.5 5.5 10l5.6-1.9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
function warUi(field) {
  const human = field.human;
  const localOpening = field.siege?.revision >= CORNER_LAYOUT_REVISION;
  return {
    log: (x) => { const box = $('.logbox'); if (box) box.prepend(h('p', { html: x })); if (PHONE) toast(x, 2400); },
    warOverview(on) { $('.warzoom .overview')?.setAttribute('aria-pressed', String(on)); $('#tip').hidden = true; },
    warRosterSelection(u) {
      for (const button of $$('.war-roster-rail button')) button.setAttribute('aria-pressed', String(Number(button.dataset.id) === u?.id));
    },
    warHud(s) {
      $('.warbar')?.remove();
      $('.war-zones')?.remove();
      const zones = s.deploying && human ? field.deploymentZones(human) : [];
      if (zones.length > 1) root().append(h('div', { class: 'panel war-zones', role: 'group', 'aria-label': s.deploymentZone == null ? '布阵区' : '全军集结地' },
        ...zones.map((zone, index) => h('button', { class: 'btn', 'data-zone': index,
          ...(s.deploymentZone == null ? {} : { 'aria-pressed': String(s.deploymentZone === index), title: '全军移至' + zone.name }),
          onclick: (e) => {
            war?.dismissOverview();
            if (s.deploymentZone == null || war?.switchDeployment(index)) war?.centreOn?.(...zone.anchor);
            if (e.detail === 0) $(`.war-zones [data-zone="${index}"]`)?.focus();
          } }, zone.name))));
      root().prepend(h('div', { class: 'panel warbar' },
        h('span', { class: 'day', title: `战场：${field.sceneProfile?.label ?? s.city}${field.weather === 'rain' ? ' · 雨天林河行军较慢，削弱火计，增强水计' : field.weather === 'snow' ? ' · 雪天行军较慢，白兵骑兵减少一次行动' : ''}` }, `${s.city}之战　第${s.day}日/${s.max}${field.weather ? ` · ${WEATHER_NAMES[field.weather]}` : ''}`),
        h('span', { class: `turn ${s.deploying ? 'deploy' : s.myTurn ? 'mine' : 'theirs'}` }, s.deploying ? '布阵中' : s.myTurn ? '我军行动' : '敌军行动'),
        field.siege?.camp ? h('span', { class: 'war-objective', title: '攻方占领前阵后可突破城门' }, field.campSecured ? '争夺城池' : '争夺前阵') : null,
        h('span', { class: 'side me' }, field.war.support && human === 'def' ? `${s.me.name}联军` : `${s.me.name}(${s.me.role})`, '机动力', h('b', {}, s.me.pool), `兵${s.me.troops} 米${s.me.rice} 金${s.me.gold}`),
        h('span', { class: 'side foe' }, `${s.foe.name}`, '机动力', h('b', {}, s.foe.pool), `兵${s.foe.troops} 米${s.foe.rice}`),
        warFlat ? h('button', { class: 'btn viewmode', title: '本场是平面战场，点此查看原因与如何换回3D战场', onclick: flatInfo }, '平面战场') : null));
      if (!$('.logbox')) root().append(h('div', { class: 'panel logbox' }), sysButtons());
      $('.wardock')?.remove();
      $('.warzoom')?.remove();
      const act = s.myTurn && !s.deploying, canSelect = s.myTurn || s.deploying;
      const roster = $('.war-roster-rail');
      if (roster) roster.remove();
      if (localOpening && canSelect && human) {
        const units = field.alive.filter(u => field.controls(u));
        if (units.length) root().append(h('div', { class: 'panel war-roster-rail', role: 'group', 'aria-label': '我军点将' },
          ...units.map(u => h('button', { class: 'btn', 'data-id': u.id, 'aria-pressed': String(war?.st.sel === u),
            title: `兵 ${field.O(u.id).soldiers}，体 ${field.O(u.id).hp}`, onclick: () => focusWarOfficer(war, u) },
          `${u.commander ? '★' : ''}${name(u.id)}`))));
      }
      const zoomByTurn = !PHONE && !warFlat;
      const zoom = localOpening ? h('div', { class: 'panel warzoom', role: 'group', 'aria-label': '战场缩放' },
        h('button', { class: 'btn icon', 'aria-label': '缩小战场', title: '缩小战场（−）', onclick: () => war?.zoom(260) }, '−'),
        h('button', { class: 'btn icon', 'aria-label': '放大战场', title: '放大战场（＋）', onclick: () => war?.zoom(-260) }, '＋'),
        h('button', { class: 'btn overview', 'aria-label': '战场全图', 'aria-pressed': String(war?.field === field && war.overviewActive()),
          title: '查看全图，按 Esc 或点击地图返回原视角', onclick: () => war?.toggleOverview() }, '全图')) : null;
      const rosterButton = () => h('button', { class: 'btn war-rosterbtn', disabled: !canSelect, title: '从我军名单选择武将（也可用 [ 和 ] 切换）', onclick: chooseWarOfficer }, '选将');
      root().append(h('div', { class: 'panel wardock' },
        s.deploying ? rosterButton() : h('button', { class: 'btn', disabled: !act || !s.canUndo, title: '撤销上一次移动，退还机动力（Z）', 'data-pad': 'x', onclick: () => war?.undo() }, '撤销', h('kbd', {}, 'Z')),
        // Turning the 3D board (Q / E, or a right drag): a pair riding over the dock's right end, so the dock keeps its width beside the foe's card.
        h('div', { class: 'panel turnpair' },
          // 威胁和选将放在上方工具栏，避免挤占敌我武将卡片；平面地图的威胁范围仍由 R 查看。
          h('button', { class: 'btn icon threatbtn', 'aria-pressed': String(threatPinned), title: '敌军威胁范围（按住 R 临时查看）：敌军下次行动时，任何一名敌将单独最远能打到的格子。机动力全军共用，不是全体同时能到。指着一名敌将只看他一人的', 'aria-label': '敌军威胁范围', onclick: toggleThreat }, '威', h('kbd', { class: 'pad-only', 'data-glyph': 'y' })),
          s.deploying ? null : rosterButton(),
          h('button', { class: 'btn icon turnbtn', title: '向左旋转视角（Q，或按住右键拖动）', 'aria-label': '向左旋转视角', html: TURN_ICON(-1), onclick: () => war?.rotate?.(-1) }),
          h('button', { class: 'btn icon turnbtn', title: '向右旋转视角（E，或按住右键拖动）', 'aria-label': '向右旋转视角', html: TURN_ICON(1), onclick: () => war?.rotate?.(1) }),
          zoomByTurn ? zoom : null),
        h('button', { class: 'btn terrainbtn', 'aria-pressed': String(terrainPinned), title: '人物淡出，显示被遮住的地形（按住 T 临时查看）', onclick: () => { terrainPinned = !terrainPinned; terrainView(); } }, '地形', h('kbd', { 'data-glyph': 'l3' }, 'T')),
        PHONE ? h('button', { class: 'btn icon cyclebtn', disabled: !canSelect, 'aria-label': '上一名武将', onclick: () => keyCycle(-1) }, '‹') : null,
        PHONE ? h('button', { class: 'btn icon cyclebtn', disabled: !canSelect, 'aria-label': '下一名武将', onclick: () => keyCycle(1) }, '›') : null,
        h('button', { class: 'btn primary', disabled: !act, title: '我军全体待机，结束本日（Enter）', 'aria-label': '待机并结束本日', 'data-pad': 'y-hold', onclick: () => endDay() }, h('span', { class: 'day-full' }, '待机·结束本日'), h('span', { class: 'day-short' }, '结束本日'), h('kbd', {}, '⏎'))));
      if (zoom && !zoomByTurn) root().append(zoom);
    },
    // two of these make a 计略 when the picture is off: each takes half the original's 3.48 s less the wrap-up
    stratBanner: (n) => banner(n, '#c070ff', paced(ORIGINAL.strategyCast)),
    // the original's 95-frame window after a 计略: what it did, closing by itself (Enter / a click sooner)
    // who / mood: the face the original's window wears (war-view playStrategy); also the 十面埋伏 report.
    stratResult: (n, text, who = null, mood = 'calm') => message(n, text, who, mood, { auto: paced(ORIGINAL.strategyResult) }),
    // 升级 and the 计略 it opens (messages 4A/4D and 4B, bank13 $C74F): windows the player closes, as the original's wait for a button.
    levelUp: ({ id, to, warFrom, war }) => message('升级', `<strong>${name(id)}升级了</strong>　等级 ${to}${war > warFrom ? `<br>武力提升了 ${war - warFrom}（${warFrom}→${war}）` : ''}`, id, 'joy'),
    learnStrategies: ({ id, names }) => message('计略', `<strong>${name(id)}学会了新的计略</strong><br>${names.join('、')}`, id, 'joy'),
    deploy(on) {
      $('.deploybtn')?.remove();
      if (on) root().append(h('div', { class: 'panel deploybtn' },
        h('div', {}, h('b', {}, '布阵'), h('p', { class: 'hint' }, pad.active ? padText((k) => `光标选我军武将按 ${k('a')}，再到绿色格按 ${k('a')} 放置。`) : '点选我军武将，再点绿色格放置。', h('br'), field.approaches?.barriers ? '仅高亮地格可布阵，开战后不能再调整。' : '地形不限，开战后不能再调整。')),
        h('button', { class: 'btn primary', 'data-pad': 'y-hold', onclick: () => war?.finishDeploy() }, '布阵完成', h('kbd', { class: 'pad-only' }))));
    },
    warUnit(info) {
      const was = document.activeElement?.closest?.('.actpanel') ? document.activeElement.dataset : null; // the row the keys were on
      $('.unitpanel:not(.compare)')?.remove(); $('.unitacts')?.remove();
      if (!info) { panelKey = null; $('.actpanel')?.remove(); return cardBoxTidy(); }
      const { u, o, mine, village, canRetreat, canUndoHim, strategies, recast, deploying, busy, flash, asking, targets, stage, confirm, canAttack } = info;
      const ours = mine && field.turn === human && !deploying;
      // His commands stand in his card, the same place whoever he is and wherever he stands, flat or 3D (D32: they used to stand
      // beside him and dock into the card when no spot was clear). While the field plays a move, attack or 计略 out they stay in
      // place but greyed, so the card does not reflow on every action and a list cannot open on a pool that is about to change.
      // Phone: a move waits for its second tap (src/war/interact.js): his card offers the same answer as buttons.
      const ask = PHONE && stage === 'cmds' && ours && !asking && !busy ? war.st.moveAsk : null;
      let acts = ask ? [
        h('button', { class: 'btn primary movego', onclick: () => { moveTapped = true; war.clickCell(ask.x, ask.y); } }, '确认移动', h('small', {}, `机动力 −${ask.spent}`)),
        h('button', { class: 'btn', onclick: () => war.cancel() }, '取消'),
      ] : stage === 'cmds' && ours && !asking ? [
        // 攻击: the enemies beside him in the panel (one alone is asked about at once); a click on a red cell asks the same.
        canAttack ? h('button', { class: 'btn', disabled: !!busy, title: '攻击相邻的敌将（机动力 2），在左侧确认后进入白兵战', onclick: () => war.openAttacks() }, '攻击') : null,
        strategies.length ? h('button', { class: 'btn', disabled: !!busy, 'aria-haspopup': 'menu', 'data-key': 'f', title: '计略（F）', onclick: () => war.openStrategies() }, '计略', h('kbd', { class: 'keycap', 'data-label': 'F' })) : null,
        // 再施: the 计略 he cast last, straight to its targets (the one he cast it on first); greyed, with the reason, when it cannot be cast now.
        recast ? h('button', { class: 'btn recast', disabled: !!busy || !recast.usable, 'data-key': 'x', title: recast.usable ? `再施${recast.name}：机动力 ${recast.cost}，目标照常选择并确认（X）` : `现在不能再施${recast.name}：${recast.why || '无法施展'}`,
          onclick: () => war.recast() }, '再施', h('small', {}, recast.name), h('kbd', { class: 'keycap', 'data-label': 'X' })) : null,
        canUndoHim ? h('button', { class: 'btn', disabled: !!busy, title: '撤销他刚才的移动，退还机动力（Z）', onclick: () => war.undo() }, '撤销移动') : null,
        canRetreat ? h('button', { class: 'btn', disabled: !!busy, onclick: () => retreatDialog(field, u) }, '退却') : null,
        village === '病院' ? (o.hp >= G.maxHp(o, u.id)
          ? h('button', { class: 'btn', disabled: true, title: '体力已满，无需治疗' }, '体力已满')
          : h('button', { class: 'btn', disabled: !!busy, title: `体力 ${o.hp}/${G.maxHp(o, u.id)}，恢复 35–45`, onclick: () => war.service('hospital') }, '治疗 50金')) : null,
        village === '武器店' ? h('button', { class: 'btn', disabled: !!busy, onclick: () => warShop(field, u) }, '武器店') : null,
        // 米店 buys and sells, as the original's field shop does (bank9 $C0BB states 1 and 2; D30, 2026-11-10). Each asks for the
        // amount with the city's rate and what the side holds; a trade that cannot be made is greyed with the reason.
        ...(village === '米店' ? (() => {
          const ch = field.chest(human), [sell, buy] = D.cities[field.war.city].rice_rate;
          const canBuy = Math.min(Math.floor((ch.gold * buy) / 100), 9999 - ch.rice), noSell = !ch.rice ? '军粮已尽' : ch.gold >= 9999 ? '军资金已满' : '';
          return [
            h('button', { class: 'btn', disabled: !!busy || canBuy < 1, title: canBuy < 1 ? (ch.rice >= 9999 ? '军粮已满' : '军资金不足') : `100金可买米 ${buy}`, onclick: async () => {
              const v = await sliders('买米', [{ key: 'q', label: '米', min: 1, max: canBuy, step: 1, value: Math.min(canBuy, 100) }], { note: `100金可买米 ${buy}　军资金 ${ch.gold}　军粮 ${ch.rice}` });
              if (v) war.service('rice', v.q);
            } }, '买米'),
            h('button', { class: 'btn', disabled: !!busy || !!noSell, title: noSell || `卖100米得金 ${sell}`, onclick: async () => {
              const v = await sliders('卖米', [{ key: 'q', label: '米', min: 1, max: ch.rice, step: 1, value: Math.min(ch.rice, 100) }], { note: `卖100米得金 ${sell}　军资金 ${ch.gold}　军粮 ${ch.rice}　米尽即败北` });
              if (v) war.service('sell', v.q);
            } }, '卖米'),
          ];
        })() : []),
      ].filter(Boolean) : [];
      // Phone: 攻击, 计略, 再施 and 撤销移动 each keep a slot of their own at the foot of the stack whether or not they can be used now
      // (greyed, with the reason), so the thumb finds each in the same place for every general. What a place offers (退却, 治疗, the
      // shops) and the answer to a move stand in the row above them, which comes and goes without moving the four.
      if (PHONE && stage === 'cmds' && ours && !asking) {
        const is = (b, t) => b.firstChild?.textContent === t, take = (t) => { const i = acts.findIndex((b) => is(b, t)); return i < 0 ? null : acts.splice(i, 1)[0]; };
        const off = (t, why) => h('button', { class: 'btn slot', disabled: true, title: why }, t, ask ? null : h('small', {}, why));
        const extra = ask ? [acts[1], acts[0]] : null; // 取消 on the left, 确认移动 under the right thumb
        if (ask) acts = [];
        const four = [take('攻击') ?? off('攻击', '身旁无敌将'), take('计略') ?? off('计略', strategies.length ? '' : '未学计略'), take('再施') ?? off('再施', '尚未施计'), take('撤销移动') ?? off('撤销移动', '未移动')];
        for (const b of four) b.classList.add('slot');
        const above = extra ?? acts; // what is left: the place's own commands
        // 确认移动 stood where 退却 (or 治疗 50金) stands once he has moved: a thumb's quick run of taps on it must not run on into
        // that. The place's commands wake a moment after the move has played out.
        if (!ask && !busy && moveTapped) { moveTapped = false; actsHold = performance.now() + 700; }
        // Asleep, a button lets the tap through to the stack under it (src/phone.css), where it does nothing; every such tap keeps
        // the row asleep a little longer (the listener below), so the row wakes only once the thumb has stopped.
        const wake = (b) => { const left = actsHold - performance.now(); if (left > 0) setTimeout(() => wake(b), left); else b.classList.remove('asleep'); };
        if (!ask && (moveTapped || actsHold > performance.now())) for (const b of above) { b.classList.add('asleep'); if (!moveTapped) wake(b); }
        acts = [...(above.length % 2 ? [h('span', { class: 'gap' })] : []), ...above, ...four];
      }
      const picking = stage === 'targets' || stage === 'confirm';
      cardBox().prepend(unitCard({ u, o, field, D, mine, village: village, side: 'left', portrait: figure(u.id), name, expText, equipIcon, flash: !!flash, acts,
        hint: deploying ? (pad.active ? padText((k) => `光标移到绿色格按 ${k('a')} 放置此武将`) : '点击绿色格放置此武将')
          : stage === 'attacks' ? '在左侧选择攻击目标' : stage === 'strike' ? '在左侧确认攻击' : stage === 'strats' ? '在左侧选择计略' : picking && targets ? (stage === 'confirm' ? '在左侧确认施展' : `点紫色格或左侧名单里的武将，施展${targets.name}`) : stage === 'confirm' ? '在左侧确认施展'
          : village ? `所在：${village === '病院' ? '医馆' : village}` : mine && field.turn === human ? (pad.active ? padText((k) => `光标移到金格按 ${k('a')} 移动；对他再按 ${k('a')} 打开命令；对红格敌将按 ${k('a')}，再按 ${k('a')} 开战（2机动力）`) : PHONE ? (ask ? '再点一次该格，或点「确认移动」' : '点金格看路线，再点一次移动；点红格敌将开战') : '金格移动；点红格敌将，在左侧确认后开战（2机动力）') : mine ? '敌军行动中' : u.side === human ? '友军自动行动' : '敌将' }));
      // On a short window the 计略 steps fold his card to name, bars and gear, so the panel above it has room for its list.
      if (['strats', 'targets', 'confirm', 'attacks', 'strike'].includes(stage) && innerHeight <= 760) $('.unitpanel:not(.compare)')?.classList.add('brief');
      actPanel(info, was);
    },
    // The target the pointer or the pad's cursor is on, lit in the panel's list and scrolled into it (null: none).
    warHot(id) {
      for (const b of $$('.actpanel [data-target].hot')) if (Number(b.dataset.target) !== id) b.classList.remove('hot');
      const b = id == null ? null : $(`.actpanel [data-target="${id}"]`);
      if (b && !b.classList.contains('hot')) { b.classList.add('hot'); b.scrollIntoView({ block: 'nearest' }); }
    },
    // The foe's card beside ours: while one of ours is selected and the pointer is on an enemy, or a 攻击 / 计略
    // is being asked about him. `null` puts it away.
    warCompare(info) {
      $('.unitpanel.compare')?.remove();
      if (!info) return cardBoxTidy();
      const { u, o, village } = info;
      cardBox().append(unitCard({ u, o, field, D, mine: false, village, side: 'right', portrait: figure(u.id), name, expText, equipIcon }));
    },
  };
}

// ---------- The action panel (D32, docs/战场操作与白兵入口优化方案_2026-11-10_D32.md) ----------
// A 计略 is chosen, its target picked and the cast confirmed in one panel at the left edge, the same place whoever casts and
// wherever he stands (feedback D32, kevin@devblog, 仔仔周@devblog: the commands and the target list moved about between his side,
// his card and the top left). On the 3D map it is a column under 系统 that the camera always keeps out of the frame (frameWar's
// left inset); the flat board does not move or shrink for it, so there the panel rises from the strip of cards at the bottom
// (a target it covers can still be taken by name from the list). Head: who, the army's 机动力 (it is the army's, not his own)
// and the step; body: the 计略 or the targets; foot: what will happen and the buttons, which never move with the list's length.
if (PHONE) addEventListener('pointerdown', (e) => { if (performance.now() < actsHold && e.target.closest?.('.unitpanel .acts')) actsHold = performance.now() + 500; }, true);
let moveTapped = false, actsHold = 0; // phone: 确认移动 was tapped; until when the commands in its row stay asleep after the move
let stratArmed = null; // phone: the 计略 whose row was tapped once (its description is up); a second tap picks it
let panelKey = null; // the step on screen: `caster:stage:计略`, to tell a step that has just come up from one redrawn
const panelWidth = () => (innerWidth <= 1200 ? 252 : 288);
function actPanel(info, was) {
  const { u, stage, strategies, targets, confirm, busy, attacks, strike } = info;
  if (!['strats', 'targets', 'confirm', 'attacks', 'strike'].includes(stage) || !war) { $('.actpanel')?.remove(); panelKey = null; return; }
  const f = war.field, pool = f.pool[f.human], S = confirm ?? targets, fighting = stage === 'attacks' || stage === 'strike';
  const key = `${u.id}:${stage}:${S?.id ?? ''}:${(confirm?.t ?? strike?.t)?.id ?? ''}`, fresh = key !== panelKey; panelKey = key;
  // ↑ ↓ walk the rows (Tab still works); a held arrow keeps walking, but never picks.
  const walk = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const l = [...e.currentTarget.closest('.ap-body').querySelectorAll('button:not([disabled])')]; if (l.length < 2) return;
    e.preventDefault(); l[(l.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length].focus();
  };
  const back = h('button', { class: 'btn ap-back', disabled: !!busy, onclick: () => war.cancel() }, '返回', h('kbd', { 'data-glyph': 'b' }, 'Esc'));
  let body, foot;
  if (stage === 'strats') {
    // Each 计略 with its cost; one he cannot cast now says why in the row itself (not only in a tooltip). The foot tells what the
    // one pointed at or walked to does and where it can be cast.
    const idle0 = '命中率随智力、等级和距离变化，选择计略可查看条件', info2 = h('p', { class: 'hint ap-info' });
    // Phone: there is no pointer to hover with, so the first tap on a 计略 tells what it does (and marks the row) and the second picks
    // it; one that cannot be cast is told the same way, with the reason. stratArmed outlives the panel's redraws.
    if (fresh) stratArmed = null;
    const idle = PHONE ? '点一下计略看说明，再点一次选用' : idle0;
    const weather = (id) => war.field.strategyWeather(u, id);
    const tell = (x) => {
      if (!x) { info2.textContent = idle; return; }
      const i = STRAT_INFO[x.id], conditions = weather(x.id);
      info2.replaceChildren(h('b', {}, x.name), `　${i.does}。条件：${war.field.strategyWhere(u, x.id)}。`,
        conditions ? `${conditions}。` : '',
        x.usable ? (PHONE ? h('i', { class: 'again' }, '再点一次选用') : '') : h('em', {}, `现在不能用：${x.why || '无法施展'}`));
    };
    // (the second tap of a quick pair is the pick: it does not pass fresh2, which refuses the second click of a double click)
    const arm = (x, e) => { stratArmed = x.id; for (const b of e.currentTarget.parentNode.children) b.classList.toggle('on', b === e.currentTarget); tell(x); };
    // The row says it short (the foot has the whole reason): no mobility, no target in reach, or his own place.
    const short = (w = '') => w.startsWith('机动力不足') ? '机动力不足' : w.replace(/^(\d+格内)没有符合条件的敌军.*$/, '$1无合适目标') || '无法施展';
    body = h('div', { class: 'ap-body strats', role: 'menu', 'aria-label': '计略', onpointerleave: PHONE ? null : () => tell(null) },
      ...strategies.map((x) => h('button', { class: `btn${PHONE && stratArmed === x.id ? ' on' : ''}${PHONE && !x.usable ? ' off' : ''}`, role: 'menuitem', disabled: !!busy || (!PHONE && !x.usable), 'aria-disabled': PHONE && !x.usable ? 'true' : null, 'data-sid': x.id, title: [STRAT_INFO[x.id].does, `条件：${war.field.strategyWhere(u, x.id)}`, weather(x.id), x.usable ? '' : `现在不能用：${x.why || '无法施展'}`].filter(Boolean).join('\n'),
        onclick: (e) => { if (PHONE && (!x.usable || stratArmed !== x.id)) return arm(x, e); if (PHONE || fresh2(e)) war.chooseStrategy(x.id); }, onfocus: PHONE ? null : () => tell(x), onkeydown: walk },
      h('span', {}, x.name, x.last ? h('i', { class: 'lasttag' }) : null), h('small', {}, x.cost), x.usable ? null : h('em', {}, short(x.why)))));
    // A greyed button takes no pointer events of its own in every browser, so the list watches the pointer for it.
    tell(PHONE ? strategies.find((x) => x.id === stratArmed) : null);
    if (!PHONE) body.addEventListener('pointermove', (e) => { const b = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.ap-body.strats .btn'); tell(b ? strategies.find((x) => String(x.id) === b.dataset.sid) : null); });
    foot = h('div', { class: 'ap-foot' }, info2, h('div', { class: 'ap-btns' }, back));
  } else if (fighting) {
    // 攻击 (D32 §6): the enemies beside him, then what the cards do not say and bears on whether to strike: the 白兵's ground (his
    // cell), a castle he holds (he stands in its formation; ours is chosen as ever), whether he is their 总大将, and what is left.
    const t = strike?.t ?? null, on = (r) => t && r.u === t, entering = !!strike?.entering;
    const point = (r) => war?.hoverCell?.({ x: r.u.x, y: r.u.y }, true);
    const reach = (r) => { point(r); if (document.body.dataset.input !== 'mouse') war.keepInView?.(r.u); };
    body = h('div', { class: 'ap-body targets attacks', role: 'group', 'aria-label': '攻击的目标' },
      ...(attacks ?? []).map((r) => h('button', { class: `btn${on(r) ? ' on' : ''}`, disabled: !!busy, 'data-target': r.u.id, 'aria-pressed': on(r) ? 'true' : 'false',
        title: on(r) ? `再按一次攻击${name(r.u.id)}` : `攻击${name(r.u.id)}：兵 ${r.o.soldiers}，白兵地形 ${r.ground}`,
        onclick: (e) => war.clickCell(r.u.x, r.u.y, e), onpointerenter: () => point(r), onfocus: () => reach(r), onkeydown: walk },
      h('span', {}, `${r.commander ? '★' : ''}${name(r.u.id)}`), h('small', {}, `兵${r.o.soldiers}`), h('em', {}, r.ground))));
    const sum = strike ? [
      h('p', { class: 'ap-who' }, name(u.id), h('i', {}, '→'), '攻击', h('i', {}, '→'), name(t.id)),
      // Phone: the foe's card shows his name and bars only (its figures are a hover's on a desktop), so the two are set side by side here.
      ...(PHONE ? [[u, info.o, 'mine'], [t, attacks?.find((r) => r.u === t)?.o, 'foe']].filter(([, o]) => o).map(([x, o, c]) => h('p', { class: `ap-vs ${c}` }, h('b', {}, name(x.id)), `武${o.war} 智${o.int} 等级${o.level} 兵${o.soldiers} 体${o.hp}`)) : []),
      // Every line but the last hint stays at every size: these are what the cards do not say (the hint only repeats the buttons).
      h('p', {}, '白兵地形：', h('b', {}, strike.ground), strike.castle ? `；${name(t.id)}在城内，守方用城池阵，你方照常选阵` : ''),
      strike.commander ? h('p', { class: 'ap-key' }, '敌总大将：白兵中斩杀或俘获他即结束战争（他撤出且生还则战争继续）') : null,
      h('p', {}, `消耗 ${strike.cost}，全军余 `, h('b', {}, strike.left), `（还够攻击 ${strike.attacks} 次）`),
      h('p', { class: 'ap-warn' }, '开战后不能撤回'),
      PHONE ? null : h('p', { class: 'hint' }, entering ? '正在进入战斗…' : pad.active ? padText((k) => `再对${name(t.id)}按 ${k('a')}，或按「进入白兵战」`) : `再点${name(t.id)}或按 Enter 进入白兵战`),
    ] : [h('p', {}, `消耗 2，全军余 `, h('b', {}, pool - 2), `（还够攻击 ${Math.max(0, Math.floor((pool - 2) / 2))} 次）`),
      h('p', { class: 'hint' }, pad.active ? padText((k) => `选好敌将按 ${k('a')}；推右到地图上选`) : '点红格或名单里的敌将')];
    const go = h('button', { class: `btn primary ap-go${strike && fresh ? ' arming' : ''}`, disabled: !!busy || !strike || entering, title: strike ? `攻击${name(t.id)}，进入白兵战（Enter）` : '先选一名敌将',
      onclick: (e) => war.commitAttack(e) }, entering ? '正在进入战斗…' : '进入白兵战', entering ? null : h('kbd', { 'data-glyph': 'a' }, '⏎'));
    if (strike && fresh) setTimeout(() => go.classList.remove('arming'), GUARD);
    const aim = h('button', { class: 'btn ap-aim', disabled: !!busy, 'data-key': 'l', 'data-pad': 'r3', title: '镜头移到目标处（L）',
      onclick: () => { const id = Number(document.activeElement?.dataset?.target ?? NaN), r = attacks?.find((x) => x.u.id === id); war.locate(t ?? r?.u ?? attacks?.[0]?.u); } }, '定位目标', h('kbd', { 'data-label': 'L' }, 'L'));
    foot = h('div', { class: 'ap-foot' }, h('div', { class: 'ap-sum' }, ...sum.filter(Boolean)), h('div', { class: 'ap-btns' }, back, war.flat ? null : aim, go));
  } else {
    const t = confirm?.t ?? null, on = (r) => t && r.u === t;
    const weather = confirm ? war.field.strategyWeather(u, confirm.id) : '';
    const setCount = (n, preferred) => {
      war.setCastCount(n);
      ($(`.actpanel [aria-label="${preferred}"]:not(:disabled)`) ?? $('.actpanel .runtimes button:not(:disabled)') ?? $('.actpanel .ap-go'))?.focus({ preventScroll: true });
    };
    const point = (r) => war?.hoverCell?.({ x: r.u.x, y: r.u.y }, true);
    // A row walked to with the keys or the pad brings its general into the clear if he is not (a pointer sweeping the list does not).
    const reach = (r) => { point(r); if (document.body.dataset.input !== 'mouse') war.keepInView?.(r.u); };
    body = targets ? h('div', { class: 'ap-body targets', role: 'group', 'aria-label': `${targets.name}的目标` },
      ...targets.rows.map((r) => h('button', { class: `btn${on(r) ? ' on' : ''}`, disabled: !!busy, 'data-target': r.u.id, 'data-last': r.last ? '' : null, 'aria-pressed': on(r) ? 'true' : 'false',
        title: `${on(r) ? '再按一次施展' : '对'}${name(r.u.id)}${on(r) ? '' : `施展${targets.name}`}：${targets.id === 8 ? `忠诚 ${r.o.loyalty}，` : ''}命中率约 ${r.chance}%`,
        onclick: (e) => war.clickCell(r.u.x, r.u.y, e), onpointerenter: () => point(r), onfocus: () => reach(r), onkeydown: walk },
      h('span', {}, `${r.commander ? '★' : ''}${name(r.u.id)}`, r.last ? h('i', { class: 'lasttag' }) : null), h('small', {}, `兵${r.o.soldiers}`), h('em', {}, `${r.chance}%`))))
      : h('div', { class: 'ap-body none' }, h('p', { class: 'hint' }, `${name(u.id)}在此林中设下伏兵，兵 100 留作伏兵，5 日内敌军走进两格内的森林时遭伏击。`));
    const sum = confirm ? [
      h('p', { class: 'ap-who' }, name(u.id), h('i', {}, '→'), confirm.name, ...(t ? [h('i', {}, '→'), name(t.id)] : [])),
      t ? h('p', {}, confirm.loyalty != null ? `${name(t.id)}忠诚 ${confirm.loyalty}，` : '', `命中率约 `, h('b', {}, `${confirm.chance}%`)) : null,
      h('p', {}, `每次消耗 ${confirm.cost}，最多消耗 ${confirm.cost * confirm.count}，预计余 ${confirm.pool - confirm.cost * confirm.count}`),
      confirm.maxCount > 1 ? h('div', { class: 'runtimes', role: 'group', 'aria-label': '连续施放次数', onkeydown: (e) => {
        if (e.key === 'Enter' && !e.fromPad && !e.isComposing) {
          e.preventDefault(); e.stopPropagation();
          war.commitCast(e, { fromCount: true }); return;
        }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault(); e.stopPropagation(); const up = e.key === 'ArrowRight'; setCount(confirm.count + (up ? 1 : -1), up ? '增加施放次数' : '减少施放次数');
      } },
        h('span', {}, '次数 '), h('button', { class: 'btn', disabled: confirm.count <= 1, 'aria-label': '减少施放次数', onclick: (e) => { if (fresh2(e)) setCount(confirm.count - 1, '减少施放次数'); } }, '−'),
        h('b', {}, String(confirm.count)), h('button', { class: 'btn', disabled: confirm.count >= confirm.maxCount, 'aria-label': '增加施放次数', onclick: (e) => { if (fresh2(e)) setCount(confirm.count + 1, '增加施放次数'); } }, '＋'),
        h('button', { class: 'btn', 'aria-label': '最多施放次数', onclick: (e) => { if (fresh2(e)) setCount(confirm.maxCount, '最多施放次数'); } }, '最多')) : null,
      h('p', { class: 'ap-does' }, `效果：${STRAT_INFO[confirm.id].does}`),
      weather ? h('p', { class: 'ap-key ap-weather' }, weather) : null,
      h('p', { class: 'hint' }, pad.active ? padText((k) => (t ? `再对${name(t.id)}按 ${k('a')}，或按「施展」` : `按「施展」`)) : t ? `再点${name(t.id)}或按 Enter 施展` : '按 Enter 或「施展」'),
    ] : [h('p', {}, `消耗 ${targets.cost}，全军余 `, h('b', {}, pool - targets.cost), `（还够攻击 ${Math.max(0, Math.floor((pool - targets.cost) / 2))} 次）`),
      targets.blocked ? h('p', { class: 'ap-warn', role: 'status' }, h('b', {}, name(targets.blocked.u.id)), '　', targets.blocked.reason)
        : h('p', { class: 'hint' }, pad.active ? padText((k) => `选好目标按 ${k('a')}；推右到地图上选`) : '点紫色格或名单里的武将')];
    // 施展 stands in its place from the start, greyed until a target is picked, so the buttons never move between the steps.
    // Picked, it is held off for a moment (src/commitguard.js): the click or the key that picked the target does not cast.
    const go = h('button', { class: `btn primary ap-go${confirm && fresh ? ' arming' : ''}`, disabled: !!busy || !confirm, title: confirm ? `施展${confirm.name}（Enter）` : '先选一个目标',
      onclick: (e) => war.commitCast(e) }, confirm ? `施展${confirm.name}` : '施展', h('kbd', { 'data-glyph': 'a' }, '⏎'));
    if (confirm && fresh) setTimeout(() => go.classList.remove('arming'), GUARD);
    const aim = targets || t ? h('button', { class: 'btn ap-aim', disabled: !!busy, 'data-key': 'l', 'data-pad': 'r3', title: war.flat ? '平面战场全图可见' : '镜头移到目标处（L）',
      onclick: () => { const id = Number(document.activeElement?.dataset?.target ?? NaN), r = targets?.rows.find((x) => x.u.id === id); war.locate(t ?? r?.u ?? targets?.rows[0]?.u); } }, '定位目标', h('kbd', { 'data-label': 'L' }, 'L')) : null;
    foot = h('div', { class: 'ap-foot' }, h('div', { class: 'ap-sum' }, ...sum.filter(Boolean)), h('div', { class: 'ap-btns' }, back, war.flat ? null : aim, go));
  }
  const step = fighting ? ['命令', '攻击', ...(strike ? [name(strike.t.id)] : [])] : ['命令', '计略', ...(stage !== 'strats' && S ? [S.name] : [])];
  const el = h('div', { class: `panel actpanel ${stage}${war.flat ? ' flat' : ''}`, role: 'group', 'aria-label': `${name(u.id)}的${fighting ? '攻击' : '计略'}` },
    h('div', { class: 'ap-head' }, h('b', {}, name(u.id)), h('span', { class: 'ap-pool' }, '全军机动力 ', h('b', {}, pool)),
      h('div', { class: 'ap-step' }, ...step.flatMap((x, i) => (i ? [h('i', {}, '›'), h('span', {}, x)] : [h('span', {}, x)])))),
    body, foot);
  const old = $('.actpanel'), scroll = old?.querySelector('.ap-body')?.scrollTop ?? 0;
  if (old) old.replaceWith(el);
  else { el.classList.add('entering'); root().append(el); }
  placePanel(el);
  if (!fresh) el.querySelector('.ap-body').scrollTop = scroll;
  // The keys go to the list as it comes up, never to 施展 (D32 §9.2): the 计略 he cast last, the target he was on (or cast on
  // last), the picked target in the confirmation; a redraw keeps the row that had the focus, and a focus the player took back
  // to the map (the pad's right out of the list, a click there) stays where he put it.
  if (busy || (!fresh && !was)) return;
  const pickRow = stage === 'strats'
    ? (was?.sid != null && el.querySelector(`[data-sid="${was.sid}"]:not(:disabled)`)) || (info.chosen != null && el.querySelector(`[data-sid="${info.chosen}"]:not(:disabled)`)) || el.querySelector('.strats [data-sid] .lasttag')?.closest('button:not(:disabled)') || el.querySelector('.strats button:not(:disabled)')
    : ((confirm?.t ?? strike?.t) && el.querySelector(`[data-target="${(confirm?.t ?? strike?.t).id}"]`)) || (was?.target != null && el.querySelector(`[data-target="${was.target}"]`)) || (targets?.focusId != null && el.querySelector(`[data-target="${targets.focusId}"]`)) || el.querySelector('[data-target][data-last]') || el.querySelector('[data-target]') || (stage === 'confirm' || stage === 'strike' ? back : null);
  pickRow?.focus({ preventScroll: true }); pickRow?.scrollIntoView?.({ block: 'nearest' });
}
// A row picks on a new input only: not the second click of a double click, not a key held from the step before.
const fresh2 = (e) => freshInput(e, { pick: true });
// 3D: a column from under 系统 down to the cards; flat: rising from the strip of cards at the bottom, over the board's edge.
function placePanel(el = $('.actpanel')) {
  if (!el || !war) return;
  if (PHONE) { for (const k of ['width', 'top', 'height', 'bottom', 'maxHeight']) el.style[k] = ''; return; } // src/phone.css places it
  el.style.width = `${panelWidth()}px`;
  if (war.flat) { el.style.top = ''; el.style.height = ''; el.style.bottom = `${FLAT_INSET.bottom + 4}px`; el.style.maxHeight = `${innerHeight - FLAT_INSET.top - FLAT_INSET.bottom - 12}px`; return; }
  const top = ($('.sysbtns')?.getBoundingClientRect().bottom ?? 96) + 10, card = $('.unitpanel:not(.compare)')?.getBoundingClientRect();
  // Under 1200 px the foe's card stacks as a strip over ours (ui.css): its room is kept whether it is up or not, so the column does not jump.
  const bottom = Math.max(top + 200, (card?.top ?? innerHeight - 220) - 10 - (innerWidth <= 1200 ? 76 : 0));
  el.style.bottom = ''; el.style.maxHeight = ''; el.style.top = `${top}px`; el.style.height = `${bottom - top}px`;
}
addEventListener('resize', () => placePanel());
// The two general cards share one row above the dock (ours first, the foe's after), so they never overlap
// whatever the width; the row stacks them when the window is narrow (ui.css .warcards).
const cardBox = () => $('.warcards') ?? root().appendChild(h('div', { class: 'warcards' }));
const cardBoxTidy = () => { const b = $('.warcards'); if (b && !b.children.length) b.remove(); };

// The selected general's commands stand beside him on the war map, flat or 3D, so 计略 and its targets are a short reach
// apart wherever he is (playtest of 2026-10-30, T10); the panel at the bottom keeps his particulars. Right of
// him unless that runs off the screen, kept inside the band between the HUD strips (flat) or clear of the HUD panels (3D).
// On the 3D map the camera moves. While it only slides (WASD, a drag) the bar rides along with him as it stands, and once the
// camera has come to rest it looks for its spot again; a turn or a zoom changes the cells round him, so it is placed again every
// frame of those (feedback R05, 2026-11-02: it jumped about under WASD). Where every spot would cover another general, a cell he
// can walk to, strike or cast on, or a panel, and while he is off the screen, `dock` takes the buttons into his card instead; they
// come back beside him once a spot is clear (feedback G01, 2026-11-04: 计略 and 退却 stood on the cell the player wanted). The attack
// prompt has no card: over a general or a target it is hidden, over plain move cells it stays, since those are not its question.
function besideUnit(u, acts, label = `${name(u.id)}的命令`, dock = null) {
  const live = acts.filter(Boolean);
  if (!live.length || !war?.screenOf) return null;
  const el = h('div', { class: 'panel unitacts', role: 'toolbar', 'aria-label': label }, ...live);
  // Move / attack / 计略 cells and other generals stay clickable while the bar is up, so of the spots round him
  // (right, left, then a step further out, then above and below) it takes the first that covers none of them;
  // and one that keeps off the cards, the dock and the other panels.
  let last = null, lens = '', side = null, off = null, still = 0, moved = false, docked = false, away = false;
  const toCard = (on) => {
    if (on === docked) return;
    const box = on ? dock?.() : el;
    if (on && !box) { el.style.visibility = 'hidden'; docked = true; el.dataset.docked = ''; return; } // nowhere to go: out of the way
    const held = document.activeElement; box.append(...live); docked = on;
    el.style.visibility = on ? 'hidden' : ''; on ? (el.dataset.docked = '') : delete el.dataset.docked;
    if (live.includes(held)) held.focus({ preventScroll: true }); // a move takes the focus off a button (the 计略 target list is walked with the keys)
  };
  // The camera's turn, tilt and distance: unchanged between two frames, it only slid.
  const lensOf = () => { const v = war.viewState?.() ?? {}; return `${v.yaw?.toFixed(4)},${v.pitch?.toFixed(4)},${v.dist?.toFixed(3)},${innerWidth},${innerHeight}`; };
  el.place = (force = true) => {
    // A camera easing to rest creeps by fractions of a pixel for seconds; under half a pixel a frame counts as still.
    const three = !war.flat, c = war.screenOf(u.x, u.y), key = { x: c.x, y: c.y, cw: c.cw, w: innerWidth, h: innerHeight };
    if (!force && last && Math.abs(c.x - last.x) < 0.5 && Math.abs(c.y - last.y) < 0.5 && Math.abs(c.cw - last.cw) < 0.1 && last.w === innerWidth && last.h === innerHeight) {
      if (moved && ++still === 12) { moved = false; pick(c, three, true); } // the camera has come to rest
      return;
    }
    const slid = !force && three && off && lensOf() === lens;
    last = key; still = 0; moved = !force;
    const top = three ? ($('.warbar')?.getBoundingClientRect().bottom ?? 0) + 6 : FLAT_INSET.top + 6, bottom = three ? innerHeight - 8 : innerHeight - FLAT_INSET.bottom - 6;
    if (c.x < 0 || c.x > innerWidth || c.y < top || c.y > bottom) { away = true; return toCard(true); } // he is off the screen
    if (away) { away = false; return pick(c, three, true); } // back on it: beside him at once
    if (slid && !docked) { // the camera only slid: ride along as it stands
      const r = { width: el.offsetWidth, height: el.offsetHeight };
      el.style.left = `${Math.max(12, Math.min(innerWidth - 12 - r.width, c.x + off.x))}px`; el.style.top = `${Math.max(top, Math.min(bottom - r.height, c.y + off.y))}px`;
      return;
    }
    pick(c, three, force);
  };
  // Looks for the bar's spot; `settle` (a fresh bar, or the camera at rest) may also take it into the card or bring it back.
  function pick(c, three, settle) {
    lens = lensOf();
    if (away || (docked && !settle)) return; // off the screen he keeps his commands in the card
    const wasDocked = docked; if (docked) toCard(false); // measured where it would stand
    const r = { width: el.offsetWidth, height: el.offsetHeight }, fs = war.flatState?.(); // layout size, not the scaled-in box
    // What stands over a cell: on the flat map the cell and the two above it (his figure and his plaque), on the 3D map a box
    // from his feet to the tag over his head. Other generals' and his own; the marks are the cells that take a click.
    const stand = (p) => three ? [{ x0: p.x - Math.max(p.cw * 0.4, 46), x1: p.x + Math.max(p.cw * 0.4, 46), y0: p.y - p.rise * 1.5 - 56, y1: p.y + p.ch * 0.3 }]
      : [0, 1, 2].map((k) => ({ x0: p.x - p.cw / 2, x1: p.x + p.cw / 2, y0: p.y - p.ch / 2 - k * p.ch, y1: p.y + p.ch / 2 - k * p.ch }));
    const tile = (p, k = 1) => (p.diamond ? { x: p.x, y: p.y, hw: p.cw / 2 * k, hh: p.ch / 2 * k } : { x0: p.x - p.cw / 2 * k, x1: p.x + p.cw / 2 * k, y0: p.y - p.ch / 2 * k, y1: p.y + p.ch / 2 * k });
    // A move cell counts by its middle (a clipped corner still takes the click). It weighs what a general or a target does; for a
    // bar with no card to go to, next to nothing: however many it covers, that never outweighs a target or takes it off the screen.
    const plain = dock ? 1 : 0.005;
    const busy = [...(fs?.marks ?? []).map((m) => (m.kind === 'move' || m.kind === 'path' ? { ...tile(war.screenOf(m.x, m.y), 0.7), w: plain } : { ...tile(war.screenOf(m.x, m.y)), w: 1 })),
      ...(fs?.units ?? []).filter((x) => x.visible && x.u !== u).flatMap((x) => stand(war.screenOf(Math.round(x.x), Math.round(x.y))).map((b) => ({ ...b, w: 1 })))];
    const mine = stand(c);
    const hud = $$('.warbar, .war-zones, .unitpanel, .wardock, .turnpair, .warzoom, .logbox, .sysbtns, .deploybtn, .unitacts').filter((e) => e !== el && e.getClientRects().length).map((e) => { const b = e.getBoundingClientRect(); return { x0: b.left, x1: b.right, y0: b.top, y1: b.bottom }; });
    const top = three ? ($('.warbar')?.getBoundingClientRect().bottom ?? 0) + 6 : FLAT_INSET.top + 6, bottom = three ? innerHeight - 8 : innerHeight - FLAT_INSET.bottom - 6;
    const at = (sd, k) => {
      const x = sd === 'r' ? c.x + c.cw * k : sd === 'l' ? c.x - c.cw * k - r.width : c.x - r.width / 2;
      const y = sd === 'u' ? c.y - c.ch * k - r.height : sd === 'd' ? c.y + c.ch * k : c.y - r.height / 2;
      return { sd, k, x: Math.max(12, Math.min(innerWidth - 12 - r.width, x)), y: Math.max(top, Math.min(bottom - r.height, y)) };
    };
    const hits = (p, b) => {
      if (b.hw == null) return p.x < b.x1 && p.x + r.width > b.x0 && p.y < b.y1 && p.y + r.height > b.y0;
      const qx = Math.max(p.x, Math.min(b.x, p.x + r.width)), qy = Math.max(p.y, Math.min(b.y, p.y + r.height)); // the diamond's nearest point in the bar
      return Math.abs(qx - b.x) / b.hw + Math.abs(qy - b.y) / b.hh < 1;
    };
    // The cost of a spot: what it covers, and his own place or a panel is out of the question. A step further out costs less than
    // covering anything, so the nearest clear spot wins however far out it is.
    const cover = (p) => busy.reduce((n, b) => n + (hits(p, b) ? b.w : 0), 0) + (mine.some((b) => hits(p, b)) ? 99 : 0) + hud.filter((b) => hits(p, b)).length * 99;
    const costOf = (p, ring) => cover(p) + ring * 0.0001;
    let best = null;
    search: for (const [ring, k] of [0.62, 1.6, 2.6].entries()) for (const sd of ['r', 'l', 'u', 'd']) {
      const p = at(sd, sd === 'u' || sd === 'd' ? k - 0.1 : k), n = costOf(p, ring);
      if (!best || n < best.n) best = { ...p, n, ring };
      if (n < 0.001) break search; // clear of everything
    }
    // Keep the side the bar was on while it is as good as the best (the camera easing must not flip it from side to side).
    if (side && side.k <= best.k) { const p = at(side.sd, side.k), n = costOf(p, side.ring); if (n <= best.n) best = { ...p, n, ring: side.ring }; }
    side = { sd: best.sd, k: best.k, ring: best.ring };
    el.dataset.side = best.sd === 'l' ? 'l' : 'r';
    el.style.left = `${best.x}px`; el.style.top = `${best.y}px`;
    off = { x: best.x - c.x, y: best.y - c.y };
    // Covering anything that counts in full: into the card, if this is the moment to decide; else as it was.
    const blocks = busy.some((b) => b.w >= 1 && hits(best, b)) || best.n >= 99;
    toCard(settle ? blocks : wasDocked);
  }
  return el;
}
addEventListener('resize', () => { for (const el of $$('.unitacts')) el.place?.(); });

// 战场武器店: the battle city's field stock, paid from this side's 军资金. The field is held while the
// shop and its confirmation are open, and the purchase goes to the unit it was opened for.
async function warShop(field, u) {
  if (!war || war.st.busy) return;
  const view = war; view.hold(true);
  try {
    const ch = field.chest(u.side);
    const item = await equipShop(u.id, field.shopStock().map((e) => e.id), { title: '武器店', gold: ch.gold, purse: '军资金', block: (e) => G.equipBlock(g, u.id, e, { field: true }) });
    if (item == null) return;
    const warning = D.equipment[item].kind === 'weapon' && G.boundRulerWeapon(g, u.id) ? '更换后当前专属武器消失，无法再次获得。' : '';
    if (!(await confirmBox('武器店', `为${name(u.id)}购买${D.equipment[item].name}，从军资金支付 ${D.equipment[item].price}金。${warning}`))) return;
    const previous = field.O(u.id).weapon;
    view.shop(u, item, { held: true });
    if (field.O(u.id).weapon !== previous) {
      const style = marchWeaponMotion(field.g, field.O(u.id), sprites[`march-${u.id}`]);
      if (style) await loadBattleWeapon(style);
      view.refreshMarch(u);
    }
  } finally { view.hold(false); }
}

// 退却, from the click to the answer: the field is held (no selecting, moving, undo or ending the day
// through the fades and the map), a second click is ignored, and the retreat goes to the unit the dialog
// was opened for.
let retreating = false;
async function retreatDialog(field, u) {
  if (retreating || !war || war.st.busy) return;
  retreating = true; war.hold(true);
  const view = war;
  try {
    const t = field.retreatTargets(u);
    const city = t.length === 1 ? t[0] : await retreatOnMap(field, u, t);
    if (city != null && (await confirmBox('退却', u.commander ? `总大将${name(u.id)}退往${cityName(city)}将使全军败北，确定吗？` : `${name(u.id)}退往${cityName(city)}？${g.cities[city].faction === NONE ? '（退入空城即占领）' : ''}`)))
      view.retreat(city, u, { held: true });
  } finally { view.hold(false); retreating = false; }
}
// 退却 picks its city on the 战略地图, as the original does: the war fades out to the map around the
// battlefield, its roads light up, and the own or empty cities on them glow.
async function retreatOnMap(field, u, cids) {
  const ui = root(), back = mode;
  await fade(true);
  ui.style.visibility = 'hidden'; setMode(strategy); strategy.refresh(g, (c) => field.headcount(c.id)); strategy.select(field.war.city);
  await fade(false);
  const city = await pickOnMap(`${name(u.id)}退往哪座城？`, cids, (n) => (g.cities[n].faction === NONE ? '空城' : `${field.headcount(n)}/10将`),
    { from: field.war.city, note: `${cityName(field.war.city)}相邻的己方城或空城` });
  await fade(true);
  strategy.select(null); ui.style.visibility = ''; setMode(back);
  await fade(false);
  return city;
}

// ---------- 白兵 (tactical battle) ----------
function prepareSkirmish(field, battle) {
  if (!battle) return null;
  const where = { month: field.g.month, city: field.war.city, battleWeather: field.weather };
  const looks = battle.human === 'a' ? { a: 'attacker', d: 'defender' } : { a: 'defender', d: 'attacker' };
  tview.setPlace(where);
  return { where, looks, done: Promise.all([loadOfficerSprites([battle.side.a.id, battle.side.d.id], field.g, battle, looks), tview.ready()]) };
}
async function cutIn(field, a, d, res, terrain, ready = prepareSkirmish(field, res.pending)) {
  const human = field.human, battle = res.pending;
  if (!battle) return;
  const look = (u) => (u.side === human || (!human && u.side === 'att') ? 'attacker' : 'defender');
  const { where, looks, done } = ready, hs = battle.human;
  const cine = $('#cine');
  cine.innerHTML = `<div class="bar top"></div><div class="bar bot"></div><div class="vsmark">白兵</div><div class="speed"></div><div class="flash"></div>`;
  cine.className = ''; cine.hidden = false; document.body.classList.add('cine');
  const restoreView = await war.focusPair(a, d);
  let restored = false; const restore = () => { if (!restored) { restored = true; restoreView(); } };
  try { // a throw in the cut must not leave the close-up on: it locks Q / E / Tab for the rest of the battle
    cine.classList.add('enter'); cineFlash(); audio.sfx('sfx-horn');
    await Promise.all([sleep(600), done]);
    // Under the walls when either general is within two cells of the castle: the 单挑 is fought before the gate.
    const [cx, cy] = field.castle(), near = (u) => Math.max(Math.abs(u.x - cx), Math.abs(u.y - cy)) <= 2;
    dview.setPlace({ ...where, siege: near(a) || near(d) ? { color: G.FACTION_COLORS[field.faction('def')] ?? '#5a5a66', look: look({ side: 'def' }) } : null });
    const back = mode; setMode(tview); audio.playBgm('bgm-skirmish');
    // The cut-in's bars stay up while the field just laid compiles its shaders (prewarm).
    const shown = async () => { await prewarm(tview); cine.hidden = true; };
    await runTactical({ battle, hs, looks, view: tview, duel: duelStage(), audio, face, name, D, banner, message, profiles: (list) => battleProfiles(list, { [a.id]: field.unitFaction(a), [d.id]: field.unitFaction(d) }), warm: shown });
    res.settle();
    cine.hidden = false; cine.className = 'enter'; cineFlash();
    restore(); setMode(back); await sleep(300); cine.hidden = true; document.body.classList.remove('cine'); audio.playBgm('bgm-battle');
  } finally { restore(); }
}
// 单挑 cut: letterbox, white flash and the 单挑 mark, then the duel scene; the reverse on exit.
async function loadDuelActor(game, { id, eq }, details) {
  let personal;
  if (id === 24 && officerMotion(id) === 'b-guojia-motion') personal = await loadGuoJiaDuel(details);
  else {
    await loadConfiguredMotion(id, details);
    personal = await loadDuelStrip(id, details) ?? sprites[`duel-${id}`];
  }
  const style = replacementWeaponMotion(game, id, eq.wgrp, personal);
  if (style) await loadBattleWeapon(style);
  return personal;
}
function duelStage() {
  const cine = $('#cine');
  async function prepare(battle) {
    const details = duelDetails();
    const [a, d] = await Promise.all(['a', 'd'].map(side => loadDuelActor(battle.g, battle.side[side], details))
      .concat(battleSides.map(side => loadDuelStrip(side, details))));
    return { a, d };
  }
  return {
    view: dview, prepare,
    async enter(battle, looks) {
      const motions = prepare(battle);
      cine.innerHTML = `<div class="bar top"></div><div class="bar bot"></div><div class="vsmark">单挑</div><div class="speed"></div><div class="flash"></div>`;
      cine.className = ''; cine.hidden = false; void cine.offsetWidth;
      cine.classList.add('enter'); cineFlash(); // the original only changes to the duel theme (bank31 $E35C), no clash
      const [, personal] = await Promise.all([sleep(220), motions]); setMode(dview);
      await dview.enter(battle, looks, () => prewarm(dview), personal);
    },
    async exit() {
      cineFlash(); await sleep(220); dview.abort(); setMode(tview);
      cine.classList.remove('enter'); await sleep(350); cine.hidden = true;
    },
  };
}
function cineFlash() { const f = $('#cine .flash'); if (!f) return; f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }

// What the player sees of each rules event. AI events are timed to the original's windows (src/pace.js).
let aiShown = 0; // ms the current AI turn spent showing its events (io.aiTurn holds only the rest)
async function showEvent(e) {
  const P = g.player;
  switch (e.type) {
    case 'governors':
      for (const entry of e.entries) addLog(`太守委任 · ${cityName(entry.city)} ${entry.message}`);
      break;
    case 'income': {
      const mine = e.list.filter(([cid]) => mineCity(cid)), total = mine.reduce((a, [, v]) => a + v, 0);
      addLog(`${e.kind === 'gold' ? '四月税金' : '十月收米'}：我军共得${e.kind === 'gold' ? '金' : '米'} <strong>${total}</strong>`);
      // The month's event stops the music for its own cue and card, as the original's 税金/收米 events do.
      if (!mine.length) break;
      const what = e.kind === 'gold' ? '金' : '米';
      const cue = () => { if (!audio.cue('cue-income')) audio.sfx('sfx-income'); };
      if (!(await playVignette({ scene: e.kind === 'gold' ? 'tax' : 'harvest', caption: `${e.kind === 'gold' ? '四月　征收税金' : '十月　收获米粮'}　我军共得${what} ${total}`, audio, onShow: cue }))) cue();
      await message(e.kind === 'gold' ? '四月　征收税金' : '十月　收获米粮',
        `${mine.map(([cid, v]) => `${cityName(cid)} ${what}+${v}`).join('　')}<br>我军共得${what} <strong>${total}</strong>`);
      break;
    }
    case 'riot': for (const [cid] of e.list) addLog(`${cityName(cid)}发生暴乱${mineCity(cid) ? '！' : ''}`); if (e.list.some(([cid]) => mineCity(cid))) { audio.cue('cue-disaster'); const hit = e.list.filter(([cid]) => mineCity(cid)); await message('暴乱', `${hit.map(([cid]) => cityName(cid)).join('、')}发生暴乱，城市受损。统治度低于50的城市容易发生暴乱。`, g.cities[hit[0][0]].officers[0] ?? null, 'grief'); } break; // the governor, 忧 (bank 25 $AC77)
    case 'raid': {
      const { plan, result } = e, kind = plan.kind === 'pirate' ? '海贼' : '山贼';
      addLog(`${cityName(plan.city)}${plan.cause === 'riot' ? '暴乱引来' : '遭'}${kind}袭扰，${result.breached ? '城中受损' : '守军击退敌人'}${result.ronin == null ? '' : `，${name(result.ronin)}下野`}`);
      break;
    }
    case 'disaster': {
      const mine = e.list.filter(([cid]) => mineCity(cid)), what = e.kind === 'drought' ? '旱灾' : '洪水';
      addLog(`${what}：${e.list.map(([cid]) => cityName(cid)).join('、') || '无'}`);
      if (!e.list.length) break;
      // The struck cities are framed on the map and flash under 旱灾 / 洪水 while the land itself is shown (its
      // picture, src/vignette.js), then the window tells who was hit (playtest of 2026-10-31, F09). Presentation
      // only: the rules core decided all of it. The original shows every 旱灾 / 洪水 for 286 frames, whoever it
      // strikes: someone else's closes by itself within them, the player's own waits for a key.
      const cids = e.list.map(([cid]) => cid), shot = mine.length ? mine.map(([cid]) => cid) : cids;
      if (shot.length > 1) strategy.frame(shot); else strategy.focusCity(shot[0]);
      const tint = e.kind === 'drought' ? '#ffb040' : '#5aa8ff', pic = paced(ORIGINAL.disaster * (mine.length ? 0.6 : 1));
      for (const cid of cids) strategy.announce(cid, what, tint, pic + (mine.length ? paced(ORIGINAL.disaster) : 400)); // and on under the player's own window
      const names = (list) => list.map(([cid]) => cityName(cid)).join('、');
      const shown = await playVignette({ scene: e.kind, caption: `${names(mine.length ? mine : e.list)}遭受${what}……`, audio, duration: pic, onShow: () => audio.cue('cue-disaster') });
      if (!shown) audio.cue('cue-disaster');
      // The struck city's governor tells it: 忧 for the damage, 喜 for 「不过请放心」 where 防灾 held (bank 25 $A850 / $A88D).
      const gov = (list) => g.cities[list[0][0]].officers[0] ?? null;
      const damaged = ([, k, losses]) => losses ? Object.values(losses).some((value) => value > 0) : k !== 10;
      const hurt = mine.filter(damaged), safe = mine.filter((entry) => !damaged(entry));
      const summaries = [['gold', '金'], ['rice', '米'], ['land', '土地'], ['industry', '产业'], ['pop', '人口'], ['soldiers', '兵'], ['disaster', '防灾']]
        .map(([key, label]) => [label, hurt.reduce((sum, entry) => sum + (entry[2]?.[key] ?? 0), 0)])
        .filter(([, amount]) => amount > 0).map(([label, amount]) => `${label}−${amount}`);
      if (hurt.length) await message(what, `大事不好，${names(hurt)}遭受${what}。${summaries.length ? `<br>合计：${summaries.join('、')}` : ''}`, gov(hurt), 'grief');
      const safeLegacy = safe.filter((entry) => !entry[2]), safeEnhanced = safe.filter((entry) => entry[2]);
      if (safeLegacy.length) await message(what, `${names(safeLegacy)}遭受${what}，不过请放心，防灾完备，没有受到损害。`, gov(safeLegacy), 'joy');
      if (safeEnhanced.length) await message(what, `${names(safeEnhanced)}遭受${what}，没有造成损失。`, gov(safeEnhanced), 'joy');
      if (!mine.length && !shown) await message(what, `${e.list.map(([cid]) => `<span style="color:${colorOf(g.cities[cid].faction)}">${cityName(cid)}</span>`).join('、')}遭受${what}。`, null, 'calm', { auto: pic });
      break;
    }
    case 'join': addLog(`${name(e.id)}加入${factionName(e.faction)}军`); if (e.faction === P) await message('来投', e.lord != null ? `${name(e.id)}追随旧主${name(e.lord)}前来投奔，加入我军。` : `${name(e.id)}前来投奔，加入我军。`, e.id, 'joy'); break;
    case 'death': for (const id of e.list) { addLog(`<em>${name(id)}病逝</em>`); if (e.faction === P) await message('病逝', `${name(id)}因病去世了。`, id, 'grief'); } break;
    // Another faction's succession and fall close by themselves after the original's 240 frames.
    case 'heir': addLog(`${name(e.old)}${e.captured ? '被俘' : e.ronin ? '下野' : '去世'}，${name(e.heir)}继位`); await message('继位', `君主${name(e.old)}${e.captured ? '被俘' : e.ronin ? '下野' : '去世'}，${name(e.heir)}继承了大业。${e.quit.length ? `<br>${e.quit.map(name).join('、')}因不服而离去。` : ''}`, e.heir, 'calm', { auto: e.faction === P ? 0 : paced(ORIGINAL.notice) }); break;
    case 'fall': addLog(`<em>${factionName(e.faction)}势力灭亡</em>`); if (e.faction !== P) await message('灭亡', `<span style="color:${colorOf(e.faction)}">${factionName(e.faction)}</span>一族灭亡了。`, null, 'calm', { auto: paced(ORIGINAL.notice) }); break;
    case 'autobattle': {
      const { war: w, res } = e, winner = res.attWins ? w.attacker : w.defender;
      const skill = res.autoSkillBonus, troop = res.autoTroopBonus, gear = res.autoGearBonus, lord = res.autoRulerBonus;
      addLog(`${factionName(w.attacker)}进攻${cityName(w.city)}（${factionName(w.defender)}）：${res.attWins ? '<strong>攻陷</strong>' : '败退'}${skill ? `（专属技能战力：攻＋${skill.att}、守＋${skill.def}）` : ''}${troop ? `（特色兵队战力：攻＋${troop.att}、守＋${troop.def}）` : ''}${gear ? `（装备战力：攻＋${gear.att}、守＋${gear.def}）` : ''}${lord ? `（君主专属：攻＋${lord.att}、守＋${lord.def}）` : ''}${res.autoGateBonus ? `（关隘守备＋${res.autoGateBonus}）` : ''}`);
      // The original plays every war between two AI factions on the map in three beats of 142 frames under its
      // phrase 162 (7.09 s in all), its AI-turn window reading 「××軍 出陣」, 「××軍 戦闘中」 and the winner's
      // 「××軍 勝利」 (research/strategic-ai-evidence.md). The board does the same with the two standards: down the
      // road, before the walls, and the loser's falling while the city flashes under 攻陷 / 守住 (F11).
      const cap = h('div', { class: 'panel aiturn aiwar', title: '按 Enter／空格跳过' });
      const say = (f, word) => cap.replaceChildren(h('i', { style: { background: colorOf(f) } }), avatar(g.factions[f].ruler), h('span', {}, `${factionName(f)}军`), h('b', {}, word));
      document.body.append(cap); requestAnimationFrame(() => cap.classList.add('in'));
      const show = strategy.aiWar({ from: w.from, to: w.city, att: w.attacker, def: w.defender, attName: factionName(w.attacker), defName: factionName(w.defender) }), beat = ORIGINAL.aiWar / 3;
      const cue = audio.cue('cue-aiwar') ? audio.cueing : null;
      try {
        say(w.attacker, '出阵'); show.march(paced(beat));
        if (!(await hold(beat, { el: cap }))) break;
        say(w.attacker, '战斗中'); show.clash(paced(beat));
        if (!(await hold(beat, { el: cap }))) break;
        say(winner, '胜利'); show.end(res.attWins, paced(beat));
        strategy.refresh(g);
        strategy.announce(w.city, res.attWins ? `${factionName(w.attacker)}军攻陷` : `${factionName(w.defender)}军守住`, colorOf(winner), paced(beat));
        await hold(beat, { el: cap });
      } finally { audio.finishCue(cue); show.dispose(); cap.remove(); strategy.refresh(g); }
      break;
    }
    case 'phantom': {
      // 阿会喃 bug (原版漏洞 mode, core/ahuinan.js): the march on 王莆 resolves off the map. The original shows the AI
      // turn's own window and nothing else; the log says what happened, and the player hears of it when 王莆 was
      // theirs or copies came to their side of the board.
      const where = (p) => (p.city == null ? '在野' : cityName(p.city));
      const out = e.placed.length ? `，${e.placed.length}名阿会喃流落${[...new Set(e.placed.map(where))].join('、')}` : '';
      addLog(`${factionName(e.attacker)}军进攻<em>王莆</em>（${factionName(e.defender)}）：阿会喃${e.att}对${e.def}，${e.attWins ? '攻陷' : '败退'}${out}`);
      const mine = e.placed.filter((p) => p.city != null && g.cities[p.city].faction === P);
      if (e.defender === P || mine.length) {
        strategy.refresh(g);
        await message('王莆', `${factionName(e.attacker)}军向地图上没有的「王莆」出兵，战场上只有阿会喃。${e.defender === P ? (e.attWins ? '王莆失守。' : '王莆守住了。') : ''}${mine.length ? `<br>${mine.length}名阿会喃来到${[...new Set(mine.map(where))].join('、')}，加入我军。` : ''}`, 0, 'calm');
      }
      break;
    }
    case 'aiIncite': addLog(`${factionName(e.faction)}离间我军${name(e.id)}`); await message('离间', `${factionName(e.faction)}的${name(e.actor)}散布流言，${name(e.id)}的忠诚下降了 ${e.loss}。`, G.playerAdvisor(g), 'grief'); break;
    case 'aiLure': addLog(`${name(e.id)}被${factionName(e.faction)}诱纳`); if (e.from === P) await message('诱纳', `我军的${name(e.id)}被${factionName(e.faction)}诱纳，投奔${cityName(e.city)}而去。`, G.playerAdvisor(g), 'grief'); break;
    case 'aiAlliance': addLog(`${factionName(e.faction)}与${factionName(e.target)}结盟`); break;
    case 'talent': case 'gameover': case 'unify': break;
  }
}


// ---------- io bridge for the rules core ----------
const mineCity = (cid) => g.cities[cid]?.faction === g.player;
const io = {
  async event(e) {
    // the 战略中 plaque steps aside while an event has the screen (it sits where the message box opens)
    const t0 = performance.now(), plaque = $('.aiturn'); plaque?.classList.add('aside');
    try { await showEvent(e); } finally { aiShown += performance.now() - t0; plaque?.classList.remove('aside'); }
    if (document.body.dataset.screen === 'strategy') { strategy.refresh(g); hud(); }
  },
  async aiTurn(f) {
    // The original shows the whole map and 「××军　战略中」 for 90 frames; the faction's own domestic orders
    // and moves are not shown. Its events (an AI war, a disaster) play in their own frames on top of those
    // 90, so the plaque holds 1.5 s of its own: the time spent showing events does not count against it.
    hud();
    const plaque = h('div', { class: 'panel aiturn', title: '按 Enter／空格跳过' }, h('i', { style: { background: colorOf(f) } }), avatar(g.factions[f].ruler), h('span', {}, `${factionName(f)}军`), h('b', {}, '战略中'));
    document.body.append(plaque); requestAnimationFrame(() => plaque.classList.add('in'));
    const t0 = performance.now(); aiShown = 0;
    await aiTurn(g, f, io);
    strategy.refresh(g); hud();
    const left = aiShown === Infinity ? 0 : ORIGINAL.aiTurn - (performance.now() - t0 - aiShown) * paceSpeed();
    if (left > 0 && !g.over) await hold(left, { el: plaque });
    plaque.classList.remove('in'); setTimeout(() => plaque.remove(), 200);
  },
  async raid(f) {
    const plan = chooseRaid(g, f); if (!plan) return;
    const kind = plan.kind === 'pirate' ? '海贼' : '山贼';
    if (g.factions[f].ai) {
      const result = resolveAiRaid(g, plan);
      await io.event({ type: 'raid', plan, result });
      return;
    }
    strategy.refresh(g); strategy.select(plan.city); strategy.focusCity(plan.city);
    audio.prepareBgm('bgm-battle');
    audio.cue('cue-sortie');
    const attack = plan.cause === 'riot' ? `暴乱引来${kind}袭击${cityName(plan.city)}！` : `${kind}袭击${cityName(plan.city)}！`;
    await message(`${kind}来袭`, `${attack}敌军约${plan.troops}人，请率守军迎战。<br>守将受致命伤或被擒后下野；${g.noWarDeath ? '君主受不战死保护' : '君主阵亡则游戏失败'}。`, g.cities[plan.city].officers[0], 'grief');
    const w = startRaid(g, plan);
    await fieldWar(w, 'def', { after: { kind: 'raid' } });
  },
  async campaignEvent(event) {
    const c = g.cities[event.city];
    const disaster = Math.max(0, Math.min(5, 100 - c.disaster)), land = Math.max(0, Math.min(3, 999 - c.land)), rice = Math.max(0, Math.min(100, 9999 - c.rice));
    strategy.refresh(g); strategy.select(event.city); strategy.focusCity(event.city);
    return modal('地方建言', (close) => [
      h('p', {}, `${cityName(event.city)}的官民希望筹办一项建设，现有金 ${c.gold}。请选择：`),
      h('div', { class: 'slots campaign-choices' },
        h('button', { class: 'btn', disabled: !disaster && !land, onclick: () => close('works') }, `兴修水利（金 −80，防灾＋${disaster}、土地＋${land}）`),
        h('button', { class: 'btn', disabled: !rice, onclick: () => close('rice') }, `筹措粮食（金 −80、米＋${rice}）`)),
      h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, '暂不办理'))]);
  },
  async war(w, budget) {
    // the war screen takes over; no 战略中 hold after it. Every plaque goes: the last faction's may still be fading out.
    $$('.aiturn').forEach((p) => p.remove()); aiShown = Infinity;
    strategy.refresh(g); strategy.select(w.city); strategy.focusCity(w.city);
    audio.prepareBgm('bgm-battle');
    audio.cue('cue-sortie'); // the original plays 出阵's phrase for an AI attack on the player too
    const aid = w.support ? `<br>${factionName(w.support.faction)}自${cityName(w.support.city)}派${w.support.ids.map(name).join('、')}参战。` : '';
    await message('敌军来袭', `${factionName(w.attacker)}军${w.att.ids.length}将由${name(w.att.ids[0])}统率，自${cityName(w.from)}来攻${cityName(w.city)}！<br>${factionName(w.defender)}军由太守${name(w.def.ids[0])}守城。${aid}`, w.def.ids[0], 'grief');
    await fieldWar(w, 'def', { after: { kind: 'def', faction: budget?.faction ?? w.attacker, pts: budget?.pts ?? 0 } });
  },
  offerSupport(w, plan) {
    return confirmBox('同盟求援', `${factionName(w.defender)}的${cityName(w.city)}遭到${factionName(w.attacker)}进攻。派${plan.ids.map(name).join('、')}从${cityName(plan.city)}出兵，最多携带${60 * plan.ids.length}米。参战时你指挥出援的武将，盟军自行行动。`);
  },
  async allianceOffer(f, kind, amount, duration = 10) {
    const yes = await confirmBox('同盟使者', `${factionName(f)}遣使来访，愿以${kind === 'gold' ? '金' : '米'} ${amount}为礼，结为同盟（${duration}个月）。是否接受？`);
    if (yes) await message('同盟', `与${factionName(f)}结成了同盟。`, g.factions[g.player].ruler, 'joy'); // 喜 (bank 28 $D2BA)
    return yes;
  },
  async afterWar() { await G.checkFactions(g, io); strategy.refresh(g); },
  async chooseHeir(f, cands, why) {
    if (why === 'captured') await message('君主被俘', '君主被敌军俘获了。请从部下中选出继承者。');
    else if (why === 'ronin') await message('君主下野', '君主战败后无法安置，已下野。请从部下中选出继承者。');
    else await message('君主驾崩', '君主去世了。请从部下中选出继承者。');
    let id = null;
    while (id == null) id = (await pickOfficers(g, '选择继承者', cands))?.[0];
    return id;
  },
  playerTurn() {
    return new Promise(async (res) => {
      // The view as the player left it goes with the turn: the AI turns' events take it to their cities and zoom out.
      endPlayer = () => { playerPose = strategy.pose(); res(); };
      tabOpen = false; cmdFocus = null; // a new month starts with the command list closed
      // Back over the city the player was working in (else the ruler's) at their own zoom and turn of the map, under the
      // turn banner: the AI turn had left the view on its last event (晚风和远方丶@bilibili, 2026-11-08). C still resets it all.
      sel = sel != null && mineCity(sel) ? sel : g.factions[g.player].city; strategy.select(sel); strategy.returnTo(sel, playerPose);
      document.body.dataset.screen = 'strategy'; hud();
      // No sound of its own: the original changes months with no sound call (D43; the war-start phrase used to play here).
      await banner(`${g.year}年${g.month + 1}月·${MONTH_NAMES[g.month]}　${name(g.factions[g.player].ruler)}的回合`, colorOf(g.player));
    });
  },
};
// Not while a command is still running (a city being picked on the map, its dialogs): the AI turn would
// start under it and the command would then finish in someone else's turn.
const commandOpen = () => busy || !!mapPick || blocking();
// A slow 战略地图 or war map offers a lighter picture preset once (src/quality.js), only while nothing is open on it
// (on the war map: the player's own turn, no dialog, nothing animating).
// The war branch must not read `busy`: runCommand holds it through a war the player starts (attack), and only the war's own busy flag says it is animating.
const qualityIdle = () => !!g && ((mode === strategy && document.body.dataset.screen === 'strategy' && !commandOpen()) || (mode === war && !!war.myTurn && !war.st.busy && !mapPick && !blocking()));
quality.watch(qualityIdle);
async function endTurn() {
  if (commandOpen() || g.current !== g.player) return;
  if (!(await confirmBox('结束本月行动', `还剩 ${g.books} 张命令书，确定结束本月行动吗？`))) return;
  if (busy || mapPick || g.current !== g.player) return;
  g.endTurn = true; const f = endPlayer; endPlayer = null; f?.();
}

async function ending() {
  const o = g?.over;
  if (!o) return title();
  const P = g.player;
  let stage;
  if (o.type === 'unify') {
    const ruler = g.factions[P].ruler;
    audio.playBgm('bgm-ending');
    // The realm whole on the map, in the player's colour, before the 军师 speaks (喜, bank 26 $85D4).
    // The HUD goes and any banner still up with it: the map alone, all one colour.
    strategy.refresh(g); strategy.resetView(); strategy.select?.(null); clear(); document.querySelectorAll('body > .banner').forEach((b) => b.remove());
    await banner('天下统一', colorOf(P), 1600);
    await message('天下统一', `${name(ruler)}大人，恭喜您统一全国！`, G.evaluator(g), 'joy');
    await fade(true);
    const officers = [...new Set(g.cities.flatMap((c) => c.officers))].filter((id) => id !== ruler);
    const list = await fetch('data/thanks.txt', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    stage = await playUnification({ g, D, ruler, score: o.score, parts: G.unificationParts(g), officers, list: list.split('\n').map((l) => l.trim()).filter(Boolean), onReady: () => fade(false) });
  } else if (o.type === 'gameover') {
    audio.playBgm('bgm-gameover'); await fade(true);
    stage = await playFall([`${g.year}年${g.month + 1}月`, `${factionName(P)}军的旗帜，从这片大陆上消失了。`], '霸业成空', () => fade(false));
  } else if (o.type === 'talent') {
    audio.playBgm('bgm-gameover'); await fade(true);
    stage = await playFall(['天下武将不足三十人，乱世就此落幕。'], '人才凋零', () => fade(false));
  }
  if (stage) { await fade(true); stage.close(); title(); await fade(false); } else title();
}

// Debug: open a 白兵 directly (no war map) — window.__game.debug.quickTactical(38, 51, 2)
// month / city: the season and place to stage it in (default: the current month at 洛阳); siege: the castle
// holder's { color, look } to fight the 单挑 before the city gate (default: on 城 terrain); human: the side the
// player commands ('d' to defend; the player's side wears the blue 'attacker' look, as from the war map).
async function quickTactical(aId = 38, dId = 51, terrain = 2, { month = g?.month ?? 2, city = 12, siege = terrain === 5 ? { color: '#5a5a66', look: 'defender' } : null, human = 'a' } = {}) {
  const { Tactical } = await import('./core/tactical.js');
  g ||= G.newGame(4, 1, 3);
  const battle = new Tactical(g, aId, dId, terrain, G.rng(g), { human });
  const looks = human === 'a' ? { a: 'attacker', d: 'defender' } : { a: 'defender', d: 'attacker' };
  strategy.setSeason(month, true); tview.setPlace({ month, city }); dview.setPlace({ month, city, siege });
  await Promise.all([loadOfficerSprites([aId, dId], g, battle, looks), tview.ready()]);
  // a 白兵 is fought from the war screen; on the title screen the unit labels would stay hidden
  document.body.dataset.screen = 'war';
  setMode(tview); document.body.classList.add('cine'); clear(); audio.playBgm('bgm-skirmish');
  const res = await runTactical({ battle, hs: human, looks, view: tview, duel: duelStage(), audio, face, name, D, banner, message, profiles: battleProfiles, warm: () => prewarm(tview) });
  document.body.classList.remove('cine'); return res;
}
window.__game = { qualityIdle, get g() { return g; }, get mode() { return document.body.dataset.screen; }, io, G, audio, strategy, tview, get war() { return war; }, get warNav() { return warNav; }, pad: { get state() { return { zone: (z => z instanceof Element ? z.className || z.tagName : z)(padZone()), cur: { ...cur, hit: undefined }, input: document.body.dataset.input, family: pad.family, confirm: pad.confirm }; } }, debug: { renderer, quality, hud: () => hud(), holdCommand: (on) => { busy = !!on; }, setupWar, fieldWar, cutIn, quickTactical, loadOfficerSprites, settleMenu, duelView: dview, post, show: (k) => setMode({ strategy, tview, dview }[k]) } };
// A fresh start shows the boot splash first (not a record loading, nor back from 记录编辑); the title, and its music, start
// when it is over. Pages driven by Playwright (navigator.webdriver: the tests and capture tools, which go straight to their
// scene through the debug hooks) start at the title unless they ask for the splash with window.__splash = true.
{
  const pending = await pendingLoad();
  if (pending) begin(pending.state, true, null, pending);
  else {
    if (!titleSeen && (window.__splash ?? !navigator.webdriver)) { document.body.dataset.screen = 'boot'; await bootSplash({ audio }).done; }
    let mapSetup = false;
    try { mapSetup = sessionStorage.getItem('hd2d-map-setup') === '1'; sessionStorage.removeItem('hd2d-map-setup'); } catch {}
    if (mapSetup && sovereignMap()) setup(); else title();
  }
}
