export type Period = "week" | "month" | "quarter" | "year";
export type Product = {
  details?: import("./product-details").ProductDetails;
  variants?: import("./product-details").ProductVariant[];
  archived?: boolean;
  sku?: string;
  stock?: number;
  id: string;
  name: string;
  category: string;
  price: number;
  status: "Published" | "Draft";
  sales: number;
  color: string;
};
export type Order = {
  refundedAmount?: number;
  id: string;
  productId: string;
  licensePackageId?: string;
  customer: string;
  email: string;
  product: string;
  amount: number;
  date: string;
  status: "Paid" | "Pending" | "Refunded";
};
export const categories = ["Hotfix", "Embroidery", "Jacquard", "Beads"];
export const categoryColors = ["#286cf0", "#05aed3", "#00c27f", "#8c62ff"];
export const initialProducts: Product[] = [
  {
    id: "MT-1001",
    name: "Royal Floral Hotfix",
    category: "Hotfix",
    price: 799,
    status: "Published",
    sales: 225,
    color: "blue",
  },
  {
    id: "MT-1002",
    name: "Heritage Embroidery",
    category: "Embroidery",
    price: 1299,
    status: "Published",
    sales: 186,
    color: "purple",
  },
  {
    id: "MT-1003",
    name: "Botanical Jacquard",
    category: "Jacquard",
    price: 999,
    status: "Published",
    sales: 142,
    color: "green",
  },
  {
    id: "MT-1004",
    name: "Pearl Bead Motif",
    category: "Beads",
    price: 599,
    status: "Published",
    sales: 118,
    color: "pink",
  },
  {
    id: "MT-1005",
    name: "Paisley Collection",
    category: "Hotfix",
    price: 1499,
    status: "Published",
    sales: 96,
    color: "orange",
  },
  {
    id: "MT-1006",
    name: "Modern Threadwork",
    category: "Embroidery",
    price: 899,
    status: "Draft",
    sales: 0,
    color: "cyan",
  },
  {
    id: "MT-1007",
    name: "Vintage Floral Repeat",
    category: "Jacquard",
    price: 1199,
    status: "Published",
    sales: 78,
    color: "purple",
  },
  {
    id: "MT-1008",
    name: "Celestial Beads",
    category: "Beads",
    price: 699,
    status: "Draft",
    sales: 0,
    color: "blue",
  },
];
export const orders: Order[] = [
  {
    id: "MS-95954",
    productId: "MT-1001",
    customer: "Aarav Shah",
    email: "aarav@example.com",
    product: "Royal Floral Hotfix",
    amount: 799,
    date: "2026-11-01",
    status: "Paid",
  },
  {
    id: "MS-95953",
    productId: "MT-1002",
    customer: "Isha Patel",
    email: "isha@example.com",
    product: "Heritage Embroidery",
    amount: 1299,
    date: "2026-11-01",
    status: "Paid",
  },
  {
    id: "MS-95952",
    productId: "MT-1003",
    customer: "Vihaan Mehta",
    email: "vihaan@example.com",
    product: "Botanical Jacquard",
    amount: 999,
    date: "2026-10-31",
    status: "Pending",
  },
  {
    id: "MS-95951",
    productId: "MT-1004",
    customer: "Anaya Desai",
    email: "anaya@example.com",
    product: "Pearl Bead Motif",
    amount: 599,
    date: "2026-10-31",
    status: "Paid",
  },
  {
    id: "MS-95950",
    productId: "MT-1005",
    customer: "Kabir Joshi",
    email: "kabir@example.com",
    product: "Paisley Collection",
    amount: 1499,
    date: "2026-10-30",
    status: "Paid",
  },
  {
    id: "MS-95949",
    productId: "MT-1007",
    customer: "Myra Kapoor",
    email: "myra@example.com",
    product: "Vintage Floral Repeat",
    amount: 1199,
    date: "2026-10-30",
    status: "Refunded",
  },
  {
    id: "MS-95948",
    productId: "MT-1001",
    customer: "Reyansh Jain",
    email: "reyansh@example.com",
    product: "Royal Floral Hotfix",
    amount: 799,
    date: "2026-10-29",
    status: "Paid",
  },
  {
    id: "MS-95947",
    productId: "MT-1002",
    customer: "Kiara Shah",
    email: "kiara@example.com",
    product: "Heritage Embroidery",
    amount: 1299,
    date: "2026-10-29",
    status: "Pending",
  },
];
export const campaignSeed = [
  {
    name: "Festive Collection Search",
    channel: "Google",
    spend: 8500,
    roas: "4.25",
    status: "Active",
  },
  {
    name: "Studio Pass Retargeting",
    channel: "Facebook",
    spend: 6200,
    roas: "3.80",
    status: "Active",
  },
  {
    name: "New Creator Showcase",
    channel: "Instagram",
    spend: 4800,
    roas: "3.15",
    status: "Active",
  },
  {
    name: "Discover All in One Admin",
    channel: "Instagram",
    spend: 3500,
    roas: "2.45",
    status: "Paused",
  },
  {
    name: "November Newsletter",
    channel: "Email",
    spend: 2100,
    roas: "1.85",
    status: "Paused",
  },
  {
    name: "Pattern Collection Launch",
    channel: "Google",
    spend: 5600,
    roas: "1.32",
    status: "Learning",
  },
];
export const money = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);

export type CategorySales = {
  category: string;
  sales: number;
  revenue: number;
  share: number;
  color: string;
};

export function getCategorySales(
  products: Product[],
  orderRows: Order[],
  period: Period,
  now = new Date(),
): CategorySales[] {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (period === "year") start.setUTCMonth(0);
  if (period === "quarter")
    start.setUTCMonth(Math.floor(now.getUTCMonth() / 3) * 3);
  if (period === "week")
    start.setUTCDate(now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
  const productCategories = new Map(products.map((p) => [p.id, p.category]));
  const totals = new Map<string, CategorySales>();
  for (const product of products) {
    if (!totals.has(product.category))
      totals.set(product.category, {
        category: product.category,
        sales: 0,
        revenue: 0,
        share: 0,
        color: categoryColors[totals.size % categoryColors.length],
      });
  }
  for (const order of orderRows) {
    const date = Date.parse(order.date);
    const category = productCategories.get(order.productId);
    if (
      order.status !== "Paid" ||
      !(date >= start.getTime() && date <= now.getTime()) ||
      !Number.isFinite(order.amount) ||
      order.amount < 0 ||
      category === undefined
    )
      continue;
    const row = totals.get(category)!;
    // shortcut: preview orders have one product unit; use paid line-item quantities when connecting the real order API.
    row.sales += 1;
    row.revenue += Math.round(order.amount * 100);
  }
  const totalSales = [...totals.values()].reduce(
    (sum, row) => sum + row.sales,
    0,
  );
  return [...totals.values()]
    .map((row) => ({
      ...row,
      revenue: row.revenue / 100,
      share: totalSales ? row.sales / totalSales : 0,
    }))
    .sort((a, b) => b.sales - a.sales || b.revenue - a.revenue);
}

export function categoryArcPath(startAngle: number, endAngle: number) {
  const span = ((endAngle - startAngle) * Math.PI) / 180;
  if (!Number.isFinite(span) || span <= 0) return "";
  if (span >= 2 * Math.PI - 0.000001)
    return "M185,100 A85,85 0 1 0 15,100 A85,85 0 1 0 185,100 Z M165,100 A65,65 0 1 1 35,100 A65,65 0 1 1 165,100 Z";
  const start = (startAngle * Math.PI) / 180;
  const end = (endAngle * Math.PI) / 180;
  const corner = Math.min(4, (span * 65) / 4);
  const point = (radius: number, angle: number) =>
    `${100 + radius * Math.cos(angle)},${100 - radius * Math.sin(angle)}`;
  return [
    `M${point(85, start + corner / 85)}`,
    `A85,85 0 ${span - (2 * corner) / 85 > Math.PI ? 1 : 0} 0 ${point(85, end - corner / 85)}`,
    `Q${point(85, end)} ${point(85 - corner, end)}`,
    `L${point(65 + corner, end)}`,
    `Q${point(65, end)} ${point(65, end - corner / 65)}`,
    `A65,65 0 ${span - (2 * corner) / 65 > Math.PI ? 1 : 0} 1 ${point(65, start + corner / 65)}`,
    `Q${point(65, start)} ${point(65 + corner, start)}`,
    `L${point(85 - corner, start)}`,
    `Q${point(85, start)} ${point(85, start + corner / 85)} Z`,
  ].join(" ");
}
export const periodScale = { week: 0.25, month: 1, quarter: 3, year: 11.2 };
export const revenueSeries = [
  3000, 3260, 3270, 3230, 3300, 3700, 3550, 3860, 3860, 3690, 4110, 3920, 3810,
  4280, 4220, 4210, 3970, 4330, 4560, 4720, 4500, 4390, 4860, 5050, 4710, 4650,
  4890, 5100, 5090, 4980,
];
export const previousSeries = [
  2550, 2770, 2580, 2810, 2660, 2930, 2850, 3030, 2770, 2840, 2870, 3060, 2910,
  3150, 3170, 3310, 3200, 3260, 3320, 3230, 3060, 3070, 3420, 3260, 3300, 3470,
  3590, 3720, 3620, 3700,
];
export const averageOrderSeries = [
  420, 480, 560, 720, 950, 1000, 740, 680, 910, 960, 730, 610, 520, 650, 880,
];
export const averageOrderEstimates = [
  420, 600, 750, 720, 950, 1350, 830, 680, 910, 1100, 900, 610, 520, 810, 1180,
];
export const newCustomerSeries = [
  50, 30, 60, 70, 100, 110, 80, 150, 130, 100, 170, 140, 180, 170, 200,
];
export const returningCustomerSeries = [
  75, 92, 84, 120, 102, 112, 128, 119, 139, 129, 129, 149, 128, 149, 164,
];
export const sessionSeries = [
  2, 185, 220, 35, 200, 240, 80, 255, 175, 180, 400, 215, 235, 270, 365,
];
export function getPeriodSeries(values: number[], period: Period) {
  if (!values.length) return [];
  if (period === "week") return values.slice(-7);
  if (period === "month") return values;
  const length = period === "quarter" ? 13 : 12;
  return Array.from(
    { length },
    (_, i) => values[Math.round((i * (values.length - 1)) / (length - 1))],
  );
}
export function getChartLabels(period: Period, count = 30) {
  if (period === "week")
    return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  if (period === "year")
    return [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
  if (period === "quarter")
    return Array.from({ length: 13 }, (_, i) => `Week ${i + 1}`);
  return Array.from(
    { length: count },
    (_, i) =>
      `Nov ${String(Math.floor((i * 30) / count) + 1).padStart(2, "0")}`,
  );
}
export function chartPoints(
  values: number[],
  width = 800,
  height = 240,
  min = 2000,
  max = 5500,
) {
  return values
    .map(
      (value, index) =>
        `${(index * width) / Math.max(values.length - 1, 1)},${height - ((value - min) / (max - min)) * height}`,
    )
    .join(" ");
}
export function filterProducts<T extends Product>(
  products: T[],
  query: string,
  category: string,
  status: string,
) {
  const term = query.trim().toLowerCase();
  return products.filter(
    (p) =>
      `${p.name} ${p.id} ${p.sku??""} ${(p.variants??[]).map(variant=>`${variant.sku} ${variant.size} ${variant.color}`).join(" ")}`.toLowerCase().includes(term) &&
      (category === "All" || p.category === category) &&
      (status === "All" || p.status === status),
  );
}
export function toCsv(rows: (string | number)[][]) {
  return rows
    .map((row) =>
      row
        .map((value) => {
          const text = String(value);
          const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
          return `"${safe.replaceAll('"', '""')}"`;
        })
        .join(","),
    )
    .join("\r\n");
}
export function isProduct(value: unknown): value is Product {
  if (!value || typeof value !== "object") return false;
  const p = value as Product;
  return (
    typeof p.id === "string" &&
    typeof p.name === "string" &&
    p.name.length > 0 &&
    categories.includes(p.category) &&
    Number.isFinite(p.price) &&
    p.price >= 0 &&
    ["Published", "Draft"].includes(p.status) &&
    Number.isFinite(p.sales) &&
    p.sales >= 0 &&
    typeof p.color === "string"
  );
}
