import { getVideoDraft } from "./db";
import { startDraftProcessing } from "./routers/editor";
const draftId=205,userId=15795;
const keys=["phaseone-1797969108842-0-97174215701b5c1eee0c7d77610de458b7133f365b9fc6cbeeb8dfab0e2111d0.mp4","phaseone-1797969108842-1-7fbf8fdb42e4e59009dcced4dcb9f1d82cbb683e6eb04afb29f17427ad205669.mp4"];
await startDraftProcessing(draftId,userId,keys);
for(let i=0;i<120;i++){ await new Promise(r=>setTimeout(r,10000)); const d:any=await getVideoDraft(draftId,userId); console.log(new Date().toISOString(),d?.status,JSON.stringify(d?.generationMetadata||{}).slice(0,300)); if(d && ["ready","failed","error","completed","draft","pending_review"].includes(d.status) && !(d.generationMetadata as any)?.processing) break; }
