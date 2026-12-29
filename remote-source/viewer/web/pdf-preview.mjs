// Local, canvas-only preview. No embedded document, scripts, forms, links or remote viewer.
export function previewPDF(entry,opener,allowed,outcome=()=>{}){
  if(!allowed()||entry.closePDF)return;
  const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
  const dialog=el('dialog'),bar=el('header'),title=el('strong',entry.name),viewport=el('div'),nav=el('footer'),status=el('output','Opening PDF…');
  dialog.className='pr-document';dialog.setAttribute('aria-label',entry.name);
  let task,doc,job,closed=false,busy=false,number=1,zoom=1,watch;
  function close(){
    if(closed)return;
    closed=true;clearInterval(watch);entry.closePDF=undefined;
    job?.cancel();task?.destroy().catch(()=>{});
    viewport.replaceChildren();dialog.close();dialog.remove();
    if(opener.isConnected&&allowed())opener.focus({preventScroll:true});
  }
  const live=()=>!closed&&dialog.open&&allowed()&&!document.hidden;
  function button(text,label,action){
    const b=el('button',text);b.type='button';b.setAttribute('aria-label',label);b.onclick=()=>live()?action():close();return b;
  }
  const prev=button('‹','Previous page',()=>render(number-1)),next=button('›','Next page',()=>render(number+1));
  const size=button('2×','Zoom page',()=>{zoom=zoom===1?2:1;size.textContent=zoom===1?'2×':'1×';render(number);});
  function controls(){
    prev.disabled=busy||!doc||number<=1;next.disabled=busy||!doc||number>=doc.numPages;size.disabled=busy||!doc;
  }
  function failed(){
    if(!live())return close();
    status.textContent=entry.downloadURL?'Preview unavailable. Use Save instead.':'Preview and Save are unavailable.';
    outcome(false);
  }
  async function render(n){
    if(!doc||busy||!live()||n<1||n>doc.numPages)return;
    busy=true;controls();status.textContent='Opening page…';
    try{
      const page=await doc.getPage(n);if(!live())return close();
      const {width,height}=page.getViewport({scale:1});
      const scale=Math.min(4096/width,4096/height,Math.sqrt(8000000/(width*height)),
        Math.min(2,devicePixelRatio)*zoom*Math.min(viewport.clientWidth/width,viewport.clientHeight/height));
      if(!Number.isFinite(scale)||scale<=0)throw Error();
      const view=page.getViewport({scale}),canvas=el('canvas');canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);
      canvas.setAttribute('aria-label',`Page ${n}`);
      job=page.render({canvas,viewport:view,annotationMode:0});await job.promise;job=null;
      if(!live())return close();
      number=n;viewport.classList.toggle('zoom',zoom>1);viewport.replaceChildren(canvas);viewport.scrollTo(0,0);
      status.textContent=`${number} / ${doc.numPages}`;outcome(true);page.cleanup();
    }catch{failed();}finally{busy=false;controls();}
  }
  bar.append(title,button('Back to chat','Close PDF',close));nav.append(prev,status,next,size);dialog.append(bar,viewport,nav);
  document.body.append(dialog);dialog.onclose=close;entry.closePDF=close;dialog.showModal();controls();
  watch=setInterval(()=>{if(!live())close();},250);
  (async()=>{
    const pdf=await import('./pdf.min.mjs');if(!live())return close();
    pdf.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.min.mjs',import.meta.url).href;
    const data=new Uint8Array(await entry.blob.arrayBuffer());if(!live())return close();
    task=pdf.getDocument({data,isEvalSupported:false,disableFontFace:true,useWasm:false,useWorkerFetch:false,
      enableXfa:false,maxImageSize:16777216,verbosity:0});
    task.onPassword=()=>{failed();void task.destroy().catch(()=>{});};
    doc=await task.promise;if(!live())return close();await render(1);
  })().catch(failed);
}
