figma.showUI(__html__,{width:270,height:185,themeColors:true})
const fields=['x','y','width','height','layoutMode','itemSpacing','paddingLeft','paddingRight','paddingTop','paddingBottom']
function check(ok,msg){if(!ok)throw Error(msg)}
function scope(){
  const nodes=new Map()
  function visit(n){
    if(nodes.has(n.id))return
    check(nodes.size<2000,'选区超过 2000 层，请缩小范围')
    nodes.set(n.id,n)
    if('children' in n)n.children.forEach(visit)
  }
  figma.currentPage.selection.forEach(visit)
  return nodes
}
function describe(n){
  const out={id:n.id,parent:n.parent.id,name:n.name,type:n.type,locked:n.locked}
  for(const key of fields)if(key in n)out[key]=n[key]
  if(n.type==='TEXT'){out.text=n.characters;out.fontSize=typeof n.fontSize==='number'?n.fontSize:null}
  return out
}
function editable(n){
  check(n,'节点不在选区内')
  for(let p=n;p&&p.type!=='PAGE';p=p.parent)check(!p.locked,'图层已锁定 '+p.name)
}
async function run(op,args){
  const nodes=scope()
  if(op==='selection')return {file:figma.root.name,page:figma.currentPage.name,selection:figma.currentPage.selection.map(n=>n.id),nodes:Array.from(nodes.values()).map(describe)}
  check(op==='text'||op==='layout','仅支持 selection / text / layout')
  check(Array.isArray(args)&&args.length>0&&args.length<=500,'需要 1–500 个编辑项')
  const fonts=new Map(),seen=new Set()
  const edits=args.map(a=>{
    const n=nodes.get(a.id)
    editable(n)
    check(!seen.has(n.id),'重复 ID')
    seen.add(n.id)
    if(op==='text'){
      check(n.type==='TEXT'&&!n.hasMissingFont,'文字或字体无效')
      check(Object.keys(a).every(k=>['id','text','fontSize'].includes(k)),'不支持的文字参数')
      check(('text' in a || 'fontSize' in a) &&
        (!('text' in a)||typeof a.text==='string') &&
        (!('fontSize' in a)||(Number.isFinite(a.fontSize)&&a.fontSize>0&&a.fontSize<=512)),
        '请提供文字或有效字号')
      const names=n.characters.length?n.getRangeAllFontNames(0,n.characters.length):[n.fontName]
      names.forEach(f=>fonts.set(JSON.stringify(f),f))
    }else{
      const keys=Object.keys(a).filter(k=>k!=='id')
      check(keys.length,'缺少布局参数')
      for(const k of keys){
        check(fields.includes(k)&&k in n,'不支持 '+k)
        if(k==='layoutMode')check(['NONE','HORIZONTAL','VERTICAL'].includes(a[k]),'布局方向无效')
        else check(Number.isFinite(a[k])&&(!k.startsWith('padding')||a[k]>=0)&&(!['width','height'].includes(k)||a[k]>0),'数值无效 '+k)
        if(k==='itemSpacing'||k.startsWith('padding'))check(['HORIZONTAL','VERTICAL'].includes(a.layoutMode||n.layoutMode),'需要自动布局')
        if(k==='x'||k==='y')check(!n.parent.layoutMode||n.parent.layoutMode==='NONE'||n.layoutPositioning==='ABSOLUTE','自动布局控制子层位置')
      }
    }
    return {n,a}
  })
  await Promise.all(Array.from(fonts.values()).map(f=>figma.loadFontAsync(f)))
  const current=scope()
  edits.forEach(e=>editable(current.get(e.a.id)))
  const applied=[]
  try{
    for(const {n,a} of edits){
      if(op==='text'){
        if('fontSize' in a)n.fontSize=a.fontSize
        if('text' in a)n.characters=a.text
      }
      else{
        if('layoutMode' in a)n.layoutMode=a.layoutMode
        for(const k of fields.slice(5))if(k in a)n[k]=a[k]
        if('width' in a||'height' in a)n.resize(a.width||n.width,a.height||n.height)
        if('x' in a)n.x=a.x
        if('y' in a)n.y=a.y
      }
      applied.push(n.id)
    }
  }catch(e){throw Error(String(e)+' 已完成 '+applied.join(',')+'，请核对或撤销')}
  finally{figma.commitUndo()}
  return edits.map(e=>describe(e.n))
}
let hidden=false
let running=false
function reportFile(){
  figma.ui.postMessage({type:'file',name:figma.root.name,page:figma.currentPage.name,hidden})
}
figma.on('currentpagechange',reportFile)
figma.on('selectionchange',reportFile)
figma.ui.onmessage=async m=>{
  if(m.op==='device'){
    const storageKey='figma-relay-device-v1'
    let token=await figma.clientStorage.getAsync(storageKey)
    if(!token){
      token=m.candidate
      await figma.clientStorage.setAsync(storageKey,token)
    }
    return figma.ui.postMessage({type:'device',token})
  }
  if(m.op==='file')return reportFile()
  if(m.op==='stop')return figma.closePlugin()
  if(m.op==='hide'){
    hidden=true
    figma.ui.hide()
    return reportFile()
  }
  if(m.op==='show_panel'){
    hidden=false
    figma.ui.show()
    reportFile()
    return figma.ui.postMessage({id:m.id,data:{hidden}})
  }
  if(running)return figma.ui.postMessage({id:m.id,error:'前一条命令仍在执行，请稍后读取选区核对'})
  running=true
  try{figma.ui.postMessage({id:m.id,data:await run(m.op,m.args)})}
  catch(e){figma.ui.postMessage({id:m.id,error:String(e)})}
  finally{running=false}
}
