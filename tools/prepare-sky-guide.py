"""Run from repository root with numpy and scipy. Inputs in .cache:
gaia0.csv: ESA Gaia Archive TAP CSV, MAXREC=1000000, ADQL
 SELECT source_id,ra,dec,pmra,pmdec,phot_g_mean_mag FROM gaiadr3.gaia_source
 WHERE phot_g_mean_mag<9.5
constellations.json and constellations.lines.json: ofrohn/d3-celestial/data.
eyes-stars-analysis/stars.[0-5].bin: pinned validation/eyes-stars.json files.
"""
import hashlib
from pathlib import Path
from collections import Counter
import numpy as np,json
from scipy.spatial import cKDTree
def xyz(ra,dec):
 a,d=np.deg2rad(ra),np.deg2rad(dec)
 return np.stack([np.cos(a)*np.cos(d),np.sin(a)*np.cos(d),np.sin(d)],axis=-1)
data=np.genfromtxt('.cache/gaia0.csv',delimiter=',',skip_header=1,usecols=(1,2,3,4,5))
ra,dec,pm,pd,g=data.T
tree=cKDTree(xyz(ra-16*np.nan_to_num(pm)/3.6e6/np.cos(np.deg2rad(dec)),dec-16*np.nan_to_num(pd)/3.6e6))
assert len(g)==294247
manifest=json.loads(Path("validation/eyes-stars.json").read_text())["files"][1:]
rows=[]
vectors=[]
for entry in manifest:
 f=Path(".cache/eyes-stars-analysis")/entry['file']
 assert hashlib.sha256(f.read_bytes()).hexdigest()==entry['sha256']
 stars=np.fromfile(f,offset=4,dtype='f4,f4,3u1,f4,f4,f4')
 a,b,c=[stars['f'+str(i)].astype(float) for i in [3,4,5]]
 w,q=.9791532214288992,.2031230389823101
 C,S=1-2*q*q,2*w*q
 p=np.stack([c,-a*C-b*S,-a*S+b*C],axis=1)
 p/=np.linalg.norm(p,axis=1)[:,None]
 d,i=tree.query(p,k=2)
 d*=206265
 # Conservative one-to-one candidates. Ambiguous blends retain NASA photometry.
 mask=(d[:,0]<3)&(d[:,1]>6)&(abs(stars["f0"]-g[i[:,0]])<1.6)
 rows.append([int(j) if ok else -1 for j,ok in zip(i[:,0],mask)])
 vectors.extend(p)
counts=Counter(j for layer in rows for j in layer)
layers={e["sha256"]:[int(round(g[j]*1000)) if j>=0 and counts[j]==1 else None for j in layer] for e,layer in zip(manifest,rows)}
def features(name):
 return json.loads(Path(".cache",name+".json").read_text(encoding="utf8"))["features"]
def direction(pair):
 return [round(float(v),7) for v in xyz(*pair)]
def cn(text):
 return text.translate(str.maketrans("寶鷹壇獵馬鯨魚圓規鴿髮烏鴉鵝劍龍爐雙鶴時鐘長蠍獅貓顯鏡蒼蠅極戶飛鳳繪羅盤網儀遠鵑處","宝鹰坛猎马鲸鱼圆规鸽发乌鸦鹅剑龙炉双鹤时钟长蝎狮猫显镜苍蝇极户飞凤绘罗盘网仪远鹃处"))
names=[]
for feature in features("constellations"):
 props=feature["properties"]
 names.append([direction(feature["geometry"]["coordinates"]),cn(props["zh"]),props["zh"],props["la"]])
edges=[]
sky=cKDTree(vectors)
def snap(pair):
 d,i=sky.query(xyz(*pair))
 return [round(float(v),7) for v in vectors[i]] if d<0.00015 else direction(pair)
for feature in features("constellations.lines"):
 for path in feature["geometry"]["coordinates"]:
  for a,b in zip(path,path[1:]):
   if a!=b: edges.append([snap(a),snap(b)])
assert len(set(n[-1] for n in names))==88
print(len(edges),sum(v is not None for layer in layers.values() for v in layer),sum(map(len,layers.values())))
Path("web/public/sky-guide-dr3.json").write_text(json.dumps(dict(names=names,edges=edges,layers=layers),ensure_ascii=False,separators=(",",":")),encoding="utf8")
