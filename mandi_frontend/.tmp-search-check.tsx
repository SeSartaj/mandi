import React,{useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import './src/i18n';
import './src/style.css';
import EstablishmentsMapSearch from './src/features/establishments/EstablishmentsMapSearch';
import {createEstablishmentMarker} from './src/features/establishments/establishment-marker';
const kinds=['pharmacy','wholesaler','importer','factory','hospital','clinic'];
const rows=kinds.map((kind,i)=>({id:kind,name:'Example '+kind,kind,latitude:34.52,longitude:69.17}));
function Check(){
 const [search,setSearch]=useState(''),[selected,setSelected]=useState('None'),[dark,setDark]=useState(false),[rtl,setRtl]=useState(false);const gallery=useRef(null);
 useEffect(()=>{const nodes=kinds.map(kind=>{const holder=document.createElement('div');holder.style.cssText='display:grid;justify-items:center;gap:12px';const marker=createEstablishmentMarker(kind,kind);marker.style.position='relative';holder.append(marker);const name=document.createElement('span');name.textContent=kind;holder.append(name);return holder});gallery.current.replaceChildren(...nodes)},[]);
 return <div className={dark?'dark':''} style={{height:'100vh',background:'var(--background)',color:'var(--foreground)',padding:24}}><div style={{display:'flex',gap:24,marginBottom:32}}><button onClick={()=>setDark(!dark)}>Toggle theme</button><button onClick={()=>setRtl(!rtl)}>Toggle direction</button><button>Outside search</button><span role="status">Selected: {selected}</span></div><div ref={gallery} style={{display:'flex',gap:40,padding:32,background:'var(--muted)',marginBottom:32}}/><div dir={rtl?'rtl':'ltr'} style={{position:'relative',width:560}}><EstablishmentsMapSearch search={search} onSearchChange={setSearch} results={rows.filter(row=>row.name.toLowerCase().includes(search.toLowerCase()))} onSelect={row=>setSelected(row.name)}/></div></div>
}
createRoot(document.getElementById('root')).render(<Check/>);
