// Observe the real AudioWorklet output before a muted device destination.
import {chromium} from '../../../hosts/web/node_modules/playwright-core/index.mjs'
import {createServer} from 'node:http'
import {serve} from '../../../hosts/web/scripts/serve.ts'
import {resolve} from 'node:path'
import {writeFileSync,mkdirSync} from 'node:fs'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const server=createServer(serve(resolve(process.argv[2]??'target/desktop/play')))
server.listen(0,'127.0.0.1')
await once(server,'listening')
mkdirSync("target/rack",{recursive:true})
let browser
async function verify(){
try {
  const channel=process.env.COMPUTER_BROWSER_CHANNEL || 'chrome'
  browser=await chromium.launch({channel,headless:true})
  console.log(channel,browser.version())
  const coreMidi=process.argv.includes("--core-midi")
  const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:2})
  page.on('response',r=>{if(r.status()>=400) console.log(r.status(),r.url())})
  page.on('pageerror',e=>console.log(e.message.slice(0,160)))
  page.on('console',m=>{if(['error','warning'].includes(m.type()) || m.text().includes('DSP lanes'))console.log(m.text().slice(0,180))})
  // Chrome gates even sysex:false behind this grant in a fresh test profile.
  if(coreMidi) await page.context().grantPermissions(['midi','midi-sysex'],{origin:'http://127.0.0.1:'+server.address().port})
  await page.addInitScript(real=>{
    // Loop a fake input through the actual Web MIDI message handler.
    window.midiDevice={}
    if(!real) Object.defineProperty(navigator,"requestMIDIAccess",{configurable:true,value:async()=>({inputs:new Map([["fixture",window.midiDevice]])})})
    const send=MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage=function(msg,...args){
      if(msg?.type==="chip" && window.observe){
        window.chipPort=this
        this.addEventListener("message",window.observe)
      }
      if(msg?.type==="patch" && (msg.nodes?.length===150 || msg.nodes?.length===30)) window.patch=msg
      if(msg?.type==="monitor" && window.raw) {msg.pressure=0;msg.adaptive=false}
      return send.call(this,msg,...args)
    }
    const connect=AudioWorkletNode.prototype.connect
    AudioWorkletNode.prototype.connect=function(dest,...args){
      if(dest!==this.context.destination) return connect.call(this,dest,...args)
      const a=this.context.createAnalyser(), mute=this.context.createGain()
      mute.gain.value=0
      connect.call(this,a)
      a.connect(mute).connect(dest)
      const data=new Float32Array(a.fftSize)
      window.level=()=>{a.getFloatTimeDomainData(data);return Math.max(...data.map(Math.abs))}
      window.trace=0
      window.audio=this.context
      window.testOutput=this
      window.observe=({data})=>{
        if(data.type==="done") {window.voices=data.voices;window.stats=data}
        if(data.port===2 && data.bytes?.byteLength===4) window.lit=new Uint32Array(data.bytes.buffer)[0]
        if(data.bytes?.byteLength>4 && data.bytes.subarray(4).some(Boolean))window.trace++
      }
      this.port.addEventListener('message',window.observe)
      return dest
    }
  },coreMidi)
  const devices=process.argv.includes('--devices') ? await import('./verify/devices.mjs') : null
  if(devices) await page.addInitScript(devices.endpoints)
  const song=process.argv.includes('--song')
  const vcv=process.argv.includes('--vcv')
  const serial=process.argv.includes('--serial')
  if(serial) await page.route('**/*',async route=>{
    if(!route.request().isNavigationRequest()) return route.continue()
    const response=await route.fetch()
    const headers=response.headers()
    delete headers['cross-origin-embedder-policy']
    delete headers['cross-origin-opener-policy']
    await route.fulfill({response,headers})
  })
  await page.goto('http://127.0.0.1:'+server.address().port+'/?profile=verification#canvas='+(song?'song':vcv?'vcv':'rack'))
  assert.equal(await page.evaluate(()=>crossOriginIsolated),!serial)
  const shot=async name=>page.screenshot({path:resolve('target/rack/'+(serial?'serial-':'')+name+'.png')})
  try {
    if(song){
      await page.waitForFunction(()=>window.__fbStitchDebug?.wires.length===2,null,{timeout:10000})
      await page.waitForTimeout(500)
      const active = () => page.waitForFunction(()=>window.level?.()>.0001 && window.trace>0,null,{timeout:6000})
      const quiet = () => page.waitForFunction(()=>window.level?.()<1e-6,null,{timeout:3000})
      const control = (port,enabled) => page.waitForFunction(([port,enabled])=>{
        const n=window.patch?.nodes
        return n?.length===30 && n[port*10]===port && !!(n[port*10+5]&256)===enabled
      },[port,enabled],{timeout:4000})
      const play = async (on=true) => {
        await page.mouse.click(276,553)
        await control(0,on)
      }
      await play()
      await active()
      await shot('song-playing')
      await play(false)
      await quiet()
      await play()
      await active()
      await page.mouse.click(1120,533)
      await control(2,false)
      await quiet()
      await page.mouse.click(1120,533)
      await control(2,true)
      await active()
      await page.mouse.click(99,552)
      await control(0,false)
      await quiet()
      await shot('song-stopped')
      await play()
      await active()
      await page.waitForTimeout(2350)
      const saved=await page.evaluate(()=>localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith("computer/rack/"))))
      assert.ok(saved)
      writeFileSync('target/rack/song-profile.json',saved)
      await page.reload()
      await page.waitForFunction(()=>window.__fbStitchDebug?.wires.length===2)
      await page.waitForTimeout(500)
      await shot("song-restored")

      await page.mouse.click(600,120)
      await control(0,false)
      await control(2,true)
      await quiet()
      await play()
      await active()
      console.log('Song transport, scope, muted speaker, stop, restart and profile restore passed')
    } else if(vcv) {
      await page.waitForFunction(()=>window.__fbStitchDebug?.wires.length===22,null,{timeout:25000})
      await page.waitForTimeout(700)
      if(coreMidi) await (await import('./verify/devices.mjs')).coreMidi(page,shot)
      else if(devices) await devices.verify(page,shot)
      else if(process.argv.includes('--edit')) await (await import('./edit.mjs')).edit(page)
      else if(process.argv.includes('--matched')) {
        await page.keyboard.press('a')
        await page.waitForFunction(()=>window.patch?.links.length===88)
        const graph=await page.evaluate(()=>({nodes:Array.from(window.patch.nodes),links:Array.from(window.patch.links)}))
        await page.close()
        await (await import('./matched.mjs')).matched(browser,graph)
      }
      else if(process.argv.includes('--limits')) await (await import('./limits.mjs')).sweep(page)
      else {
        await shot('vcv-idle')
        for(const key of ["a","d","g"]) await page.keyboard.down(key)
        await page.waitForFunction(()=>window.level?.()>.001 && window.trace>0,null,{timeout:6000})
        await page.waitForTimeout(750)
        console.log("Rack starter",await page.evaluate(()=>[window.level(),window.trace,window.__fbStitchDebug.wires]))
        console.log('held',await page.evaluate(()=>[window.lit,window.level()]))
        await shot('vcv-live')
        const inputs=await page.evaluate(()=>({nodes:Array.from(window.patch.nodes),links:Array.from(window.patch.links)}))
        const {compare}=await import('./compare.mjs')
        compare(inputs)
        const patch=async (x,y,tx,ty,srcPin)=>{
          await page.mouse.move(x,y)
          await page.mouse.down()
          await page.mouse.move(tx,ty,{steps:10})
          await page.waitForTimeout(150)
          await page.mouse.up()
          await page.waitForFunction(pin=>{
            const wires=window.__fbStitchDebug.wires
            return wires.length===22 && wires.some(w=>w.srcPort===7 && w.srcPin===pin &&
              w.dstPort===0 && w.dstPin===36 && w.dstSocket===2)
          },srcPin,{timeout:4000})
        }
        // Substitute triangle for pulse on B, then patch backwards to restore it.
        await patch(702,465,758,355,19)
        await shot('vcv-rewired')
        if(process.argv.includes('--reload')){
          await page.waitForTimeout(1400)
          await page.reload()
          await page.waitForFunction(()=>window.__fbStitchDebug?.wires.length===22 &&
            window.__fbStitchDebug.wires.some(w=>w.srcPort===7 && w.srcPin===19 && w.dstPort===0 && w.dstPin===36))
          console.log('Rewired patch restored from the local profile')
          await shot('vcv-restored')
          const state=await page.evaluate(()=>localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith("computer/rack/"))))
          assert.ok(state)
          writeFileSync("target/rack/rewired.json",state)
          return
        }
        await patch(758,355,702,505,51)
        console.log('Indexed rewire and reverse drag passed')
        await page.keyboard.down("Space")
        for(const key of ["a","d","g"]) await page.keyboard.up(key)
        await page.waitForTimeout(500)
        console.log("sustain",await page.evaluate(()=>[window.lit,window.level()]))
        assert.equal(await page.evaluate(()=>window.lit),145)
        assert.ok(await page.evaluate(()=>window.level()>.001))
        await page.keyboard.up("Space")
        await page.waitForTimeout(2500)
        assert.equal(await page.evaluate(()=>window.lit),0)
        assert.ok(await page.evaluate(()=>window.level()<.001))
        console.log("VCV chord, scope, sustain and release passed")
        await page.keyboard.press("m")
        await page.waitForFunction(()=>window.midiDevice.onmidimessage!=null)
        await page.evaluate(()=>{
          for(const key of [61,66]) window.midiDevice.onmidimessage({data:[0x91,key,110]})
        })
        await page.waitForFunction(()=>window.lit===66 && window.level()>.001,null,{timeout:3000})
        await page.evaluate(()=>window.dispatchEvent(new Event("blur")))
        await page.waitForFunction(()=>window.lit===0 && window.level()<.00001,null,{timeout:3000})
        console.log("Web MIDI input fixture and blur passed")
        await page.evaluate(()=>{
          for(let i=0;i<80;i++) window.midiDevice.onmidimessage({data:[0x90+(i>>6),36+i%64,80]})
        })
        await page.waitForFunction(()=>window.voices>64 && window.level()>.001,null,{timeout:4000})
        const stats=await page.evaluate(()=>window.stats)
        console.log("Web active voices",stats)
        if(serial) assert.equal(stats.lanes,1)
        else if(await page.evaluate(()=>navigator.hardwareConcurrency>1)) assert.ok(stats.lanes>1)
        await page.evaluate(()=>window.dispatchEvent(new Event("blur")))
        await page.waitForFunction(()=>window.voices===0 && window.level()<.00001,null,{timeout:4000})
      }
    } else {
    await page.waitForFunction(()=>window.__fbStitchDebug?.wires.length===3,null,{timeout:12000})
    await page.waitForTimeout(400)
    await page.mouse.click(90,556)
    await page.waitForFunction(()=>window.level?.()>0.01 && window.trace>0,null,{timeout:6000})
    console.log('Live rack',await page.evaluate(()=>[window.level(),window.trace,window.__fbStitchDebug.slots.map(s=>s.appId)]))
    await shot("browser-live")
    await page.mouse.click(1162,492)
    await page.waitForTimeout(350)
    const silent=await page.evaluate(()=>window.level())
    assert.ok(silent<1e-6,"speaker mute did not silence the output: "+silent)
    await page.mouse.click(1162,492)
    await page.waitForFunction(()=>window.level?.()>.01,null,{timeout:3000})
    console.log("Speakers muted and resumed")
    await page.mouse.click(90,556)
    await page.waitForTimeout(2500)
    const stopped=await page.evaluate(()=>window.level())
    assert.ok(stopped<.001,'residual after stop '+stopped)
    console.log('Stop, delay tail',stopped)
    await page.mouse.click(90,556)
    await page.waitForFunction(()=>window.level?.()>.01,null,{timeout:3000})
    console.log("Restart passed")
    }
  }catch(err){
    if(page.isClosed()) throw err
    console.log(await page.evaluate(()=>[window.__fbStitchDebug,window.level?.(),window.trace,window.stats,Array.from(window.patch?.nodes??[]).slice(0,30)]))
    await shot("browser-failure")
    throw err
  }
}finally{await browser?.close();server.close()}
}
await verify()
