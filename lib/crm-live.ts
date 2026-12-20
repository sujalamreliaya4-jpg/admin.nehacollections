import { crmRegions,crmStageNames } from "./crm.ts";
import type { getCrmDemoData } from "./crm.ts";
import type { AnalyticsSnapshot } from "./commerce-analytics.ts";

export function getCrmLiveData(analytics:Pick<AnalyticsSnapshot,"timeline"|"geography">|null):ReturnType<typeof getCrmDemoData>{
  const regions=crmRegions.map(region=>({...region,revenue:0,averageAge:0})),names=new Intl.DisplayNames(["en"],{type:"region"});
  const normalize=(value:string)=>value.toLowerCase().replace(/[^a-z]/g,"");
  let other=0;
  for(const country of analytics?.geography??[]){
    const region=regions.find(region=>region.countries.some(code=>normalize(country.country)===code||normalize(country.country)===normalize(names.of(code.toUpperCase())??"")));
    if(region)region.revenue+=country.revenuePaise/100;else other+=country.revenuePaise/100;
  }
  if(other)regions.push({region:"Other",revenue:other,averageAge:0,countries:[]});
  return {
    revenue:(analytics?.timeline??[]).map(day=>({period:day.date.slice(5),actual:day.capturedPaise/100,forecast:0})),
    pipeline:Object.entries(crmStageNames).map(([key,stage])=>({key:key as keyof typeof crmStageNames,stage,count:0,value:0,probability:0,averageAge:0})),
    geographic:regions,
    atRisk:[{reason:"Stalled",count:0,percentage:0,color:"#286cf0"},{reason:"Competitor",count:0,percentage:0,color:"#fa8f43"},{reason:"Budget",count:0,percentage:0,color:"#f3bd31"}],
    actions:[],leadVelocity:{total:0,percentageChange:0,sources:["Online Store","Facebook Ads","Referral"].map(name=>({name,count:0,percentageChange:0})),trend:[]},
    winRate:{winRate:0,target:0,totalDeals:0,wonDeals:0,cycleLength:0},
  };
}
