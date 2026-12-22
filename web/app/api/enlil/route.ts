import {currentRun} from "../../../lib/enlil-server.ts";
export const runtime="nodejs";
export async function GET(request:Request){
  const slice=await currentRun();
  if(!slice)return new Response(null,{status:503,headers:{"Retry-After":"600"}});
  const headers={"Cache-Control":"private, no-cache",ETag:'"'+slice.hash+'"',"X-SHA256":slice.hash,"Content-Type":"application/octet-stream"};
  if(request.headers.get("if-none-match")===headers.ETag)return new Response(null,{status:304,headers});
  return new Response(new Uint8Array(slice.bytes),{headers});
}
