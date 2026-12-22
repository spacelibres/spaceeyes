import {spawn} from "node:child_process";
import {join} from "node:path";
import {pipeline} from "node:stream/promises";
import {Readable} from "node:stream";
import {createHash} from "node:crypto";
import {once} from "node:events";

type Run={date:string;url:string;size:number};
type Slice={run:Run;bytes:Buffer;hash:string};
const base="https://archive.data.noaa.gov/satellite-spaceweather/SWPC/Models/ENLIL/swpc_wsaenlil_bkg/";
export function newest(rows:{id:string;size_bytes:number}[],now:number):Run|undefined{
  const runs:Run[]=[];
  for(const row of rows){
    const match=/^swpc_wsaenlil_bkg_(\d{4})(\d{2})(\d{2})_0000\.tar\.gz$/.exec(row.id);
    if(!match||!Number.isSafeInteger(row.size_bytes)||row.size_bytes<=0||row.size_bytes>200_000_000)continue;
    const [,year,month,day]=match;
    const date=year+"-"+month+"-"+day;
    const age=now-Date.parse(date);
    if(age>=0&&age<5*86400000)runs.push({date,url:base+year+"/"+month+"/"+row.id,size:row.size_bytes});
  }
  return runs.sort((a,b)=>b.date.localeCompare(a.date))[0];
}

// Pipe only the named member into Rust. Never extract archive paths or persist raw data.
export async function convert(input:Readable,run:Run,signal:AbortSignal){
  const tar=spawn("tar",["-xOzf","-","./wsa_enlil.mrid00000000.suball.nc"],{signal});
  const bin=process.platform==="win32"?"enlil-pack.exe":"enlil-pack";
  const pack=spawn(join(process.cwd(),"bin",bin),[],{signal});
  const chunks:Buffer[]=[];
  let received=0;
  try{
    const [a,b]=await Promise.all([
      once(tar,"close"),once(pack,"close"),
      pipeline(input,async function*(stream){
        for await(const chunk of stream){
          received+=chunk.length;
          if(received>run.size)throw Error("ENLIL oversize");
          yield chunk;
        }
      },tar.stdin),pipeline(tar.stdout,pack.stdin),
      pipeline(pack.stdout,async stream=>{for await(const chunk of stream)chunks.push(chunk);})
    ]);
    const bytes=Buffer.concat(chunks);
    if(a[0]!==0||b[0]!==0||received!==run.size||bytes.length!==3894936||
       Number(bytes.readBigInt64LE())*1000!==Date.parse(run.date))throw Error("Invalid NOAA run");
    return {run,bytes,hash:createHash("sha256").update(bytes).digest("hex")};
  }finally{tar.kill();pack.kill();}
}

let cached:Slice|undefined;
let pending:Promise<void>|undefined;
let retry=0;
async function refresh(now:number){
  const iso=(t:number)=>new Date(t).toISOString().slice(0,19);
  const response=await fetch("https://www.ncei.noaa.gov/cloud-access/space-weather-portal/api/v1/files?sat=SWPC-Models&inst=ENLIL&prod=swpc_wsaenlil_bkg&start_time="+iso(now-3*86400000)+"&end_time="+iso(now),{cache:"no-store",signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("ENLIL index");
  const run=newest((await response.json()).data,now);
  if(!run||cached&&cached.run.date>=run.date)return;
  const signal=AbortSignal.timeout(180000);
  const file=await fetch(run.url,{signal,cache:"no-store",redirect:"error"});
  if(!file.ok||!file.body)throw Error("ENLIL archive");
  cached=await convert(Readable.fromWeb(file.body as import("node:stream/web").ReadableStream<Uint8Array>),run,signal);
}
export async function currentRun(){
  const now=Date.now();
  if(!pending&&now>=retry){
    retry=now+3600000;
    pending=refresh(now).catch(()=>{retry=now+600000;}).finally(()=>{pending=undefined;});
  }
  await pending;
  return cached;
}
