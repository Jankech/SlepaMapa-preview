(()=> {
 const APP_VERSION='v2.1.2';const apiKey=decodeURIComponent('Nks9q7VYoJQux5c%2B2X6ZYxVhZTllaEZsBVa2B5hPTVd1xqJ6t7WBNO%2BoDJp9zo1w');
 let rivers=[];let exercise=null;let exerciseRegistry=[];let listPreviewTimer=null;let activePreview=null;let exerciseStartedAt=null;let exerciseTimerInterval=null;let selectedDifficulty='hard';let selectedRegion='all';let activeRegionConfig=null;let exerciseDifficultyChoice=false;
 const $=id=>document.getElementById(id);$('openExerciseSelector')?.addEventListener('click',()=>{const panel=$('exerciseSelector');if(panel){panel.open=true;panel.scrollIntoView({behavior:'smooth',block:'center'});}});let map=null,fc=null,score=0,attempts=0,target=null,answered=false,selectedOnMap=null,mode='find',advanceTimer=null;let resultLabels=[],resultFeatures=[],tempFeatures=[],tempLabels=[],history=[],historyIndex=-1,errors=0,hintLevel=0;
 let itemByNormalizedName=new Map(),itemByCode=new Map(),featuresByName=new Map(),featureByName=new Map(),projectedPointCache=new WeakMap();
 const mapEl=$('map');let mapStatus=null;let riverState={};
 let smartMapsPromise=null;
 function loadSmartMaps(){
  if(window.smartmapsgl)return Promise.resolve(window.smartmapsgl);
  if(smartMapsPromise)return smartMapsPromise;
  smartMapsPromise=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src='https://cdn.smartmaps.cloud/packages/smartmaps/smartmaps-gl/v2/umd/smartmaps-gl.min.js';
   script.async=true;
   script.onload=()=>window.smartmapsgl?resolve(window.smartmapsgl):reject(new Error('Knihovna SmartMaps se nenačetla správně.'));
   script.onerror=()=>{smartMapsPromise=null;reject(new Error('Nepodařilo se načíst mapovou knihovnu SmartMaps. Zkontroluj připojení a zkus to znovu.'));};
   document.head.appendChild(script);
  });
  return smartMapsPromise;
 }

 window.__slepaExerciseContext=()=>{const id=exercise?.id||$('exerciseSelect')?.value||'';const baseTitle=exercise?.appTitle||$('exerciseSelect')?.selectedOptions?.[0]?.textContent||id;const difficulty=exerciseDifficultyChoice?selectedDifficulty:'all';const region=selectedRegion||'all';const regionName=activeRegionConfig?.name||'Všechny regiony';return {id,title:baseTitle,difficulty,region,leaderboardId:id+'::'+difficulty+'::'+region,displayTitle:baseTitle+(exerciseDifficultyChoice?' · '+(selectedDifficulty==='easy'?'Lehké':'Vše'):'')+(region!=='all'?' · '+regionName:'')};};
 window.__slepaMapContext=()=>{if(!map)return {};const center=map.getCenter();return {center:{lng:center.lng,lat:center.lat},zoom:map.getZoom()};};$('setupVersion').textContent=APP_VERSION;$('appVersion').textContent='Slepá mapa '+APP_VERSION;
 function updateFooterClock(){const value=new Intl.DateTimeFormat('cs-CZ',{dateStyle:'short',timeStyle:'medium'}).format(new Date());['setupDateTime','footerDateTime'].forEach(id=>{const el=$(id);if(el)el.textContent=value;});}
 updateFooterClock();setInterval(updateFooterClock,30000);
 const setStatus=t=>{$('status').textContent=t;if(mapStatus){mapStatus.hidden=!t;mapStatus.textContent=t;mapStatus.className=/Načít|Připravuji/.test(t)?'loading':'ready';}};
 const stats=()=>{$('score').textContent=score;$('attempts').textContent=attempts;$('errors').textContent=errors};
 function updateExerciseTimer(){
  const timer=$('exerciseTimer');if(!timer||exerciseStartedAt===null)return;
  const elapsed=Math.max(0,Math.floor((Date.now()-exerciseStartedAt)/1000));
  const hours=Math.floor(elapsed/3600),minutes=Math.floor((elapsed%3600)/60),seconds=elapsed%60;
  const value=hours?`${String(hours).padStart(2,'0')}:${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}`:`${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}`;
  timer.textContent='Čas '+value;
 }
 function startExerciseTimer(){
  clearInterval(exerciseTimerInterval);exerciseStartedAt=Date.now();
  let timer=$('exerciseTimer');
  if(!timer){timer=document.createElement('div');timer.id='exerciseTimer';timer.className='exercise-timer';timer.setAttribute('role','timer');timer.setAttribute('aria-label','Čas od začátku cvičení');$('exercisePanel').querySelector('.stats').appendChild(timer);}
  updateExerciseTimer();exerciseTimerInterval=setInterval(updateExerciseTimer,1000);
 }
 function stopExerciseTimer(){clearInterval(exerciseTimerInterval);exerciseTimerInterval=null;exerciseStartedAt=null;}
 // On phones the panel covers the bottom of the map, so fit the area above it.
 function fitPadding(padding){
  if(typeof padding!=='number'||!window.matchMedia('(max-width:760px)').matches)return padding;
  const panel=$('exercisePanel')?.closest('aside');
  return {top:padding,left:padding,right:padding,bottom:padding+Math.round(panel?.getBoundingClientRect().height||0)};
 }
 function showFullMap(){
  if(!map)return;
  if(activeRegionConfig?.map?.center){const center=activeRegionConfig.map.center;map.easeTo({center:{lng:center[0],lat:center[1]},zoom:activeRegionConfig.map.zoom??4,duration:650});return;}
  let bounds=exercise?.map?.bounds||exercise?.mapBounds||[[12.0,48.4],[18.9,51.2]];
  if(exercise?.zoomToTarget&&target){
   const feature=getFeatureByName(target);
   const coords=[];
   visitCoordinates(feature?.geometry?.coordinates,coordinate=>{coords.push(coordinate);});
   if(coords.length){
    const extent=coords.reduce((box,point)=>({west:Math.min(box.west,point[0]),east:Math.max(box.east,point[0]),south:Math.min(box.south,point[1]),north:Math.max(box.north,point[1])}),{west:Infinity,east:-Infinity,south:Infinity,north:-Infinity});
    bounds=[[extent.west,extent.south],[extent.east,extent.north]];
   }
  }
  const padding=fitPadding(exercise?.zoomToTarget?48:(exercise?.map?.padding??35));
  map.resize();
  requestAnimationFrame(()=>{if(map){map.resize();const options={padding,duration:650};if(exercise?.zoomToTarget)options.maxZoom=5.5;map.fitBounds(bounds,options);}});
 }
 function setTarget(name,addHistory=true){
  target=name;answered=false;
  if(addHistory){
   history=history.slice(0,historyIndex+1);
   history.push(name);historyIndex=history.length-1;
  }
  renderTask();
  $('feedback').textContent='';
  showFullMap();
 }
 function clearTemporary(){
  tempFeatures=[];tempLabels=[];
  map?.getSource('river-temp-line')?.setData({type:'FeatureCollection',features:[]});
  map?.getSource('river-temp-label')?.setData({type:'FeatureCollection',features:[]});
 }
 function randomTarget(){
  clearTemporary();
  const remaining=rivers.filter(([,name])=>riverState[name]!=='done');
  if(!remaining.length){
   target=null;answered=true;renderTask();
   $('feedback').textContent='Výborně! Všechny položky máš správně označené.';
   showFullMap();return;
  }
  const choices=remaining.filter(([,n])=>n!==target);
  const chosen=(choices.length?choices:remaining)[Math.floor(Math.random()*(choices.length?choices:remaining).length)][1];
  setTarget(chosen,true);
 }
 function goBack(){
  if(historyIndex<=0)return;
  historyIndex--;
  target=history[historyIndex];
  answered=riverState[target]==='done';clearTemporary();
  renderTask();
  $('feedback').textContent='Vráceno k otázce: '+target+'.';
  showFullMap();
 }
 function renderTask(){
  $('target').innerHTML='<div></div>';
  $('target').firstElementChild.textContent=target||'Všechny položky jsou hotové!';
  $('answerArea').innerHTML='';
  $('taskLabel').textContent=mode==='identify'?'Pojmenuj vybranou položku':'Najdi na mapě';
  $('instructions').textContent=mode==='identify'?'Klikni na libovolnou položku na mapě. Potom napiš její název.':'Najdi na mapě položku uvedenou nahoře a klikni na ni.';
  $('show').hidden=mode==='identify';
  $('next').textContent=mode==='identify'?'Zrušit výběr':'Další náhodná';
  if(mode==='identify')$('target').firstElementChild.textContent=selectedOnMap?'Vybraná položka':'Klikni na položku na mapě';
  renderRiverList();
 }
 function cancelPreview(){
  clearTimeout(listPreviewTimer);listPreviewTimer=null;activePreview=null;
  clearTemporary();
  $('fullPreview').textContent='Plný náhled – zobrazit všechny položky';
  $('feedback').textContent='Náhled byl zrušen.';
 }
 function previewAllItems(){
  if(activePreview==='all'){cancelPreview();return;}
  if(!fc?.features?.length){$('feedback').textContent='Nejsou načtené žádné položky k zobrazení.';return;}
  clearTimeout(listPreviewTimer);activePreview='all';
  tempFeatures=fc.features.map(feature=>({...feature,properties:{...feature.properties,color:feature.properties.previewColor||'#f2c230'}}));
  tempLabels=fc.features.map(feature=>makeLabel(feature,feature.properties.previewColor||'#9a6b00')).filter(Boolean);
  updateResultLayers(false,true);
  $('fullPreview').textContent='Zrušit plný náhled';
  $('feedback').textContent='Plný náhled: zobrazeno všech '+new Set(fc.features.map(feature=>feature.properties.name)).size+' položek. Kliknutím znovu náhled zrušíš.';
 }
 function panPreviewIntoVisibleArea(features){
  if(!map||!features.length)return;
  const coords=[];
  features.forEach(feature=>visitCoordinates(feature.geometry?.coordinates,coordinate=>{coords.push(coordinate);}));
  if(!coords.length)return;
  const bounds=coords.reduce((b,c)=>({minX:Math.min(b.minX,c[0]),maxX:Math.max(b.maxX,c[0]),minY:Math.min(b.minY,c[1]),maxY:Math.max(b.maxY,c[1])}),{minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity});
  const center=[(bounds.minX+bounds.maxX)/2,(bounds.minY+bounds.maxY)/2];
  const mobile=window.matchMedia('(max-width:760px)').matches;
  const panel=$('exercisePanel');
  const offset=mobile?[0,-Math.round((panel?.getBoundingClientRect().height||0)/2)]:[Math.round((panel?.getBoundingClientRect().width||340)/2),0];
  map.easeTo({center,offset,duration:450});
 }
 function previewListItem(name){
  const key='item:'+name;
  if(activePreview===key){cancelPreview();return;}
  const matches=featuresByName.get(name)||[];
  if(!matches.length){$('feedback').textContent='Geometrii položky '+name+' se nepodařilo načíst.';return;}
  clearTimeout(listPreviewTimer);activePreview=key;
  tempFeatures=matches.map(feature=>({...feature,properties:{...feature.properties,color:feature.properties.previewColor||'#f2c230'}}));
  tempLabels=matches.map(feature=>makeLabel(feature,feature.properties.previewColor||'#9a6b00')).filter(Boolean);
  updateResultLayers(false,true);panPreviewIntoVisibleArea(matches);
  $('feedback').textContent='Náhled: '+name+' (5 sekund). Kliknutím znovu náhled zrušíš.';
  listPreviewTimer=setTimeout(()=>{clearTemporary();activePreview=null;listPreviewTimer=null;},5000);
 }
 function renderRiverList(){
  $('riverList').innerHTML='';
  $('completedCount').textContent=score+'/'+rivers.length;
  const grouped=exercise?.items?.some(item=>item.category);
  const groups=grouped?[...new Set(exercise.items.map(item=>item.category))].map(category=>({category,items:exercise.items.filter(item=>item.category===category)})):[{category:null,items:exercise?.items||[]}];
  groups.forEach(group=>{
   if(group.category){
    const heading=document.createElement('div');heading.className='river-group-heading';
    heading.textContent=exercise.categoryLabels?.[group.category]||group.category;
    $('riverList').appendChild(heading);
   }
   group.items.forEach(entry=>{
    const [num,name]=[entry.number??'',entry.name];
    const item=document.createElement('button');
    const state=riverState[name]||'';
    item.type='button';item.className='river-item'+(state==='done'?' done':'');
    item.style.cursor='pointer';item.style.textAlign='left';item.title='Zobrazit náhled na mapě na 5 sekund';
    item.innerHTML='<span class="num">'+num+'</span><span></span>';
    item.lastElementChild.textContent=name+(state==='done'?' ✓':'');
    item.addEventListener('click',()=>previewListItem(name));
    $('riverList').appendChild(item);
   });
  });
 }
 function exerciseUrl(file){return '/SlepaMapa-preview/exercises/'+String(file).split('/').map(encodeURIComponent).join('/');}
function renderRegionFilter(config){
  $('exerciseRegionFilter')?.remove();
  const regions=Array.isArray(config.regions)?config.regions:[];
  if(!regions.length){activeRegionConfig=null;selectedRegion='all';return;}
  if(selectedRegion!=='all'&&!regions.some(region=>region.id===selectedRegion))selectedRegion='all';
  activeRegionConfig=regions.find(region=>region.id===selectedRegion)||null;
  const wrapper=document.createElement('div');wrapper.id='exerciseRegionFilter';wrapper.className='exercise-region-filter';
  const label=document.createElement('label');label.htmlFor='exerciseRegionSelect';label.textContent='Oblast cvičení';
  const select=document.createElement('select');select.id='exerciseRegionSelect';select.setAttribute('aria-label','Filtrovat oblast cvičení');
  const all=document.createElement('option');all.value='all';all.textContent='Všechny regiony';select.appendChild(all);
  regions.forEach(region=>{const option=document.createElement('option');option.value=region.id;option.textContent=region.name;select.appendChild(option);});
  select.value=selectedRegion;select.addEventListener('change',()=>{selectedRegion=select.value;startExercise();});
  wrapper.append(label,select);$('riverListPanel').before(wrapper);
 }
 async function loadRegistry(){
  const forcedFile=window.SLEPAMAPA_EXERCISE_FILE||document.documentElement.dataset.exercise||'';
  if(forcedFile){const select=$('exerciseSelect');const option=document.createElement('option');option.value=forcedFile;option.textContent='Aktuální cvičení';select.appendChild(option);select.value=forcedFile;selectedRegion='all';const requestedDifficulty=new URLSearchParams(location.search).get('difficulty');selectedDifficulty=requestedDifficulty==='easy'?'easy':'hard';startExercise();return;}
  const response=await fetch('/SlepaMapa-preview/exercises/index.json',{cache:'no-store'});
  if(!response.ok)throw new Error('Nelze načíst katalog cvičení (HTTP '+response.status+').');
  const registry=await response.json();exerciseRegistry=registry.exercises||[];
  if(!exerciseRegistry.length)throw new Error('V katalogu není žádné cvičení.');
  const select=$('exerciseSelect');select.innerHTML='<option value="">— Vyber cvičení —</option>';
  const catalog=$('exerciseCatalog');const keepStaticCatalog=!!catalog.querySelector('a[href]');if(!keepStaticCatalog)catalog.innerHTML='';
  const categories=registry.categories||[];
  const byCategory=categories.length?categories.map(category=>({name:category.title||category.name||category.id,items:exerciseRegistry.filter(item=>item.category===category.id)})):Array.from(new Set(exerciseRegistry.map(item=>item.category||item.region||'Ostatní'))).map(name=>({name,items:exerciseRegistry.filter(item=>(item.category||item.region||'Ostatní')===name)}));
  if(!keepStaticCatalog)byCategory.forEach(category=>{
   if(!category.items.length)return;
   const section=document.createElement('section');section.className='catalog-category';
   const heading=document.createElement('h3');heading.className='catalog-heading';heading.textContent=category.name;
   const count=document.createElement('small');count.textContent=category.items.length+' cvičení';heading.appendChild(count);section.appendChild(heading);
   const grid=document.createElement('div');grid.className='catalog-grid';
   category.items.forEach(item=>{
    const option=document.createElement('option');option.value=item.file;option.textContent=item.title;select.appendChild(option);
    const baseUrl=item.url||('/'+String(item.category||'').toLowerCase()+'/'+(item.slug||'')+'/');
    const card=document.createElement('article');card.className='exercise-card';
    const primary=document.createElement('a');primary.className='exercise-card-primary';primary.href=baseUrl+'?difficulty=hard';primary.setAttribute('aria-label','Otevřít cvičení: '+item.title);card.appendChild(primary);
    const title=document.createElement('strong');title.textContent=item.title;card.appendChild(title);
    const desc=document.createElement('span');desc.textContent=item.description||'Procvičování na slepé mapě.';card.appendChild(desc);
    const actions=document.createElement('div');actions.className='exercise-card-actions';
    const addAction=(difficulty,label,count,modifier)=>{const link=document.createElement('a');link.className='exercise-card-button'+(modifier?' '+modifier:'');link.href=baseUrl+(difficulty?'?difficulty='+difficulty:'');link.textContent=label;if(count){const detail=document.createElement('span');detail.textContent=count+' položek';link.appendChild(detail);}actions.appendChild(link);};
    if(item.hasDifficultyLevels){addAction('easy','Lehké',item.easyCount,'exercise-card-button--easy');addAction('hard','Vše',item.itemCount,'exercise-card-button--hard');}
    else addAction('', 'Otevřít cvičení', '', 'exercise-card-button--single');
    card.appendChild(actions);grid.appendChild(card);
   });
   section.appendChild(grid);catalog.appendChild(section);
  });
  $('setupStatus').textContent=window.SLEPAMAPA_EXERCISE_FILE?'Načítám mapu…':'Vyberte oblast a cvičení. Celkem '+exerciseRegistry.length+' cvičení.';
  const legacy=location.hash.match(/^#\/([^/]+)\/([^/?]+)/);
  if(legacy){
   const oldItem=exerciseRegistry.find(item=>item.file.toLowerCase()===((legacy[1]+'/'+legacy[2])+'.json').toLowerCase());
   if(oldItem){window.history.replaceState(null,'',oldItem.url);select.value=oldItem.file;startExercise();return;}
  }
  const forced=window.SLEPAMAPA_EXERCISE_FILE||document.documentElement.dataset.exercise||'';
  const direct=exerciseRegistry.find(item=>item.file===forced)||exerciseRegistry.find(item=>item.url===location.pathname);
  if(direct){select.value=direct.file;const requestedDifficulty=new URLSearchParams(location.search).get('difficulty');selectedDifficulty=requestedDifficulty==='easy'?'easy':'hard';startExercise();}
 }
 async function initializeExerciseLayer(config){
  const sources=config.dataSources||(config.dataSource?[config.dataSource]:[]);
  if(sources.some(q=>!q?.url)||(!sources.length&&!config.items.some(item=>item.fallbackGeometry)))throw new Error('Cvičení nemá správně nastavené zdroje mapových dat ani náhradní geometrii.');
  const features=[];
  for(let sourceIndex=0;sourceIndex<sources.length;sourceIndex++){
   const query=sources[sourceIndex];
   const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),90000);
   let dataPages=[];
   try{
    if(query.format==='geojson'){
     const response=await fetch(query.url,{signal:controller.signal,cache:'force-cache'});
     if(!response.ok)throw new Error('HTTP '+response.status+' – '+query.url);
     const data=await response.json();
     if(data.error)throw new Error(data.error.message||'Chyba lokálních geografických dat.');
     dataPages=data.features||[];
    }else{
     // ArcGIS may cap a single GeoJSON response. Page deterministically so
     // southern ocean features are not silently omitted after the transfer limit.
     const pageSize=1000;let offset=0;let previousFirstId=null;
     while(true){
      const params=new URLSearchParams({...query.params,f:'geojson',outSR:'4326',returnGeometry:'true',resultRecordCount:String(pageSize),resultOffset:String(offset)});
      if(query.idField)params.set('orderByFields',query.idField+' ASC');
      const response=await fetch(query.url+'?'+params.toString(),{signal:controller.signal,mode:'cors'});
      if(!response.ok)throw new Error('HTTP '+response.status+' – '+query.url);
      const page=await response.json();
      if(page.error)throw new Error(page.error.message||'Chyba datové služby.');
      const pageFeatures=page.features||[];
      if(!pageFeatures.length)break;
      const firstId=pageFeatures[0].properties?.[query.idField]??pageFeatures[0].id??null;
      if(offset>0&&firstId!==null&&firstId===previousFirstId)throw new Error('Datový server ignoruje stránkování výsledků.');
      previousFirstId=firstId;dataPages.push(...pageFeatures);offset+=pageFeatures.length;
      if(pageFeatures.length<pageSize&&!page.exceededTransferLimit)break;
     }
    }
   }catch(error){
    console.warn('Datový zdroj není dostupný, použiji dostupné náhradní geometrie:',query.url,error);
    continue;
   }finally{clearTimeout(timer);}
   for(const feature of dataPages){
    const rawName=feature.properties?.name??feature.properties?.[query.nameField];if(!feature.geometry||!rawName)continue;
    const sourceNames=[rawName,feature.properties?.NAZEV_ASCII,feature.properties?.[query.nameField]].filter(Boolean);
    const rawCode=query.codeField?String(feature.properties?.[query.codeField]??feature.properties?.item_id??'').trim():'';
    let item=rawCode?itemByCode.get(rawCode):null;
     if(!item){for(const sourceName of sourceNames){const candidates=itemByNormalizedName.get(normalizedName(sourceName))||[];const candidate=candidates.find(entry=>featureMatchesBounds(feature,entry.matchBounds));if(candidate){item=candidate;break;}}}
    if(item)features.push({type:'Feature',properties:{name:item.name,category:item.category||null,previewColor:config.previewColors?.[item.category]||null,item_id:feature.properties.item_id??feature.properties[query.idField]??feature.properties.OBJECTID,item_type:feature.properties.item_type||(config.geometryType==='polygon'?'region':(sourceIndex===0?'river':'waterbody'))},geometry:feature.geometry});
   }
  }
  for(const item of config.items){
   if(item.fallbackGeometry&&!features.some(feature=>feature.properties.name===item.name)){
    features.push({type:'Feature',properties:{name:item.name,category:item.category||null,previewColor:config.previewColors?.[item.category]||null,item_id:'approximate',item_type:config.geometryType==='polygon'?'region':'waterbody',approximate:true},geometry:item.fallbackGeometry});
   }
  }
  if(!features.length)throw new Error('Datové zdroje nevrátily žádnou položku cvičení. Zkontroluj názvy v datech.');
  fc={type:'FeatureCollection',features};
  featuresByName=new Map();featureByName=new Map();
  for(const feature of features){const name=feature.properties?.name;if(!name)continue;if(!featuresByName.has(name))featuresByName.set(name,[]);featuresByName.get(name).push(feature);if(!featureByName.has(name))featureByName.set(name,feature);}
  map.getSource('rivers').setData(fc);
  const capitalMarkers=features.filter(f=>f.properties?.category==='capital'&&(f.geometry.type==='Polygon'||f.geometry.type==='MultiPolygon')).map(f=>{
   const polygon=f.geometry.type==='Polygon'?f.geometry.coordinates:f.geometry.coordinates[0];
   const ring=polygon?.[0]||[];
   if(!ring.length)return null;
   const center=ring.reduce((sum,c)=>({lng:sum.lng+c[0]/ring.length,lat:sum.lat+c[1]/ring.length}),{lng:0,lat:0});
   return {type:'Feature',properties:{name:f.properties.name},geometry:{type:'Point',coordinates:[center.lng,center.lat]}};
  }).filter(Boolean);
  map.getSource('capital-markers')?.setData({type:'FeatureCollection',features:capitalMarkers});
  const polygon=config.geometryType==='polygon';
  const mixed=config.geometryType==='mixed';
  const line=!polygon;
  const fillEnabled=polygon||mixed;
  const polygonFilter=polygon
   ? ['==',['get','item_type'],'region']
   : ['all',['==',['get','item_type'],'waterbody'],['any',['==',['geometry-type'],'Polygon'],['==',['geometry-type'],'MultiPolygon']]];
  if(map.getLayer('rivers-outline')){
   map.setLayoutProperty('rivers-outline','visibility',polygon?'visible':'none');
   map.setFilter('rivers-outline',['all',['==',['get','item_type'],'region'],['any',['!', ['has','category']],['==',['get','category'],null],['!=',['get','category'],'capital']]]);
  }
  if(map.getLayer('rivers-fill')){
   map.setLayoutProperty('rivers-fill','visibility',fillEnabled?'visible':'none');
   map.setFilter('rivers-fill',polygon
    ? ['all',polygonFilter,['any',['!', ['has','category']],['==',['get','category'],null],['!=',['get','category'],'capital']]]
    : polygonFilter);
   map.setPaintProperty('rivers-fill','fill-color',config.baseColors?['match',['get','category'],'mountains',config.baseColors.mountains||'#c8dfbd','water',config.baseColors.water||'#f1c0c0','lowlands',config.baseColors.lowlands||'#e3edb5','#8bd3ee']:'#8bd3ee');
   map.setPaintProperty('rivers-fill','fill-opacity',polygon?0.55:mixed?0.42:0);
   // Land exercises start as a white blind map, like the homepage.
   if(polygon&&!config.baseColors&&!['europe-lakes','world-oceans'].includes(config.id))map.setPaintProperty('rivers-fill','fill-color','#ffffff');
  }
  if(map.getLayer('rivers-corridor')){
   map.setLayoutProperty('rivers-corridor','visibility',line?'visible':'none');
   map.setFilter('rivers-corridor',['all',['==',['get','item_type'],'river'],['in',['geometry-type'],['literal',['LineString','MultiLineString']]]]);
  }
  if(map.getLayer('rivers-line')){
   map.setLayoutProperty('rivers-line','visibility',polygon?'none':'visible');
   map.setFilter('rivers-line',['any',['all',['==',['get','item_type'],'river'],['in',['geometry-type'],['literal',['LineString','MultiLineString']]]],['all',['==',['get','item_type'],'waterbody'],['any',['==',['geometry-type'],'Polygon'],['==',['geometry-type'],'MultiPolygon']]],['==',['get','item_type'],'region']]);
  }
  const fillFilter=polygonFilter;
  const lineFilter=['any',['all',['==',['get','item_type'],'river'],['in',['geometry-type'],['literal',['LineString','MultiLineString']]]],['all',['==',['get','item_type'],'waterbody'],['any',['==',['geometry-type'],'Polygon'],['==',['geometry-type'],'MultiPolygon']]]];
  map.setFilter('river-result-fill',fillEnabled?fillFilter:['==',['get','item_type'],'__disabled__']);
  map.setPaintProperty('river-result-fill','fill-opacity',polygon?0.65:mixed?0.6:0);
  map.setFilter('river-result-line',polygon?polygonFilter:lineFilter);
  map.setFilter('river-temp-fill-layer',fillEnabled?fillFilter:['==',['get','item_type'],'__disabled__']);
  map.setPaintProperty('river-temp-fill-layer','fill-opacity',polygon?0.5:mixed?0.48:0);
  map.setFilter('river-temp-line-layer',polygon?polygonFilter:lineFilter);
  ['river-result-lines','river-result-labels','river-temp-line','river-temp-label'].forEach(id=>map.getSource(id)?.setData({type:'FeatureCollection',features:[]}));
  const preciseCount=new Set(features.filter(f=>!f.properties?.approximate).map(f=>f.properties.name)).size;const approximateCount=new Set(features.filter(f=>f.properties?.approximate).map(f=>f.properties.name)).size;setStatus(preciseCount===rivers.length&&!approximateCount?'':'Načteno '+preciseCount+' přesných z '+rivers.length+' položek.'+(approximateCount?' '+approximateCount+' s náhradní geometrií.':''));
  if(activeRegionConfig?.map?.center){const center=activeRegionConfig.map.center;map.easeTo({center:{lng:center[0],lat:center[1]},zoom:activeRegionConfig.map.zoom??4,duration:650});}else map.fitBounds(config.map?.bounds||config.mapBounds||[[12.0,48.4],[18.9,51.2]],{padding:fitPadding(config.map?.padding??35)});
  randomTarget();
 }
 function applyBaseMapSettings(config){
  if(!map||!map.isStyleLoaded?.())return;
  const hideLabels=!!config?.baseMap?.hideLabels;
  for(const layer of map.getStyle().layers||[]){
   const sourceLayer=(layer['source-layer']||'').toLowerCase();
   const layerId=(layer.id||'').toLowerCase();
   const isAppLayer=layerId.startsWith('rivers-')||layerId.startsWith('river-');
   const isWaterSource=['water_lines','water_polygons','waterway'].includes(sourceLayer);
   const isWaterLayer=!isAppLayer&&/(^|[_-])(water|waterway|river|canal|stream|sea|seas|ocean|oceans|marine|coast|coastline)([_-]|$)/.test(layerId);
   const isWaterGeometry=(isWaterSource||isWaterLayer)&&!/(label|symbol|text)/.test(layerId)&&!/(label)/.test(sourceLayer);
   const isAppLabel=layerId==='river-result-labels-layer'||layerId==='river-temp-label-layer';
   const layout=layer.layout||{};
   const isLabel=layer.type==='symbol'||layout['text-field']!==undefined||layout['icon-image']!==undefined;
   try{
    if(isWaterGeometry){
     // Keep natural water visible and consistently blue at every zoom level.
     map.setLayoutProperty(layer.id,'visibility','visible');
     if(layer.type==='fill'){
      map.setPaintProperty(layer.id,'fill-color','#a9dff2');
      map.setPaintProperty(layer.id,'fill-opacity',0.95);
     }else if(layer.type==='line'){
      map.setPaintProperty(layer.id,'line-color','#68b9df');
      map.setPaintProperty(layer.id,'line-opacity',1);
     }
    }else if(hideLabels&&isLabel&&!isAppLabel){
     map.setLayoutProperty(layer.id,'visibility','none');
    }
   }catch(e){}
  }
 }
 function normalized(s){return String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('cs').replace(/[^a-z0-9]/g,'');}
 function visitCoordinates(value,callback){
   if(!Array.isArray(value))return false;
   if(typeof value[0]==='number'&&typeof value[1]==='number')return callback(value)===true;
   for(const child of value)if(visitCoordinates(child,callback))return true;
   return false;
  }
  function featureMatchesBounds(feature,bounds){
   if(!bounds)return true;
   return visitCoordinates(feature.geometry?.coordinates,coordinate=>coordinate[0]>=bounds[0]&&coordinate[0]<=bounds[2]&&coordinate[1]>=bounds[1]&&coordinate[1]<=bounds[3]);
  }
  function projectCoordinate(coordinate){
   let point=projectedPointCache.get(coordinate);
   if(!point){const projected=map.project(coordinate);point={x:projected.x,y:projected.y};projectedPointCache.set(coordinate,point);}
   return {x:point.x,y:point.y};
  }
  function normalizedName(s){return normalized(s).replace(/kraj/g,'');}
  function indexExerciseItems(items){
   itemByNormalizedName=new Map();itemByCode=new Map();
   for(const item of items){
    for(const alias of [item.name,...(item.aliases||[])]){const key=normalizedName(alias);if(key){if(!itemByNormalizedName.has(key))itemByNormalizedName.set(key,[]);itemByNormalizedName.get(key).push(item);}}
    if(item.code){const code=String(item.code).trim();if(code&&!itemByCode.has(code))itemByCode.set(code,item);}
   }
  }
  function getFeatureByName(name){return featureByName.get(name)||null;}
 function updateResultLayers(updateResults=true,updateTemporary=true){
   if(updateResults){
    map?.getSource('river-result-lines')?.setData({type:'FeatureCollection',features:resultFeatures});
    map?.getSource('river-result-labels')?.setData({type:'FeatureCollection',features:resultLabels});
   }
   if(updateTemporary){
    map?.getSource('river-temp-line')?.setData({type:'FeatureCollection',features:tempFeatures});
    map?.getSource('river-temp-label')?.setData({type:'FeatureCollection',features:tempLabels});
   }
  }
  function makeLabel(feature,color){
  if(feature.geometry.type==='Polygon'||feature.geometry.type==='MultiPolygon'){
   const polygon=feature.geometry.type==='Polygon'?feature.geometry.coordinates:feature.geometry.coordinates[0];
   const ring=polygon[0];if(!ring?.length)return null;
   const center=ring.reduce((a,c)=>[a[0]+c[0]/ring.length,a[1]+c[1]/ring.length],[0,0]);
   return {type:'Feature',properties:{name:feature.properties.name,color},geometry:{type:'Point',coordinates:center}};
  }
  const lines=feature.geometry.type==='MultiLineString'?feature.geometry.coordinates:[feature.geometry.coordinates];
  const longest=lines.reduce((a,b)=>b.length>a.length?b:a,[]);
  if(!longest.length)return null;
  return {type:'Feature',properties:{name:feature.properties.name,color},geometry:{type:'Point',coordinates:longest[Math.floor(longest.length/2)]}};
 }
 function record(ok,name){
  if(answered)return;
  answered=true;attempts++;
  const feature=getFeatureByName(name);
  if(ok){
   score++;riverState[target]='done';
   if(feature){
    resultFeatures=resultFeatures.filter(f=>f.properties.name!==name);
    resultFeatures.push({...feature,properties:{...feature.properties,color:'#1d7a48'}});
    resultLabels=resultLabels.filter(f=>f.properties.name!==name);
    const label=makeLabel(feature,'#1d7a48');if(label)resultLabels.push(label);
   }
   clearTemporary();
  }else{
   errors++;
   tempFeatures=feature?[{...feature,properties:{...feature.properties,color:'#d93025'}}]:[];
   tempLabels=feature?[makeLabel(feature,'#d93025')].filter(Boolean):[];
   const wanted=getFeatureByName(target);
   if(wanted){
    tempFeatures.push({...wanted,properties:{...wanted.properties,color:'#e0a000'}});
    const label=makeLabel(wanted,'#e0a000');if(label)tempLabels.push(label);
   }
  }
  stats();renderRiverList();updateResultLayers();
  $('feedback').textContent=ok?'Správně! '+name+'.':'Nesprávně. Červeně je tvoje volba, žlutě hledaná položka.';
  clearTimeout(advanceTimer);advanceTimer=null;
  if(ok)randomTarget();
  else advanceTimer=setTimeout(()=>{advanceTimer=null;randomTarget();},1300);
 }
 function revealTarget(){
  if(!target||answered)return;
  const feature=getFeatureByName(target);
  if(!feature)return;
  tempFeatures=[{...feature,properties:{...feature.properties,color:'#e0a000'}}];
  tempLabels=[makeLabel(feature,'#e0a000')].filter(Boolean);
  updateResultLayers(false,true);
  answered=true;
  $('feedback').textContent='Položka '+target+' je zobrazena žlutě. Při další otázce zvýraznění zmizí; můžeš ji později zkusit znovu.';
 }
 function onRiver(name){
  if(!name)return;
  if(mode==='identify'){
   if(riverState[canonicalName(name)]==='done'){$('feedback').textContent='Tuto položku už máš správně pojmenovanou. Vyber jinou.';return;}
   selectedOnMap=name;hintLevel=0;
   const selectedFeature=getFeatureByName(name);
   tempFeatures=selectedFeature?[{...selectedFeature,properties:{...selectedFeature.properties,color:'#e0a000'}}]:[];
   tempLabels=[];
   updateResultLayers(false,true);
   renderTask();
   $('answerArea').innerHTML='<label for="nameAnswer" style="display:block;font-size:13px;font-weight:700;margin-bottom:5px">Napiš název vybrané položky</label><div id="answerRow"><input id="nameAnswer" type="text" autocomplete="off" placeholder="Sem napiš název…" aria-label="Název položky"><button id="submitName" type="button">Ověřit</button></div><button id="hintName" class="secondary" type="button">Nápověda</button>';
   $('submitName').addEventListener('click',submitIdentify);
   $('hintName').addEventListener('click',showNameHint);
   $('nameAnswer').addEventListener('keydown',e=>{if(e.key==='Enter')submitIdentify();});
   if(window.matchMedia('(max-width:760px)').matches){$('nameAnswer').addEventListener('focus',()=>document.body.classList.add('identify-keyboard'));$('nameAnswer').addEventListener('blur',()=>document.body.classList.remove('identify-keyboard'));}
   $('nameAnswer').focus();
   $('feedback').textContent='Vybral/a jsi položku. Napiš její název.';
   return;
  }
  record(name===target,name);
 }
 function canonicalName(featureName){
   const candidates=itemByNormalizedName.get(normalizedName(featureName))||[];
   const item=candidates.find(entry=>normalizedName(entry.name)===normalizedName(featureName))||candidates[0];
   return item?.name||featureName;
  }
 function editDistance(a,b){
  const row=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
   let prev=row[0];row[0]=i;
   for(let j=1;j<=b.length;j++){const old=row[j];row[j]=Math.min(row[j]+1,row[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));prev=old;}
  }
  return row[b.length];
 }
 function showNameHint(){
  if(!selectedOnMap)return;
  const name=canonicalName(selectedOnMap),plain=normalizedName(name);
  hintLevel=Math.min(hintLevel+1,3);
  const prefix=plain.slice(0,hintLevel);
  $('feedback').textContent=hintLevel===1?'Nápověda: název začíná na „'+prefix.toUpperCase()+'“ a má '+plain.length+' písmen (bez mezer).':hintLevel===2?'Další nápověda: první dvě písmena jsou „'+prefix.toUpperCase()+'“.':'Nápověda: první tři písmena jsou „'+prefix.toUpperCase()+'“. Zkus si vzpomenout na celý název.';
 }
 function submitIdentify(){
  if(!selectedOnMap)return;
  const input=$('nameAnswer');if(!input)return;
  const answer=normalizedName(input.value),correct=canonicalName(selectedOnMap),expected=normalizedName(correct);
  if(!answer){$('feedback').textContent='Nejdřív napiš název položky.';return;}
  attempts++;
  // Diacritics, case and the word "kraj" are optional; small typos are tolerated.
  const limit=expected.length>=9?2:expected.length>=5?1:0;
  const exactOther=(itemByNormalizedName.get(answer)||[]).some(item=>normalizedName(item.name)!==expected);
  const ok=!exactOther&&editDistance(answer,expected)<=limit;
  const feature=getFeatureByName(correct);
  if(ok){
   score++;riverState[correct]='done';
   if(feature){resultFeatures=resultFeatures.filter(f=>canonicalName(f.properties.name)!==correct);resultFeatures.push({...feature,properties:{...feature.properties,color:'#1d7a48'}});resultLabels=resultLabels.filter(f=>canonicalName(f.properties.name)!==correct);}
   document.body.classList.remove('identify-keyboard');selectedOnMap=null;hintLevel=0;clearTemporary();stats();renderRiverList();updateResultLayers(true,false);renderTask();$('feedback').textContent=score===rivers.length?'Výborně! Všechny položky máš správně pojmenované.':'Správně! Položka je označena zeleně. Klikni na další položku.';
  }else{
   errors++;stats();
   if(feature){tempFeatures=[{...feature,properties:{...feature.properties,color:'#d97706'}}];tempLabels=[];updateResultLayers(false,true);}
   $('feedback').textContent='Nesprávně. Za okamžik můžeš pokračovat další položkou.';
   input.select();
   clearTimeout(advanceTimer);advanceTimer=setTimeout(()=>{advanceTimer=null;document.body.classList.remove('identify-keyboard');selectedOnMap=null;hintLevel=0;clearTemporary();renderTask();$('feedback').textContent='Vyber další položku na mapě.';},1300);
  }
 }
 // Pixel-based hit testing: generous tolerance, independent of thin rendered map strokes.
 function nearestNameAtPixel(point,tolerance=36){
  if(!fc||!map)return null;
  let bestPolygon=null,bestArea=Infinity,bestLine=null,bestDistance=Infinity,bestApprox=null,bestApproxDistance=Infinity;
  // Project polygon rings continuously across the antimeridian. Ocean polygons
  // often cross +/-180 degrees; raw screen coordinates otherwise create a
  // false edge across the entire map and make those areas impossible to click.
  const worldWidth=512*Math.pow(2,map.getZoom());
  const projectRing=(coordinates,referenceX)=>{
   const projected=coordinates.map(projectCoordinate);
   for(let i=1;i<projected.length;i++){
    const dx=projected[i].x-projected[i-1].x;
    if(dx>worldWidth/2)projected[i].x-=worldWidth;
    else if(dx< -worldWidth/2)projected[i].x+=worldWidth;
   }
   const center=projected.reduce((sum,p)=>sum+p.x,0)/projected.length;
   const shift=Math.round((referenceX-center)/worldWidth)*worldWidth;
   return projected.map(p=>({x:p.x+shift,y:p.y}));
  };
  const ringContains=(ring)=>{
   let inside=false;
   for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[i],b=ring[j];
    if(((a.y>point.y)!==(b.y>point.y))&&(point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x))inside=!inside;
   }
   return inside;
  };
  const ringArea=ring=>{
   let area=0;
   for(let i=0,j=ring.length-1;i<ring.length;j=i++)area+=ring[j].x*ring[i].y-ring[i].x*ring[j].y;
   return Math.abs(area/2);
  };
  for(const f of fc.features){
   if(f.geometry.type==='Polygon'||f.geometry.type==='MultiPolygon'){
    const polygons=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
    for(const polygon of polygons){
     if(!polygon?.[0]?.length)continue;
     const outer=projectRing(polygon[0],point.x);
     if(f.properties.category==='capital'){
      // Percentage of map width, clamped to remain usable on both phones and desktops.
      const center=outer.reduce((sum,p)=>({x:sum.x+p.x/outer.length,y:sum.y+p.y/outer.length}),{x:0,y:0});
      const distance=Math.hypot(point.x-center.x,point.y-center.y);
      if(distance<bestApproxDistance){bestApproxDistance=distance;bestApprox=f.properties.name;}
     }
     if(!ringContains(outer))continue;
     const inHole=polygon.slice(1).some(hole=>ringContains(projectRing(hole,point.x)));
     if(inHole)continue;
     const area=ringArea(outer);
     if(area<bestArea){bestArea=area;bestPolygon=f.properties.name;}
    }
    continue;
   }
   const lines=f.geometry.type==='MultiLineString'?f.geometry.coordinates:[f.geometry.coordinates];
   for(const line of lines){
    let prev=null;
    for(const coord of line){
     const cur=projectCoordinate(coord);
     if(prev){
      const dx=cur.x-prev.x,dy=cur.y-prev.y;
      const t=Math.max(0,Math.min(1,((point.x-prev.x)*dx+(point.y-prev.y)*dy)/(dx*dx+dy*dy||1)));
      const px=prev.x+t*dx,py=prev.y+t*dy;
      const d=Math.hypot(point.x-px,point.y-py);
      if(d<bestDistance){bestDistance=d;bestLine=f.properties.name;}
     }
     prev=cur;
    }
   }
  }
  const mobile=window.matchMedia('(max-width:760px)').matches;const capitalHitRadius=mobile?Math.max(28,Math.min(48,map.getContainer().clientWidth*0.07)):Math.max(20,Math.min(34,map.getContainer().clientWidth*0.035));
  return (bestApproxDistance<=capitalHitRadius?bestApprox:null)||bestPolygon||(bestDistance<=tolerance?bestLine:null);
 }
 $('next').addEventListener('click',()=>{clearTimeout(advanceTimer);advanceTimer=null;if(mode==='identify'){selectedOnMap=null;hintLevel=0;clearTemporary();renderTask();$('feedback').textContent='Výběr zrušen. Klikni na další položku.';}else randomTarget();});
 // Exercise mode selector is intentionally disabled for now; use the standard find mode.
 mode='find';
 $('show').addEventListener('click',revealTarget);
 $('back').addEventListener('click',goBack);
 window.addEventListener('resize',()=>{if(map)requestAnimationFrame(()=>map.resize());});
 $('reset').addEventListener('click',()=>{clearTimeout(advanceTimer);advanceTimer=null;score=0;attempts=0;errors=0;riverState={};resultLabels=[];resultFeatures=[];tempFeatures=[];tempLabels=[];selectedOnMap=null;hintLevel=0;history=[];historyIndex=-1;map?.getSource('river-result-lines')?.setData({type:'FeatureCollection',features:[]});map?.getSource('river-result-labels')?.setData({type:'FeatureCollection',features:[]});clearTemporary();stats();renderRiverList();if(mode==='find')randomTarget();else renderTask();});
 $('fullPreview').addEventListener('click',previewAllItems);
 async function startExercise(){
  const file=$('exerciseSelect').value;if(!file){$('setupStatus').textContent='Nejdřív vyberte cvičení.';return;}
  mode='find';startExerciseTimer();
  $('retryButton')?.remove();if(window.SLEPAMAPA_EXERCISE_FILE)$('setupStatus').textContent='Načítám mapu…';
  // Reset immediately so the previous exercise is never shown while the next one loads.
  clearTimeout(advanceTimer);advanceTimer=null;clearTimeout(listPreviewTimer);listPreviewTimer=null;activePreview=null;
  rivers=[];exercise=null;fc=null;score=0;attempts=0;errors=0;target=null;answered=false;selectedOnMap=null;riverState={};resultFeatures=[];resultLabels=[];tempFeatures=[];tempLabels=[];history=[];historyIndex=-1;hintLevel=0;
  stats();$('riverList').innerHTML='';$('completedCount').textContent='0/0';$('riverListPanel').open=false;
  $('fullPreview').textContent='Plný náhled – zobrazit všechny položky';$('target').textContent='Načítám nové cvičení…';$('answerArea').innerHTML='';$('feedback').textContent='Připravuji novou mapu…';
  if(map){map.getSource('rivers')?.setData({type:'FeatureCollection',features:[]});map.getSource('river-result-lines')?.setData({type:'FeatureCollection',features:[]});map.getSource('river-result-labels')?.setData({type:'FeatureCollection',features:[]});map.getSource('river-temp-line')?.setData({type:'FeatureCollection',features:[]});map.getSource('river-temp-label')?.setData({type:'FeatureCollection',features:[]});map.jumpTo({center:{lng:0,lat:15},zoom:1.3});}
  try{
   const response=await fetch(exerciseUrl(file),{cache:'no-store'});if(!response.ok)throw new Error('Nelze načíst cvičení (HTTP '+response.status+').');
   exercise=await response.json();if(!Array.isArray(exercise.items)||!exercise.items.length)throw new Error('Cvičení neobsahuje žádné položky.');
   const allItems=exercise.items;
   // Read the URL at the point of loading, not only during catalogue navigation.
   // This keeps the chosen level intact on direct links and region changes.
   const routeDifficulty=new URLSearchParams(window.location.search).get('difficulty');
   if(routeDifficulty==='easy'||routeDifficulty==='hard')selectedDifficulty=routeDifficulty;
   const easyItems=allItems.filter(item=>item.difficulty==='easy');
   exerciseDifficultyChoice=easyItems.length>0&&easyItems.length<allItems.length;
   if(!exerciseDifficultyChoice)selectedDifficulty=easyItems.length===allItems.length&&easyItems.length?'easy':'hard';
   if(exerciseDifficultyChoice&&selectedDifficulty==='easy'&&!easyItems.length)throw new Error('Pro lehkou úroveň nejsou připravené žádné položky.');
   const difficultyItems=exerciseDifficultyChoice&&selectedDifficulty==='easy'?easyItems:allItems;
   const availableRegions=Array.isArray(exercise.regions)?exercise.regions:[];
   activeRegionConfig=availableRegions.find(region=>region.id===selectedRegion)||null;
   if(selectedRegion!=='all'&&!activeRegionConfig)selectedRegion='all';
   const regionItems=selectedRegion==='all'?difficultyItems:difficultyItems.filter(item=>item.regionId===selectedRegion);
   if(!regionItems.length)throw new Error('Ve vybrané kombinaci obtížnosti a regionu nejsou žádné položky.');
   exercise.items=regionItems;
   await loadSmartMaps();
   indexExerciseItems(exercise.items);
   const dataAttribution=$('exerciseDataAttribution');if(dataAttribution)dataAttribution.textContent=exercise.dataAttribution?' · Data: '+exercise.dataAttribution:'';
   rivers=exercise.items.map(item=>[item.number??'',item.name]);
   renderRegionFilter(exercise);
   $('setupPanel').hidden=true;$('exercisePanel').hidden=false;$('map').hidden=false;$('appMain').classList.remove('setup');
   window.dispatchEvent(new Event('slepa:exercise-started'));
   if(location.pathname==='/'){document.querySelector('header h1').textContent=exercise.appTitle||'Slepá mapa';document.querySelector('header p').textContent=exercise.subtitle||exercise.description||'Procvičování na slepé mapě';}
   if(map){map.remove();map=null;}
   if(!map){
    const baseStyle=exercise.baseMap?.style||'LIGHT';
    // Start at world scale; initializeExerciseLayer zooms to the exercise area after loading.
    map=new smartmapsgl.Map({apiKey,container:'map',center:{lng:0,lat:15},zoom:1.3,style:smartmapsgl.MapStyle[baseStyle]||smartmapsgl.MapStyle.LIGHT});map.on('move',()=>{projectedPointCache=new WeakMap();});map.on('resize',()=>{projectedPointCache=new WeakMap();});map.addControl(new smartmapsgl.NavigationControl(),'top-right');mapStatus=document.createElement('div');mapStatus.id='mapStatus';mapStatus.className='loading';mapStatus.textContent='Načítám geografická data…';mapEl.appendChild(mapStatus);const reportButton=document.createElement('button');reportButton.id='reportIssueButton';reportButton.type='button';reportButton.textContent='⚑ Nahlásit problém';reportButton.style.cssText='position:absolute;z-index:11;top:58px;left:12px;width:auto;margin:0;padding:8px 11px;background:rgba(255,255,255,.95);color:#173b57;border:1px solid #cbd5df;border-radius:8px;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,.12)';mapEl.appendChild(reportButton);
    map.on('load',async()=>{
     try{
      map.addSource('rivers',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      map.addSource('capital-markers',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      map.addLayer({id:'capital-markers-layer',type:'circle',source:'capital-markers',paint:{'circle-radius':['interpolate',['linear'],['zoom'],2,3,5,3.5,8,4.2],'circle-color':'#c93632','circle-stroke-color':'#ffffff','circle-stroke-width':1.25,'circle-opacity':1}});
      map.addLayer({id:'rivers-fill',type:'fill',source:'rivers',layout:{visibility:'none'},paint:{'fill-color':'#8bd3ee','fill-opacity':0.32}});
      map.addLayer({id:'rivers-outline',type:'line',source:'rivers',filter:['==',['get','item_type'],'region'],layout:{visibility:'none','line-cap':'round','line-join':'round'},paint:{'line-color':['match',['get','category'],'mountains','#527b45','water','#2477a8','lowlands','#9b7416','#12294a'],'line-width':['interpolate',['linear'],['zoom'],5,0.8,7,1.3,10,2],'line-opacity':0.98}});
      map.addLayer({id:'rivers-corridor',type:'line',source:'rivers',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#ffffff','line-width':['interpolate',['linear'],['zoom'],5,0.8,8,1.1,12,1.5],'line-opacity':0.9}});
      map.addLayer({id:'rivers-line',type:'line',source:'rivers',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#00a8e8','line-width':['interpolate',['linear'],['zoom'],5,1.5,8,2.2,12,3],'line-opacity':1}});
      map.addSource('river-result-lines',{type:'geojson',data:{type:'FeatureCollection',features:[]}});map.addLayer({id:'river-result-fill',type:'fill',source:'river-result-lines',filter:['==',['get','item_type'],'__disabled__'],paint:{'fill-color':['get','color'],'fill-opacity':0}});
      map.addLayer({id:'river-result-line',type:'line',source:'river-result-lines',filter:['any',['all',['==',['get','item_type'],'river'],['in',['geometry-type'],['literal',['LineString','MultiLineString']]]],['all',['==',['get','item_type'],'waterbody'],['any',['==',['geometry-type'],'Polygon'],['==',['geometry-type'],'MultiPolygon']]]],layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','color'],'line-width':['interpolate',['linear'],['zoom'],5,2,8,2.8,12,3.6],'line-opacity':1}});
      map.addSource('river-result-labels',{type:'geojson',data:{type:'FeatureCollection',features:[]}});map.addLayer({id:'river-result-labels-layer',type:'symbol',source:'river-result-labels',layout:{'text-field':['get','name'],'text-font':['Open Sans Bold','Arial Unicode MS Bold'],'text-size':14,'text-offset':[0,0.8],'text-anchor':'top','text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':['get','color'],'text-halo-color':'#ffffff','text-halo-width':2,'text-halo-blur':0.5}});
      map.addSource('river-temp-line',{type:'geojson',data:{type:'FeatureCollection',features:[]}});map.addLayer({id:'river-temp-fill-layer',type:'fill',source:'river-temp-line',filter:['==',['get','item_type'],'__disabled__'],paint:{'fill-color':['get','color'],'fill-opacity':0}});
      map.addLayer({id:'river-temp-line-layer',type:'line',source:'river-temp-line',filter:['any',['all',['==',['get','item_type'],'river'],['in',['geometry-type'],['literal',['LineString','MultiLineString']]]],['all',['==',['get','item_type'],'waterbody'],['any',['==',['geometry-type'],'Polygon'],['==',['geometry-type'],'MultiPolygon']]]],layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','color'],'line-width':['interpolate',['linear'],['zoom'],5,1.5,8,2.1,12,2.8],'line-opacity':1}});
      map.addSource('river-temp-label',{type:'geojson',data:{type:'FeatureCollection',features:[]}});map.addLayer({id:'river-temp-label-layer',type:'symbol',source:'river-temp-label',layout:{'text-field':['get','name'],'text-font':['Open Sans Bold','Arial Unicode MS Bold'],'text-size':14,'text-offset':[0,0.8],'text-anchor':'top','text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':['get','color'],'text-halo-color':'#ffffff','text-halo-width':2,'text-halo-blur':0.5}});
      map.moveLayer('capital-markers-layer');
      applyBaseMapSettings(exercise);await initializeExerciseLayer(exercise);
      map.on('click',e=>{const rendered=map.queryRenderedFeatures(e.point,{layers:['rivers-fill']});const polygonName=rendered.find(feature=>feature.properties?.name)?.properties?.name;const name=polygonName||nearestNameAtPixel(e.point,40);if(name){onRiver(name);return;}$('feedback').textContent='Klikni na plochu položky nebo blízko její linie.';});
     }catch(e){setStatus('Chyba mapových dat: '+e.message);$('feedback').textContent='Nepodařilo se načíst mapová data: '+e.message;}
    });map.on('error',e=>{if(e?.error)setStatus('Chyba mapy: '+e.error.message)});
    map.on('styledata',()=>{if(exercise)applyBaseMapSettings(exercise);});
    map.on('idle',()=>{if(exercise?.baseMap?.hideLabels||exercise?.baseMap?.hideWater)applyBaseMapSettings(exercise);});
   }
   $('feedback').textContent=mode==='identify'?'Klikni na položku na mapě. Pod mapou se zobrazí pole pro zadání jejího názvu.':'';
  }catch(e){stopExerciseTimer();$('setupStatus').textContent='Chyba: '+e.message;
   const retry=document.createElement('button');retry.id='retryButton';retry.type='button';retry.textContent='Zkusit znovu';retry.addEventListener('click',startExercise);$('setupStatus').after(retry);}
 }
 $('startButton').addEventListener('click',startExercise);
 $('backToSetup').addEventListener('click',()=>{if(location.pathname!=='/') {location.href='/';return;}
  stopExerciseTimer();$('exercisePanel').hidden=true;$('map').hidden=true;$('setupPanel').hidden=false;$('appMain').classList.add('setup');
  document.querySelector('header h1').textContent='Slepá mapa';document.querySelector('header p').textContent='Vyberte cvičení a typ procvičování.';
  $('setupStatus').textContent='Vyberte cvičení a typ procvičování.';
 });
 loadRegistry().catch(e=>$('setupStatus').textContent='Chyba: '+e.message);
})();