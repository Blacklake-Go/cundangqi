import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

const token = () => randomBytes(32).toString("base64url");
const suffix = () => randomBytes(4).toString("hex").toUpperCase();
let db, server, app, base, owner, other;
async function identity(nickname) {
  const bearer = token();
  const {
    rows: [{ id }],
  } = await db.query("INSERT INTO users(root_code) VALUES($1) RETURNING id", [suffix()]);
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,onboarding_completed_at) VALUES($1,$2,now())",
    [id, nickname],
  );
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES ($1,'wechat',$2)",
    [id, "wx_" + suffix()],
  );
  await db.query(
    `WITH device AS (INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id)
  INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at) SELECT $1,id,$3,now()+interval '10 minutes' FROM device`,
    [id, randomBytes(32), createHash("sha256").update(bearer).digest()],
  );
  return { id, bearer };
}

const route="/reminders"
const defaults={schedule:true,todo:true,collection:true,settlement:false}
const ids={}
let anchor,localYday
const at=minutes=>new Date(anchor+minutes*60000).toISOString()
const find=(data,kind,name)=>data.items.find(row=>row.kind===kind&&row.source_id===ids[name])
function validateList(data){
 assert.deepEqual(Object.keys(data).sort(),["items","settings","unread"])
 assert.equal(data.unread,data.items.filter(item=>!item.read).length)
 assert.equal(new Set(data.items.map(row=>row.id)).size,data.items.length)
 assert.equal(new Set(data.items.map(row=>[row.kind,row.source_id,row.at].join("/"))).size,data.items.length)
 assert.ok(!/root_code|encrypted|user_id|token_hash|now 内部备注/.test(JSON.stringify(data)))
 return data
}
async function api(path=route,body,{actor=owner,status=200,method=body?"POST":"GET",key=randomUUID()}={}){
 const result=await fetch(base+path,{
  method,headers:{
   ...(actor&&{Authorization:"Bearer "+actor.bearer}),
   ...(body&&{"Content-Type":"application/json"}),
   ...(body&&key&&{"Idempotency-Key":key})
  },
  body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(8000)
 })
 const response=await result.json()
 assert.ok([status].flat().includes(result.status),method+" "+path+" "+result.status+" "+response.error?.code)
 assert.equal(result.headers.get("cache-control"),"no-store")
 assert.ok(response.request_id&&response.request_id===result.headers.get("x-request-id"))
 assert.deepEqual(Object.keys(response).sort(),[result.ok?"data":"error","request_id"])
 if(!result.ok)return response.error.code
 return path.startsWith(route)?validateList(response.data):response.data
}
const settings=(fields,options)=>api(route+"/settings",fields,options)
const read=(id,options)=>api(route+"/"+id+"/read",{},options)
const addTodo=async(name,remind,due,done=false)=>{
 const result=await db.query(`INSERT INTO todos(user_id,title,category,priority,due_at,reminder,remind_at,note,status,completed_at)
 VALUES ($1,$2,'work','normal',$3,$4,$5,'now 内部备注',$6,$7) RETURNING id`,
 [owner.id,"now "+name,at(due),remind===null?"none":"1h",remind===null?null:at(remind),done?"done":"todo",done?at(-1):null])
 ids[name]=result.rows[0].id
}
const addSlot=async(name,start,end,reminder,status="confirmed",due=null,price=null)=>{
 const result=await db.query(`INSERT INTO schedules(user_id,title,category,status,start_at,end_at,location,notes,source,currency,reminder,settlement_due,quote_amount)
 VALUES ($1,$2,'直播',$3,$4,$5,'now 场地','now 内部备注','manual','HKD',$6,$7,$8) RETURNING id`,
 [owner.id,"now "+name,status,at(start),at(end),reminder,due,price])
 ids[name]=result.rows[0].id
}
before(async()=>{
 server=await cluster()
 process.env.DATABASE_URL=server.url
 db=new pg.Client({connectionString:server.url})
 await db.connect()
 owner=await identity("now")
 other=await identity(null)
 const {rows:[clock]}=await db.query("SELECT date_trunc('minute',now()) anchor,to_char((now() AT TIME ZONE 'Asia/Shanghai')::date-1,'YYYY-MM-DD') yday")
 anchor=clock.anchor.getTime()
 localYday=clock.yday
 await db.query("INSERT INTO todo_categories(user_id,code,label) VALUES($1,'work','工作安排')",[owner.id])
 await addTodo("visible",-45,15)
 await addTodo("future",45,105)
 await addTodo("done",-20,40,true)
 await addTodo("silent",null,20)
 await addTodo("deleted",-25,35)
 await db.query("UPDATE todos SET deleted_at=now() WHERE id=$1 AND user_id=$2",[ids.deleted,owner.id])
 await addSlot("default",15,25,null)
 await addSlot("twoHours",60,75,"2h","pending")
 await addSlot("oneDay",1220,1250,"1d")
 await addSlot("none",85,100,"none")
 await addSlot("tooEarly",240,245,"2h")
 await addSlot("cancelled",30,40,"2h","cancelled",localYday,"12.00")
 await addSlot("past",-40,-10,"2h")
 await addSlot("completed",45,55,"1d","completed")
 await addSlot("collection",-4500,-4400,"none","completed",localYday,"60.24")
 await addSlot("unpriced",-6000,-5900,"none","completed",localYday)
 for(const [name,minutes,stage] of [["follow",15,"negotiating"],["converted",5,"converted"],["later",120,"initial_contact"]]){
  const result=await db.query("INSERT INTO business_followups(user_id,client_name,content,stage,next_followup_at) VALUES($1,$2,'now 内部备注',$3,$4) RETURNING id",[owner.id,"now "+name,stage,at(minutes)])
  ids[name]=result.rows[0].id
 }
 const {createApp}=await import("../../apps/api/dist/main.js")
 app=await createApp()
 await app.listen(0,"127.0.0.1")
 base=(await app.getUrl())+"/api/v1/client"
})
after(async()=>{
 try{
  if(other)for(const table of ["schedules","todos","business_followups","reminders","notification_preferences","payment_records","client_commands"]){
   assert.equal((await db.query("SELECT FROM "+table+" WHERE user_id<>$1 LIMIT 1",[owner.id])).rowCount,0,table)
  }
 }finally{
  try{await Promise.all([app?.close(),db?.end()])}finally{await server?.stop()}
 }
})

test("inbox: default subscriptions are in-app only; include due active records once and filter inactive or future sources",async()=>{
 const calls=await Promise.all([api(),api(),api()])
 const [data]=calls
 assert.deepEqual(data.settings,defaults)
 assert.equal(data.items.length,6)
 assert.equal(data.unread,6)
 assert.deepEqual(calls[1],data)
 assert.deepEqual(calls[2],data)
 for(const [kind,name,trigger,due] of [
  ["schedule","default",-105,15],["schedule","twoHours",-60,60],["schedule","oneDay",-220,1220],
  ["todo","visible",-45,15],["followup","follow",-15,15]
 ]){
  const item=find(data,kind,name)
  assert.ok(item&&item.title.includes("now"))
  assert.equal(item.at,at(trigger))
  assert.equal(item.due_at,at(due))
  assert.equal(item.read,false)
 }
 const collection=find(data,"collection","collection")
 assert.equal(collection.at,localYday+"T02:00:00.000Z")
 assert.equal(collection.amount,"60.24")
 assert.equal(collection.currency,"HKD")
 assert.equal(find(data,"settlement","collection"),undefined)
 assert.equal((await db.query("SELECT count(*)::int n FROM reminders WHERE user_id=$1",[owner.id])).rows[0].n,6)
})

test("inbox: authorization, full settings, request keys, strict command payload and owner isolation",async()=>{
 const item=find(await api(),"schedule","default")
 await api(route,undefined,{actor:null,status:401})
 const empty=await api(route,undefined,{actor:other})
 assert.equal(empty.unread,0)
 assert.deepEqual(empty.items,[])
 for(const [path,body] of [[route+"/settings",defaults],[route+"/read-all",{}],[route+"/"+item.id+"/read",{}]]){
  await api(path,body,{actor:null,status:401})
  await api(path,body,{key:null,status:400})
  await api(path,{...body,user_id:owner.id},{actor:other,status:400})
 }
 await read(item.id,{actor:other,status:404})
 await read(randomUUID(),{status:404})
 await read("not-an-id",{status:400})
 for(const change of [{todo:true},{...defaults,settlement:"false"},{...defaults,wechat:true},{...defaults,template_id:"invalid"}]){
  await settings(change,{status:400})
 }
 assert.deepEqual((await api()).settings,defaults)
 assert.equal(find(await api(),"schedule","default").read,false)
})

test("inbox: concurrent single read is idempotent, metadata refresh keeps its identity and a trigger change is new",async()=>{
 const target=find(await api(),"todo","visible")
 const key=randomUUID()
 const replies=await Promise.all([read(target.id,{key}),read(target.id,{key}),read(target.id)])
 assert.ok(replies.every(result=>find(result,"todo","visible").read))
 await api(route+"/read-all",{},{key,status:409})
 await db.query("UPDATE todos SET title='now 内容更正' WHERE user_id=$1 AND id=$2",[owner.id,ids.visible])
 const edited=find(await api(),"todo","visible")
 assert.ok(edited.read&&edited.id===target.id)
 assert.equal(edited.title,"now 内容更正")
 await api("/todos/"+ids.visible+"/update",{due_at:at(23)})
 const next=find(await api(),"todo","visible")
 assert.notEqual(next.id,target.id)
 assert.equal(next.read,false)
 assert.equal(next.at,at(-37))
 assert.equal(find(await api(),"todo","visible").id,next.id)
 await api("/todos/"+ids.visible+"/complete",{completed:true})
 assert.equal(find(await api(),"todo","visible"),undefined)
})

test("settings: PATCH and WeChat alias share preferences; hidden tasks and followups are not marked by read-all",async()=>{
 await addTodo("hidden",-30,30)
 const group=await api()
 const hidden=find(group,"todo","hidden")
 const follow=find(group,"followup","follow")
 assert.ok(!hidden.read&&!follow.read)
 const filter={...defaults,todo:false}
 const key=randomUUID()
 const result=await api(route,filter,{method:"PATCH",key})
 assert.ok(result.items.every(row=>!["todo","followup"].includes(row.kind)))
 assert.deepEqual(result.settings,filter)
 await api(route,defaults,{method:"PATCH",key,status:409})
 const marked=await api(route+"/read-all",{})
 assert.equal(marked.unread,0)
 assert.ok(marked.items.every(item=>item.read))
 const visible=await settings(defaults)
 assert.equal(find(visible,"todo","hidden").id,hidden.id)
 assert.equal(find(visible,"followup","follow").id,follow.id)
 assert.ok(!find(visible,"todo","hidden").read&&!find(visible,"followup","follow").read)
 const allOff=await settings({schedule:false,todo:false,collection:false,settlement:false})
 assert.deepEqual(allOff.items,[])
 assert.equal(allOff.unread,0)
 await settings(defaults)
})

test("settlement: next local midnight and local collection hour adjust for timezone, partial payment updates the same reminder; full payment removes both",async()=>{
 const active={...defaults,settlement:true}
 const setZone=zone=>db.query("UPDATE user_profiles SET timezone=$1 WHERE user_id=$2",[zone,owner.id])
 const endLocalDate=new Date(Date.parse(at(-4400))+8*3600000).toISOString().slice(0,10)
 const localMidnight=new Date(Date.parse(endLocalDate+"T00:00:00+08:00")+86400000).toISOString()
 const result=await settings(active)
 assert.equal(find(result,"settlement","collection").at,localMidnight)
 assert.equal(find(result,"settlement","collection").amount,"60.24")
 try{
   await setZone("Asia/Tokyo")
   const tokyo=await api()
   assert.equal(find(tokyo,"collection","collection").at,localYday+"T01:00:00.000Z")
 }finally{await setZone("Asia/Shanghai")}
 const original=find(await api(),"collection","collection")
 const pay=amount=>api("/schedules/"+ids.collection+"/payments",{stage:"installment",paid_on:localYday,amount,currency:"HKD",method:"bank"})
 await pay("10.12")
 const partial=await api()
 for(const kind of ["collection","settlement"]){
  const row=find(partial,kind,"collection")
  assert.equal(row.amount,"50.12")
 }
 assert.equal(find(partial,"collection","collection").id,original.id)
 await pay("50.12")
 const settled=await api()
 assert.ok(settled.items.every(row=>row.source_id!==ids.collection))
 await settings(defaults)
})

test("inbox: single-read cannot target a hidden item and a replayed read-all key does not consume later events",async()=>{
 await addTodo("newer",-45,15)
 const pending=find(await api(),"todo","newer")
 assert.ok(!pending.read)
 await settings({...defaults,todo:false})
 await read(pending.id,{status:404})
 const key=randomUUID()
 await api(route+"/read-all",{},{key})
 const visible=await settings(defaults)
 assert.ok(!find(visible,"todo","newer").read)
 await api(route+"/read-all",{},{key})
 assert.equal(find(await api(),"todo","newer").read,false)
 await api(route+"/read-all",{})
 assert.equal((await api()).unread,0)
})

test("inbox: moving a schedule out of the trigger window, cancellation and conversion remove live reminders",async()=>{
 const initial=await api()
 const old=find(initial,"schedule","default")
 const lead=find(initial,"followup","follow")
 assert.ok(old&&lead)
 await db.query("UPDATE schedules SET start_at=$1,end_at=$2 WHERE id=$3 AND user_id=$4",[at(300),at(330),ids.default,owner.id])
 await db.query("UPDATE business_followups SET stage='converted' WHERE id=$1 AND user_id=$2",[ids.follow,owner.id])
 await db.query("UPDATE schedules SET status='cancelled' WHERE id=$1 AND user_id=$2",[ids.twoHours,owner.id])
 const next=await api()
 assert.ok(next.items.every(row=>![ids.twoHours,ids.follow,ids.default].includes(row.source_id)))
 await read(old.id,{status:404})
 await read(lead.id,{status:404})
})

test("inbox: request audit, no sensitive content in markers or command replay, no WeChat authorization is granted",async()=>{
 await addTodo("audit",-40,20)
 const item=find(await api(),"todo","audit")
 const key=randomUUID()
 await read(item.id,{key})
 await read(item.id,{key})
 const entries=await db.query("SELECT entity_id,action FROM business_events WHERE user_id=$1 AND entity_id=$2 AND action='reminders.read'",[owner.id,item.id])
 assert.equal(entries.rowCount,1)
 const markers=await db.query("SELECT to_jsonb(r) row FROM reminders r WHERE user_id=$1",[owner.id])
 assert.ok(markers.rows.every(row=>!JSON.stringify(row).includes("now ")))
 const commands=await db.query("SELECT response FROM client_commands WHERE user_id=$1 AND idempotency_key=$2",[owner.id,key])
 assert.deepEqual(commands.rows,[{response:true}])
 for(const table of ["wechat_subscription_authorizations","notification_jobs","notification_delivery_logs"]){
   const {rows:[{relation}]}=await db.query("SELECT to_regclass($1) relation",[table])
   if(relation)assert.equal((await db.query("SELECT FROM "+table+" WHERE user_id=$1",[owner.id])).rowCount,0)
 }
 await db.query("BEGIN")
 try{
  await assert.rejects(db.query(readFileSync("database/migrations/013-reminders.down.sql","utf8")),/rollback refused/)
 }finally{await db.query("ROLLBACK")}
})

test("SDK: WeChat routes use session credentials and UUID commands, returning the same live unread state",async()=>{
 const paths=JSON.parse(readFileSync("docs/api/client-openapi.json","utf8")).paths
 const {client}=await import("../../packages/api-client/dist/client.js")
 const methods=new Set()
 const sdk=client(async({path,method,headers,body})=>{
   assert.ok(path.startsWith("/api/v1/client/reminders"))
   assert.ok(headers.Authorization==="Bearer "+owner.bearer)
   if(method!=="GET")assert.match(headers["Idempotency-Key"],/^[a-f0-9-]{36}$/)
   const template=path.replace(/[a-f0-9-]{36}/g,"{id}")
   assert.ok(paths[template]?.[method.toLowerCase()])
   methods.add(method+" "+template)
   const response=await fetch(base+path.slice("/api/v1/client".length),{method,headers:{"content-type":"application/json",...headers},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(8000)})
   return {status:response.status,body:await response.json()}
 },()=>owner.bearer)
 await addTodo("sdk",-48,12)
 const data=validateList((await sdk.reminders()).data)
 const item=find(data,"todo","sdk")
 const changed=validateList((await sdk.readReminder(item.id,randomUUID())).data)
 assert.equal(changed.unread,data.unread-1)
 assert.deepEqual((await sdk.saveReminders(defaults,randomUUID())).data.settings,defaults)
 const all=validateList((await sdk.readAllReminders(randomUUID())).data)
 assert.equal(all.unread,0)
 assert.deepEqual((await sdk.reminders()).data,all)
 assert.ok(paths["/api/v1/client/reminders"].patch)
 assert.equal(methods.size,4)
})
