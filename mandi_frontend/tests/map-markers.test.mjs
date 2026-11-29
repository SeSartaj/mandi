import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'node_modules/.cache/mandi-map-tests');
await fs.mkdir(out, {recursive:true});
await fs.writeFile(path.join(out,'maplibre.mjs'), `
export class Marker {
  static instances = [];
  constructor(options) { this.options=options; this.element=options.element??{style:{},setAttribute(){}}; Marker.instances.push(this); }
  setPopup(popup) { this.popup=popup; return this; }
  getElement() { return this.element; }
  setLngLat(coordinates) { this.coordinates=coordinates; return this; }
  addTo(map) { this.map=map; return this; }
  remove() { this.removed=true; this.popup?.remove(); }
}
`);
let markerSource = await fs.readFile(path.join(root,'src/features/establishments/establishment-marker.ts'),'utf8');
for (const match of [...markerSource.matchAll(/import (\w+) from "@\/assets\/map-markers\/(\w+)\.svg\?raw";/g)]) {
  const svg = await fs.readFile(path.join(root,'src/assets/map-markers',`${match[2]}.svg`),'utf8');
  markerSource = markerSource.replace(match[0],`const ${match[1]} = ${JSON.stringify(svg)};`);
}
await fs.writeFile(path.join(out,'element.mjs'),ts.transpileModule(markerSource,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}}).outputText);
const {createEstablishmentMarker} = await import(path.join(out,'element.mjs'));
let source = await fs.readFile(path.join(root,'src/features/establishments/map-markers.ts'),'utf8');
source = source.replace('"maplibre-gl"','"./maplibre.mjs"').replace('"./establishment-marker"','"./element.mjs"');
await fs.writeFile(path.join(out,'markers.mjs'),ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}}).outputText);
const {createEstablishmentMarkers} = await import(path.join(out,'markers.mjs'));
const {Marker} = await import(path.join(out,'maplibre.mjs'));
const row = {id:'a',name:'Pharmacy',kind:'pharmacy',latitude:34.5,longitude:69.2};
const point = {geometry:{type:'Point',coordinates:[69.2,34.5]},properties:{id:'a'}};
function setup() {
  Marker.instances=[];
  globalThis.document={createElement:()=>({style:{},attributes:{},setAttribute(key,value){this.attributes[key]=value;},querySelector(){return {setAttribute(){}};},addEventListener(type,cb){this[type]=cb;}})};
  const pending=[], listeners=new Map(), errors=[], movements=[];
  const source={setData(data){return new Promise((resolve,reject)=>pending.push({data,resolve,reject}));},getClusterExpansionZoom:async()=>16};
  const map={features:[],zoom:10,getZoom(){return this.zoom;},getSource:()=>source,isSourceLoaded:()=>true,querySourceFeatures(){return this.features;},on:(type,cb)=>listeners.set(type,cb),off:(type)=>listeners.delete(type),easeTo:options=>movements.push(options)};
  const buildPopup=()=>({listeners:{},on(type,cb){this.listeners[type]=cb;return this;},remove(){this.closed=true;}});
  const controller=createEstablishmentMarkers(map,error=>{if(error)errors.push(error);});
  return {controller,map,pending,listeners,errors,buildPopup,movements};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('native markers deduplicate source tiles, preserve unchanged popups and clean up filtered points',async()=>{
  const s=setup();
  s.controller.setRows([row],s.buildPopup);
  s.map.features=[point,point]; s.pending.shift().resolve(); await flush();
  assert.equal(Marker.instances.length,1);
  const marker=Marker.instances[0]; marker.popup.listeners.open();
  s.controller.setRows([{...row}],s.buildPopup); s.pending.shift().resolve(); await flush();
  assert.equal(Marker.instances.length,1);
  assert.equal(marker.removed,undefined);
  s.controller.setRows([],s.buildPopup);
  assert.equal(marker.removed,true);
  assert.equal(marker.popup.closed,true);
  s.map.features=[]; s.pending.shift().resolve(); await flush();
  s.controller.remove(); assert.equal(s.listeners.size,0);
});

test('stale worker completions and failures cannot restore old markers or errors',async()=>{
  const s=setup();
  s.controller.setRows([row],s.buildPopup);
  s.controller.setRows([],s.buildPopup);
  s.map.features=[point]; s.pending[0].resolve(); await flush();
  assert.equal(Marker.instances.length,0);
  s.map.features=[]; s.pending[1].resolve(); await flush();
  assert.equal(Marker.instances.length,0);
  s.controller.setRows([row],s.buildPopup);
  s.controller.remove(); s.pending[2].reject(new Error('disposed source')); await flush();
  assert.deepEqual(s.errors,[]);
  assert.equal(Marker.instances.length,0);
});

test('cluster buttons use native expansion zoom and ignore responses after filtering',async()=>{
  const s=setup();
  s.controller.setRows([row],s.buildPopup);
  s.map.features=[{geometry:point.geometry,properties:{cluster:true,cluster_id:1,point_count:2,point_count_abbreviated:2}}];
  s.pending[0].resolve(); await flush();
  assert.equal(Marker.instances.length,1);
  const button=Marker.instances[0].element;
  assert.equal(button.type,'button'); assert.equal(button.textContent,'2');
  button.click({stopPropagation(){}}); await flush();
  assert.deepEqual(s.movements,[{center:[69.2,34.5],zoom:16}]);
  button.click({stopPropagation(){}});
  s.controller.setRows([],s.buildPopup); await flush();
  assert.equal(s.movements.length,1);
  s.controller.remove(); delete globalThis.document;
});

test('source errors are reported and a later update can recover',async()=>{
  const s=setup();
  s.controller.setRows([row],s.buildPopup);
  s.pending[0].reject(new Error('worker unavailable')); await flush();
  assert.equal(s.errors.length,1);
  s.controller.setRows([row],s.buildPopup);
  s.map.features=[point]; s.pending[1].resolve(); await flush();
  assert.equal(Marker.instances.length,1);
  s.controller.remove();
});


test('clusters disappear at street zoom while individual SVG pins remain',async()=>{
  const s=setup();
  const cluster={geometry:point.geometry,properties:{cluster:true,cluster_id:1,point_count:2,point_count_abbreviated:2}};
  s.controller.setRows([row],s.buildPopup);
  s.map.features=[cluster]; s.map.zoom=13.9;
  s.pending[0].resolve(); await flush();
  const clusterMarker=Marker.instances[0];
  assert.equal(clusterMarker.element.className,'establishments-map-cluster');
  s.map.zoom=14; s.listeners.get('render')();
  assert.equal(clusterMarker.removed,true);
  assert.equal(Marker.instances.length,1);
  s.map.features=[cluster,point]; s.listeners.get('render')();
  assert.equal(Marker.instances.length,2);
  assert.equal(Marker.instances[1].element.className,'establishment-map-marker');
  assert.equal(Marker.instances[1].options.anchor,'bottom');
  s.controller.remove();
});

test('SVG pins have distinct type artwork and keep record data outside SVG markup',()=>{
  setup();
  const artwork=new Set();
  for (const kind of ['pharmacy','wholesaler','importer','factory','hospital','clinic']) {
    const pin=createEstablishmentMarker(kind,'Example');
    assert.equal(pin.attributes.role,'button');
    assert.equal(pin.attributes['aria-label'],'Example');
    assert.match(pin.innerHTML,/<svg/);
    artwork.add(pin.innerHTML);
  }
  assert.equal(artwork.size,6);
  const name='<img src=x onerror=alert(1)>';
  const fallback=createEstablishmentMarker('constructor',name);
  assert.equal(fallback.attributes['aria-label'],name);
  assert.doesNotMatch(fallback.innerHTML,/<img|alert/);
  assert.match(fallback.innerHTML,/#475569/);
});


test('SVG pins support Enter and Space keyboard activation',()=>{
  setup();
  const pin=createEstablishmentMarker('pharmacy','Pharmacy');
  let clicked=0, prevented=0;
  pin.click=()=>clicked++;
  for (const key of ['Enter',' ','Escape']) pin.keydown({key,preventDefault(){prevented++;}});
  assert.equal(clicked,2);
  assert.equal(prevented,2);
});
