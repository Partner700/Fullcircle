import { useMemo, useRef, useState } from 'react';
import { LocateFixed, Loader2 } from 'lucide-react';
import { AppSelect } from './AppSelect';
import stateCatalog from '../lib/stateCatalog.json';
const catalog:Record<string,string[][]>=stateCatalog;
export function statesForCountry(country:string){return (catalog[country]||[]).map(([value,label])=>({value,label}));}
export function stateName(country:string,code:string){return statesForCountry(country).find(s=>s.value===code)?.label||code;}
// Approximate suggestion only; never save automatically or transmit GPS coordinates.
const cmSeats:[string,number,number][]=[
 ['CM-CE',3.8667,11.5167],['CM-LT',4.0511,9.7679],['CM-NW',5.9631,10.1591],['CM-OU',5.4764,10.4176],['CM-SW',4.156,9.263],['CM-SW',4.024,9.213],['CM-NO',9.3,13.39],['CM-EN',10.59,14.31],['CM-AD',7.327,13.584],['CM-ES',4.577,13.684],['CM-SU',2.9,11.15],['CM-SU',2.94,9.91],['CM-SW',4.64,9.45]
];
function km(a:number,b:number,c:number,d:number){const rad=Math.PI/180;const h=Math.sin((c-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2;return 6371*2*Math.asin(Math.sqrt(Math.min(1,h)));}
export function StatePicker({country,value,onChange,disabled=false}:{country:string;value:string;onChange:(state:string)=>void;disabled?:boolean}){
 const current=useRef(country);current.current=country;
 const options=useMemo(()=>statesForCountry(country),[country]);
 const [locating,setLocating]=useState(false),[message,setMessage]=useState('');
 const locate=()=>{if(!navigator.geolocation){setMessage('Choose your region from the list.');return;}setLocating(true);setMessage('');
 navigator.geolocation.getCurrentPosition(({coords})=>{setLocating(false);if(current.current!==country)return;
 const nearest=cmSeats.map(([code,a,b])=>({code,d:km(coords.latitude,coords.longitude,a,b)})).sort((a,b)=>a.d-b.d);
 if(!nearest[0]||nearest[0].d>35||nearest.some(n=>n.code!==nearest[0].code&&n.d-nearest[0].d<15)){setMessage('No confident region suggestion. Please select your region.');return;}
 onChange(nearest[0].code);setMessage('Suggested '+stateName(country,nearest[0].code)+'. Please confirm this is correct.');
 },()=>{setLocating(false);setMessage('Location unavailable. Select your region instead.');},{enableHighAccuracy:false,timeout:10000,maximumAge:60000});};
 return <div className="space-y-2"><span className="block text-xs font-bold">Region / state</span><AppSelect value={value} options={options} onChange={onChange} searchable ariaLabel="Region or state" placeholder="Select region / state" searchPlaceholder="Search regions or states" emptyText="No matching regions or states." disabled={disabled||!country}/>
 {country==='CM'&&<button type="button" className="btn-secondary inline-flex gap-2 text-xs" disabled={disabled||locating} onClick={locate}>{locating?<Loader2 size={14} className="animate-spin"/>:<LocateFixed size={14}/>} Use my location</button>}
 {message&&country==='CM'&&<p className="text-xs text-stone" role="status">{message}</p>}</div>;
}
