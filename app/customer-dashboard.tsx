"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps } from "recharts";
import { crmCurrency, crmStageNames, defaultCrmFilters, formatCrmMoney, getCrmDemoData, getCrmStages, toggleCrmStage } from "../lib/crm";
import type { CrmCurrency, CrmFilters, CrmPeriod, CrmStageKey } from "../lib/crm";
import { getCustomerOverview } from "../lib/customers";
import type { CustomerData } from "../lib/customers";
import CrmIcon from "./crm-icon";
import useReducedMotion from "./use-reduced-motion";
import worldLayers from "../lib/customer-world.json";
import { getCrmLiveData } from "../lib/crm-live";
import useAnalytics from "./use-analytics";

const teamMembers = [
  { id: "all", name: "All Team" },
  { id: "1", name: "Angelina Gotelli" }, { id: "2", name: "Jeremiah Minsk" },
  { id: "3", name: "Max Alexander" }, { id: "4", name: "Shannon Baker" },
  { id: "7", name: "Roberta Horton" }, { id: "9", name: "Camila Simmmons" }, { id: "10", name: "Earl Miles" },
];
const regionColors = ["#1d4ed8", "#2563eb", "#3b82f6", "#60a5fa", "#93c5fd", "#bfdbfe"];
const axis = { tickLine: false, axisLine: false, tickMargin: 8 };
const lineMargin = { left: 20, right: 20, top: 10, bottom: 10 };

function ChartTooltip({ active, payload, label }: TooltipContentProps) {
  if (!active || !payload?.length) return null;
  return <div className="ncrm-tooltip"><div className="ncrm-tooltip-label">{label}</div><div className="ncrm-tooltip-items">{payload.map((item) => <div key={String(item.dataKey)} className="ncrm-tooltip-item"><i style={{ background: item.color }} /><span>{item.name}</span><b>{Number(item.value).toLocaleString()}</b></div>)}</div></div>;
}

function TeamPicker({ value, onChange, disabled = false }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  const options = teamMembers.filter((member) => member.name.toLowerCase().includes(query.toLowerCase()));
  const selected = teamMembers.find((member) => member.id === value) ?? teamMembers[0];
  const choose = (id: string) => { onChange(id); setOpen(false); setQuery(""); };
  return <div className="ncrm-team-picker" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button className="ncrm-team-trigger" disabled={disabled} type="button" aria-expanded={open} aria-haspopup="listbox" aria-controls={id} onClick={() => { setOpen(!open); setQuery(""); setActive(0); }} onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive(0); } }}>
      {selected.id === "all" ? <CrmIcon name="profiles" size={20} /> : <img className="ncrm-team-avatar" src={`/team/${selected.id}.jpg`} width="24" height="24" alt="" />}<span>{selected.name}</span><ChevronDown size={16} />
    </button>
    {open && <div className="ncrm-team-menu"><label className="ncrm-team-search"><Search size={16} /><input autoFocus aria-label="Search team members" role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={options[active] ? `${id}-${options[active].id}` : undefined} value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive((current) => Math.max(0, Math.min(options.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)))); }
      if (event.key === "Enter" && options[active]) { event.preventDefault(); choose(options[active].id); }
    }} /></label><div id={id} role="listbox" aria-label="Team members">{options.map((member, index) => <button key={member.id} id={`${id}-${member.id}`} className={index === active ? "is-active" : ""} type="button" role="option" tabIndex={-1} aria-selected={member.id === value} onMouseEnter={() => setActive(index)} onClick={() => choose(member.id)}>{member.id === "all" ? <CrmIcon name="profiles" size={20} /> : <img className="ncrm-team-avatar" src={`/team/${member.id}.jpg`} width="24" height="24" alt="" />}<span>{member.name}</span>{member.id === value && <Check size={16} />}</button>)}{!options.length && <p>No team members found</p>}</div></div>}
  </div>;
}

export function CustomerConfiguration({ filters, onChange, customerData, onViewCustomers }: {
  filters: CrmFilters; onChange: (filters: CrmFilters) => void; customerData: CustomerData | null;
  onViewCustomers: (filter?: string) => void;
}) {
  const [error, setError] = useState("");
  const activity = customerData ? getCustomerOverview(customerData, filters.timeHorizon) : null;
  return <div className="ncrm-configuration">
    <section><h3>Time Horizon</h3><div className="ncrm-time-options">{(["week", "month", "quarter"] as CrmPeriod[]).map((period) => <button type="button" key={period} aria-pressed={filters.timeHorizon === period} className={filters.timeHorizon === period ? "is-selected" : ""} onClick={() => onChange({ ...filters, timeHorizon: period })}>{period[0].toUpperCase() + period.slice(1)}</button>)}</div></section>
    <section><h3>Team Filter</h3><TeamPicker disabled={customerData?.source === "live"} value={filters.teamSelection} onChange={(teamSelection) => onChange({ ...filters, teamSelection })} /></section>
    <section><h3>Pipeline Stages</h3><div className="ncrm-config-options">{(Object.entries(crmStageNames) as [CrmStageKey, string][]).map(([key, name]) => <label key={key}><input type="checkbox" checked={filters.pipelineStages[key]} onChange={() => { try { onChange(toggleCrmStage(filters, key)); setError(""); } catch (error) { setError(error instanceof Error ? error.message : "Stage could not be changed"); } }} />{name}</label>)}</div>{error && <p className="ncrm-config-error" role="alert">{error}</p>}</section>
    <section><h3>View Preferences</h3><div className="ncrm-config-options"><label><input type="checkbox" checked={filters.applyProbabilityWeighting} onChange={(event) => onChange({ ...filters, applyProbabilityWeighting: event.target.checked })} />Apply Probability Weighting</label><label><input type="checkbox" checked={filters.highlightStalledDeals} onChange={(event) => onChange({ ...filters, highlightStalledDeals: event.target.checked })} />Highlight Stalled Deals</label><label><input type="checkbox" disabled={customerData?.source === "live"} checked={filters.currency === "INR" || filters.currency === "EUR"} onChange={(event) => onChange({ ...filters, currency: event.target.checked ? "EUR" : "USD" })} />{customerData?.source === "live" ? "INR Currency" : "EUR Currency"}</label></div></section>
    <section className="ncrm-website-activity"><h3>Website Login Overview</h3><p>{customerData?.source === "live" ? "Authenticated customer activity" : "Demo data · Website not connected"}</p><button onClick={() => onViewCustomers("Signed in today")}><span>Signed in Today</span><strong>{activity?.signedInToday ?? "—"}</strong></button><button onClick={() => onViewCustomers("Online")}><span>Online Now</span><strong>{activity?.online ?? "—"}</strong></button><button onClick={() => onViewCustomers()}>View customers</button></section>
  </div>;
}

type CrmData = ReturnType<typeof getCrmDemoData>;

function Skeleton({ height, width = "100%", circle = false }: { height: number; width?: number | string; circle?: boolean }) {
  return <div className={`ncrm-skeleton ${circle ? "ncrm-skeleton-circle" : ""}`} style={{ height, width }} />;
}

function LoadingDashboard() {
  return <div className="ncrm-layout" role="status" aria-label="Loading CRM dashboard"><div className="ncrm-main">
    {[320, 370].map((height) => <section className="card ncrm-card ncrm-skeleton-card" key={height}><Skeleton height={12} width={160} /><Skeleton height={height} /></section>)}
    <div className="ncrm-lower-grid"><section className="card ncrm-card ncrm-skeleton-card"><Skeleton height={12} width={160} /><div className="ncrm-actions-skeleton">{Array.from({ length: 8 }, (_, index) => <div key={index}><Skeleton height={16} width={16} circle /><span><Skeleton height={12} width={120} /><Skeleton height={12} width={180} /></span><Skeleton height={12} width={50} /></div>)}</div></section><section className="card ncrm-card ncrm-skeleton-card"><Skeleton height={12} width={160} /><Skeleton height={20} width={100} /><div className="ncrm-skeleton-rows">{[0, 1, 2].map((index) => <div key={index}><Skeleton height={12} width={120} /><Skeleton height={12} width={50} /></div>)}</div><Skeleton height={250} /></section></div>
  </div><div className="ncrm-side"><section className="card ncrm-card ncrm-skeleton-card"><Skeleton height={12} width={160} /><Skeleton height={230} /><div className="ncrm-skeleton-rows">{Array.from({ length: 7 }, (_, index) => <div key={index}><Skeleton height={12} width={120} /><Skeleton height={12} width={50} /></div>)}</div></section><section className="card ncrm-card ncrm-skeleton-card"><Skeleton height={12} width={160} /><Skeleton height={20} width={100} /><Skeleton height={32} /><div className="ncrm-skeleton-rows">{[0, 1, 2].map((index) => <div key={index}><Skeleton height={12} width={120} /><Skeleton height={12} width={50} /></div>)}</div></section><section className="card ncrm-card ncrm-skeleton-card"><Skeleton height={12} width={160} /><div className="ncrm-gauge-skeleton"><Skeleton height={190} width={190} circle /></div><div className="ncrm-skeleton-rows">{[0, 1, 2, 3].map((index) => <div key={index}><Skeleton height={12} width={120} /><Skeleton height={12} width={50} /></div>)}</div></section></div></div>;
}

function GeographicDistribution({ data, filters }: { data: CrmData; filters: CrmFilters }) {
  const id = useId();
  const [tooltip, setTooltip] = useState<{ country: string; region: string; value: number; x: number; y: number } | null>(null);
  const regions = data.geographic.map((region, index) => ({ ...region, color: filters.highlightStalledDeals && region.averageAge > 30 ? region.averageAge > 45 ? "#dc2626" : "#ea580c" : regionColors[index] }));
  const countries = new Map<string, typeof regions[number]>();
  for (const region of regions) for (const country of region.countries) countries.set(country, region);
  return <section className="card ncrm-card ncrm-geography"><h2>Geographic Distribution</h2><div className="ncrm-map-container">
    <svg className="ncrm-world" viewBox="0 0 1009.6727 665.96301" role="img" aria-label="World geographic revenue distribution">
      <defs><pattern id={`${id}-default`} width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="4" fill="var(--ncrm-map-default)" /></pattern>{regions.map((region, index) => <pattern key={region.region} id={`${id}-${index}`} width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="4" fill={region.color} /></pattern>)}</defs>
      {worldLayers.map((layer) => { const region = countries.get(layer.id); const index = region ? regions.findIndex((item) => item.region === region.region) : -1; return <path key={layer.id} d={layer.d} fill={`url(#${id}-${index < 0 ? "default" : index})`} className="ncrm-country" tabIndex={region ? 0 : -1} aria-label={region ? `${layer.name}, ${region.region}, ${formatCrmMoney(crmCurrency(region.revenue, filters.currency), filters.currency)}` : layer.name} onMouseEnter={(event) => { if (region) setTooltip({ country: layer.name, region: region.region, value: region.revenue, x: event.clientX + 12, y: event.clientY + 12 }); }} onMouseMove={(event) => setTooltip((current) => current ? { ...current, x: event.clientX + 12, y: event.clientY + 12 } : null)} onMouseLeave={() => setTooltip(null)} onFocus={(event) => { if (region) { const rect = event.currentTarget.getBoundingClientRect(); setTooltip({ country: layer.name, region: region.region, value: region.revenue, x: rect.x + rect.width / 2 + 12, y: rect.y + 12 }); } }} onBlur={() => setTooltip(null)} />; })}
    </svg>
  </div><div className="ncrm-region-table"><div className="ncrm-region-heading"><span>REGION</span><span>REVENUE</span></div>{regions.map((region) => <div className="ncrm-region-row" key={region.region}><span><i style={{ background: region.color }} />{region.region}</span><strong>{formatCrmMoney(crmCurrency(region.revenue, filters.currency), filters.currency)}</strong></div>)}</div>
    {tooltip && <div className="ncrm-map-tooltip" role="tooltip" style={{ left: tooltip.x, top: tooltip.y }}><strong>{tooltip.country}</strong><span>{tooltip.region}</span><b>{formatCrmMoney(crmCurrency(tooltip.value, filters.currency), filters.currency)}</b></div>}
  </section>;
}

function RevenueChart({ data, currency, reduced, live = false }: { data: CrmData; currency: CrmCurrency; reduced: boolean; live?: boolean }) {
  const rows = data.revenue.map((row) => ({ ...row, actual: crmCurrency(row.actual, currency), forecast: crmCurrency(row.forecast, currency) }));
  return <section className="card ncrm-card"><h2>Revenue Performance</h2><div className="ncrm-chart ncrm-revenue-chart"><ResponsiveContainer width="100%" height="100%" minHeight={20} initialDimension={{ width: 1000, height: 200 }}><LineChart data={rows} margin={lineMargin} accessibilityLayer>
    <CartesianGrid vertical={false} /><XAxis {...axis} dataKey="period" /><YAxis domain={["auto", "auto"]} hide={false} width={40} tickFormatter={(value: number) => formatCrmMoney(value, currency)} /><Tooltip content={ChartTooltip} isAnimationActive={!reduced} />
    <Line type="natural" dataKey="actual" name="Actual Revenue" stroke="#286cf0" strokeWidth={2} dot={false} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" />{!live && <Line type="natural" dataKey="forecast" name="Forecasted Revenue" stroke="#00c27f" strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" />}
  </LineChart></ResponsiveContainer></div></section>;
}

function PipelineFunnel({ data, filters, reduced, live = false }: { data: CrmData; filters: CrmFilters; reduced: boolean; live?: boolean }) {
  const id = useId();
  const stages = getCrmStages(data, filters);
  return <section className="card ncrm-card ncrm-pipeline"><h2>Pipeline Funnel</h2><div className="ncrm-pipeline-body"><div className="ncrm-stage-overlay" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>{stages.map((stage, index) => <div className="ncrm-stage" key={stage.key}><div className="ncrm-stage-label"><span>{stage.stage}</span>{!live && index > 0 && stage.conversionRate < 100 && <span className="ncrm-stage-change">{stage.conversionRate.toFixed(1)}%</span>}</div><div className="ncrm-stage-values"><strong>{live ? "—" : stage.count.toLocaleString()}</strong><span>{live ? "—" : `${filters.currency === "EUR" ? "€" : "$"}${(stage.value / 1000).toFixed(0)}K`}</span></div></div>)}</div><div className="ncrm-chart ncrm-funnel-chart">{live ? <div className="sales-card-empty">No CRM pipeline records yet.</div> : <ResponsiveContainer width="100%" height="100%" minHeight={20} initialDimension={{ width: 1000, height: 200 }}><ComposedChart data={stages}><defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="0">{stages.map((stage, index) => <stop key={stage.key} offset={`${index / Math.max(1, stages.length - 1) * 100}%`} stopColor={stage.color} />)}</linearGradient></defs><YAxis dataKey="stage" hide /><Area type="monotone" dataKey="count" stroke="#286cf0" fill={`url(#${id})`} fillOpacity={1} strokeWidth={2} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" /></ComposedChart></ResponsiveContainer>}</div></div></section>;
}

function LeadVelocity({ data, reduced, onReport, live = false }: { data: CrmData; reduced: boolean; onReport: () => void; live?: boolean }) {
  return <section className="card ncrm-card ncrm-lead-card"><div className="ncrm-lead-heading"><h2>Lead velocity</h2><button className="button" onClick={onReport} disabled={live} title={live ? "No lead source connected" : undefined}>View report</button></div><div className="ncrm-lead-total"><strong>{live ? "—" : data.leadVelocity.total}</strong>{!live && <span className="ncrm-growth-tag"><CrmIcon name="arrowUp" size={12} />{data.leadVelocity.percentageChange}%</span>}</div><div className="ncrm-lead-sources">{data.leadVelocity.sources.map((source) => <div key={source.name}><span>{source.name}</span><strong>{live ? "—" : `${source.count} leads`}</strong>{!live && <span className={source.percentageChange < 0 ? "ncrm-shrink" : "ncrm-grow"}>{source.percentageChange < 0 ? <CrmIcon name="arrowDown" size={14} /> : <CrmIcon name="arrowUp" size={14} />}{Math.abs(source.percentageChange).toFixed(1)}%</span>}</div>)}</div><div className="ncrm-chart ncrm-lead-chart">{live ? <div className="sales-card-empty">No lead source connected.</div> : <ResponsiveContainer width="100%" height="100%" minHeight={20} initialDimension={{ width: 1000, height: 200 }}><LineChart data={data.leadVelocity.trend} margin={lineMargin} accessibilityLayer><CartesianGrid vertical={false} /><XAxis {...axis} dataKey="period" tick={{ fontSize: 11, fill: "#9ca3af" }} /><YAxis domain={["auto", "auto"]} hide /><Tooltip content={ChartTooltip} isAnimationActive={!reduced} /><Line type="linear" dataKey="count" stroke="#286cf0" strokeWidth={2} dot={false} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" /></LineChart></ResponsiveContainer>}</div></section>;
}

function WinRate({ data, live = false }: { data: CrmData; live?: boolean }) {
  const { winRate, target, totalDeals, wonDeals, cycleLength } = data.winRate;
  const circumference = 2 * Math.PI * 47;
  const path = "M50,50 m0,47 a47,47 0 1 1 0,-94 a47,47 0 1 1 0,94";
  const color = winRate >= target ? "#00a85b" : winRate >= target * .9 ? "#f59e0b" : "#eb4137";
  return <section className="card ncrm-card ncrm-win-card"><h2>Win Rate</h2><div className="ncrm-win-gauge"><div className="ncrm-gauge"><svg viewBox="0 0 100 100" role="img" aria-label={live ? "No CRM deal results recorded" : `${winRate.toFixed(1)} percent win rate`}><path d={path} strokeWidth="6" fillOpacity="0" className="ncrm-gauge-trail" style={{ strokeDasharray: `${circumference - 120}px ${circumference}px`, strokeDashoffset: "-60px" }} /><path d={path} strokeWidth="6" fillOpacity="0" strokeLinecap="round" stroke={color} className="ncrm-gauge-progress" style={{ strokeDasharray: `${winRate / 100 * (circumference - 120)}px ${circumference}px`, strokeDashoffset: "-60px" }} /></svg><div><strong>{live ? "—" : `${winRate.toFixed(1)}%`}</strong><span>Win Rate</span></div></div></div><div className="ncrm-win-details">{[
    { label: "Won Deals", value: wonDeals, icon: "trophy" as const }, { label: "Total Deals", value: totalDeals, icon: "sum" as const }, { label: "Target", value: `${target.toFixed(0)}%`, icon: "flag" as const }, { label: "Cycle Length", value: `${cycleLength} days`, icon: "watch" as const },
  ].map(({ label, value, icon }) => <div key={label}><span><CrmIcon name={icon} size={18} />{label}</span><strong>{live ? "—" : value}</strong></div>)}</div></section>;
}

export default function CustomerDashboard({ data, filters = defaultCrmFilters, onConfigure, onReport }: {
  data: CustomerData | null; filters?: CrmFilters; onConfigure: () => void; onReport: () => void;
}) {
  const reduced = useReducedMotion();
  const live = data?.source !== "demo";
  const analytics = useAnalytics(filters.timeHorizon);
  const snapshot = data?.asOf;
  const crm = useMemo(() => live ? getCrmLiveData(analytics.data) : getCrmDemoData(filters.timeHorizon, filters.teamSelection, snapshot ? new Date(snapshot) : new Date(0)), [live, analytics.data, filters.timeHorizon, filters.teamSelection, snapshot]);
  const [completed, setCompleted] = useState<string[]>([]);
  const loadKey = `${filters.timeHorizon}:${filters.teamSelection}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setLoadedKey(loadKey), 500);
    return () => clearTimeout(timer);
  }, [loadKey]);
  useEffect(() => setCompleted([]), [filters.timeHorizon, filters.teamSelection]);
  const now = snapshot ? Date.parse(snapshot) : 0;
  const actions = crm.actions.filter((action) => Math.ceil((Date.parse(action.dueDate) - now) / 86400000) <= (filters.timeHorizon === "week" ? 7 : filters.timeHorizon === "month" ? 30 : 90));
  return <div className="ncrm-dashboard" aria-label="CRM dashboard">
    <div className="ncrm-heading"><div><h1>CRM Dashboard</h1><p>Real-time insights into sales and summary</p></div><button className="button ncrm-configure" onClick={onConfigure}><CrmIcon name="settings" size={20} /><span>Configure</span></button></div>
    {analytics.error && live && <div className="payment-error" role="alert"><span>{analytics.error}</span><button className="button" onClick={analytics.reload}>Retry</button></div>}
    {loadedKey !== loadKey || live && analytics.loading && !analytics.data ? <LoadingDashboard /> : <div className="ncrm-layout"><div className="ncrm-main">
      <PipelineFunnel live={live} data={crm} filters={filters} reduced={reduced} />
      <RevenueChart live={live} data={crm} currency={live ? "INR" : filters.currency} reduced={reduced} />
      <div className="ncrm-lower-grid"><section className="card ncrm-card ncrm-actions-card"><h2>Actions List</h2><div className="ncrm-actions-list">{!actions.length && <div className="sales-card-empty">No CRM actions assigned.</div>}{actions.map((action) => <div className="ncrm-action" key={action.id}><input type="checkbox" aria-label={`Complete ${action.title}`} checked={completed.includes(action.id)} onChange={() => setCompleted((current) => current.includes(action.id) ? current.filter((id) => id !== action.id) : [...current, action.id])} /><div className={completed.includes(action.id) ? "ncrm-completed" : ""}><strong>{action.title}</strong><p>{action.description}</p></div><span className="ncrm-priority"><i style={{ background: action.priority === "urgent" ? "#eb4137" : action.priority === "medium" ? "#f59e0b" : "#00a85b" }} />{action.priority}</span></div>)}</div></section><LeadVelocity live={live} data={crm} reduced={reduced} onReport={onReport} /></div>
    </div><div className="ncrm-side"><GeographicDistribution data={crm} filters={live ? { ...filters, currency: "INR" } : filters} /><section className="card ncrm-card ncrm-risk"><h2>At-Risk Deals</h2><div className="ncrm-risk-segments" aria-hidden="true">{crm.atRisk.map((reason) => <div key={reason.reason} style={{ width: `${reason.percentage}%` }}>{Array.from({ length: Math.max(1, Math.round(reason.percentage / 2)) }, (_, index) => <i key={index} style={{ background: reason.color }} />)}</div>)}</div><div className="ncrm-risk-total"><strong>{live ? "—" : crm.atRisk.reduce((sum, reason) => sum + reason.count, 0)}</strong><span>Total at risk deals</span></div><div className="ncrm-risk-reasons">{crm.atRisk.map((reason) => <div key={reason.reason}><span><i style={{ background: reason.color }} />{reason.reason}</span><span>{live ? "—" : `${reason.count} Deals`}</span><b>{live ? "—" : `${reason.percentage.toFixed(0)}%`}</b></div>)}</div></section><WinRate live={live} data={crm} /></div></div>}
  </div>;
}
