import json,sys,collections
ev=json.load(open(f'real_{sys.argv[1]}.json',encoding='utf8'))
page=next(e for e in ev if e['name']=='phase:deal')['pid']; play=next(e for e in ev if e['name']=='phase:play')['ts']; deal=next(e for e in ev if e['name']=='phase:deal')['ts']
tn={(e['pid'],e['tid']):e['args']['name'] for e in ev if e['name']=='thread_name'}
pn={e['pid']:e['args']['name'] for e in ev if e['name']=='process_name'}
marks=sorted((e['ts'],e['name']) for e in ev if e['pid']==page and e['name'].startswith('move:'))
spans=[];on=deal
for t,n in marks:
    if n=='move:on': on=t
    elif on is not None: spans.append((on,t)); on=None
who=lambda e:f"{pn.get(e['pid'],'?').split('/')[0].split('.')[0][:12]}/{tn.get((e['pid'],e['tid']),'?')[:26]}"
# outermost tasks only, per thread
tasks=collections.defaultdict(list)
for e in ev:
    if e.get('ph')=='X' and e.get('dur',0)>0 and e['name'].endswith('RunTask'): tasks[(e['pid'],e['tid'])].append((e['ts'],e['ts']+e['dur'],e))
outer={}
for k,a in tasks.items():
    a.sort(key=lambda x:(x[0],-x[1])); end=-1; o=[]
    for s,t,e in a:
        if s>=end: o.append((s,t,e)); end=t
    outer[k]=o
def busy(a,b):
    r={}
    for k,o in outer.items():
        x=sum(max(0,min(t,b)-max(s,a)) for s,t,_ in o)/1000
        if x>0.3: r[who({'pid':k[0],'tid':k[1]})]=x
    return r
disp=sorted(e['ts'] for e in ev if e['name']=='Display::FrameDisplayed')
for label,sel in (('deal',lambda s:s[0]<play),('play',lambda s:s[0]>=play)):
    S=[s for s in spans if sel(s) and s[1]-s[0]>100000]; L=sum(b-a for a,b in S)/16667
    if not S: continue
    tot=collections.Counter(); wall=0
    for a,b in S:
        for k,v in busy(a,b).items(): tot[k]+=v
    G=[(y-x)/1000 for a,b in S for d in [[t for t in disp if a-20000<=t<=b+20000]] for x,y in zip(d,d[1:])]
    late=[g for g in G if g>21]; lost=sum(round(g/16.67)-1 for g in late)
    print(f'== {label}: {len(S)} moves, {L:.0f} frames due, {len(late)} hitches, {lost} frames lost, worst {max(G):.0f} ms; busy ms per frame:',{k:round(v/L,1) for k,v in tot.most_common(7) if v/L>.3})
    if '-v' not in sys.argv: continue
    for i,(a,b) in enumerate(S):
        d=[t for t in disp if a-20000<=t<=b+20000]; late=[((y-a)/1000,(y-x)/1000,x,y) for x,y in zip(d,d[1:]) if y-x>21000]
        ai=busy(a,b).get('Renderer/DedicatedWorker thread',0)
        print(f'  move {i}: {(b-a)/1000:.0f} ms, AI thread {ai:.0f} ms, late:',[f'+{t:.0f}ms gap {g:.0f}' for t,g,_,_ in late])
        for t,g,x,y in late: print('      during it:',{k:round(v) for k,v in sorted(busy(x,y).items(),key=lambda z:-z[1])[:6]})
if '-v' in sys.argv:
  rep=[e for e in ev if e['name']=='PipelineReporter' and e['pid']==page]
  print(len(rep),json.dumps(rep[len(rep)//2])[:500] if rep else '')
