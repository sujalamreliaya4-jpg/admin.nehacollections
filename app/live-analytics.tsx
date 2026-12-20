"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { ArrowDown, ArrowDownToLine, ArrowRight, ArrowUp, BarChart3, ChevronDown, ShoppingBag, UsersRound, Package, Pause, RefreshCw } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps } from "recharts";
import type { CustomerData } from "../lib/customers";
import type { Period } from "../lib/data";
import { averageOrderEstimates, averageOrderSeries, campaignSeed, categoryArcPath, categoryColors, money, newCustomerSeries, periodScale, returningCustomerSeries, sessionSeries, toCsv } from "../lib/data";
import { demoPoints } from "../lib/demo-analytics";
import { adminPreviewKey } from "../lib/admin-demo";
import { averageOrderTrend, percentageChange, returningCustomerTrend } from "../lib/dashboard-ui";
import useAnalytics from "./use-analytics";
import type { DashboardAnalytics } from "./use-analytics";
import useReducedMotion from "./use-reduced-motion";

type Point = { date: string; value: number; previous?: number };
const dateLabel = (date: string) => new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(date));
const average = (data: DashboardAnalytics | undefined | null) => data?.summary.paidOrders ? data.summary.capturedPaise / 100 / data.summary.paidOrders : 0;
const chartAxis = { axisLine: false, tickLine: false, tickMargin: 8 };
const chartMargin = { left: 0, right: 20, top: 10, bottom: 10 };
const compactMoney = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 1 }).format(value);

function SalesTooltip({ active, payload, label, currency = false }: TooltipContentProps & { currency?: boolean }) {
  if (!active || !payload?.length) return null;
  return <div className="sales-chart-tooltip"><strong>{label ? dateLabel(String(label)) : ""}</strong>{payload.map(item => <div key={String(item.dataKey)}><i style={{ background: item.color }} /><span>{item.name}</span><b>{currency ? money(Number(item.dataKey === "gap" ? item.payload.previous : item.value)) : Number(item.value).toLocaleString("en-IN")}</b></div>)}</div>;
}
function Change({ value, badge = false }: { value: number | null; badge?: boolean }) {
  return <span className={`change ${value !== null && value < 0 ? "negative" : ""} ${badge ? "change-badge" : ""}`}>
    {value === null ? "—" : <>{value < 0 ? <ArrowDown size={12} /> : <ArrowUp size={12} />}{Math.abs(value).toFixed(1)}%</>}
  </span>;
}

function TrendChart({ rows, comparison = false, customers = false }: { rows: Point[]; comparison?: boolean; customers?: boolean }) {
  const reduced = useReducedMotion();
  return <div className={`sales-chart ${customers ? "sales-customer-chart" : "sales-revenue-chart"}`} role="group" aria-label={customers ? "New and returning customer activity" : "Revenue across the selected period"}>
    <ResponsiveContainer width="100%" height="100%" minHeight={20} initialDimension={{ width: customers ? 400 : 800, height: customers ? 250 : 315 }}>
      <LineChart data={rows} margin={chartMargin} accessibilityLayer>
        <CartesianGrid vertical={false} />
        <XAxis {...chartAxis} dataKey="date" tickFormatter={dateLabel} minTickGap={24} />
        <YAxis {...chartAxis} width={customers ? 40 : 50} allowDecimals={!customers} tickFormatter={customers ? undefined : compactMoney} domain={customers ? [0, "auto"] : [(min: number) => Math.max(0, min - 300), "dataMax + 200"]} />
        <Tooltip content={props => <SalesTooltip {...props} currency={!customers} />} isAnimationActive={!reduced} />
        <Line type="linear" dataKey="value" name={customers ? "New Customers" : "Revenue"} stroke={customers ? "#05aed3" : "#286cf0"} strokeWidth={2} dot={rows.length === 1} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" />
        {comparison && <Line type="linear" dataKey="previous" name={customers ? "Returning Customers" : "Previous period"} stroke={customers ? "#00add147" : "#8c62ff"} strokeWidth={2} dot={rows.length === 1} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" />}
      </LineChart>
    </ResponsiveContainer>
  </div>;
}

function AverageChart({ rows, comparison, estimated }: { rows: Point[]; comparison: boolean; estimated: boolean }) {
  const reduced = useReducedMotion();
  return <div className="sales-chart sales-average-chart" role="group" aria-label="Daily average paid order value">
    <ResponsiveContainer width="100%" height="100%" minHeight={20} initialDimension={{ width: 400, height: 280 }}>
      <BarChart data={rows.map(row => ({ ...row, gap: Math.max(0, (row.previous ?? 0) - row.value) }))} margin={chartMargin} accessibilityLayer>
        <CartesianGrid vertical={false} />
        <XAxis {...chartAxis} dataKey="date" tickFormatter={dateLabel} minTickGap={24} />
        <YAxis {...chartAxis} width={50} tickFormatter={compactMoney} domain={estimated ? [0, "dataMax + 800"] : [0, "auto"]} />
        <Tooltip content={props => <SalesTooltip {...props} currency />} isAnimationActive={!reduced} cursor={{ fill: "var(--soft)" }} />
        <Bar dataKey="value" name="Actual" stackId={estimated ? "aov" : undefined} fill="#286cf0" barSize={10} radius={estimated && comparison ? 0 : [4, 4, 0, 0]} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" />
        {comparison && <Bar dataKey={estimated ? "gap" : "previous"} name={estimated ? "Estimated" : "Previous period"} stackId={estimated ? "aov" : undefined} fill="#05aed3" barSize={10} radius={[4, 4, 0, 0]} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" />}
      </BarChart>
    </ResponsiveContainer>
  </div>;
}

function TrafficChart({ rows }: { rows: Point[] }) {
  const reduced = useReducedMotion();
  return <div className="sales-chart sales-traffic-chart" role="group" aria-label="Daily demo website sessions">
    <ResponsiveContainer width="100%" height="100%" minHeight={20} initialDimension={{ width: 400, height: 150 }}>
      <BarChart data={rows} margin={chartMargin} accessibilityLayer>
        <XAxis dataKey="date" hide />
        <YAxis hide />
        <Tooltip content={SalesTooltip} isAnimationActive={!reduced} cursor={{ fill: "var(--soft)" }} />
        <Bar dataKey="value" name="Sessions" fill="var(--green)" radius={[4, 4, 0, 0]} maxBarSize={12} isAnimationActive={!reduced} animationDuration={1500} animationEasing="ease" />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}

function CategoryChart({ data, onCategory }: { data: NonNullable<DashboardAnalytics["categorySales"]>; onCategory?: (category: string) => void }) {
  const id = useId();
  const [active, setActive] = useState<string | null>(null);
  const total = data.reduce((sum, category) => sum + category.sales, 0);
  const selected = data.find(row => row.category === active);
  const animationKey = data.map(row => `${row.category}:${row.sales}`).join("|");
  let angle = 0;
  return <>
    <div className="donut-wrap"><div className="category-chart" onMouseLeave={() => setActive(null)}><svg className="donut" viewBox="0 0 200 200" role="img" aria-label={total ? `${total} paid sales by category` : "No category sales yet"}><defs><mask id={`${id}-reveal`} maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200"><path key={animationKey} className="category-reveal" d="M175,100 A75,75 0 1 0 25,100 A75,75 0 1 0 175,100" pathLength="1" fill="none" stroke="white" strokeWidth="34" strokeDasharray="1" /></mask></defs><circle cx="100" cy="100" r="75" fill="none" className="donut-track" strokeWidth="20" /><g mask={`url(#${id}-reveal)`}>{data.map((row, index) => {
      if (!row.sales) return null;
      const start = angle, end = start + row.sales / total * 360, gap = Math.min(1, (end - start) / 4); angle = end;
      return <path key={row.category} d={categoryArcPath(start + gap, end - gap)} fill={categoryColors[index % categoryColors.length]} fillRule="evenodd" className={`donut-slice${active === row.category ? " is-active" : ""}`} tabIndex={0} role="button" aria-label={`${row.category}: ${row.sales} sales`} aria-describedby={active === row.category ? `${id}-tooltip` : undefined} onMouseEnter={() => setActive(row.category)} onFocus={() => setActive(row.category)} onBlur={() => setActive(null)} onClick={() => onCategory?.(row.category)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onCategory?.(row.category); } }}><title>{`${row.category}: ${row.sales} sales`}</title></path>;
    })}</g></svg>{selected && <div className="category-tooltip" role="tooltip" id={`${id}-tooltip`} style={{left:"50%",top:"20%"}}><div><span><i className="dot" style={{background:categoryColors[data.indexOf(selected)%categoryColors.length]}} />{selected.category}</span><strong>{selected.sales.toLocaleString("en-IN")} sales</strong></div><small>{(selected.sales/total*100).toFixed(1)}% · {money(selected.revenuePaise/100)}</small></div>}</div></div>
    <div className="sales-category-table" role="region" aria-label="Category sales" tabIndex={0}><table className="category-table"><thead><tr><th>Category</th><th>Sales</th><th>Revenue</th></tr></thead><tbody>{data.map((row, index) => <tr key={row.category}><td><button onClick={() => onCategory?.(row.category)}><i className="dot" style={{ background: categoryColors[index % categoryColors.length] }} />{row.category}</button></td><td>{row.sales.toLocaleString("en-IN")}</td><td>{money(row.revenuePaise / 100)}</td></tr>)}</tbody></table></div>
  </>;
}

function DemoCampaigns({ period }: { period: Period }) {
  const [campaigns, setCampaigns] = useState(campaignSeed), [error, setError] = useState("");
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(adminPreviewKey) || "{}").campaigns;
      if (Array.isArray(saved) && saved.length === campaignSeed.length && saved.every((row, i) => row.name === campaignSeed[i].name && row.channel === campaignSeed[i].channel && row.spend === campaignSeed[i].spend && row.roas === campaignSeed[i].roas && ["Active", "Paused"].includes(row.status))) setCampaigns(saved);
    } catch { setError("Saved demo campaigns could not be loaded."); }
  }, []);
  const scale = periodScale[period];
  return <section className="card campaign-card"><div className="card-title"><div><h2>Top Performing Campaigns</h2><p className="muted caption">A little insight. A bigger impact.</p></div><button className="button" onClick={() => {
    const csv = toCsv([["Campaign", "Channel", "Spend (INR)", "ROAS", "Status", "Source"], ...campaigns.map(row => [row.name, row.channel, Math.round(row.spend * scale), row.roas, row.status, "Demo"])]);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), link = document.createElement("a"); link.href = url; link.download = "all-in-one-admin-demo-campaigns.csv"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }}><ArrowDownToLine size={16} />Export</button></div>{error && <p role="alert">{error}</p>}<div className="table-scroll"><table className="data-table campaign-table"><thead><tr><th>Campaign name</th><th>Channel</th><th>Spend</th><th>ROAS</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{campaigns.map((row, i) => <tr key={row.name}><td className="semibold">{row.name}</td><td><span className="campaign-channel"><img src={`/brands/${row.channel.toLowerCase()}.png`} alt="" width="20" height="20" />{row.channel}</span></td><td>{money(Math.round(row.spend * scale))}</td><td><span className="campaign-roas"><ArrowUp size={14} />{row.roas}<span className="muted">x</span></span></td><td><span className={`status ${row.status.toLowerCase()}`}><i />{row.status}</span></td><td><button className={`subtle-button campaign-action ${row.status === "Active" ? "is-pause" : "is-start"}`} aria-label={`${row.status === "Active" ? "Pause" : "Start"} ${row.name}`} onClick={() => {
    const next = campaigns.map((campaign, index) => index === i ? { ...campaign, status: campaign.status === "Active" ? "Paused" : "Active" } : campaign);
    try { const saved = JSON.parse(localStorage.getItem(adminPreviewKey) || "{}"); localStorage.setItem(adminPreviewKey, JSON.stringify({ ...saved, campaigns: next })); setCampaigns(next); setError(""); } catch { setError("Campaign changes could not be saved on this device."); }
  }}>{row.status === "Active" ? <><Pause size={16} aria-hidden="true" /><span>Pause</span></> : <><ArrowRight size={16} aria-hidden="true" /><span>Start</span></>}</button></td></tr>)}</tbody></table></div></section>;
}

export function SalesDashboardContent({ title, name, data, customers, categories, period, comparison, onPeriod, onComparison, onExport, onCategory, loading = false, error = "", onReload }: {
  title?: string; name: string; data: DashboardAnalytics | null; customers: CustomerData | null; categories: string[]; period: Period; comparison: boolean;
  onPeriod: (period: Period) => void; onComparison: () => void; onExport: () => void; onCategory?: (category: string) => void; loading?: boolean; error?: string; onReload: () => void;
}) {
  const rows = data?.timeline ?? [], previous = data?.previous;
  const demo = data?.source === "demo", scale = periodScale[period];
  const revenue = rows.map((day, i) => ({ date: day.date, value: day.capturedPaise / 100, previous: previous?.timeline[i]?.capturedPaise ? previous.timeline[i].capturedPaise / 100 : 0 }));
  const previousAverages=averageOrderTrend(previous,period);
  const averages=demo ? demoPoints(averageOrderSeries,period,new Date(data.asOf)).map((day,i)=>({...day,previous:demoPoints(averageOrderEstimates,period,new Date(data.asOf))[i]?.value??0})) : averageOrderTrend(data,period).map((day,i)=>({...day,previous:previousAverages[i]?.value??0}));
  const returning = returningCustomerTrend(customers, data);
  const returningCount = data && customers ? new Set(customers.logins.filter(login => login.at >= data.start && login.at <= data.asOf && customers.customers.some(customer => customer.id === login.customerId && customer.createdAt < data.start)).map(login => login.customerId)).size : 0;
  const categoryRows = (data?.categorySales ?? []).concat(categories.filter(category => !data?.categorySales?.some(row => row.category === category)).map(category => ({ category, sales: 0, revenuePaise: 0 })));
  const itemsPerOrder = (snapshot: DashboardAnalytics) => snapshot.summary.paidUnits === undefined ? null : snapshot.summary.paidOrders ? snapshot.summary.paidUnits / snapshot.summary.paidOrders : 0;
  const averageItems = data ? itemsPerOrder(data) : null;
  const previousItems = previous ? itemsPerOrder(previous) : null;
  const averageChange = demo ? 114.3 : data && previous ? percentageChange(average(data), average(previous)) : null;
  const segments = demo ? demoPoints(newCustomerSeries,period,new Date(data.asOf)).map((point,i)=>({...point,previous:demoPoints(returningCustomerSeries,period,new Date(data.asOf))[i]?.value??0})) : rows.map((day,i)=>({date:day.date,value:day.customers,previous:returning[i]??0}));
  return <div className="sales-dashboard" aria-busy={loading}>
    <div className="page-heading dashboard-heading"><div><h1>{title ?? `Hey, ${name}`}</h1><p>{data ? new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(data.asOf)) : "Loading dashboard…"}</p></div><div className="dashboard-controls"><label className="comparison-label">Comparison: <button role="switch" aria-checked={comparison} aria-label="Compare with previous period" className={`switch ${comparison ? "on" : ""}`} onClick={onComparison}><span /></button></label><label className="period-label">Time Range: <span className="select-wrap"><select aria-label="Time range" value={period} onChange={event => onPeriod(event.target.value as Period)}><option value="week">This Week</option><option value="month">This Month</option><option value="quarter">This Quarter</option><option value="year">This Year</option></select><ChevronDown size={14} /></span></label><button className="icon-button" disabled={loading} onClick={onReload} aria-label="Refresh dashboard"><RefreshCw size={17} /></button></div></div>
    {error && <div className="payment-error" role="alert"><span>{error}</span><button className="button" onClick={onReload}>Retry</button></div>}
    <div className="metrics-grid">{[
      { label: "Average Order Value", value: data ? money(average(data)) : "—", Icon: ShoppingBag, detail: "Per paid order · includes delivery", change: data && previous ? percentageChange(average(data), average(previous)) : undefined },
      { label: "Items per Order", value: averageItems === null ? "—" : averageItems.toFixed(1), Icon: Package, detail: "Average quantity per paid order", change: averageItems !== null && previousItems !== null ? percentageChange(averageItems, previousItems) : undefined },
      { label: "Average Revenue", value: demo ? money(period === "week" ? 3940 : period === "year" ? 4380 : 4177) : data ? money(average(data)) : "—", Icon: BarChart3, detail: "Per paid order", change: demo ? -3.2 : averageChange },
      { label: "Total Customers", value: data ? data.summary.customers.toLocaleString("en-IN") : "—", Icon: UsersRound, detail: "All saved customers", change: undefined },
    ].map(({ label, value, Icon, detail, change }) => <article className="metric" key={label}><div className="metric-content"><span className="metric-icon"><Icon size={21} strokeWidth={1.6} /></span><p>{label}</p><h2>{value}</h2></div><div className="metric-footer">{comparison && change !== undefined ? <><Change value={change} /><span>vs last period</span></> : <span>{demo ? "Current period" : detail}</span>}</div></article>)}</div>
    <div className="dashboard-grid">
      <section className="card revenue-card"><div className="card-title"><h2>Revenue &amp; Orders</h2><button className="subtle-button" onClick={onExport} disabled={!data} aria-label="Export revenue report"><ArrowDownToLine size={17} /></button></div><div className="chart-totals"><div><p>Total Revenue</p><div><strong>{data ? money(data.summary.capturedPaise / 100) : "—"}</strong>{comparison && data && previous && <Change value={percentageChange(data.summary.capturedPaise, previous.summary.capturedPaise)} badge />}</div></div><div><p>Total Orders</p><div><strong>{data ? (data.summary.totalOrders ?? data.summary.paidOrders).toLocaleString("en-IN") : "—"}</strong>{comparison && data && previous && <Change value={percentageChange(data.summary.totalOrders ?? data.summary.paidOrders, previous.summary.totalOrders ?? previous.summary.paidOrders)} badge />}</div></div></div><TrendChart rows={revenue} comparison={comparison} /></section>
      <section className="card categories-card"><div className="card-title"><h2>Top Selling Categories</h2></div><CategoryChart data={categoryRows} onCategory={onCategory} /></section>
      <section className="card average-card"><h2>Average Order Value</h2><div className="single-total"><strong>{demo ? money(period === "week" ? 845 : period === "year" ? 924 : 882) : data ? money(average(data)) : "—"}</strong>{comparison && <Change value={averageChange} badge />}</div><p className="muted caption">{demo ? "Avg. 2.4 items per transaction" : "Average value of confirmed paid orders"}</p><AverageChart rows={averages} comparison={comparison} estimated={demo} /></section>
      <section className="card segmentation-card"><h2>Customer Segmentation</h2><div className="segment-totals"><div><p>New Customers</p><strong>{data?.summary.newCustomers.toLocaleString("en-IN") ?? "—"}</strong></div><div><p>Returning Customers</p><strong>{demo ? Math.round(1773 * scale).toLocaleString("en-IN") : data ? returningCount.toLocaleString("en-IN") : "—"}</strong></div></div><TrendChart rows={segments} comparison customers /><div className="chart-legend"><span><i className="dot" />New Customers</span><span><i className="dot purple-dot" />Returning Customers</span></div></section>
      <section className="card traffic-card"><h2>Traffic Analysis</h2><div className="segment-totals"><div><p>Sessions</p><strong>{demo ? Math.round(11665 * scale).toLocaleString("en-IN") : "—"}</strong>{demo && comparison && <Change value={29.2} badge />}</div><div><p>Bounce Rate</p><strong>{demo ? "42.3%" : "—"}</strong>{demo && comparison && <Change value={2.1} badge />}</div></div>{demo ? <TrafficChart rows={demoPoints(sessionSeries, period, new Date(data.asOf))} /> : <div className="traffic-chart sales-unconnected-chart"><p className="muted caption">Website traffic not connected</p></div>}<div className="traffic-list">{["Direct", "Search", "Social", "Referral"].map((source,i) => <div key={source}><span><i className="dot" style={{background:categoryColors[i]}} />{source}</span><strong>{demo ? Math.round([4083,3266,2566,1750][i] * scale).toLocaleString("en-IN") : "—"}</strong>{demo && comparison && <Change value={[12.4,8.2,3.5,5.8][i]} />}</div>)}</div></section>
      {demo ? <DemoCampaigns period={period} /> : <section className="card campaign-card"><div className="card-title"><div><h2>Top Performing Campaigns</h2><p className="muted caption">A little insight. A bigger impact.</p></div><button className="subtle-button campaign-export" disabled aria-label="Export campaigns unavailable"><ArrowDownToLine size={17} /></button></div><div className="table-scroll"><table className="data-table campaign-table"><thead><tr><th>Campaign name</th><th>Channel</th><th>Spend</th><th>ROAS</th><th>Status</th></tr></thead><tbody><tr><td colSpan={5}><div className="sales-empty-campaigns"><strong>No campaign data yet</strong><p>Campaign performance will appear here when connected.</p></div></td></tr></tbody></table></div></section>}
    </div>
  </div>;
}

export default function LiveAnalytics({ title, name = "Admin", customers = null, categories = [], onCategory }: { title?: string; name?: string; customers?: CustomerData | null; categories?: string[]; onCategory?: (category: string) => void }) {
  const [period, setPeriod] = useState<Period>("month"), [comparison, setComparison] = useState(true);
  const { data, error, loading, reload } = useAnalytics(period);
  const filename = useMemo(() => `all-in-one-admin-${period}-report.csv`, [period]);
  function download() {
    if (!data) return;
    const csv = toCsv([["Date (UTC)", "Captured (INR)", "Refunded (INR)", "Paid orders", "New customers", "Source"], ...data.timeline.map(day => [day.date, day.capturedPaise / 100, day.refundedPaise / 100, day.orders, day.customers, data.source])]);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), link = document.createElement("a"); link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <SalesDashboardContent title={title} name={name} data={data} customers={customers} categories={categories} period={period} comparison={comparison} onPeriod={setPeriod} onComparison={() => setComparison(value => !value)} onExport={download} onCategory={onCategory} loading={loading} error={error} onReload={reload} />;
}
