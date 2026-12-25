import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { users } from "../drizzle/schema";
import { createVideoDraft, getDb, getVideoDraft } from "./db";
import { getUploadRoot } from "./storage";
import { startDraftProcessing } from "./routers/editor";
const names=["97174215701b5c1eee0c7d77610de458b7133f365b9fc6cbeeb8dfab0e2111d0.mp4","7fbf8fdb42e4e59009dcced4dcb9f1d82cbb683e6eb04afb29f17427ad205669.mp4"];
const db=await getDb(); if(!db) throw new Error("no db");
const rows=await db.select().from(users).where(eq(users.email,"joefrayesjasagus1@gmail.com")).limit(1);
const user=rows[0]; if(!user) throw new Error("user not found");
const stamp=Date.now(); const keys=names.map((n,i)=>`phaseone-${stamp}-${i}-${n}`);
keys.forEach((k,i)=>fs.copyFileSync(path.join(".data/test-media",names[i]),path.join(getUploadRoot(),k)));
const context="Phase-one retest edit. Food close-ups including egg on griddle. Manual baseline food average about 1151 views. Strong first-2-seconds hook, cut boring parts, fast pace, one caption line, CTA/end payoff. Do not post publicly.";
const draftId=await createVideoDraft({userId:user.id,title:"Phase-one retest edit - egg griddle food",status:"generating",targetPlatforms:["tiktok","instagram"],mediaKeys:keys,generationMetadata:{context,phaseOneTest:true,sourceFiles:names,type:"viral_clip",stage:"editing",mediaKeys:keys,processing:true,error:null}});
console.log(JSON.stringify({draftId,userId:user.id,keys}));
await startDraftProcessing(draftId,user.id,keys);
console.log("STARTED",draftId);

// POLL
for(let i=0;i<120;i++){await new Promise(r=>setTimeout(r,10000));const d=await getVideoDraft(draftId,user.id);console.log("POLL",i,d?.status,d?.videoUrl);if(["pending_review","failed","completed"].includes(d?.status||"")){console.log(JSON.stringify(d).slice(0,4000));break;}}
