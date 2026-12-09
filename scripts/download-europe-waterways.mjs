import fs from 'node:fs/promises';

const config = JSON.parse(await fs.readFile('exercises/Evropa/more-prulivy-pruplavy.json', 'utf8'));
const items = config.items;
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = new Map();
const add = (name, values) => aliases.set(name, new Set(values.map(normalize)));

add('Severní moře', ['North Sea']);
add('Baltské moře', ['Baltic Sea']);
add('Norské moře', ['Norwegian Sea']);
add('Barentsovo moře', ['Barents Sea']);
add('Bílé moře', ['White Sea']);
add('Irské moře', ['Irish Sea']);
add('Středozemní moře', ['Mediterranean Sea']);
add('Jaderské moře', ['Adriatic Sea']);
add('Egejské moře', ['Aegean Sea']);
add('Černé moře', ['Black Sea']);
add('Azovské moře', ['Sea of Azov','Azov Sea']);
add('Lamanšský průliv', ['English Channel','La Manche','Channel','La Manche Channel']);
add('Gibraltarský průliv', ['Strait of Gibraltar','Gibraltar Strait','Estrecho de Gibraltar']);
add('Bospor', ['Bosporus','Bosphorus','Istanbul Bogazi','İstanbul Boğazı','Bosphorus Strait']);
add('Dardanely', ['Dardanelles','Canakkale Bogazi','Çanakkale Boğazı']);
add('Øresund', ['Oresund','The Sound']);
add('Skagerrak', ['Skagerrak']);
add('Kattegat', ['Kattegat']);
add('Messinský průliv', ['Strait of Messina','Messina Strait','Stretto di Messina']);
add('Kerčský průliv', ['Kerch Strait','Strait of Kerch','Kerchenskiy Proliv']);
add('Sicilský průliv', ['Strait of Sicily','Sicily Channel','Canale di Sicilia']);
add('Kielský průplav', ['Kiel Canal','Kiel Canal (Nord-Ostsee-Kanal)','Nord-Ostsee-Kanal','NOK']);
add('Korintský průplav', ['Corinth Canal','Kanal Korinthou']);
add('Volžsko-donský průplav', ['Volga Don Canal','Volga-Don Canal']);
add('Bělomořsko-baltský průplav', ['White Sea Baltic Canal','White Sea Baltic Waterway','Belomor Canal','White Sea Canal','White Sea – Baltic Canal']);
add('Göta kanál', ['Gota Canal','Göta Canal']);

const found = new Map(items.map(item => [item.name, []]));
const foundLines = new Map(items.map(item => [item.name, []]));
const polygonSources = new Map();
const lineSources = new Map();
// Sea areas come from SeaVoX polygons; straits and canals are OSM lines.
const polygonItems = new Set(items.filter(item => item.category === 'sea' || item.category === 'strait').map(item => item.name));
const lineItems = new Set(items.filter(item => item.category !== 'sea').map(item => item.name));

function collectGeometry(target, geometry) {
  if (!geometry) return;
  if (geometry.type === 'Polygon') target.push(geometry.coordinates);
  else if (geometry.type === 'MultiPolygon') target.push(...geometry.coordinates);
}

async function fetchSeaVoX() {
  // Reuse the already committed high-resolution SeaVoX polygons. This avoids
  // repeatedly downloading a 36 MB WFS response when only line features change.
  try {
    const existing = JSON.parse(await fs.readFile('geodata/europe-waterways.geojson', 'utf8'));
    if (Array.isArray(existing.features) && existing.features.length) {
      let reused = 0;
      for (const feature of existing.features) {
        const name = feature.properties?.name;
        if (name && polygonItems.has(name) && feature.geometry && ['Polygon','MultiPolygon'].includes(feature.geometry.type)) {
          collectGeometry(found.get(name), feature.geometry);
          polygonSources.set(name, feature.properties?.source || 'SeaVoX v18 / Marine Regions');
          reused++;
        }
      }
      if (reused) {
        console.log('Reused ' + reused + ' existing SeaVoX polygon geometries.');
        return;
      }
    }
  } catch (error) {
    console.warn('No reusable local SeaVoX polygons; downloading source data: ' + String(error));
  }
  const url = new URL('https://geo.vliz.be/geoserver/MarineRegions/wfs');
  url.search = new URLSearchParams({
    service:'WFS', version:'2.0.0', request:'GetFeature',
    typeNames:'MarineRegions:seavox_v18',
    outputFormat:'application/json', srsName:'EPSG:4326',
    bbox:'-25,34,65,72,EPSG:4326', count:'10000'
  });
  const response = await fetch(url, {headers:{'user-agent':'SlepaMapa/1.0 (https://slepa-mapa.cz)','accept':'application/json'},signal:AbortSignal.timeout(180000)});
  if (!response.ok) throw new Error('Marine Regions SeaVoX WFS HTTP ' + response.status + ': ' + (await response.text()).slice(0,800));
  const data = await response.json();
  if (!Array.isArray(data.features)) throw new Error('Marine Regions SeaVoX response is not GeoJSON.');
  let matched = 0;
  for (const feature of data.features) {
    if (!feature.geometry || !['Polygon','MultiPolygon'].includes(feature.geometry.type)) continue;
    const props = feature.properties || {};
    const names = ['sub_region','level_4','level_3','level_2','level_1','region'].map(key => props[key]).filter(Boolean).map(normalize);
    for (const item of items.filter(entry => polygonItems.has(entry.name))) {
      const expected = aliases.get(item.name);
      if (names.some(name => expected.has(name))) {
        collectGeometry(found.get(item.name), feature.geometry);
        polygonSources.set(item.name, 'SeaVoX v18 / Marine Regions');
        matched++;
      }
    }
  }
  console.log('SeaVoX features: ' + data.features.length + '; matching polygon records: ' + matched);
}

async function fetchNaturalEarthMarine() {
  const url = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_geography_marine_polys.geojson';
  const response = await fetch(url, {headers:{'user-agent':'SlepaMapa/1.0 (https://slepa-mapa.cz)','accept':'application/geo+json, application/json'},signal:AbortSignal.timeout(90000)});
  if (!response.ok) throw new Error('Natural Earth marine polygons HTTP ' + response.status);
  const data = await response.json();
  const reverse = new Map();
  for (const [canonical, values] of aliases) for (const value of values) reverse.set(value,canonical);
  let added = 0;
  for (const feature of data.features || []) {
    if (!feature.geometry || !['Polygon','MultiPolygon'].includes(feature.geometry.type)) continue;
    const props = feature.properties || {};
    const canonical = ['name','namealt','name_en','name_fr','name_de']
      .map(key => props[key]).filter(Boolean).map(normalize).map(name => reverse.get(name)).find(Boolean);
    if (!canonical || !polygonItems.has(canonical) || found.get(canonical).length) continue;
    collectGeometry(found.get(canonical), feature.geometry);
    polygonSources.set(canonical, 'Natural Earth 1:10m (CC0)');
    added++;
    console.log('Natural Earth marine polygon: ' + canonical + ' (' + props.name + ')');
  }
  console.log('Natural Earth added ' + added + ' missing sea/strait polygons.');
}

function geometryLines(geometry) {
  if (geometry?.type === 'LineString') return [geometry.coordinates];
  if (geometry?.type === 'MultiLineString') return geometry.coordinates;
  return [];
}

async function fetchNaturalEarthCanals() {
  const url = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_rivers_lake_centerlines_scale_rank.geojson';
  const response = await fetch(url, {headers:{'user-agent':'SlepaMapa/1.0 (https://slepa-mapa.cz)','accept':'application/geo+json, application/json'},signal:AbortSignal.timeout(180000)});
  if (!response.ok) throw new Error('Natural Earth river/canal centerlines HTTP ' + response.status);
  const data = await response.json();
  const reverse = new Map();
  for (const [canonical, values] of aliases) for (const value of values) reverse.set(value,canonical);
  let added = 0;
  for (const feature of data.features || []) {
    const props = feature.properties || {};
    if (!feature.geometry || !['River','Canal','Lake Centerline'].includes(props.featurecla)) continue;
    const canonical = ['name','name_alt','name_en','name_de','name_fr']
      .map(key => props[key]).filter(Boolean).map(normalize).map(name => reverse.get(name)).find(Boolean);
    if (!canonical || !lineItems.has(canonical) || foundLines.get(canonical).length) continue;
    const lines = geometryLines(feature.geometry).filter(line => Array.isArray(line) && line.length >= 2);
    if (!lines.length) continue;
    foundLines.get(canonical).push(...lines);
    lineSources.set(canonical, 'Natural Earth 1:10m (CC0)');
    added++;
    console.log('Natural Earth waterway line: ' + canonical + ' (' + props.name + ')');
  }
  console.log('Natural Earth added ' + added + ' canal/strait line features.');
}

async function fetchOsmLines() {
  const endpoints = ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://overpass.private.coffee/api/interpreter'];
  const lineItemsList = items.filter(item => lineItems.has(item.name) && !foundLines.get(item.name).length && !(polygonItems.has(item.name) && found.get(item.name).length));
  const reverse = new Map();
  for (const [canonical, values] of aliases) for (const value of values) reverse.set(value,canonical);
  let cursor = 0;
  const workers = Array.from({length: 3}, async () => {
    while (cursor < lineItemsList.length) {
      const item = lineItemsList[cursor++];
      const names = [...(aliases.get(item.name) || [])];
      if (!names.length) {
        console.warn('No OSM aliases configured for ' + item.name);
        continue;
      }
      const pattern = names.map(value => value.replaceAll('(', '\\(').replaceAll(')', '\\)')).join('|');
      const tag = item.category === 'canal' ? '["waterway"="canal"]' : '["natural"="strait"]';
      const query = '[out:json][timeout:60];way' + tag + '["name"~"(' + pattern + ')",i](34,-25,72,65);out tags geom;';
      let lines = [], lastError = null;
      for (const endpoint of endpoints) {
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {'user-agent':'SlepaMapa/1.0 (https://slepa-mapa.cz)','accept':'application/json','content-type':'application/x-www-form-urlencoded'},
            body: new URLSearchParams({data:query}),
            signal: AbortSignal.timeout(15000)
          });
          if (!response.ok) throw new Error(endpoint + ' HTTP ' + response.status);
          const data = await response.json();
          if (!Array.isArray(data.elements)) throw new Error('Invalid Overpass JSON response.');
          lines = data.elements
            .filter(element => element.type === 'way' && Array.isArray(element.geometry) && element.geometry.length >= 2)
            .filter(element => reverse.get(normalize(element.tags?.name)) === item.name)
            .map(element => element.geometry.map(point => [point.lon,point.lat]));
          if (lines.length) break;
          lastError = new Error('No matching named OSM ways for ' + item.name);
        } catch (error) {
          lastError = error;
          console.warn(item.name + ' via ' + endpoint + ': ' + String(error));
        }
      }
      if (lines.length) {
        foundLines.get(item.name).push(...lines);
        lineSources.set(item.name, '© OpenStreetMap contributors');
        console.log(item.name + ': ' + lines.length + ' OSM line segments.');
      } else {
        console.warn('No OSM line geometry for ' + item.name + '; configured map fallback remains available. ' + String(lastError || ''));
      }
    }
  });
  await Promise.all(workers);
}

await fetchSeaVoX();
await fetchNaturalEarthMarine();
await fetchNaturalEarthCanals();
await fetchOsmLines();

const features = [];
for (const item of items) {
  const polygons = found.get(item.name);
  const lines = foundLines.get(item.name);
  if (polygonItems.has(item.name) && polygons.length) {
    features.push({type:'Feature',properties:{name:item.name,objectid:item.number,item_type:'waterbody',source:polygonSources.get(item.name) || 'SeaVoX v18 / Marine Regions'},geometry:{type:'MultiPolygon',coordinates:polygons}});
  } else if (lineItems.has(item.name) && lines.length) {
    features.push({type:'Feature',properties:{name:item.name,objectid:item.number,item_type:'river',source:lineSources.get(item.name) || '© OpenStreetMap contributors'},geometry:lines.length===1?{type:'LineString',coordinates:lines[0]}:{type:'MultiLineString',coordinates:lines}});
  } else {
    console.warn('No precise local geometry found yet: ' + item.name);
  }
}
if (!features.length) throw new Error('No matching waterway geometries were downloaded; refusing to write an empty file.');
await fs.mkdir('geodata',{recursive:true});
const target='geodata/europe-waterways.geojson', temporary=target+'.tmp';
await fs.writeFile(temporary,JSON.stringify({type:'FeatureCollection',name:'European seas, straits and canals',attribution:'SeaVoX v18 (Marine Regions); Natural Earth 1:10m (CC0); © OpenStreetMap contributors',features}));
await fs.rename(temporary,target);
const missing=items.filter(item=>!found.get(item.name).length&&!foundLines.get(item.name).length).map(item=>item.name);
console.log('Saved precise local geometry for ' + features.length + '/' + items.length + ' items.');
if (missing.length) console.warn('Still missing precise geometries: ' + missing.join(', '));
