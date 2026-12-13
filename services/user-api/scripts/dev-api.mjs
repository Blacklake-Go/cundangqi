import {cluster} from './database.mjs'
import {createApp} from '../apps/api/dist/main.js'
const local=await cluster()
process.env.DATABASE_URL=local.url
let app
async function close(){
 try{await app?.close()}finally{await local.stop()}
}
try{
 app=await createApp()
 await app.listen(Number(process.env.PORT??4100),'127.0.0.1')
 console.log('Local API with ephemeral PostgreSQL:',await app.getUrl())
 process.once('SIGINT',close)
 process.once('SIGTERM',close)
}catch(e){await close();throw e}
