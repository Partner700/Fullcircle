import { useEffect, useMemo, useRef, useState } from 'react';
import { MapPin, LocateFixed, Loader2 } from 'lucide-react';
import { AppSelect } from './AppSelect';
import { cityKey } from '../lib/regionAccess';
type City = [string, number, number];
type Choice = {country_code:string;city:string};
// A local emergency list remains usable when the catalogue cannot be fetched.
const cameroon:City[] = [['Yaoundé',3.8667,11.5167],['Douala',4.0511,9.7679],['Bamenda',5.9631,10.1591],['Bafoussam',5.4764,10.4176],['Buea',4.156,9.263],['Limbe',4.024,9.213],['Garoua',9.3,13.39],['Maroua',10.59,14.31],['Ngaoundéré',7.327,13.584],['Bertoua',4.577,13.684],['Ebolowa',2.9,11.15],['Kribi',2.94,9.91],['Kumba',4.64,9.45],['Dschang',5.45,10.05],['Nkongsamba',4.95,9.94]];
function km(a:number,b:number,c:number,d:number){
 const rad=Math.PI/180;
 const h=Math.sin((c-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2;
 return 6371*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
export function CityPicker({country,value,onChange,choices=[],disabled=false}:{country:string;value:string;onChange:(city:string)=>void;choices?:Choice[];disabled?:boolean}){
 const selectedCountry=useRef(country);selectedCountry.current=country;
 const [catalog,setCatalog]=useState<City[]>([]);
 const [locating,setLocating]=useState(false),[message,setMessage]=useState(''),[loading,setLoading]=useState(false),[failed,setFailed]=useState(false);
 useEffect(()=>{
  let current=true;setCatalog([]);setMessage('');setFailed(false);
  if(!/^[A-Z]{2}$/.test(country))return;
  setLoading(true);
  fetch(new URL('city-catalog/'+country+'.json',new URL(import.meta.env.BASE_URL,window.location.href))).then(async r=>{if(!r.ok)throw new Error('Unavailable');const data:unknown=await r.json();if(!Array.isArray(data))throw Error('Invalid catalogue');return data as City[];})
   .then(rows=>{if(current)setCatalog(rows);}).catch(()=>{if(current){setCatalog(country==='CM'?cameroon:[]);setFailed(true);}}).finally(()=>{if(current)setLoading(false);});
  return()=>{current=false;};
 },[country]);
 const options=useMemo(()=>{
  const names=new Map<string,string>();
  for(const city of catalog)names.set(cityKey(city[0]),city[0]);
  for(const option of choices)if(option.country_code===country)names.set(cityKey(option.city),option.city);
  if(value)names.set(cityKey(value),value);
  return [...names.values()].sort((a,b)=>a.localeCompare(b)).map(name=>({value:name,label:name}));
 },[catalog,choices,country,value]);
 const locate=()=>{
  if(!navigator.geolocation){setMessage('Location is unavailable. Choose a city from the list.');return;}
  setLocating(true);setMessage('');
  navigator.geolocation.getCurrentPosition(({coords})=>{
   setLocating(false);if(selectedCountry.current!==country)return;let nearest:City|undefined;let distance=Infinity;
   for(const city of catalog){const next=km(coords.latitude,coords.longitude,city[1],city[2]);if(next<distance){distance=next;nearest=city;}}
   if(!nearest||distance>50){setMessage('No nearby city found in the selected country. Select the correct country and city.');return;}
   const canonical=options.find(o=>cityKey(o.value)===cityKey(nearest![0]))?.value||nearest[0];
   onChange(canonical);setMessage('Suggested '+canonical+'. Confirm that this is your city.');
  },()=>{setLocating(false);setMessage('Location permission was unavailable. Choose your city instead.');},{enableHighAccuracy:false,timeout:10000,maximumAge:60000});
 };
 return <div className="space-y-2"><span className="block text-xs font-bold">City</span>
  <AppSelect value={value} options={options} onChange={onChange} searchable ariaLabel="City" placeholder={loading?'Loading cities…':'Select city'} searchPlaceholder="Search cities" emptyText="No matching city." disabled={disabled||loading||!country}/>
  <button type="button" className="btn-secondary inline-flex gap-2 text-xs" disabled={disabled||loading||locating||!catalog.length} onClick={locate}>{locating?<Loader2 size={14} className="animate-spin"/>:<LocateFixed size={14}/>} Use my location</button>
  {message&&<p className="text-xs text-stone" role="status"><MapPin size={12} className="inline"/> {message}</p>}
  {failed&&<p className="text-xs text-stone">Showing available local cities. Try again when connected for the full list.</p>}
  <p className="text-[10px] text-stone">City data: GeoNames (CC BY 4.0). Device coordinates stay on this device.</p>
 </div>;
}
