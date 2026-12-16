import http from 'node:http'
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync} from 'node:fs'
import {randomUUID,randomBytes,timingSafeEqual} from 'node:crypto'
import {stateDirectory,keyPath,approvalsPath,endpoint as base} from './paths.mjs'
import {WebSocketServer} from 'ws'

const [op='serve',arg,cliTarget]=process.argv.slice(2)
if(op==='serve')mkdirSync(stateDirectory,{recursive:true,mode:0o700})
if(op==='serve'&&!existsSync(keyPath)){
  try {
    writeFileSync(keyPath,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'})
  } catch(error) {
    if(error.code!=='EEXIST')throw error
  }
}
const key=readFileSync(keyPath,'utf8')
const token=Buffer.from(key)
const authorized=value=>typeof value==='string'&&Buffer.byteLength(value)===token.length&&timingSafeEqual(Buffer.from(value),token)
if(op!=='serve'){
  try {
    const response=await fetch(base+'/command',{
      method:'POST',headers:{authorization:key},
      body:JSON.stringify({op,args:arg?JSON.parse(arg):null,target:cliTarget})
    })
    console.log(JSON.stringify(await response.json(),null,2))
    if(!response.ok)process.exitCode=1
  }catch(error){console.error(error.cause||error.message);process.exitCode=1}
}else{
  const clients=new Map()
  const paired=new Set(existsSync(approvalsPath)?JSON.parse(readFileSync(approvalsPath,'utf8')):[])
  const pending=new Map()
  const websocket=new WebSocketServer({noServer:true,maxPayload:8_000_000})
  const server=http.createServer(async(req,res)=>{
    const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
    if(req.headers.host!==new URL(base).host||req.method!=='POST'||!authorized(req.headers.authorization))
      return send(403,{error:'Forbidden'})
    if(req.url!=='/command')return send(404,{error:'Unknown route'})
    try{
      let raw=''
      req.setEncoding('utf8')
      for await(const chunk of req){raw+=chunk;if(raw.length>8_000_000)return send(413,{error:'Request too large'})}
      const {op,args,target}=JSON.parse(raw)
      if(op==='pair'){
        const entry=pending.get(args)
        if(!entry)return send(409,{error:'Pairing code expired or incorrect. Check the FigLink panel.'})
        const next=[...paired,entry.token]
        const temporary=approvalsPath+'.tmp'
        writeFileSync(temporary,JSON.stringify(next),{mode:0o600})
        renameSync(temporary,approvalsPath)
        paired.add(entry.token)
        pending.delete(args)
        entry.socket.send(JSON.stringify({type:'paired'}))
        return send(200,{paired:true})
      }
      const files=Array.from(clients.values(),client=>({...client.file,busy:!!client.job}))
      if(op==='status'||op==='files')return send(200,{online:files.length>0,busy:files.some(f=>f.busy),files})
      if(!['selection','text','layout','show_panel'].includes(op))return send(400,{error:'Unknown operation'})
      const client=target?clients.get(target):files.length===1?clients.values().next().value:undefined
      if(!client)return send(409,{error:target?'Selected file is offline. Run files to check its connection.':files.length?'Multiple files connected. Run files and choose a file ID.':'Open FigLink in Figma.',files})
      if(client.job)return send(409,{error:'File already has a request in progress'})
      const id=randomUUID()
      const finish=(status,data)=>{
        clearTimeout(timer)
        client.job=null
        send(status,data)
      }
      const timer=setTimeout(()=>finish(504,{error:'Request timed out. Read the selection before retrying an edit.'}),20000)
      client.job={id,finish}
      client.socket.send(JSON.stringify({op,args,id}),error=>{
        if(error&&client.job?.id===id)finish(503,{error:'Connection dropped. Verify any edit before retrying.'})
      })
    }catch(error){send(400,{error:error.message})}
  })
  server.on('upgrade',(req,socket,head)=>{
    const protocol=req.headers['sec-websocket-protocol']
    if(req.url!=='/ws'||req.headers.host!==new URL(base).host||!/^relay-[a-f0-9]{64}$/.test(protocol??'')){
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    websocket.handleUpgrade(req,socket,head,ws=>websocket.emit('connection',ws,protocol))
  })
  websocket.on('connection',(socket,device)=>{
    let client
    socket.alive=true
    socket.on('pong',()=>{socket.alive=true})
    socket.on('error',()=>socket.terminate())
    let code
    const timer=setTimeout(()=>{if(!client)socket.terminate()},paired.has(device)?5000:120000)
    if(!paired.has(device)){
      if(pending.size>=32)return socket.close(1013)
      code=randomBytes(5).toString('hex')
      pending.set(code,{socket,token:device})
      socket.send(JSON.stringify({type:'pair',code}))
    }
    socket.on('message',raw=>{
      try{
        const message=JSON.parse(raw)
        if(!paired.has(device))return
        if(message.type==='hello'){
          if(!client){
            if(typeof message.id!=='string'||!message.id||clients.has(message.id))return socket.close(1008)
            client={socket,file:{id:message.id}}
            clients.set(message.id,client)
            clearTimeout(timer)
          }
          client.file={id:client.file.id,name:String(message.name),page:String(message.page),hidden:!!message.hidden}
          socket.send(JSON.stringify({type:'ready',id:client.file.id}))
        }else if(client?.job&&client.job.id===message.id){
          client.job.finish(message.error?422:200,message)
        }
      }catch{socket.close(1008)}
    })
    socket.on('close',()=>{
      clearTimeout(timer)
      if(code)pending.delete(code)
      if(!client)return
      clients.delete(client.file.id)
      client.job?.finish(503,{error:'Figma disconnected. Read the selection before retrying an edit.'})
    })
  })
  setInterval(()=>{
    for(const socket of websocket.clients){
      if(!socket.alive)socket.terminate()
      else {socket.alive=false;socket.ping()}
    }
  },5000).unref()
  server.listen(Number(new URL(base).port),'127.0.0.1',()=>console.log(base))
}
