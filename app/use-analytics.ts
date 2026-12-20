"use client";
import { useEffect,useState } from "react";
import { adminDemoMode } from "../lib/admin-demo";
import { getDemoAnalytics } from "../lib/demo-analytics";
import type { DashboardSnapshot } from "../lib/demo-analytics";
import type { Period } from "../lib/data";
export type DashboardAnalytics=DashboardSnapshot&{previous?:DashboardSnapshot};

export default function useAnalytics(period:Period){
  const [data,setData]=useState<DashboardAnalytics|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(true),[version,setVersion]=useState(0);
  useEffect(()=>{
    if(adminDemoMode){setData(getDemoAnalytics(period));setError("");setLoading(false);return;}
    const controller=new AbortController();setLoading(true);
    async function load(){try{
      const response=await fetch(`/api/admin/analytics?period=${period}&comparison=1`,{cache:"no-store",signal:controller.signal}),result=await response.json();
      if(!response.ok)throw new Error(result.error??"Could not load dashboard data.");
      if(result.source!=="database"||!result.summary||!Array.isArray(result.timeline))throw new Error("The dashboard response is invalid.");
      if(!controller.signal.aborted){setData(result);setError("");}
    }catch(error){if(!controller.signal.aborted)setError(error instanceof Error?error.message:"Could not load dashboard data.");}finally{if(!controller.signal.aborted)setLoading(false);}}
    void load();const timer=setInterval(load,30000);return()=>{controller.abort();clearInterval(timer);};
  },[period,version]);
  return {data,error,loading,reload:()=>setVersion(value=>value+1)};
}
