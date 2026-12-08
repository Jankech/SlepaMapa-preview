import fs from 'node:fs/promises';

const config = JSON.parse(await fs.readFile('exercises/Slovensko/rieky.json', 'utf8'));
const items = config.items;
const bbox = '(47.7,16.8,49.7,22.6)';
const query = '[out:json][timeout:180];way["waterway"="river"]' + bbox + ';out tags geom;';
const endpoints = ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://overpass.private.coffee/api/interpreter'];
let data = null, lastError = null;
for (const endpoint of endpoints) {
  for (let attempt = 1; attempt <= 3 && !data; attempt++) {
    try {
      const url = new URL(endpoint); url.searchParams.set('data', query);
      const response = await fetch(url, { headers: { 'user-agent': 'SlepaMapa/1.0 (https://slepa-mapa.cz)', 'accept': 'application/json' }, signal: AbortSignal.timeout(210000) });
      if (!response.ok) throw new Error(endpoint + ': HTTP ' + response.status);
      const result = await response.json();
      if (!Array.isArray(result.elements)) throw new Error(endpoint + ': invalid Overpass response');
      data = result; console.log('Downloaded ' + data.elements.length + ' river segments from ' + endpoint);
    } catch (error) {
      lastError = error; console.warn('Attempt ' + attempt + ': ' + String(error));
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 12000 * attempt));
    }
  }
  if (data) break;
}
if (!data) throw new Error('All Overpass endpoints failed: ' + lastError);

const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = new Map(items.map(item => [normalize(item.name), item.name]));
for (const pair of [['Tisza','Tisa'],['Ipoly','Ipeľ'],['Hernad','Hornád'],['Hernád','Hornád'],['Sajo','Slaná'],['Sajó','Slaná']]) aliases.set(normalize(pair[0]), pair[1]);
const grouped = new Map();
for (const element of data.elements) {
  if (element.type !== 'way' || !Array.isArray(element.geometry) || element.geometry.length < 2) continue;
  const tags = element.tags || {};
  const names = [tags.name,tags['name:sk'],tags.official_name,tags.alt_name,tags['name:hu']].filter(Boolean);
  const matched = names.map(value => aliases.get(normalize(value))).find(Boolean);
  if (!matched) continue;
  if (!grouped.has(matched)) grouped.set(matched, []);
  grouped.get(matched).push(element.geometry.map(point => [point.lon,point.lat]));
}
const missing = items.map(item => item.name).filter(name => !grouped.has(name));
if (missing.length) {
  const candidates = [...new Set(data.elements.flatMap(e => [e.tags?.name,e.tags?.['name:sk'],e.tags?.alt_name]).filter(Boolean))].slice(0,120);
  throw new Error('OSM matched ' + (items.length-missing.length) + '/' + items.length + ' rivers. Missing: ' + missing.join(', ') + '. Available names: ' + candidates.join('; '));
}
const features = items.map(item => {
  const lines = grouped.get(item.name);
  return { type: 'Feature', properties: { name: item.name, objectid: item.number, source: '© OpenStreetMap contributors' }, geometry: lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : { type: 'MultiLineString', coordinates: lines } };
});
const collection = { type: 'FeatureCollection', name: 'Slovakia rivers', attribution: '© OpenStreetMap contributors', features };
await fs.mkdir('geodata', { recursive: true });
const target = 'geodata/slovakia-rivers.geojson';
const temporary = target + '.tmp';
await fs.writeFile(temporary, JSON.stringify(collection));
await fs.rename(temporary, target);
console.log('Saved local geometry for all ' + features.length + ' rivers.');
