// Sorts documents into categories by folder path and file name only.
// File contents are never used. Runs on this device.
//
// Rules are lines of "category: keyword, keyword, ...". The first rule with a
// matching keyword wins, so put the more specific rules first.
// - Latin/number keywords (FCOM, OM, QRH) must match a whole word in the path,
//   so "OM" does not match "room".
// - Korean keywords (공지, 규정) match anywhere in the path.

export const OTHER = '기타';

export const DEFAULT_RULES = [
  '공지: 공지, 통보, 회람, 알림, notice, bulletin, fn, fleetnotice, notam, memo, circular',
  '매뉴얼: 매뉴얼, 교범, 운항규정, fom, fcom, qrh, fctm, mel, cdl, mmel, om, ofm, ccom, afm, wbm, manual, handbook, sop',
  '규정: 운항기술기준, 규정, 법, 고시, 지침, regulation, regulations, aip, icao, faa, easa, casa, far, ops',
  '브리핑: 브리핑, 노선, 공항, briefing, brief, edto, etops, route, airport, wx, weather',
  '교육: 교육, 훈련, 정기, 심사, 시뮬, recurrent, training, sim, lpc, opc, checkride, study, exam',
].join('\n');

const STORE_KEY = 'fk-rules';

export function loadRulesText() {
  try { return localStorage.getItem(STORE_KEY) || DEFAULT_RULES; } catch (_) { return DEFAULT_RULES; }
}

export function saveRulesText(text) {
  try { localStorage.setItem(STORE_KEY, text); } catch (_) { /* ignore */ }
}

// -> [{ category, latin: Set, korean: [] }]
export function parseRules(text) {
  const rules = [];
  for (const raw of (text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const category = line.slice(0, i).trim();
    if (!category) continue;
    const latin = new Set();
    const korean = [];
    for (const k of line.slice(i + 1).split(',')) {
      const kw = k.trim().normalize('NFC').toLowerCase();
      if (!kw) continue;
      if (/^[a-z0-9]+$/.test(kw)) latin.add(kw);
      else korean.push(kw);
    }
    rules.push({ category, latin, korean });
  }
  return rules;
}

// Words in a path: split on anything that is not a letter/number, and also
// where Latin letters meet Korean letters ("FOM개정" -> "fom", "개정").
export function pathTokens(path) {
  const s = (path || '').normalize('NFC').toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/, ''); // drop file extension
  const out = [];
  for (const part of s.split(/[^a-z0-9가-힣]+/)) {
    if (!part) continue;
    for (const t of part.match(/[a-z]+|[0-9]+|[가-힣]+/g) || []) out.push(t);
    // also keep letter+number runs like "a350" or "rev12" as one word
    for (const t of part.match(/[a-z0-9]+/g) || []) out.push(t);
  }
  return out;
}

export function classify(path, rules) {
  const lower = (path || '').normalize('NFC').toLowerCase();
  const tokens = new Set(pathTokens(path));
  for (const r of rules) {
    for (const k of r.korean) if (lower.includes(k)) return r.category;
    for (const k of r.latin) if (tokens.has(k)) return r.category;
  }
  return OTHER;
}
