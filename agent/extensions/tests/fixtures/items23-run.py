"""Hidden nonwaiting model-free checks. launch FROZEN SOURCE TEST | check SCRATCH.
No inherited environment, credentials, provider calls or process control.
"""
from pathlib import Path
import ctypes as c
from ctypes import wintypes as w
import json, os, subprocess, sys, uuid, datetime as dt
k = c.WinDLL('kernel32', use_last_error=True)
k.OpenProcess.argtypes=[w.DWORD,w.BOOL,w.DWORD]; k.OpenProcess.restype=w.HANDLE
k.GetProcessTimes.argtypes=[w.HANDLE,*([c.POINTER(w.FILETIME)]*4)]
k.GetExitCodeProcess.argtypes=[w.HANDLE,c.POINTER(w.DWORD)]
k.CloseHandle.argtypes=[w.HANDLE]
def physical(value):
 p=Path(os.path.abspath(value))
 for q in [p,*p.parents]:
  s=q.lstat()
  if getattr(s,'st_file_attributes',0)&0x400 or q.is_file() and s.st_nlink!=1: raise ValueError('NONPHYSICAL')
 if os.path.normcase(str(p.resolve(strict=True)))!=os.path.normcase(str(p)): raise ValueError('NONCANONICAL')
 return p
def inspect(pid):
 h=k.OpenProcess(0x1000,False,pid)
 if not h:
  e=c.get_last_error()
  if e in (87,1168): return {'pid':pid,'state':'absent'}
  return {'pid':pid,'state':'unknown','reason':'identity-query-refused','winError':e}
 try:
  t=[w.FILETIME() for _ in range(4)]; code=w.DWORD()
  if not k.GetProcessTimes(h,*[c.byref(v) for v in t]) or not k.GetExitCodeProcess(h,c.byref(code)): raise c.WinError(c.get_last_error())
  return {'pid':pid,'filetime':(t[0].dwHighDateTime<<32)|t[0].dwLowDateTime,'state':'alive' if code.value==259 else 'ended'}
 finally:k.CloseHandle(h)
def put(root,name,data):
 with (root/name).open('x',encoding='utf-8') as f: json.dump(data,f,indent=2)
def launch(frozen,source,test):
 frozen,source,test=map(physical,[frozen,source,test])
 parent=physical('C:/Users/you/AppData/Local/Temp')
 root=parent/('items23-check-'+str(uuid.uuid4()))
 for p in [frozen,source,frozen.parent]:
  if root.is_relative_to(p) or p.is_relative_to(root): raise ValueError('OVERLAP')
 root.mkdir(exist_ok=False);physical(root)
 for name in ['home','home/roaming','home/config','home/data','agent','tmp','workspace']:(root/name).mkdir()
 env={'SystemRoot':'C:/Windows','WINDIR':'C:/Windows','ComSpec':'C:/Windows/System32/cmd.exe','PATHEXT':'.COM;.EXE;.BAT;.CMD',
 'ProgramFiles':'C:/Program Files','PATH':'C:/Program Files/Git/bin;C:/Program Files/Git/cmd;C:/Program Files/nodejs;C:/Windows/System32',
 'LOCALAPPDATA':'C:/Users/you/AppData/Local','APPDATA':str(root/'home/roaming'),'HOME':str(root/'home'),'USERPROFILE':str(root/'home'),
 'XDG_CONFIG_HOME':str(root/'home/config'),'XDG_DATA_HOME':str(root/'home/data'),'TEMP':str(root/'tmp'),'TMP':str(root/'tmp'),'TMPDIR':str(root/'tmp'),
 'PI_CODING_AGENT_DIR':str(root/'agent'),'PI_NODE_PATH':'C:/Program Files/nodejs/node.exe','PI_OFFLINE':'1','PI_SKIP_VERSION_CHECK':'1','PI_TELEMETRY':'0','JITI_FS_CACHE':'0',
 'ITEMS23_SCRATCH':str(root),'ITEMS23_SOURCE':str(source),'ITEMS23_FROZEN':str(frozen),'ROUND10_2_FROZEN':str(frozen)}
 node=physical('C:/Program Files/nodejs/node.exe')
 argv=[str(node),str(physical(Path(__file__).parent/'items23-supervisor.mjs')),str(test),str(frozen),str(root)]
 with (root/'stdout.log').open('xb') as out,(root/'stderr.log').open('xb') as err:
  p=subprocess.Popen(argv,cwd=root/'workspace',env=env,stdin=subprocess.DEVNULL,stdout=out,stderr=err,close_fds=True,creationflags=subprocess.CREATE_NO_WINDOW)
  put(root,'launch.json',{'supervisor':inspect(p.pid),'bridge':inspect(os.getpid()),'argv':argv})
 print(root)
def check(root):
 root=physical(root); data=json.loads((root/'tree.json').read_text()); launch=json.loads((root/'launch.json').read_text())
 generations=[]
 def collect(v):
  if isinstance(v,dict):
   if isinstance(v.get('pid'),int) and isinstance(v.get('born'),str):
    whole,frac=v['born'].rstrip('Z').split('.');d=dt.datetime.fromisoformat(whole)-dt.datetime(1601,1,1)
    generations.append({'pid':v['pid'],'filetime':(d.days*86400+d.seconds)*10000000+int(frac.ljust(7,'0'))})
   for x in v.values():collect(x)
  elif isinstance(v,list):
   for x in v:collect(x)
 collect(data);generations.extend([launch['supervisor'],launch['bridge']]);rows=[]
 for g in {(g['pid'],g['filetime']):g for g in generations}.values():
  now=inspect(g['pid']);rows.append({'original':g,'current':now,'settled':now['state'] in ['absent','ended'] or isinstance(now.get('filetime'),int) and now['filetime']!=g['filetime']})
 clean=data['tree']['status']=='clean' and data['tree']['nativeJob']['empty'] and data['tree']['nativeJob']['observerEnded'] and all(r['settled'] for r in rows)
 put(root,'outside.json',{'naturallyClosed':clean,'generations':len(rows),'rows':rows,'result':data['result']})
 print(json.dumps({'naturallyClosed':clean,'generations':len(rows),'result':data['result']}))
 if not clean: raise ValueError('CLOSURE_UNKNOWN')
if __name__=='__main__':
 if sys.argv[1]=='launch':launch(*sys.argv[2:])
 elif sys.argv[1]=='check':check(Path(sys.argv[2]))
 else:raise ValueError('launch | check')
