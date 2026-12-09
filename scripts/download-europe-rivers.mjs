import fs from 'node:fs/promises';

const config = JSON.parse(await fs.readFile('exercises/Evropa/reky.json', 'utf8'));
const items = config.items;
const SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_rivers_lake_centerlines_scale_rank.geojson';
const BOUNDS = { west: -25, south: 34, east: 65, north: 72 };
const normalize = value => String(value || '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();

const aliases = new Map([
  ['Volha', ['Volga']],
  ['Dunaj', ['Danube', 'Donau']],
  ['Rýn', ['Rhine', 'Rhein', 'Rhin']],
  ['Dněpr', ['Dnipro', 'Dnieper', 'Dnepr']],
  ['Don', ['Don']],
  ['Ural', ['Ural']],
  ['Labe', ['Elbe']],
  ['Visla', ['Vistula', 'Weichsel', 'Wisla']],
  ['Odra', ['Oder']],
  ['Rhôna', ['Rhone', 'Rhône']],
  ['Loira', ['Loire']],
  ['Seina', ['Seine']],
  ['Pád', ['Po']],
  ['Tajo', ['Tajo', 'Tagus', 'Tejo']],
  ['Ebro', ['Ebro']],
  ['Temže', ['Thames']],
  ['Něva', ['Neva']],
  ['Severní Dvina', ['Severnaya Dvina', 'Northern Dvina']],
  ['Pečora', ['Pechora']],
  ['Tisa', ['Tisza', 'Tisa']]
]);
const aliasToName = new Map();
for (const [canonical, values] of aliases) {
  aliasToName.set(normalize(canonical), canonical);
  for (const value of values) aliasToName.set(normalize(value), canonical);
}

function visitCoordinates(value, callback) {
  if (!Array.isArray(value)) return;
  if (typeof value[0] === 'number' && typeof value[1] === 'number') {
    callback(value);
    return;
  }
  for (const child of value) visitCoordinates(child, callback);
}
function intersectsEurope(geometry) {
  let intersects = false;
  visitCoordinates(geometry?.coordinates, ([lon, lat]) => {
    if (lon >= BOUNDS.west && lon <= BOUNDS.east && lat >= BOUNDS.south && lat <= BOUNDS.north) intersects = true;
  });
  return intersects;
}
function geometryLines(geometry) {
  if (geometry?.type === 'LineString') return [geometry.coordinates];
  if (geometry?.type === 'MultiLineString') return geometry.coordinates;
  return [];
}

console.log('Downloading Natural Earth 1:10m river centerlines (CC0)…');
const response = await fetch(SOURCE, {
  headers: { 'user-agent': 'SlepaMapa/1.0 (https://slepa-mapa.cz)', 'accept': 'application/geo+json, application/json' },
  signal: AbortSignal.timeout(180000)
});
if (!response.ok) throw new Error('Natural Earth download failed: HTTP ' + response.status);
const source = await response.json();
if (!Array.isArray(source.features)) throw new Error('Natural Earth source is not a GeoJSON FeatureCollection.');
console.log('Natural Earth source features: ' + source.features.length);

const grouped = new Map(items.map(item => [item.name, new Map()]));
for (const feature of source.features) {
  const properties = feature.properties || {};
  if (properties.featurecla && properties.featurecla !== 'River') continue;
  if (!feature.geometry || !intersectsEurope(feature.geometry)) continue;
  const candidates = ['name', 'name_alt', 'name_en', 'name_de', 'name_fr']
    .map(key => properties[key]).filter(Boolean);
  const canonical = candidates.map(value => aliasToName.get(normalize(value))).find(Boolean);
  if (!canonical || !grouped.has(canonical)) continue;
  for (const line of geometryLines(feature.geometry)) {
    if (!Array.isArray(line) || line.length < 2) continue;
    // Natural Earth contains repeated stroke-weight variants. Deduplicate exact
    // linework while retaining separate tributary/main-stem segments.
    const key = JSON.stringify(line);
    grouped.get(canonical).set(key, line);
  }
}

const missing = items.filter(item => !grouped.get(item.name)?.size).map(item => item.name);
if (missing.length) {
  throw new Error('Natural Earth did not contain geometry for: ' + missing.join(', ') +
    '. Refusing to publish an incomplete rivers layer.');
}
const features = items.map(item => {
  const lines = [...grouped.get(item.name).values()];
  return {
    type: 'Feature',
    properties: { name: item.name, objectid: item.number, source: 'Natural Earth 1:10m (CC0)' },
    geometry: { type: 'MultiLineString', coordinates: lines }
  };
});
const collection = {
  type: 'FeatureCollection',
  name: 'Europe main rivers',
  attribution: 'Natural Earth 1:10m rivers + lake centerlines, public domain (CC0)',
  features
};
await fs.mkdir('geodata', { recursive: true });
const target = 'geodata/europe-rivers.geojson';
const temporary = target + '.tmp';
await fs.writeFile(temporary, JSON.stringify(collection));
await fs.rename(temporary, target);
console.log('Saved validated Natural Earth geometry for all ' + features.length + ' European rivers.');
