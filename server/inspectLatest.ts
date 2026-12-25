import { getDb } from "./db";
import { videoDrafts } from "../drizzle/schema";
import { desc } from "drizzle-orm";
const db=await getDb(); const rows=await db.select().from(videoDrafts).orderBy(desc(videoDrafts.id)).limit(5);
for(const d of rows as any[]) console.log(JSON.stringify({id:d.id,status:d.status,title:d.title,videoUrl:d.videoUrl,thumbnailUrl:d.thumbnailUrl,caption:d.caption,meta:d.generationMetadata}).slice(0,2500)); process.exit(0);
