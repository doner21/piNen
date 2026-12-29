const slotStorage='pinen-notification-slot-v1';
const slotShape=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const pubShape=/^[A-Za-z0-9_-]{87}$/;
function publicBytes(value) {
  return Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
}
async function request(op,slot,extra={}) {
  const r=await fetch('/notifications',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'origin',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({op,slot,...extra}),signal:AbortSignal.timeout(7000)});
  if (!r.ok || !r.headers.get('Content-Type')?.startsWith('application/json')) throw new Error();
  return r.json();
}
import {relayNow} from './bots-wire.mjs';
export function notificationSettings({toggle,dialog,close,enable,disable,status,onOpen}) {
  let slot;
  try {const s=localStorage.getItem(slotStorage); if (slotShape.test(s)) slot=s;} catch {}
  const enabled=document.querySelector?.('meta[name="pinen-notifications"]')?.content === 'on';
  if (!enabled && !slot) return {busy:()=>false};
  toggle.hidden=false;
  let key,busy=false;
  const supported=Boolean(window.isSecureContext && navigator.serviceWorker && window.PushManager && window.Notification);
  const render=text=>{
    status.textContent=text;
    enable.disabled=busy || !key || !supported || Notification.permission==='denied';
    disable.disabled=busy || !slot;
    close.disabled=busy;
  };
  const registration=()=>navigator.serviceWorker.getRegistration(location.origin+'/');
  const sayOff='Alerts are off on this browser.';
  async function open() {
    if (dialog.open || busy) return;
    onOpen(); dialog.showModal();
    busy=true; key=undefined; render('Checking this browser…');
    let text;
    try {
      const info=await request('info',slot ?? null);
      if (enabled && pubShape.test(info.key)) key=info.key;
      const reg=supported && await registration();
      const sub=reg && await reg.pushManager.getSubscription();
      text=!supported ? 'This browser does not support alerts.' : Notification.permission==='denied' ?
        'Alerts are blocked in browser settings.' : sub && info.expires>relayNow() ?
          `Alerts are on until ${new Date(info.expires).toLocaleDateString()}.` : key ? sayOff : 'The alerts pilot is off.';
    } catch {text='Could not check alerts. You can still turn them off here if enabled.';}
    finally {busy=false; render(text);}
  }
  toggle.addEventListener('click',open);
  close.addEventListener('click',()=>{if (!busy) dialog.close();});
  dialog.addEventListener('cancel',e=>{if (busy) e.preventDefault();});
  dialog.addEventListener('close',()=>{if (!toggle.hidden) onOpen(false);});
  enable.addEventListener('click',async()=>{
    if (busy || !key || !supported || !dialog.open) return;
    busy=true; render('Waiting for browser permission…');
    let text, sub;
    try {
      if (await Notification.requestPermission() !== 'granted') {text='Permission not granted. No alert subscription was added.';return;}
      const reg=await navigator.serviceWorker.register('/notification-sw.js',{scope:'/',updateViaCache:'none'});
      await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(reject,8000))]);
      sub=await reg.pushManager.getSubscription();
      if (sub && sub.options.applicationServerKey && !publicBytes(key).every((v,i)=>v===new Uint8Array(sub.options.applicationServerKey)[i])) {
        if (!await sub.unsubscribe()) throw new Error();
        sub=undefined;
      }
      sub ??= await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicBytes(key)});
      const json=sub.toJSON(), next=crypto.randomUUID();
      localStorage.setItem(slotStorage,next); slot=next;
      const r=await request('on',slot,{key,endpoint:json.endpoint,p256dh:json.keys?.p256dh,auth:json.keys?.auth});
      if (!Number.isSafeInteger(r.expires) || r.expires <= relayNow()) throw new Error();
      text=`Alerts are on until ${new Date(r.expires).toLocaleDateString()}.`;
    } catch {text='Could not confirm alerts. Turn them off to cancel, or check again later.';}
    finally {busy=false; render(text);}
  });
  disable.addEventListener('click',async()=>{
    if (busy || !slot || !dialog.open) return;
    busy=true; render('Turning alerts off…');
    const remove=request('off',slot).then(r=>r.off === true,()=>false);
    let local=false;
    try {
      const reg=supported && await registration(), sub=reg && await reg.pushManager.getSubscription();
      local=!sub || await sub.unsubscribe();
      reg?.active?.postMessage('clear-pinen-notices');
    } catch {}
    const remote=await remove;
    if (local && remote) {
      try {localStorage.removeItem(slotStorage);} catch {}
      slot=undefined;
    }
    busy=false; render(local ? remote ? sayOff : 'Alerts are off here; the server setting was not confirmed.' :
      'Check browser notification permissions to turn alerts off here.');
  });
  return {busy:()=>busy};
}
