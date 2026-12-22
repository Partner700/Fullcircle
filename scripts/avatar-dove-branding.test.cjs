const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'src/components/Dove.tsx'),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
const exportsObject={};
vm.runInNewContext(compiled,{exports:exportsObject,require(name){
  if(name==='../lib/christmasBranding')return {christmasBranding:()=>true};
  if(name==='../lib/utils')return {cn:(...items)=>items.filter(Boolean).join(' ')};
  if(name==='../lib/publicAsset')return {publicAsset:(file)=>file};
  if(name.endsWith('.png'))return 'fallback-dove.png';
  return require(name);
}});
const placeholder=renderToStaticMarkup(React.createElement(exportsObject.AvatarDove,{size:96,className:'h-[82%] w-[82%]'}));
assert.match(placeholder,/^<img\b/);
assert.match(placeholder,/h-\[82%\] w-\[82%\]/);
assert.match(placeholder,/fullcircle-dove-clean\.png/);
assert.doesNotMatch(placeholder,/festive|hat/);
const brand=renderToStaticMarkup(React.createElement(exportsObject.Dove,{size:96}));
assert.match(brand,/fc-dove-hat-crown/);
for(const file of ['UserAvatar.tsx','QuizResponders.tsx','FcxExperience.tsx']){
  assert.match(fs.readFileSync(path.join(root,'src/components',file),'utf8'),/<AvatarDove\b/);
}
assert.match(fs.readFileSync(path.join(root,'src/screens/cadet/CadetNarrative.tsx'),'utf8'),/<AvatarDove\b/);
console.log('Verified original uncropped avatar placeholders during Christmas; branding remains festive.');
