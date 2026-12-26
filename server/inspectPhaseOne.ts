import { getVideoDraft } from "./db";
const d:any=await getVideoDraft(199,15795); const m=d.generationMetadata||{};
console.log(JSON.stringify({id:d.id,status:d.status,title:d.title,videoUrl:d.videoUrl,thumbnailUrl:d.thumbnailUrl,caption:d.caption,description:d.description,metaKeys:Object.keys(m),stage:m.stage,score:m.score,personalLayer:m.personalLayer,whyThisEdit:m.whyThisEdit,editPlan:m.editPlan,copy:m.copy,beats:m.beats,render:m.render,output:m.output},null,1).slice(0,9000)); process.exit(0);
