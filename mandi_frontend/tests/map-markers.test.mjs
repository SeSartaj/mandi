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
  getPopup() { return this.popup; }
  togglePopup() { this.popup.isOpen() ? this.popup.remove() : this.popup.open(); return this; }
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
const {createEstablishmentMarkers,UNCLUSTERED_ZOOM} = await import(path.join(out,'markers.mjs'));
const {Marker} = await import(path.join(out,'maplibre.mjs'));
const row = {id:'a',name:'Pharmacy',kind:'pharmacy',latitude:34.5,longitude:69.2};
function setup() {
  Marker.instances=[];
  globalThis.requestAnimationFrame=callback=>callback();
  globalThis.document={createElement:()=>({style:{},attributes:{},setAttribute(key,value){this.attributes[key]=value;},querySelector(){return {setAttribute(){}};},addEventListener(type,cb){this[type]=cb;}})};
  const errors=[], movements=[];
  const map={zoom:10,getZoom(){return this.zoom;},easeTo:options=>movements.push(options),fitBounds:(bounds,options)=>movements.push({bounds,...options})};
  const buildPopup=()=>({listeners:{},opened:false,on(type,cb){(this.listeners[type]??=[]).push(cb);return this;},emit(type){for(const callback of this.listeners[type]??[])callback();},isOpen(){return this.opened;},getElement(){return null;},open(){this.opened=true;this.emit('open');},remove(){this.opened=false;this.closed=true;this.emit('close');}});
  const controller=createEstablishmentMarkers(map,error=>{if(error)errors.push(error);});
  return {controller,map,errors,buildPopup,movements};
}
function clickMarker(marker) {
  marker.element.click({stopPropagation(){}});
}
const area={id:'grid:1:2',count:31234,longitude:69.2,latitude:34.5,west:69.1,south:34.4,east:69.3,north:34.6};

test('point markers deduplicate records, preserve unchanged popups and clean up filtered points',()=>{
  const s=setup();
  s.controller.setRows([row,row],s.buildPopup);
  assert.equal(Marker.instances.length,1);
  const marker=Marker.instances[0]; clickMarker(marker);
  s.controller.setRows([{...row}],s.buildPopup);
  assert.equal(Marker.instances.length,1);
  assert.equal(marker.removed,undefined);
  assert.equal(marker.popup.isOpen(),true);
  s.controller.setRows([],s.buildPopup);
  assert.equal(marker.removed,true);
  assert.equal(marker.popup.closed,true);
  s.controller.remove();
});

test('area markers display complete server counts and zoom using the latest bounds',()=>{
  const s=setup();
  s.controller.setRows([],s.buildPopup,undefined,[area]);
  const marker=Marker.instances[0];
  assert.equal(marker.element.textContent,'31234');
  assert.equal(marker.element.attributes['aria-label'],'31234');
  assert.equal(marker.element.style.fontSize,'9.6px');
  marker.element.click({stopPropagation(){}});
  assert.deepEqual(s.movements,[{bounds:[[69.1,34.4],[69.3,34.6]],padding:64,maxZoom:22}]);
  s.controller.setRows([],s.buildPopup,undefined,[{...area,count:7,west:69.15,longitude:69.25}]);
  assert.equal(Marker.instances.length,1);
  assert.equal(marker.element.textContent,'7');
  assert.equal(marker.element.style.fontSize,'13px');
  assert.deepEqual(marker.coordinates,[69.25,34.5]);
  marker.element.click({stopPropagation(){}});
  assert.equal(s.movements[1].bounds[0][0],69.15);
  s.controller.setRows([],s.buildPopup);
  assert.equal(marker.removed,true);
  marker.element.click({stopPropagation(){}});
  assert.equal(s.movements.length,2);
  s.controller.remove();
});

test('coincident and single-point areas zoom to street level without exceeding the map maximum',()=>{
  const s=setup();
  s.controller.setRows([],s.buildPopup,undefined,[{...area,west:69.2,east:69.2,south:34.5,north:34.5,count:1}]);
  const marker=Marker.instances[0];
  marker.element.click({stopPropagation(){}});
  assert.deepEqual(s.movements[0],{center:[69.2,34.5],zoom:UNCLUSTERED_ZOOM});
  s.map.zoom=21;
  marker.element.click({stopPropagation(){}});
  assert.equal(s.movements[1].zoom,22);
  s.controller.remove();
  marker.element.click({stopPropagation(){}});
  assert.equal(s.movements.length,2);
});

test('zoom transitions replace area counts with individual pins and preserve a searched result',()=>{
  const s=setup();
  s.controller.setRows([row],s.buildPopup,'a',[area]);
  const [selected,cluster]=Marker.instances;
  assert.equal(selected.popup.isOpen(),true);
  s.map.zoom=13;
  s.controller.setRows([row,{...row,id:'b',name:'Nearby'}],s.buildPopup,'a');
  assert.equal(cluster.removed,true);
  assert.equal(selected.removed,undefined);
  assert.equal(selected.popup.isOpen(),true);
  assert.equal(Marker.instances[2].options.anchor,'bottom');
  s.controller.remove();
  assert.ok(Marker.instances.every(marker=>marker.removed));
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


test('focused search markers retain surrounding pins and respect explicit popup closes across refreshes',()=>{
  const s=setup();
  const other={...row,id:'b',name:'Nearby'};
  s.controller.setRows([row,other],s.buildPopup,'a');
  const [selected,nearby]=Marker.instances;
  assert.equal(selected.element.attributes['data-selected'],'true');
  assert.equal(selected.element.attributes['aria-current'],'location');
  assert.equal(selected.element.style.zIndex,'5');
  assert.equal(nearby.element.attributes['data-selected'],'false');
  assert.equal(selected.popup.isOpen(),true);
  selected.popup.remove();
  s.controller.setRows([row,other],s.buildPopup,'a');
  assert.equal(selected.popup.isOpen(),false);
  assert.equal(selected.element.attributes['data-selected'],'true');
  s.controller.setRows([row,other],s.buildPopup);
  assert.equal(Marker.instances.length,2);
  assert.equal(selected.element.attributes['data-selected'],'false');
  clickMarker(nearby);
  assert.equal(nearby.element.attributes['data-selected'],'true');
  s.controller.setRows([row,other],s.buildPopup);
  assert.equal(nearby.popup.isOpen(),true);
  assert.equal(nearby.element.attributes['data-selected'],'true');
  nearby.popup.remove();
  assert.equal(nearby.element.attributes['data-selected'],'false');
  s.controller.remove();
});

test('refreshed popup details keep an open selection and errors can recover',()=>{
  const s=setup();
  s.controller.setRows([row],s.buildPopup,'a');
  const original=Marker.instances[0];
  s.controller.setRows([{...row,address:'Updated address'}],s.buildPopup,'a');
  assert.equal(original.removed,true);
  assert.equal(Marker.instances[1].popup.isOpen(),true);
  s.controller.setRows([row],()=>{throw new Error('popup unavailable');},'a');
  assert.equal(s.errors.length,1);
  s.controller.setRows([row],s.buildPopup);
  assert.equal(Marker.instances.length,4);
  clickMarker(Marker.instances[3]);
  assert.equal(Marker.instances[3].popup.isOpen(),true);
  s.controller.remove();
  s.controller.setRows([row],s.buildPopup);
  assert.equal(Marker.instances.length,4);
});

test('thousands of pins defer popup work until activation and reuse opened popups',()=>{
  const s=setup();
  let built=0;
  const buildPopup=()=>{built++;return s.buildPopup();};
  s.controller.setRows(Array.from({length:2500},(_,index)=>({...row,id:String(index)})),buildPopup);
  assert.equal(Marker.instances.length,2500);
  assert.equal(built,0);
  const first=Marker.instances[0], second=Marker.instances[1];
  clickMarker(first);
  assert.equal(built,1);
  assert.equal(first.popup.isOpen(),true);
  clickMarker(second);
  assert.equal(built,2);
  assert.equal(first.popup.isOpen(),false);
  clickMarker(first);
  assert.equal(built,2);
  assert.equal(second.popup.isOpen(),false);
  s.controller.remove();
  clickMarker(first);
  assert.equal(built,2);
});

test('cluster text shrinks with larger counts and restores size for smaller counts',()=>{
  const s=setup();
  for (const count of [9,99,999,9999,99999,999999,9999999,9]) {
    s.controller.setRows([],s.buildPopup,undefined,[{...area,count}]);
    const element=Marker.instances[0].element;
    assert.equal(element.textContent,String(count));
    const size=parseFloat(element.style.fontSize);
    assert.ok(size * String(count).length <= 48);
    if(count===9) assert.equal(size,13);
  }
  assert.equal(Marker.instances.length,1);
  s.controller.remove();
});
