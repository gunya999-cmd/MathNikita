import {test,expect} from '@playwright/test';
import {mergeProgress, fingerprint, protectProgress} from '../src/cloudProgress';

const marker=(n:number)=>'mathnikita:lesson-complete:'+n;
const analytics='mathnikita:student-analytics:v1';
const wallet='mathnikita:pythagoras-economy:v1';
const selected='mathnikita-selected-lesson';
const at='2026-01-01T00:00:00.000Z';
const saved=JSON.stringify({completedAt:at,source:'admin_restore',restoredAt:at});

test('conflict reconciliation protects completed lessons and old wallet receipts',()=>{
  const original=JSON.stringify({version:1,balance:50,lifetimeSpent:0,lifetimeEarned:50,inventory:[],settledLessons:{1:{id:'reward1'}},transactions:[{id:'reward1'}]});
  const prev=JSON.stringify({version:1,balance:0,lifetimeSpent:0,lifetimeEarned:0,inventory:[],settledLessons:{},transactions:[]});
  const remote={[marker(1)]:saved,[wallet]:original,[selected]:'79'};
  expect(mergeProgress(remote,{},Object.fromEntries(Object.entries(remote).map(([k,v])=>[k,fingerprint(v)])))).toEqual(remote);
  expect(mergeProgress(remote,{[marker(2)]:saved,[wallet]:prev,[selected]:'80'},{[selected]:fingerprint('75')})).toEqual({...remote,[marker(2)]:saved});
  const first={version:1,lessons:{1:{completedAt:at,correct:3}},daily:{},events:[{id:'a',at}]};
  const second={version:1,lessons:{1:{correct:1},2:{completedAt:at}},daily:{},events:[{id:'a',at},{id:'b',at}]};
  const result=protectProgress(analytics,JSON.stringify(first),JSON.stringify(second));
  expect(JSON.parse(result).lessons).toEqual({...first.lessons,2:second.lessons[2]});
  expect(JSON.parse(result).events).toHaveLength(2);
  expect(protectProgress(analytics,result,JSON.stringify(second))).toEqual(result);
});

test('restored progress survives a code login and the next lesson is 79, not the last visit',async({page})=>{
  const entries:Record<string,string>={[selected]:'79',[analytics]:JSON.stringify({version:1,lessons:{80:{lessonNumber:80,sessions:1,activeSeconds:5}},daily:{},events:[]})};
  for(let n=1;n<=78;n++)entries[marker(n)]=saved;
  const student={id:'synthetic-restore-profile',code:'MN-7K4P2Q',name:'Тест'};
  let revision=9;
  await page.route('**/api/cloud/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/status'))return route.fulfill({json:{ok:true,configured:true}});
    if(path.endsWith('/sync')){
      const body=route.request().postDataJSON() as {changes:Record<string,string|null>};
      for(const [key,value] of Object.entries(body.changes))if(value===null)delete entries[key];else entries[key]=value;
      revision++;
      return route.fulfill({json:{ok:true,revision,updatedAt:at}});
    }
    return route.fulfill({json:{ok:true,student,entries,revision,token:'synthetic-test-token'}});
  });
  const login=async()=>{
    await page.getByRole('button',{name:/Уже есть код ученика|Войти по коду ученика/}).click();
    await page.getByLabel('Код ученика',{exact:true}).fill(student.code);
    await page.getByLabel('PIN облачного профиля').fill('1234');
    await page.getByRole('button',{name:'Войти и загрузить прогресс'}).click();
    await expect(page.getByRole('button',{name:/Сменить ученика\. Сейчас Тест/})).toBeVisible();
  };
  await page.goto('/');
  await login();
  await page.getByRole('button',{name:'Кабинет',exact:true}).click();
  await expect(page.getByText('78 из 175 пройдено').first()).toBeVisible();
  const next=page.getByRole('region',{name:'Следующий урок'});
  await expect(next.getByText('Урок 79',{exact:true})).toBeVisible();
  await next.getByRole('button',{name:/Продолжить урок/}).click();
  await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),selected)).toBe('79');
  await page.getByRole('button',{name:/Сменить ученика\. Сейчас Тест/}).click();
  await expect(page.getByRole('heading',{name:'Выбери свой профиль'})).toBeVisible();
  await page.evaluate(({key,value})=>{
    const bundle=Object.keys(localStorage).find(k=>k.startsWith('mathnikita:accounts:profile-data:'));
    if(!bundle)throw new Error('Missing profile');
    const data=JSON.parse(localStorage.getItem(bundle)!);
    data.storage[key]=value;
    localStorage.setItem(bundle,JSON.stringify(data));
    if(localStorage.getItem('mathnikita:accounts:workspace-owner:v1'))localStorage.setItem(key,value);
  },{key:marker(79),value:JSON.stringify({completedAt:at,activeSeconds:30})});
  await login();
  await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),marker(79))).toBeTruthy();
  await expect.poll(()=>entries[marker(79)]).toBeTruthy();
  expect(Object.keys(entries).filter(k=>k.startsWith('mathnikita:lesson-complete:'))).toHaveLength(79);
  expect(entries[wallet]).toBeUndefined();
});
