import json,sys,collections
ev=json.load(open(f'real_{sys.argv[1]}.json',encoding='utf8'))
page=next(e for e in ev if e['name']=='phase:deal')['pid']; play=next(e for e in ev if e['name']=='phase:play')['ts']; deal=next(e for e in ev if e['name']=='phase:deal')['ts']
tn={(e['pid'],e['tid']):e['args']['name'] for e in ev if e['name']=='thread_name'}
marks=sorted((e['ts'],e['name']) for e in ev if e['pid']==page and e['name'].startswith('move:'))
spans=[];on=deal
for t,n in marks:
    if n=='move:on': on=t
    elif on is not None: spans.append((on,t)); on=None
spans=[s for s in spans if s[1]-s[0]>100000]
gm=[e for e in ev if e.get('ph')=='X' and tn.get((e['pid'],e['tid']))=='CrGpuMain' and e.get('dur',0)>0]
kinds=lambda n:'WebGL' if n=='WebGL' else 'raster' if n.startswith('RendererRaster') or n=='BrowserRasterWorker' else 'viz' if n in('SkiaOutputSurfaceImplOnGpu::FinishPaintCurrentFrame','SkiaOutputSurfaceImplOnGpu::SwapBuffers','SkiaOutputSurfaceImplOnGpu::FinishPaintRenderPass','Swap','SkiaOutputSurfaceImplOnGpu::PostSubmit') else None
K=[(e['ts'],e['ts']+e['dur'],kinds(e['name']),e['name']) for e in gm if kinds(e['name'])]
def within(a,b):
    c=collections.Counter()
    for s,t,k,_ in K:
        o=min(t,b)-max(s,a)
        if o>0: c[k]+=o/1000
    return {k:round(v,1) for k,v in c.items()}
disp=sorted(e['ts'] for e in ev if e['name']=='Display::FrameDisplayed')
for lab,sel in(('deal',lambda s:s[0]<play),('play',lambda s:s[0]>=play)):
    S=[s for s in spans if sel(s)]; L=sum(b-a for a,b in S)/16667
    if not S: continue
    tot=collections.Counter()
    for a,b in S:
        for k,v in within(a,b).items(): tot[k]+=v
    print(lab,'graphics process, ms per frame:',{k:round(v/L,1) for k,v in tot.items()})
    for i,(a,b) in enumerate(S):
        d=[t for t in disp if a-20000<=t<=b+20000]
        for x,y in zip(d,d[1:]):
            if y-x>21000:
                big=sorted(((e['dur']/1000,e['name']) for e in gm if e['ts']<y and e['ts']+e['dur']>x-17000 and e['dur']>5000 and e['name'] not in('RunTask','Scheduler::RunTask','GPUTask') and 'ThreadController' not in e['name']),reverse=True)
                print(f'  move {i} +{(y-a)/1000:.0f} gap {(y-x)/1000:.0f}:',within(x-17000,y),[f'{n[-34:]} {u:.0f}' for u,n in big[:5]])
