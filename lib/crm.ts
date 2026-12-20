export type CrmPeriod = "week" | "month" | "quarter";
export type CrmCurrency = "USD" | "EUR" | "INR";
export const crmStageNames = {
  prospecting: "Prospecting",
  qualified: "Qualified",
  negotiation: "Negotiation",
  closedWon: "Closed Won",
} as const;
export type CrmStageKey = keyof typeof crmStageNames;
export type CrmFilters = {
  timeHorizon: CrmPeriod;
  teamSelection: string;
  pipelineStages: Record<CrmStageKey, boolean>;
  applyProbabilityWeighting: boolean;
  highlightStalledDeals: boolean;
  currency: CrmCurrency;
};
export const defaultCrmFilters: CrmFilters = {
  timeHorizon: "month", teamSelection: "all",
  pipelineStages: { prospecting: true, qualified: true, negotiation: true, closedWon: true },
  applyProbabilityWeighting: false, highlightStalledDeals: false, currency: "USD",
};

export function toggleCrmStage(filters: CrmFilters, stage: CrmStageKey): CrmFilters {
  if (filters.pipelineStages[stage] && Object.values(filters.pipelineStages).filter(Boolean).length <= 2)
    throw new Error("At least 2 pipeline stages must be selected");
  return { ...filters, pipelineStages: { ...filters.pipelineStages, [stage]: !filters.pipelineStages[stage] } };
}

export function crmCurrency(value: number, currency: CrmCurrency) {
  return value * (currency === "EUR" ? .92 : 1);
}
export function formatCrmMoney(value: number, currency: CrmCurrency = "USD") {
  return `${currency === "INR" ? "₹" : currency === "USD" ? "$" : "€"}${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value)}`;
}
export function crmStageColor(index: number, count: number) {
  const fraction = index / Math.max(1, count - 1);
  return `rgba(${Math.round(40 + 215 * fraction * .4)}, ${Math.round(108 + 147 * fraction * .4)}, ${Math.round(240 + 15 * fraction * .4)}, ${.75 - .65 * fraction})`;
}

export const crmRegions = [
  { region: "North America", revenue: 450000, averageAge: 25, countries: ["us", "ca", "mx"] },
  { region: "Europe", revenue: 320000, averageAge: 35, countries: ["gb", "fr", "de", "it", "es", "nl", "be", "ch", "at", "se", "no", "dk", "fi", "pl", "cz", "pt", "gr", "ie"] },
  { region: "Asia Pacific", revenue: 280000, averageAge: 50, countries: ["cn", "jp", "in", "au", "kr", "sg", "th", "my", "id", "ph", "vn", "nz"] },
  { region: "Latin America", revenue: 150000, averageAge: 20, countries: ["br", "ar", "cl", "co", "pe", "ve", "ec", "uy", "py"] },
  { region: "Middle East", revenue: 180000, averageAge: 28, countries: ["sa", "ae", "il", "eg", "qa", "kw", "om", "bh"] },
  { region: "Africa", revenue: 95000, averageAge: 15, countries: ["za", "ng", "eg", "ke", "gh", "dz", "ma", "tn"] },
];

// Reference demo fixtures stay separate from the website's customer and login records.
export function getCrmDemoData(period: CrmPeriod, team: string, now = new Date()) {
  const factor = team === "all" ? 1 : .15;
  const scale = (value: number) => Math.round(value * factor);
  const count = period === "week" ? 7 : period === "quarter" ? 13 : 15;
  const base = period === "week" ? 15000 : period === "quarter" ? 60000 : 4000;
  const revenue = Array.from({ length: count }, (_, index) => {
    const date = new Date(now);
    date.setDate(now.getDate() - (period === "week" ? 6 - index : period === "quarter" ? (12 - index) * 7 : 29 - index * 2));
    const t = index / count;
    const actual = Math.round(base * (.8 + t * .5 + Math.sin(t * Math.PI * 2.5) * .08 + Math.sin(t * Math.PI * 1.5 + 1) * .05));
    const forecast = Math.round(base * (.8 + t * .5 + Math.sin(t * Math.PI * 2.5 + .5) * .08 + Math.sin(t * Math.PI * 1.5 + 1.5) * .05) * 1.02);
    return { period: period === "quarter" ? `Week ${index + 1}` : date.toLocaleDateString("en-US", { month: "short", day: "numeric" }), actual: scale(actual), forecast };
  });
  const pipeline = [
    { key: "prospecting" as const, stage: "Prospecting", count: scale(150), value: scale(450000), probability: .2, averageAge: 15 },
    { key: "qualified" as const, stage: "Qualified", count: scale(100), value: scale(600000), probability: .4, averageAge: 25 },
    { key: "negotiation" as const, stage: "Negotiation", count: scale(60), value: scale(480000), probability: .6, averageAge: 45 },
    { key: "closedWon" as const, stage: "Closed Won", count: scale(30), value: scale(450000), probability: 1, averageAge: 10 },
  ];
  const atRisk = [
    { reason: "Stalled", count: Math.max(1, scale(12)), percentage: 48, color: "#286cf0" },
    { reason: "Competitor", count: Math.max(1, scale(8)), percentage: 32, color: "#fa8f43" },
    { reason: "Budget", count: Math.max(1, scale(5)), percentage: 20, color: "#f3bd31" },
  ];
  const actions = [
    { id: "action-001", title: "Call Acme Corp", description: "Follow up on contract renewal discussion", priority: "urgent", dueDate: "2025-11-20T10:00:00Z", completed: false },
    { id: "action-002", title: "Send proposal to TechStart", description: "Enterprise package proposal with custom pricing", priority: "urgent", dueDate: "2025-11-22T14:00:00Z", completed: false },
    { id: "action-003", title: "Schedule demo with Innovation Labs", description: "Product demo for decision makers", priority: "medium", dueDate: "2025-11-25T11:00:00Z", completed: false },
    { id: "action-004", title: "Review contract with Legal", description: "Global Industries contract review", priority: "medium", dueDate: "2025-11-26T15:00:00Z", completed: false },
    { id: "action-005", title: "Prepare Q4 Business Review", description: "QBR presentation for Digital Dynamics", priority: "low", dueDate: "2025-12-15T09:00:00Z", completed: false },
    { id: "action-006", title: "Follow up on pricing discussion", description: "Address budget concerns with StartUp Inc", priority: "medium", dueDate: "2025-11-24T13:00:00Z", completed: false },
    { id: "action-007", title: "Send case studies", description: "Share relevant customer success stories", priority: "low", dueDate: "2025-11-28T10:00:00Z", completed: false },
    { id: "action-008", title: "Contract renewal reminder", description: "Reach out 30 days before renewal", priority: "low", dueDate: "2025-12-20T10:00:00Z", completed: false },
  ];
  const leadValues = period === "week" ? [10, 14, 12, 16, 18, 8, 6] : period === "month" ? [12, 15, 14, 18, 16, 20, 19, 22, 21, 24] : [65, 72, 84];
  const leadLabels = period === "week" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : period === "month" ? ["Nov 1", "Nov 4", "Nov 7", "Nov 10", "Nov 13", "Nov 16", "Nov 19", "Nov 22", "Nov 25", "Nov 28"] : ["Jan", "Feb", "Mar"];
  return {
    revenue, pipeline, atRisk, actions,
    geographic: crmRegions.map((region) => ({ ...region, revenue: scale(region.revenue) })).sort((a, b) => b.revenue - a.revenue),
    leadVelocity: { total: scale(84), percentageChange: 12,
      sources: [{ name: "Online Store", count: scale(45), percentageChange: 3.2 }, { name: "Facebook Ads", count: scale(28), percentageChange: -7 }, { name: "Referral", count: scale(11), percentageChange: 12.5 }],
      trend: leadValues.map((value, index) => ({ period: leadLabels[index], count: scale(value) })),
    },
    winRate: { winRate: team === "all" ? 68.5 : 65.2, target: 70, totalDeals: scale(200), wonDeals: scale(137), cycleLength: 45 },
  };
}

export function getCrmStages(data: ReturnType<typeof getCrmDemoData>, filters: CrmFilters) {
  const stages = data.pipeline.filter((stage) => filters.pipelineStages[stage.key]);
  return stages.map((stage, index) => ({
    ...stage,
    value: crmCurrency(stage.value * (filters.applyProbabilityWeighting ? stage.probability : 1), filters.currency),
    conversionRate: stages[index + 1] && stage.count ? stages[index + 1].count / stage.count * 100 : 100,
    color: filters.highlightStalledDeals && stage.averageAge > 30 ? stage.averageAge > 45 ? "rgba(220, 38, 38, .7)" : "rgba(234, 88, 12, .7)" : crmStageColor(index, stages.length),
  }));
}
