const version = x => typeof x === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const attemptKey = 'pinen:view-refresh';
const intervalMs = 30_000, quietMs = 3000, reloadCooldownMs = 120_000;

// No binding/version on a transitional deployment: leave the page alone.
export function viewRefresh({loaded, idle, beforeReload}) {
  if (!version(loaded)) return;
  let current, timer, leaving = false, focused = true, reloading = false;
  let lastActivity = performance.now();
  const foreground = () => !leaving && focused && !document.hidden;
  const safe = () => foreground() && !reloading &&
    performance.now()-lastActivity >= quietMs && idle();
  const touch = () => {lastActivity = performance.now();};
  async function check() {
    if (!safe() || current) return;
    const controller = current = new AbortController();
    const bound = setTimeout(()=>controller.abort(),8000);
    try {
      const res = await fetch('/view-version',{method:'HEAD',credentials:'same-origin',mode:'same-origin',
        redirect:'error',cache:'no-store',signal:controller.signal});
      const target = res.headers.get('X-Pinen-View-Version');
      if (current !== controller || controller.signal.aborted || res.status !== 204 || !version(target) || target === loaded || !safe()) return;
      // Persist deduplication across the reload; if storage is unavailable,
      // avoid auto-reload rather than risk a loop on split deployments.
      const previous = JSON.parse(sessionStorage.getItem(attemptKey) ?? '[]');
      const now = Date.now();
      if (!Array.isArray(previous) || previous.some(p=>p.from === loaded && p.to === target) ||
          now-(previous.at(-1)?.at ?? -Infinity) < reloadCooldownMs) return;
      sessionStorage.setItem(attemptKey,JSON.stringify([...previous.slice(-15),{from:loaded,to:target,at:now}]));
      reloading = true;
      beforeReload();
      location.reload();
    } catch { /* Version checks are best effort and never block the viewer. */ }
    finally { clearTimeout(bound); if (current === controller) current = undefined; }
  }
  function arm() {
    clearInterval(timer);
    if (foreground()) timer = setInterval(check,intervalMs);
  }
  // Returning is navigation, not update consent. Restart the idle poll on
  // foregrounding; never carry a version check (or its result) across it.
  function lifecycle(){current?.abort();arm();}
  for (const type of ['pointerdown','keydown','input','submit','wheel']) document.addEventListener(type,touch,true);
  document.addEventListener('visibilitychange',lifecycle);
  addEventListener('blur',()=>{focused=false;lifecycle();});
  addEventListener('focus',()=>{if(!focused){focused=true;lifecycle();}});
  addEventListener('pagehide',()=>{leaving=true;lifecycle();});
  addEventListener('pageshow',e=>{if(e.persisted){leaving=false;lifecycle();}});
  arm();
}
