import { SPECIAL_TROOPS } from './troop-specialties.js';

// 势力外观只影响素材，兵队的属性和标记由实际编队决定。
export const TROOP_LOOKS = {
  soldier: {
    spear: ['枪阵', 'unit-soldier-spear'], heavyspear: ['重甲枪阵', 'unit-soldier-heavyspear'],
    hillman: ['山岳蛮兵', 'regional-soldier-hillman'], ashigaru: ['日本足轻', 'regional-soldier-ashigaru'],
  },
  cavalry: {
    lightcav: ['轻甲骑队', 'special-cavalry'], heavycav: ['重甲骑队', 'unit-cavalry-heavy'],
    steppe: ['匈奴铁骑', 'regional-cavalry-steppe'], elephant: ['南蛮战象', 'regional-cavalry-elephant'],
  },
};

export const isRegionalTroop = (key) => key?.startsWith('regional-');
export const regionalTroopScale = (key) => key?.includes('-elephant') ? 1.26 : key?.includes('-hillman') ? 0.87 : 1;

const regionalBaseSprites = { inf: SPECIAL_TROOPS.infantry.sprite, cav: SPECIAL_TROOPS.lightcav.sprite };

export function visualTroop(battle, unit, look) {
  const prefs = battle.side[unit.side]?.troopLooks;
  const kind = { inf: 'soldier', cav: 'cavalry' }[unit.kind];
  const key = TROOP_LOOKS[kind]?.[prefs?.[kind]]?.[1] ?? null;
  const regional = isRegionalTroop(key);
  // 旧外观选项仍只覆盖普通辅队，地区外观也可用于实际编成普通步兵或普通轻骑的主队。
  if (unit.special && (!regional || unit.special !== regionalBaseSprites[unit.kind])) return unit.special;
  return regional && look === 'defender' ? `${key}-red` : key;
}
