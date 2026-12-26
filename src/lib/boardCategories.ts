/** A resident may view their own competitive group and any group below it, never above it. */
export function boardCategory<T extends { rank?: number | null }>(
  rows: readonly T[],
  viewerId: string | null | undefined,
  identity: (row: T) => string,
  value: (row: T) => number,
  requestedBracket?: number | null,
  allowStaffObserver = false,
) {
  const score = (row: T) => Number(value(row)) || 0;
  const ranked = [...rows].sort((a, b) => score(b) - score(a)
    || Number(a.rank ?? Number.MAX_SAFE_INTEGER) - Number(b.rank ?? Number.MAX_SAFE_INTEGER)
    || identity(a).localeCompare(identity(b)));
  const competitive = ranked.filter((row) => score(row) !== 0);
  const zero = ranked.filter((row) => score(row) === 0);
  const index = competitive.findIndex((row) => identity(row) === viewerId);
  const zeroViewer=zero.some(row=>identity(row)===viewerId);
  const observer=index<0&&!zeroViewer;
  const own=zeroViewer||observer&&!allowStaffObserver||competitive.length===0&&zero.length>0?-1:Math.floor(Math.max(index,0)/10);
  const options:{id:number;label:string}[]=[];
  if(own>=0)for(let i=own;i*10<competitive.length;i++)options.push({id:i,label:`Positions ${i*10+1}–${Math.min((i+1)*10,competitive.length)}`});
  if(zero.length)options.push({id:-1,label:'Zero-score category'});
  const selected=options.some(option=>option.id===requestedBracket)?requestedBracket!:own;
  const group=selected===-1?zero:competitive.slice(selected*10,selected*10+10);
  return {rows:group,label:options.find(option=>option.id===selected)?.label||'Unranked',observer,options,selectedBracket:selected,ownBracket:own};
}
