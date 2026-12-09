import fs from 'node:fs/promises';

const config = JSON.parse(await fs.readFile('exercises/Evropa/jezera.json', 'utf8'));
const source = config.dataSource.sourceUrl;
const response = await fetch(source, {headers:{'user-agent':'SlepaMapa/1.0 (https://slepa-mapa.cz)'}});
if (!response.ok) throw new Error('Natural Earth download failed: HTTP ' + response.status);
const raw = await response.json();
if (!Array.isArray(raw.features)) throw new Error('Natural Earth response is not a GeoJSON FeatureCollection.');

const norm = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = new Map();
for (const item of config.items) for (const name of [item.name, ...(item.aliases || [])]) aliases.set(norm(name), item);
const found = new Map();
for (const feature of raw.features) {
  const props = feature.properties || {};
  const candidates = [props.name, props.name_en, props.name_alt, props.name_local].filter(Boolean);
  const item = candidates.map(name => aliases.get(norm(name))).find(Boolean);
  if (!item || !feature.geometry) continue;
  const current = found.get(item.name);
  const area = geometry => {
    const rings = geometry.type === 'Polygon' ? geometry.coordinates : geometry.type === 'MultiPolygon' ? geometry.coordinates.flat() : [];
    return rings.reduce((sum, ring) => sum + Math.abs(ring.reduce((acc, p, i) => {
      const q = ring[(i + 1) % ring.length]; return acc + p[0] * q[1] - q[0] * p[1];
    }, 0) / 2), 0);
  };
  if (!current || area(feature.geometry) > area(current.geometry)) found.set(item.name, feature);
}
const missing = config.items.map(item => item.name).filter(name => !found.has(name));
if (missing.length) throw new Error('Missing lake geometries in Natural Earth dataset: ' + missing.join(', '));
const features = config.items.map(item => {
  const feature = found.get(item.name);
  return {type:'Feature',properties:{name:item.name,objectid:item.number,source:'Natural Earth'},geometry:feature.geometry};
});
await fs.mkdir('geodata',{recursive:true});
const target='geodata/europe-lakes.geojson', temporary=target+'.tmp';
await fs.writeFile(temporary,JSON.stringify({type:'FeatureCollection',name:'European major lakes',features}));
await fs.rename(temporary,target);
console.log('Saved local geometry for all ' + features.length + ' European lakes.');
