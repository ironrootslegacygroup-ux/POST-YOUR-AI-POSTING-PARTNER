import { describe, expect, it, vi } from "vitest";
import { detectOutliers, extractEyes, eyesGate, median, parseEyesResponse, profileRollup, promotionFor, summarizeAccounts } from "./outlierTracking";
const media=[10,12,11,13,12,100].map((likes,i)=>({id:i+1,accountHandle:"a",likeCount:likes,commentsCount:0,permalink:"https://x/"+i,caption:"c"}));
describe("outlier",()=>{
 it("median outlier configurable",()=>{expect(median([1,3,2])).toBe(2); const a=detectOutliers(media); expect(a[5].accountMedian).toBe(12); expect(a[5].isOutlier).toBe(true); expect(detectOutliers(media,{multiplier:10}).some(x=>x.isOutlier)).toBe(false);});
 it("promotion",()=>{const s=summarizeAccounts(detectOutliers(media)); expect(s[0].outlierCount).toBe(1); expect(s[0].promotion.tier).toBe("weekly"); expect(promotionFor({outlierCount:0,repeatStrongCount:2}).tier).toBe("weekly"); expect(promotionFor({outlierCount:3,repeatStrongCount:0}).tier).toBe("monthly");});
 it("eyes gated and parse",async()=>{expect(eyesGate({}).gated).toBe(true); const g=await extractEyes(media[5],{apiKey:""}); expect(g.extraction).toBeNull(); const payload={candidates:[{content:{parts:[{text:JSON.stringify({hookFirst3s:"h",pacing:"p",captions:"c",payoff:"pay",editingMechanics:["cut"]})}]}}]}; const f=vi.fn(async()=>({ok:true,json:async()=>payload})); const r=await extractEyes(media[5],{apiKey:"k",fetchFn:f as any}); expect(r.extraction?.hookFirst3s).toBe("h"); expect(()=>parseEyesResponse("{}")).toThrow();});
 it("rollup",()=>{const r=profileRollup(detectOutliers(media),"weekly","2026-W52"); expect(r[0].mediaCount).toBe(6); expect(r[0].outlierCount).toBe(1);});
});
