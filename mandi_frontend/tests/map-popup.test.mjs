import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import i18next from 'i18next';

const root=path.resolve(import.meta.dirname,'..');
const out=path.join(root,'node_modules/.cache/mandi-popup-tests');
await fs.mkdir(out,{recursive:true});
await i18next.init({lng:'en',resources:{en:{translation:{}},fa:{translation:{'Address':'آدرس'}}}});
async function compile(file,name,replacements={}) {
  let source=await fs.readFile(path.join(root,'src/features/establishments',file),'utf8');
  for(const [from,to] of Object.entries(replacements))source=source.replaceAll(from,to);
  await fs.writeFile(path.join(out,name),ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2023}}).outputText);
}
await fs.writeFile(path.join(out,'stubs.mjs'),`
import i18next from 'i18next';
import {renderToStaticMarkup} from 'react-dom/server';
export const useTranslation=()=>({t:i18next.t.bind(i18next),i18n:i18next});
export const useLocationName=()=>((en,local)=>i18next.language==='en'?en:local||en);
export const flushSync=fn=>fn();
export const roots=[];
export function createRoot(content) { const root={render(node){content.innerHTML=renderToStaticMarkup(node);},unmount(){content.innerHTML='';this.unmounted=true;}}; roots.push(root);return root; }
export class Popup {
 constructor(options){this.options=options;this.listeners={};this.element={style:{}};}
 setDOMContent(content){this.content=content;return this;}
 on(type,cb){this.listeners[type]=cb;return this;}
 getElement(){return this.element;}
 isOpen(){return this.opened;}
 open(){this.opened=true;this.listeners.open?.();return this;}
 close(){this.opened=false;this.listeners.close?.();return this;}
}
`);
await fs.writeFile(path.join(out,'labels.mjs'),ts.transpileModule(await fs.readFile(path.join(root,'src/features/shared/labels.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}}).outputText);
await compile('address.ts','address.mjs',{'"@/features/shared/labels"':'"./labels.mjs"'});
await compile('useEstablishmentMapPopup.tsx','popup.mjs',{
 'import { useCallback } from "react";':'const useCallback = fn => fn;',
 '"react-dom"':'"./stubs.mjs"',
 '"react-dom/client"':'"./stubs.mjs"',
 '"react-i18next"':'"./stubs.mjs"',
 '"maplibre-gl"':'"./stubs.mjs"',
 '"@/features/establishments/registry"':'"./stubs.mjs"',
 '"@/features/shared/labels"':'"./labels.mjs"',
 '"@/features/establishments/address"':'"./address.mjs"',
});
const {useEstablishmentMapPopup}=await import(path.join(out,'popup.mjs'));
const {roots}=await import(path.join(out,'stubs.mjs'));
globalThis.document={createElement:()=>({innerHTML:''})};
const flush=()=>new Promise(resolve=>queueMicrotask(resolve));

test('shared popup reopens with content and releases roots after closing',async()=>{
 const popup=useEstablishmentMapPopup()({name:'Example',kind:'pharmacy',address:'Near market',href:'/establishments/a'});
 assert.equal(popup.options.closeOnClick,false);
 assert.equal(roots.length,0);
 popup.open(); assert.match(popup.content.innerHTML,/Example/); assert.match(popup.content.innerHTML,/Near market/);
 popup.close(); await flush(); assert.equal(roots.at(-1).unmounted,true);
 popup.open(); assert.match(popup.content.innerHTML,/Example/); assert.match(popup.content.innerHTML,/href="\/establishments\/a"/);
 popup.close(); popup.open(); await flush(); assert.match(popup.content.innerHTML,/Example/);
 popup.close(); await flush(); assert.equal(roots.at(-1).unmounted,true);
});

test('popup shows accessible icons for linked systems',()=>{
 const popup=useEstablishmentMapPopup()({name:'Linked record',kind:'pharmacy',systems:['licensing','survey']}).open();
 const html=popup.content.innerHTML;
 assert.match(html,/aria-label="Licensing"/);
 assert.match(html,/aria-label="Survey"/);
 popup.close();
});

test('shared popup localizes structured addresses, retains area, and escapes record data',async()=>{
 await i18next.changeLanguage('fa');
 const popup=useEstablishmentMapPopup()({name:'<img src=x onerror=alert(1)>',kind:'clinic',province:'Kabul',province_local:'کابل',village:{name_en:'Village',name_fa:'قریه'},area:120,landmark:{name_en:'Market',name_fa:'بازار'}}).open();
 assert.equal(popup.content.dir,'rtl'); assert.match(popup.options.className,/popup-rtl/);
 const html=popup.content.innerHTML;
 for(const text of ['کابل','قریه','بازار','120','m²','آدرس'])assert.ok(html.includes(text));
 assert.doesNotMatch(html,/<img/); assert.match(html,/&lt;img/);
 popup.close(); await flush(); await i18next.changeLanguage('en');
});


test('addresses use ordered components and omit duplicated primary and secondary text',async()=>{
 const {formatAddress1,formatAddress2}=await import(path.join(out,'address.mjs'));
 const fields={province:'Kabul',district:'11',village:'Market',market:'Market',street:'Street A',floor:'2',house_number:'36',address:'Market · Market · Street A · Near school · Near school'};
 const line1=formatAddress1(fields,'en',i18next.t.bind(i18next));
 assert.equal(line1,'Province Kabul, District 11, Market, Street A, Floor 2, House number 36');
 assert.equal(formatAddress2(fields,'en'),'Near school');
 assert.equal(formatAddress2({address:'Street A'},'en'),'Street A');
 assert.equal(formatAddress2({village:'بازار',address:'بازار · Market · نزدیک مکتب · نزدیک مکتب'},'fa'),'نزدیک مکتب');
});
