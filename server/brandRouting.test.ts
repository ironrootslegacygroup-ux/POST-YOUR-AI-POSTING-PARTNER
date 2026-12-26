import { describe, expect, it } from "vitest";
import { assertBrandRouting, assertFacebookPageBrand, assertInstagramBrand, classifyDraftBrand } from "./brandRouting";
const fbTruck={platform:"facebook",accountName:"Lady Lola Food Truck",accountHandle:"Lady Lola Food Truck"};
const igTruck={platform:"instagram",accountName:"Lady Lola Food Truck",accountHandle:"ladylola.foodtruck"};
const fbStore={platform:"facebook",accountName:"yourbestchoiceyetshop",accountHandle:"yourbestchoiceyetshop"};
const igStore={platform:"instagram",accountName:"Joey Martinez",accountHandle:"joeymartinez94"};
describe("brand routing",()=>{
 it("allows truck to Lady Lola only",()=>{expect(assertBrandRouting({generationMetadata:{brandRoute:"truck"}},[fbTruck,igTruck])).toBe("truck");});
 it("blocks truck to store accounts",()=>{expect(()=>assertBrandRouting({generationMetadata:{brandRoute:"truck"}},[fbStore])).toThrow(/Brand routing blocked/);expect(()=>assertBrandRouting({title:"Lady Lola food truck menu"},[igStore])).toThrow(/Brand routing blocked/);});
 it("allows store to yourbestchoiceyetshop and joeymartinez94 only",()=>{expect(assertBrandRouting({generationMetadata:{brandRoute:"store"}},[fbStore,igStore])).toBe("store");});
 it("blocks store to Lady Lola accounts",()=>{expect(()=>assertBrandRouting({generationMetadata:{niche:"Product Reviews"}},[fbTruck])).toThrow(/Brand routing blocked/);expect(()=>assertBrandRouting({caption:"Amazon gadget product review"},[igTruck])).toThrow(/Brand routing blocked/);});
 it("fails closed when brand is ambiguous or mixed",()=>{expect(()=>classifyDraftBrand({title:"New video"})).toThrow(/cannot determine/);expect(()=>classifyDraftBrand({caption:"Lady Lola meets yourbestchoiceyetshop"})).toThrow(/both/);});
 it("blocks other platforms and wrong Graph page or IG username",()=>{expect(()=>assertBrandRouting({generationMetadata:{brandRoute:"truck"}},[{platform:"tiktok",accountName:"Lady Lola Food Truck",accountHandle:"ladylola.foodtruck"}])).toThrow(/Brand routing blocked/);expect(()=>assertFacebookPageBrand("truck",{name:"yourbestchoiceyetshop"})).toThrow(/Brand routing blocked/);expect(()=>assertInstagramBrand("store","ladylola.foodtruck")).toThrow(/Brand routing blocked/);});
});
