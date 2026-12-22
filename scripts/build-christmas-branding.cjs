// Generate seasonal variants without overwriting original artwork or changing the PWA id.
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const iconDir = path.join(dist,'icons');
const start=Date.parse('2026-11-30T23:00:00Z');
const end=Date.parse('2027-01-03T23:00:00Z');
function festive(now){return now>=start&&now<end}
function assert(value,message){if(!value)throw new Error(message)}
assert(festive(start)&&festive(end-1)&&!festive(end)&&!festive(start-1),'Christmas cutoff regression');
function hat(size){
  // Same red crown, white brim and pom as the shared Dove component.
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+size+'" height="'+size+'" viewBox="0 0 1000 1000">'+
    '<path fill="#c82432" d="M260 224 L312.5 113.6 L414 36.6 L505 41 L585.5 78.4 L610 148.8 L533 107 L505 144.4 L529.5 241.2 Z"/>'+
    '<rect x="250" y="200" width="330" height="65" rx="28" fill="white" stroke="#9da7b3" stroke-width="6" transform="rotate(-8 415 232.5)"/>'+
    '<circle cx="612.5" cy="142.5" r="42.5" fill="white" stroke="#9da7b3" stroke-width="5"/></svg>');
}
async function main(){
  const names=(await fs.readdir(iconDir)).filter(name=>/^(?:icon-\d+|maskable-\d+|apple-touch-icon|apple-splash-\d+x\d+)\.png$/.test(name));
  for(const name of names){
    const source=path.join(iconDir,name);
    const {width,height}=await sharp(source).metadata();
    const splash=name.startsWith('apple-splash-');
    const scale=splash ? 0.2 : name.startsWith('maskable-') ? 0.8 : 0.82;
    const size=Math.round(Math.min(width,height)*scale);
    await sharp(source).composite([{input:hat(size),left:Math.round((width-size)/2),top:Math.round((height-size)/2)}])
      .png().toFile(path.join(iconDir,'christmas-'+name));
  }
  const regular=JSON.parse(await fs.readFile(path.join(root,'public','manifest.webmanifest'),'utf8'));
  const decorated=JSON.parse(JSON.stringify(regular));
  for(const item of [...decorated.icons,...decorated.shortcuts.flatMap(shortcut=>shortcut.icons||[])]){
    item.src=item.src.replace(/^icons\//,'icons/christmas-').replace(/\?v=\d+/,'?v=christmas-2026');
    assert(names.includes(item.src.split('/').pop().split('?')[0].replace(/^christmas-/,'')),'Missing festive icon: '+item.src);
  }
  assert(regular.id===decorated.id&&regular.start_url===decorated.start_url,'PWA identity must be preserved');
  const write=(name,data)=>fs.writeFile(path.join(dist,name),JSON.stringify(data,null,2)+'\n');
  await write('manifest-regular.webmanifest',regular);
  await write('manifest-christmas.webmanifest',decorated);
  await write('manifest.webmanifest',festive(Date.now())?decorated:regular);
  const browserConfig=await fs.readFile(path.join(root,'public','browserconfig.xml'),'utf8');
  await fs.writeFile(path.join(dist,'browserconfig.xml'),festive(Date.now())?browserConfig.replaceAll('icons/','icons/christmas-'):browserConfig);
  console.log('Verified '+names.length+' Christmas icon/splash variants and Jan 4 midnight cutoff.');
}
main().catch(error=>{console.error(error);process.exitCode=1});
