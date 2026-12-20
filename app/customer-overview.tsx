"use client";

import { useId } from "react";
import { ArrowDown, ArrowUp, BadgeDollarSign, CloudDownload, Hexagon, Info, Sparkles, UserRoundPlus, UsersRound } from "lucide-react";
import type { Period } from "../lib/data";
import { getCustomerOverview } from "../lib/customers";
import type { CustomerData } from "../lib/customers";
import { customerCurve } from "../lib/customer-motion";
import { customerTrend, sparklineValues } from "../lib/dashboard-ui";

// shortcut: reference-shaped demo trends; use weekly aggregates when the website backend is connected.
const trends = [
  [20, 21, 21.5, 23, 25, 21, 20, 27, 33, 35],
  [35, 31, 27, 25, 27, 30, 28, 25, 24, 26, 30],
  [20, 23, 24, 24.5, 25, 27, 28, 29, 31, 36],
  [21, 27, 28, 24, 26, 31, 29, 27, 32, 35, 32],
];

export function SummarySparkline({ values }: { values: number[] }) {
  const id = useId();
  const path = customerCurve(sparklineValues(values), 90, 40);
  return (
    <svg className="customer-summary-sparkline" width="100" height="50" viewBox="0 0 100 50" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#286cf0" stopOpacity=".8" /><stop offset="75%" stopColor="#286cf0" stopOpacity="0" /></linearGradient></defs>
      <g transform="translate(5 5)"><g className="customer-summary-reveal"><path d={`${path} L90,40 L0,40 Z`} fill={`url(#${id})`} fillOpacity=".4" /><path d={path} fill="none" stroke="#286cf0" strokeWidth="2" /></g></g>
    </svg>
  );
}

export default function CustomerOverview({ data, period, onPeriod, onExport, onAddCustomer }: {
  data: CustomerData | null;
  period: Period;
  onPeriod?: (period: Period) => void;
  onExport: () => void;
  onAddCustomer: () => void;
}) {
  const overview = data ? getCustomerOverview(data, period) : null;
  const range = { week: "This week", month: "This month", quarter: "This quarter", year: "This year" }[period];
  const statistics = [
    { label: "Total Customer", value: overview?.total, icon: <UsersRound size={18} strokeWidth={1.7} />, down: false },
    { label: "New Customer", value: overview?.newCustomers, icon: <Sparkles size={18} strokeWidth={1.7} />, down: true },
    { label: "Order Revenue", value: overview?.revenue, icon: <BadgeDollarSign size={18} strokeWidth={1.7} />, down: false, currency: true },
    { label: "Referral", value: overview?.referrals, icon: <Hexagon size={18} strokeWidth={1.7}><circle cx="12" cy="12" r="4" /></Hexagon>, down: false },
  ];
  const dates = overview?.timeline.map(row => row.date.slice(0, 10)) ?? [];
  const series = data ? [customerTrend(data, dates, "total"), customerTrend(data, dates, "new"), overview?.timeline.map(row => row.revenue) ?? [], customerTrend(data, dates, "referrals")] : [[], [], [], []];
  return (
    <section className="customer-reference-overview" aria-label="Customer overview">
      <div className="customer-reference-heading">
        <h1>Customers</h1>
        <div className="customer-reference-actions">
          {onPeriod && <select className="button" aria-label="Customer period" value={period} onChange={event => onPeriod(event.target.value as Period)}>{["week", "month", "quarter", "year"].map(value => <option key={value} value={value}>This {value}</option>)}</select>}
          <button className="button" onClick={onExport} disabled={!data}><CloudDownload size={20} strokeWidth={1.65} />Export data</button>
          <button className="button primary" onClick={onAddCustomer} disabled={!data}><UserRoundPlus size={20} strokeWidth={1.65} />Add new</button>
        </div>
      </div>
      <div className="customer-summary-row">
        {statistics.map((statistic, index) => (
          <div className="customer-summary-item" key={statistic.label}>
            <div className="customer-summary-label">
              {statistic.icon}
              <span>{statistic.label}</span>
              <span className="customer-summary-info" tabIndex={0} aria-label={`${statistic.label}: ${range}.`}>
                <Info size={12} strokeWidth={1.7} />
                <span role="tooltip">{statistic.label === "Total Customer" ? "All customer accounts" : range}</span>
              </span>
            </div>
            <div className="customer-summary-bottom">
              <div className="customer-summary-value">
                <strong>{statistic.value === undefined ? "—" : statistic.currency ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(statistic.value) : statistic.value.toLocaleString("en-IN")}</strong>
                {data?.source === "demo" && (statistic.down ? <ArrowDown size={18} className="customer-summary-down" aria-label="Demo trend down" /> : <ArrowUp size={18} className="customer-summary-up" aria-label="Demo trend up" />)}
              </div>
              <SummarySparkline values={data?.source === "demo" ? trends[index] : series[index]} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
