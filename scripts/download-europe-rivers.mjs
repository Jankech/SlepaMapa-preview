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
add('Rhôna', ['Rhone','Rhône']);
add('Loira', ['Loire']);
add('Seina', ['Seine']);
add('Pád', ['Po']);
add('Tajo', ['Tagus','Tajo','Tejo']);
add('Ebro', ['Ebro']);
add('Temže', ['Thames','Temže']);
add('Něva', ['Neva','Něva']);
add('Severní Dvina', ['Northern Dvina','Severnaya Dvina','Severnaja Dvina','North Dvina']);
add('Pečora', ['Pechora','Pečora']);
add('Tisa', ['Tisza','Tisa']);

const rawAliases = [...new Set([
  'Volga','Volha','Danube','Donau','Dunaj','Rhine','Rhein','Rýn','Dnieper','Dnipro','Dnepr','Dněpr','Don','Ural','Elbe','Labe','Vistula','Weichsel','Wisla','Visla','Rhone','Rhôna','Rhône','Loire','Loira','Seine','Seina','Po','Pád','Tagus','Tajo','Tejo','Ebro','Thames','Temže','Neva','Něva','Northern Dvina','Severnaya Dvina','Severnaja Dvina','North Dvina','Severní Dvina','Pechora','Pečora','Tisza','Tisa'
])];
const escapeRegex = value => value.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
const patterns = rawAliases.map(escapeRegex);
const query = '[out:json][timeout:240];way["waterway"="river"]["name"~"^(' + patterns.join('|') + ')$",i]' + bbox + ';out tags geom;';
const endpoints = ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://overpass.private.coffee/api/interpreter'];
let data = null, lastError = null;
for (const endpoint of endpoints) {
  for (let attempt = 1; attempt <= 3 && !data; attempt++) {
    try {
      const response = await fetch(endpoint, {method:'POST',headers:{'user-agent':'SlepaMapa/1.0 (https://slepa-mapa.cz)','accept':'application/json','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(270000)});
      if (!response.ok) { const detail = (await response.text()).slice(0,1200); throw new Error(endpoint + ': HTTP ' + response.status + ' – ' + detail); }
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

const grouped = new Map(items.map(item => [item.name, []]));
for (const element of data.elements) {
  if (element.type !== 'way' || !Array.isArray(element.geometry) || element.geometry.length < 2) continue;
  const canonical = aliases.get(normalize(element.tags?.name));
  if (!canonical || !grouped.has(canonical)) continue;
  grouped.get(canonical).push(element.geometry.map(point => [point.lon,point.lat]));
}
const missing = items.map(item => item.name).filter(name => !grouped.get(name).length);
if (missing.length) {
  const available = [...new Set(data.elements.map(e => e.tags?.name).filter(Boolean))].slice(0,160);
  throw new Error('OSM matched ' + (items.length-missing.length) + '/' + items.length + ' rivers. Missing: ' + missing.join(', ') + '. Returned names: ' + available.join('; '));
}
const features = items.map(item => {
  const lines = grouped.get(item.name);
  return {type:'Feature',properties:{name:item.name,objectid:item.number,source:'© OpenStreetMap contributors'},geometry:lines.length===1?{type:'LineString',coordinates:lines[0]}:{type:'MultiLineString',coordinates:lines}};
});
const collection = {type:'FeatureCollection',name:'Europe main rivers',attribution:'© OpenStreetMap contributors',features};
await fs.mkdir('geodata',{recursive:true});
const target='geodata/europe-rivers.geojson', temporary=target+'.tmp';
await fs.writeFile(temporary,JSON.stringify(collection));
await fs.rename(temporary,target);
console.log('Saved local geometry for all ' + features.length + ' European rivers.');
