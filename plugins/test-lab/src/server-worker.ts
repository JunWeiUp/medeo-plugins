import {server,capabilities,events} from '@one2x/medeo-plugin-sdk';
/** The test app only echoes authenticated bytes or returns its own health data.
 * It never evaluates requests as code or translates paths into filesystem IO. */
export function startLocalServerFixture(){
 let active=true,granted=false,pulling=false,again=false;
 async function pull(){
  if(!active)return;if(pulling){again=true;return}pulling=true;
  try{
   if(!granted){
    granted=!!(await capabilities.list()).find(c=>c.permission==='local_server')?.granted;
    if(!granted)return;
   }
   for(const listener of await server.list()){
    if(listener.status!=='running')continue;
    const ev=await server.events(listener.id);
    for(const request of ev.requests){
     const health=btoa(JSON.stringify({ok:true,provider:'medeo-local-server'}));
     try{await server.respond(listener.id,request.id,{status:200,content_type:request.path==='/health'?'application/json':'application/octet-stream',body_base64:request.path==='/health'?health:request.body_base64})}catch{/* Expired, revoked or stopped: never replay the request. */}
    }
   }
  }catch{granted=false;/* The grant may be absent or revoked. No request content is logged. */}
  finally{pulling=false;if(again){again=false;void pull()}}
 }
 // Driven by server and permissions signals — zero idle polling when not granted.
 const offServer=events.onSignal('server',pull);
 const offPerm=events.onSignal('permissions',()=>{granted=false;void pull()});
 void pull();
 return()=>{active=false;offServer();offPerm()};
}
