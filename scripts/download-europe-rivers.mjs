import fs from 'node:fs/promises';

const config = JSON.parse(await fs.readFile('exercises/Evropa/reky.json', 'utf8'));
const items = config.items;
const bbox = '(34,-25,72,65)';
const aliases = new Map();
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const add = (canonical, names) => names.forEach(name => aliases.set(normalize(name), canonical));
add('Volha', ['Volga','Volha']);
add('Dunaj', ['Danube','Donau','Dunaj']);
add('Rýn', ['Rhine','Rhein','Rýn']);
add('Dněpr', ['Dnieper','Dnipro','Dnepr','Dněpr']);
add('Don', ['Don']);
add('Ural', ['Ural']);
add('Labe', ['Elbe','Labe']);
add('Visla', ['Vistula','Weichsel','Wisla','Visla']);
add('Odra', ['Oder','Odra']);
add('Rhôna', ['Rhone','Rhône','Rhôna']);
add('Loira', ['Loire','Loira']);
add('Seina', ['Seine','Seina']);
add('Pád', ['Po','Pád']);
add('Tajo', ['Tagus','Tajo','Tejo']);
add('Ebro', ['Ebro']);
add('Temže', ['Thames','Temže']);
add('Něva', ['Neva','Něva']);
add('Severní Dvina', ['Northern Dvina','Severnaya Dvina','Severnaja Dvina','North Dvina','Severní Dvina']);
add('Pečora', ['Pechora','Pečora']);
add('Tisa', ['Tisza','Tisa']);

const endpoints = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const aliasesByRiver = new Map(items.map(item => [
  item.name,
  [...aliases.entries()].filter(([, canonical]) => canonical === item.name).map(([name]) => name)
]));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchRiver(item) {
  const names = aliasesByRiver.get(item.name) || [];
  if (!names.length) throw new Error('No aliases configured for ' + item.name);
  const pattern = names.map(escapeRegex).join('|');
  const query = '[out:json][timeout:90];way["waterway"="river"]["name"~"^(' + pattern + ')$",i]' + bbox + ';out tags geom;';
  let lastError;
  for (const endpoint of endpoints) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'user-agent': 'SlepaMapa/1.0 (https://slepa-mapa.cz)',
            'accept': 'application/json',
            'content-type': 'application/x-www-form-urlencoded'
          },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(105000)
        });
        if (!response.ok) throw new Error(endpoint + ' HTTP ' + response.status + ': ' + (await response.text()).slice(0, 400));
        const result = await response.json();
        if (!Array.isArray(result.elements)) throw new Error('Invalid Overpass response for ' + item.name);
        const lines = result.elements
          .filter(element => element.type === 'way' && Array.isArray(element.geometry) && element.geometry.length >= 2)
          .filter(element => aliases.get(normalize(element.tags?.name)) === item.name)
          .map(element => element.geometry.map(point => [point.lon, point.lat]));
        if (lines.length) {
          console.log(item.name + ': ' + lines.length + ' OSM river segments from ' + endpoint);
          return lines;
        }
        throw new Error('No matching named river ways returned for ' + item.name);
      } catch (error) {
        lastError = error;
        console.warn(item.name + ' via ' + endpoint + ' attempt ' + attempt + ': ' + String(error));
        if (attempt < 2) await sleep(4000 * attempt);
      }
    }
  }
  throw new Error('Unable to download ' + item.name + ': ' + lastError);
}

// A small worker pool avoids the oversized all-Europe query that previously
// caused every river to be lost when one name or one API response failed.
const results = new Map();
let cursor = 0;
const workers = Array.from({ length: 3 }, async () => {
  while (cursor < items.length) {
    const item = items[cursor++];
    results.set(item.name, await fetchRiver(item));
  }
});
await Promise.all(workers);

const features = items.map(item => {
  const lines = results.get(item.name) || [];
  if (!lines.length) throw new Error('Missing geometry: ' + item.name);
  return {
    type: 'Feature',
    properties: { name: item.name, objectid: item.number, source: '© OpenStreetMap contributors' },
    geometry: lines.length === 1
      ? { type: 'LineString', coordinates: lines[0] }
      : { type: 'MultiLineString', coordinates: lines }
  };
});
const collection = {
  type: 'FeatureCollection',
  name: 'Europe main rivers',
  attribution: '© OpenStreetMap contributors',
  features
};
await fs.mkdir('geodata', { recursive: true });
const target = 'geodata/europe-rivers.geojson';
const temporary = target + '.tmp';
await fs.writeFile(temporary, JSON.stringify(collection));
await fs.rename(temporary, target);
console.log('Saved and validated local geometry for all ' + features.length + ' European rivers.');
