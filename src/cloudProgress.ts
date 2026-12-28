type Entries = Record<string,string>;
const analytics = 'mathnikita:student-analytics:v1';
const economy = 'mathnikita:pythagoras-economy:v1';
const completion = /^mathnikita:lesson-complete:(\d+)$/;
const selected = 'mathnikita-selected-lesson';

export function fingerprint(value:string){
  let hash=2166136261;
  for(let index=0;index<value.length;index+=1){hash^=value.charCodeAt(index);hash=Math.imul(hash,16777619)}
  return `${value.length}:${(hash>>>0).toString(16)}`;
}

function parse(value:string) {
  try { return JSON.parse(value); } catch { return null; }
}

export function isProtectedProgress(key:string){
  return completion.test(key)||key===analytics||key===economy||key===selected;
}

// Counters are cumulative snapshots, not deltas. Never add two copies of the same session.
function mergeCounters(remote:Record<string,any>,local:Record<string,any>){
  const merged={...remote};
  for(const [key,item] of Object.entries(local)){
    if(!item||typeof item!=='object')continue;
    const previous=remote[key];
    if(!previous){merged[key]=item;continue}
    const row={...previous};
    for(const [field,value] of Object.entries(item)){
      const old=previous[field];
      if(typeof value==='number'&&Number.isFinite(value))row[field]=Math.max(old??0,value);
      else if(!old||(field==='firstSeenAt'&&String(value)<old)||(field==='lastSeenAt'&&String(value)>old))row[field]=value;
    }
    merged[key]=row;
  }
  return merged;
}

function mergeAnalytics(remote:string,local:string){
  const a=parse(remote), b=parse(local);
  if(!a?.lessons||!a?.daily||!Array.isArray(a.events))return local;
  if(!b?.lessons||!b?.daily||!Array.isArray(b.events))return remote;
  const events=new Map<string,{id:string;at:string}>();
  for(const event of [...a.events,...b.events])if(event?.id&&!events.has(event.id))events.set(event.id,event);
  const merged={...a,lessons:mergeCounters(a.lessons,b.lessons),daily:mergeCounters(a.daily,b.daily),
    events:[...events.values()].sort((x,y)=>String(x.at).localeCompare(String(y.at))).slice(-2500)};
  return JSON.stringify(merged);
}

// A wallet is a ledger. Never sum balances, replay receipts or roll back a purchase.
function keepLedger(remote:string,local:string){
  const a=parse(remote), b=parse(local);
  if(!a?.settledLessons||!Array.isArray(a.transactions))return local;
  if(!b?.settledLessons||!Array.isArray(b.transactions)||!Number.isFinite(b.balance)||!Number.isFinite(b.lifetimeEarned)||!Number.isFinite(b.lifetimeSpent)||b.lifetimeEarned<a.lifetimeEarned||b.lifetimeSpent<a.lifetimeSpent)return remote;
  if(Object.keys(a.settledLessons).some(id=>a.settledLessons[id]?.id!==b.settledLessons[id]?.id))return remote;
  if(a.inventory?.some((id:string)=>!b.inventory?.includes(id)))return remote;
  if(a.transactions.length&&b.transactions.length<100&&!b.transactions.some((t:{id:string})=>t.id===a.transactions[0]?.id))return remote;
  if(b.balance!==a.balance+(b.lifetimeEarned-a.lifetimeEarned)-(b.lifetimeSpent-a.lifetimeSpent))return remote;
  return local;
}

export function protectProgress(key:string,remote:string,local:string){
  if(local===remote)return remote;
  if(completion.test(key)){
    const saved=parse(remote), incoming=parse(local);
    if(saved?.completedAt&&!(saved.source==='admin_restore'&&incoming?.completedAt&&incoming.source!=='admin_restore'))return remote;
  }
  if(key===analytics)return mergeAnalytics(remote,local);
  if(key===selected)return /^\d+$/.test(local)?local:remote;
  if(key===economy)return keepLedger(remote,local);
  return local;
}

export function mergeProgress(remote:Entries,local:Entries,baseline:Entries){
  const merged={...remote};
  for(const [key,value] of Object.entries(local)){
    const cloud=remote[key], base=baseline[key];
    if(base===fingerprint(value)||cloud===value)continue;
    if(cloud===undefined){merged[key]=value;continue}
    if(key===selected&&base!==fingerprint(cloud))continue;
    if(isProtectedProgress(key)){merged[key]=protectProgress(key,cloud,value);continue}
    if(base===fingerprint(cloud)){merged[key]=value;continue}
    // A newer selection or a different cloud copy must not be replaced by an old device.
    const incoming=parse(value), saved=parse(cloud);
    if(Number.isInteger(incoming?.stageIndex)&&Number.isInteger(saved?.stageIndex)){
      if(incoming.stageIndex>saved.stageIndex)merged[key]=value;
    }else if(base!==undefined&&incoming?.updatedAt&&incoming.updatedAt>saved?.updatedAt)merged[key]=value;
  }
  if(Object.keys(local).length){
    for(const key of Object.keys(baseline)){
      if(!(key in local)&&!isProtectedProgress(key)&&key!==selected&&remote[key]!==undefined&&fingerprint(remote[key])===baseline[key])delete merged[key];
    }
  }
  return merged;
}
