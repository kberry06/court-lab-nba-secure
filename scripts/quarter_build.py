"""Build Court Lab quarter snapshot from public SportsDataverse datasets. No credentials."""
import argparse,csv,datetime as dt,io,json,math,re,statistics as st,urllib.request,collections,itertools,pathlib,concurrent.futures
import pandas as pd
BASE='https://github.com/sportsdataverse/sportsdataverse-data/releases/download/'
URLS={'poss.parquet':'nba_stats_possessions/nba_possessions_{year}.parquet','stats_schedule.parquet':'nba_stats_schedules/nba_schedule_{year}.parquet','nba_schedule.csv':'espn_nba_schedules/nba_schedule_{year}.csv'}
T={'GS':'GSW','NO':'NOP','NY':'NYK','SA':'SAS','UTAH':'UTA','WSH':'WAS'}
def norm(t):return T.get(t,t)
def quant(v,p):
 v=sorted(v);i=(len(v)-1)*p;j=int(i);return v[j]+(v[min(j+1,len(v)-1)]-v[j])*(i-j)
def read_data(year,cache=None):
 def get(k):
  if cache:return (pathlib.Path(cache)/k).read_bytes()
  with urllib.request.urlopen(BASE+URLS[k].format(year=year),timeout=90) as r:return r.read()
 with concurrent.futures.ThreadPoolExecutor(3) as ex:b=dict(zip(URLS,ex.map(get,URLS)))
 return pd.read_parquet(io.BytesIO(b['poss.parquet'])),pd.read_parquet(io.BytesIO(b['stats_schedule.parquet'])),list(csv.DictReader(io.StringIO(b['nba_schedule.csv'].decode('utf-8-sig'))))
def build(year,cache=None):
 pos,sch,esp=read_data(year,cache)
 pp=pos[(pos.period.between(1,4)) & (pos.count_as_possession==True)].groupby(['game_id','offense_team_id','period']).size().to_dict()
 game_lookup={(str(r.game_date)[:10],str(r.home_team_abbreviation),str(r.away_team_abbreviation)):r for r in sch.itertuples() if r.season_type=='regular-season'}
 games=[];missing=[];future=[]
 for r in esp:
  if r['season_type']!='2' or 'championship' in r['notes_headline'].lower():continue
  a,b=norm(r['home_abbreviation']),norm(r['away_abbreviation']);date=r['game_date'];key=(date,a,b);s=game_lookup.get(key)
  if r['status_type_completed'].lower()!='true':
   if s is not None:future.append([date,a,b,r['game_id']])
   continue
  vals=[[int(float(x)) for x in re.findall(r"'value':\s*(\d+(?:\.\d+)?)",r[k])] for k in ['home_linescores','away_linescores']]
  if not s or any(len(v)<4 for v in vals) or any(sum(v)!=int(float(r[k])) for v,k in zip(vals,['home_score','away_score'])):missing.append([date,a,b,'score/schedule']);continue
  if int(s.home_pts)!=int(float(r['home_score'])) or int(s.away_pts)!=int(float(r['away_score'])):missing.append([date,a,b,'score crosscheck']);continue
  p=[[pp.get((s.game_id,tid,q),0) for q in range(1,5)] for tid in [s.home_team_id,s.away_team_id]]
  if any(not 10<=x<=40 for v in p for x in v):missing.append([date,a,b,'possessions']);continue
  games.append([date,r['game_id'],a,b,vals[0][:4],vals[1][:4],p[0],p[1]])
 games.sort();assert len({g[1] for g in games})==len(games)
 hist=collections.defaultdict(list); league=[];samples=[]
 W=[.5,.3,.2]
 def rates(rr,q,side,adj=False):
  if not rr:return 112.0
  if adj:return sum((r[side][q]/r[2+side][q]*100-r[4+side][q])*r[2+side][q] for r in rr)/sum(r[2+side][q] for r in rr)
  return sum(r[side][q] for r in rr)/sum(r[2+side][q] for r in rr)*100
 def lg():
  return [rates(league,q,0) for q in range(4)] if league else [112]*4
 def profile(rr,date):
  groups=[rr,rr[-10:],rr[-5:]]
  return dict(n=len(rr),last=rr[-1][6],raw=[[[st.mean(r[s][q] for r in g) for s in range(2)] for q in range(4)] for g in groups],
   pace=[[st.mean((r[2][q]+r[3][q])/2 for r in g) for q in range(4)] for g in groups],
   eff=[[[rates(g,q,s) for s in range(2)] for q in range(4)] for g in groups],
   adj=[[[rates(g,q,s,True) for s in range(2)] for q in range(4)] for g in groups])
 def rest(p,d):return max(0,(dt.date.fromisoformat(d)-dt.date.fromisoformat(p['last'])).days-1)
 def predict(a,b,L,m):
  w=[1,0,0] if m==0 else W;v=[]
  for q in range(4):
   if m<2:
    x=sum(k*(a['raw'][i][q][0]+b['raw'][i][q][1])/2 for i,k in enumerate(w));y=sum(k*(b['raw'][i][q][0]+a['raw'][i][q][1])/2 for i,k in enumerate(w))
   else:
    pace=sum(k*(a['pace'][i][q]+b['pace'][i][q])/2 for i,k in enumerate(w))
    if m==2:
     x=sum(k*(a['eff'][i][q][0]+b['eff'][i][q][1])/2 for i,k in enumerate(w));y=sum(k*(b['eff'][i][q][0]+a['eff'][i][q][1])/2 for i,k in enumerate(w))
    else:
     # residualized against pregame opponent ratings; shrink adjustments toward league.
     x=L[q]+.65*sum(k*(a['adj'][i][q][0]+b['adj'][i][q][1]) for i,k in enumerate(w));y=L[q]+.65*sum(k*(b['adj'][i][q][0]+a['adj'][i][q][1]) for i,k in enumerate(w))
    x*=pace/100;y*=pace/100
   v.extend([x,y])
  return v
 for date,gg in itertools.groupby(games,key=lambda g:g[0]):
  group=list(gg);L=lg();pending=[]
  for _,gid,a,b,v,w,p,r in group:
   A,B=hist[a],hist[b]
   if len(A)>=10 and len(B)>=10:
    aa,bb=profile(A,date),profile(B,date);actual=[i for pair in zip(v,w) for i in pair]
    samples.append(dict(date=date,id=gid,a=a,b=b,actual=actual,rest=[rest(aa,date),rest(bb,date)],pred=[predict(aa,bb,L,m) for m in range(4)]))
   # prior opponent offense/defense estimates, shrink small samples
   prior=lambda H,q,s:(rates(H,q,s)*len(H)+L[q]*8)/(len(H)+8)
   pending.append((a,b,[v,w,p,r,[prior(B,q,1) for q in range(4)],[prior(B,q,0) for q in range(4)],date],[w,v,r,p,[prior(A,q,1) for q in range(4)],[prior(A,q,0) for q in range(4)],date]))
  for a,b,rr,ss in pending:hist[a].append(rr);hist[b].append(ss);league.extend([rr,ss])
 if not samples:raise ValueError('No eligible games')
 cutoff='2026-12-10' if year==2027 else samples[int(len(samples)*.55)]['date']
 train=[s for s in samples if s['date']<cutoff];test=[s for s in samples if s['date']>=cutoff]
 # rest penalty learned only from calibration residual differences, shrink toward zero.
 rest_delta=[]
 for q in range(4):
  e=[(s['actual'][2*q+j]-s['pred'][3][2*q+j],s['rest'][j]==0) for s in train for j in range(2)]
  z=[a for a,b in e if b];o=[a for a,b in e if not b]
  rest_delta.append((st.mean(z)-st.mean(o))*len(z)/(len(z)+40) if z and o else 0)
 for s in samples:s['pred'].append([x+(rest_delta[i//2] if s['rest'][i%2]==0 else 0) for i,x in enumerate(s['pred'][3])])
 models=[]
 for m,name in enumerate(['Season only','Balanced raw','Quarter pace','Opponent adjusted','Opponent + rest']):
  err=lambda s,q:s['actual'][q*2]+s['actual'][q*2+1]-s['pred'][m][q*2]-s['pred'][m][q*2+1]
  resid=[[round(x-y,4) for x,y in zip(s['actual'],s['pred'][m])] for s in train]
  bounds=[[quant([err(s,q) for s in train],p) for p in [.1,.9]] for q in range(4)]
  mae=lambda rs:st.mean(abs(err(s,q)) for s in rs for q in range(4))
  models.append(dict(name=name,cal=mae(train),test=mae(test),coverage=100*st.mean(bounds[q][0]<=err(s,q)<=bounds[q][1] for s in test for q in range(4)),residuals=resid))
 result=dict(year=year,cutoff=games[-1][0],games=len(games),missing=missing,profiles={t:profile(H,games[-1][0]) for t,H in sorted(hist.items())},league=lg(),restDelta=rest_delta,models=models,calGames=len(train),testGames=len(test),testStart=cutoff,calBest=min(range(len(models)),key=lambda i:models[i]['cal']),future=sorted([r for r in future if r[0]>games[-1][0]])[:60],results=[[g[0],g[1],g[2],g[3],g[4],g[5]] for g in games])
 return result
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--year',type=int,default=2027);a.add_argument('--cache');a.add_argument('--output',default='public/quarter-lab-data.json');args=a.parse_args()
 d=build(args.year,args.cache)
 if len(d['profiles'])!=30 or d['games']<100:raise ValueError('Incomplete season dataset')
 def rounded(x):
  if isinstance(x,float):return round(x,5)
  if isinstance(x,list):return [rounded(v) for v in x]
  if isinstance(x,dict):return {k:rounded(v) for k,v in x.items()}
  return x
 d=rounded(d);p=pathlib.Path(args.output);p.parent.mkdir(parents=True,exist_ok=True);tmp=p.with_suffix('.tmp');tmp.write_text(json.dumps(d,separators=(',',':')));tmp.replace(p)
 print('Games',d['games'],'missing',len(d['missing']),'cal',d['calGames'],'holdout',d['testGames'],'rest',d['restDelta'])
 for m in d['models']:print(m['name'],round(m['cal'],3),round(m['test'],3),round(m['coverage'],2))
