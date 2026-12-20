"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ContactRound,
  WalletCards,
  KeyRound,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Bell,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ExternalLink,
  Eye,
  Globe,
  Info,
  LayoutDashboard,
  Monitor,
  Moon,
  Package,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShoppingBag,
  ShieldCheck,
  Sparkles,
  Store,
  Sun,
  UserRound,
  UsersRound,
  Upload,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { filterProducts, money, toCsv } from "../lib/data";
import type { Order, Period, Product } from "../lib/data";
import Modal from "./modal";
import ProductEditor from "./product-editor";
import { lowStock } from "../lib/product-details";
import CustomerDetails from "./customer-details";
import PaymentWorkspace from "./payments";
import type { PaymentView } from "./payments";
import { createApiPaymentService, createDemoPaymentService } from "../lib/payment-service";
import { adminDemoMode, adminPreviewKey, restoreAdminDemo, saveDemoCatalog } from "../lib/admin-demo";
import { applyDemoPaymentEvent } from "../lib/payments";
import type { PaymentEvent } from "../lib/payments";
import { ensureDemoOrderLicenses } from "../lib/licenses";
import { commerceRequest, isCommerceSnapshot, isLiveCustomerData } from "../lib/commerce-client";
import LiveAnalytics from "./live-analytics";
import CommerceOrder from "./commerce-order";
import SeoFields, { seoFromForm } from "./seo-fields";
import LicenseWorkspace from "./licenses";
import type { LicenseView } from "./licenses";
import type { LicenseStore } from "../lib/licenses";
import CustomerOverview, { SummarySparkline } from "./customer-overview";
import CustomerDashboard, { CustomerConfiguration } from "./customer-dashboard";
import { defaultCrmFilters } from "../lib/crm";
import type { CrmFilters } from "../lib/crm";
import { productCreationTrend } from "../lib/dashboard-ui";
import { createDemoCustomer, filterCustomers, getCustomerRows, isCreatedCustomer, isCustomerOnline } from "../lib/customers";
import type { CustomerData } from "../lib/customers";
import { parseCustomerLocation } from "../lib/customer-profile";
import type { CustomerTab } from "../lib/customer-profile";
import { authClient } from "../lib/auth-client";
import SellerKycAdmin from "./seller-kyc-admin";
import SellerSettings from "./seller-settings";
import RetailOrders, { RetailShipping } from "./retail-orders";
import BulkProducts from "./bulk-products";
import Collections from "./collections";
import type { ProductImportRow } from "../lib/product-import";
import { catalogInput, isCatalogSnapshot } from "../lib/catalog";
import type { CatalogProduct, CategorySeo } from "../lib/catalog";

type View =
  | "dashboard"
  | "inventory"
  | "shipping"
  | "products"
  | "collections"
  | "new-product"
  | "bulk-products"
  | "orders"
  | "customer-dashboard"
  | "customers"
  | "customer-details"
  | "seller-kyc"
  | "all-sellers"
  | "seller-settings"
  | "seller-earnings"
  | "seller-payouts"
  | PaymentView
  | LicenseView
  | "analytics"
  | "settings";
const viewNames: Record<View, string> = {
  dashboard: "Dashboard",
  inventory: "Inventory",
  shipping: "Shipping settings",
  products: "Product List",
  collections: "Collections",
  "new-product": "New Product",
  "bulk-products": "Bulk Products",
  orders: "Order List",
  "customer-dashboard": "CRM Dashboard",
  customers: "Customers List",
  "customer-details": "Customer Details",
  "seller-kyc": "Seller KYC",
  "all-sellers": "All Sellers",
  "seller-settings": "Seller Settings",
  "seller-earnings": "Seller Earnings",
  "seller-payouts": "Seller Payouts",
  payments: "Payment Dashboard",
  "payment-transactions": "Transactions",
  "payment-refunds": "Refunds",
  "payment-invoices": "Invoices",
  licenses: "Licence Keys",
  "license-packages": "Licence Packages",
  analytics: "Analytics",
  settings: "Settings",
};
const validViews = Object.keys(viewNames).filter(view => !view.startsWith("seller-") && !["all-sellers", "licenses", "license-packages"].includes(view));
const customerFilters = ["All", "Online", "Signed in today", "Never signed in", "Paying customers"];

function IconButton({
  icon: Icon,
  label,
  onClick,
  children,
  className = "",
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon size={20} strokeWidth={1.65} />
      {children}
    </button>
  );
}
function Pattern({
  color = "blue",
  small = false,
}: {
  color?: string;
  small?: boolean;
}) {
  return (
    <span
      className={`pattern ${color} ${small ? "small-pattern" : ""}`}
      aria-hidden="true"
    >
      <span>✥</span>
    </span>
  );
}
export default function NehaAdmin({ user }: { user: { name: string; email: string } }) {
  const { data: session, isPending: sessionPending, error: sessionError } = authClient.useSession();
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    if (!sessionPending && !sessionError) {
      if (!session) window.location.replace("/auth/sign-in-simple/");
      else if (session.user.role !== "admin") window.location.replace("/auth/access-pending/");
      else if (session.user.email !== user.email) window.location.reload();
    }
  }, [session, sessionPending, sessionError, user.email]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const { error } = await authClient.signOut();
      if (error) throw error;
      window.location.replace("/auth/sign-in-simple/");
    } catch {
      setToast("Could not sign out. Check your connection and try again.");
      setSigningOut(false);
    }
  }

  const [view, setView] = useState<View>("dashboard");
  const activeNavView = view === "customer-details" ? "customers" : view === "bulk-products" ? "products" : view;
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [groups, setGroups] = useState(["Products", "Orders"]);
  const [period, setPeriod] = useState<Period>("month");
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [categorySeo, setCategorySeo] = useState<CategorySeo>({});
  const [categoryName, setCategoryName] = useState("");
  const [seoCategory, setSeoCategory] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [catalogReload, setCatalogReload] = useState(0);
  const [catalogSaving, setCatalogSaving] = useState(false);
  const [productFormError, setProductFormError] = useState("");
  const [categoryFormError, setCategoryFormError] = useState("");
  const catalogReady = !catalogLoading && !catalogError;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [status, setStatus] = useState("All");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("newest");
  const [ready, setReady] = useState(false);
  const [toast, setToast] = useState("");
  const [popup, setPopup] = useState<
    "notifications" | "theme" | "profile" | null
  >(null);
  const [readNotifications, setReadNotifications] = useState(false);
  const [theme, setTheme] = useState("light");
  const [imageUploading,setImageUploading]=useState(false);
  const [profile, setProfile] = useState({
    name: user.name,
    email: user.email,
    workspace: "Neha Admin",
  });
  const [modal, setModal] = useState<"help" | "customer-config" | "new-customer" | "new-category" | "category-seo" | "new-order" | null>(null);
  const [customerData, setCustomerData] = useState<CustomerData | null>(null);
  const [commerceError, setCommerceError] = useState("");
  const [commerceReload, setCommerceReload] = useState(0);
  const [csrfToken, setCsrfToken] = useState("");
  const [gatewayMode, setGatewayMode] = useState("unconfigured");
  const [customerSaving, setCustomerSaving] = useState(false);
  const [licenseStore, setLicenseStore] = useState<LicenseStore | null>(null);
  const [paymentEvents, setPaymentEvents] = useState<PaymentEvent[]>([]);
  const [demoAsOf, setDemoAsOf] = useState("");
  const [customerFormError, setCustomerFormError] = useState("");
  const [crmFilters, setCrmFilters] = useState<CrmFilters>({ ...defaultCrmFilters, currency: adminDemoMode ? defaultCrmFilters.currency : "INR" });
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [retailOrderId, setRetailOrderId] = useState<string | null>(null);
  const [editing, setEditing] = useState<CatalogProduct | null>(null);
  const [customerId, setCustomerId] = useState("CUS-1001");
  const [customerTab, setCustomerTab] = useState<CustomerTab>("overview");
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);

  const catalogueScreen = ["products", "collections", "inventory", "new-product", "bulk-products"].includes(view) ? view : "";
  useEffect(() => {
    if (adminDemoMode) return;
    const controller = new AbortController();
    setCatalogLoading(true);
    setCatalogError("");
    fetch("/api/admin/products", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const data: unknown = await response.json();
      if (!response.ok) throw new Error(data && typeof data === "object" && "error" in data ? String(data.error) : "Could not load the catalogue.");
      if (!isCatalogSnapshot(data)) throw new Error("The server returned invalid catalogue data.");
      setProducts(data.products);
      setCategories(data.categories);
      setCategorySeo(data.categorySeo);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setCatalogError(error instanceof Error ? error.message : "Could not load the catalogue.");
    }).finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [catalogReload, catalogueScreen]);

  async function saveCatalog(path: string, method: string, body: unknown) {
    if (catalogSaving || !catalogReady) throw new Error("Wait for the catalogue to load before saving.");
    setCatalogSaving(true);
    try {
      if (adminDemoMode) {
        const data = saveDemoCatalog(products, categories, path, body, new Date(), categorySeo);
        setProducts(data.products); setCategories(data.categories); setCategorySeo(data.categorySeo); return;
      }
      const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data: unknown = await response.json();
      if (!response.ok) throw new Error(data && typeof data === "object" && "error" in data ? String(data.error) : "Could not save the catalogue.");
      if (!isCatalogSnapshot(data)) throw new Error("The server returned invalid catalogue data. Refresh before trying again.");
      setProducts(data.products);
      setCategories(data.categories);
      setCategorySeo(data.categorySeo);
    } finally { setCatalogSaving(false); }
  }

  function openSearch() {
    setSearchOpen(true);
    setPopup(null);
    searchInputRef.current?.focus();
  }

  function closeSearch() {
    setSearchOpen(false);
    setSearch("");
  }

  function navigate(next: View, hash = `#${next}`) {
    window.history.pushState(null, "", hash);
    window.scrollTo({ top: 0, behavior: "instant" });
    setView(next);
    setQuery("");
    setCategory("All");
    setStatus("All");
    setSort("newest");
    setPage(1);
    setMobileNav(false);
    setPopup(null);
    setModal(null);
    if (searchRef.current?.contains(document.activeElement)) searchTriggerRef.current?.focus();
    closeSearch();
    setEditing(null);
    setProductFormError("");
  }
  useEffect(() => {
    const sync = () => {
      const location = parseCustomerLocation(window.location.hash);
      const v = location ? "customer-details" : window.location.hash.slice(1);
      if (location) { setCustomerId(location.id); setCustomerTab(location.tab); }
      if (validViews.includes(v)) {
        setView(v as View);
        if (v === "new-product") setEditing(null);
        if (v === "customer-dashboard" || v === "customers" || v === "customer-details") setGroups((current) => current.includes("Customers") ? current : [...current, "Customers"]);
        if (v === "all-sellers" || v === "seller-kyc" || v === "seller-settings") setGroups((current) => current.includes("Sellers") ? current : [...current, "Sellers"]);
        if (v === "payments" || v.startsWith("payment-")) setGroups((current) => current.includes("Payments") ? current : [...current, "Payments"]);
        if (v === "licenses" || v === "license-packages") setGroups((current) => current.includes("Licence Keys") ? current : [...current, "Licence Keys"]);
        setQuery("");
        setCategory("All");
        setStatus("All");
        setPage(1);
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    try {
      const stored = localStorage.getItem("metusk-admin-preview-v1");
      if (adminDemoMode) {
        const demo = restoreAdminDemo(stored ? JSON.parse(stored) : {});
        setProducts(demo.products); setCategories(demo.categories); setCategorySeo(demo.categorySeo); setCustomerData(demo.customers);
        setPaymentEvents(demo.events); setLicenseStore(demo.licenses); setDemoAsOf(demo.seededAt);
        setGatewayMode("demo"); setCatalogLoading(false);
      }
      if (stored) {
        const data = JSON.parse(stored);
        if (["light", "dark", "system"].includes(data.theme))
          setTheme(data.theme);
        if (
          data.profile &&
          ["name", "email", "workspace"].every(
            (k) =>
              typeof data.profile[k] === "string" &&
              data.profile[k].trim().length > 0,
          )
        )
          setProfile({ ...data.profile, workspace: data.profile.workspace === "Metusk Admin" ? "Neha Admin" : data.profile.workspace === "Metusk" ? "All in One Admin" : data.profile.workspace });
      }
    } catch {
      setCatalogLoading(false); setCatalogError("Saved preview could not be loaded. Browser data has been preserved.");
      setToast("Saved preview could not be loaded. Browser data has been preserved.");
    }
    setReady(true);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      const legacy = JSON.parse(localStorage.getItem("metusk-admin-preview-v1") || "{}");
      const demo = adminDemoMode && demoAsOf && customerData?.source === "demo" && licenseStore?.source === "demo" ? { products, categories, categorySeo, demoAsOf, createdCustomers: customerData.customers.filter(isCreatedCustomer), paymentEvents, licenseStore } : {};
      localStorage.setItem(adminPreviewKey, JSON.stringify({ ...legacy, ...demo, profile, theme }));
    } catch { setToast("Preview changes could not be saved on this device. Keep this tab open to avoid losing unsaved changes."); }
  }, [profile, theme, ready, demoAsOf, products, categories, categorySeo, customerData, paymentEvents, licenseStore]);
  useEffect(() => {
    if (adminDemoMode) return;
    let active = true;
    async function load() {
      try {
        const result = await commerceRequest<unknown>("/api/admin/workspace");
        if (!isCommerceSnapshot(result)) throw new Error("The server returned invalid workspace data.");
        if (active) { setCustomerData(result.customers); setLicenseStore(result.licenses); setCsrfToken(result.csrfToken); setGatewayMode(result.gateway.mode); setCommerceError(""); }
      } catch (error) { if (active) setCommerceError(error instanceof Error ? error.message : "Could not load backend records."); }
    }
    void load(); const timer = setInterval(load, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [commerceReload]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        openSearch();
      }
      if (e.key === "Escape") {
        if (searchRef.current?.contains(document.activeElement)) searchTriggerRef.current?.focus();
        closeSearch();
        setPopup(null);
        setMobileNav(false);
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  useEffect(() => {
    const handle = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node))
        setPopup(null);
      if (searchRef.current && !searchRef.current.contains(e.target as Node))
        closeSearch();
    };
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);
  useEffect(() => {
    document.title = `Neha Admin | ${viewNames[view]}`;
  }, [view]);
  useEffect(() => {
    if (!mobileNav) return;
    const opener = document.activeElement as HTMLElement;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const trapFocus = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = Array.from(
        sidebarRef.current?.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled])",
        ) ?? [],
      ).filter((el) => el.getClientRects().length > 0);
      const first = items[0],
        last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      }
      if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setMobileNav(false);
    };
    document.addEventListener("keydown", trapFocus);
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener("keydown", trapFocus);
      desktop.removeEventListener("change", closeOnDesktop);
      opener?.focus();
    };
  }, [mobileNav]);

  const availableOrders = customerData?.orders ?? [];
  function openOrder(order: Order) {
    if (order.id.startsWith("NC-")) { setRetailOrderId(order.id); navigate("orders"); }
    else setSelectedOrder(order);
  }
  const paymentService = useMemo(() => {
    if (adminDemoMode) return customerData?.source === "demo" ? createDemoPaymentService(customerData, paymentEvents, event => {
      const next = applyDemoPaymentEvent(customerData, event);
      setCustomerData(next); setPaymentEvents(events => [...events, event]);
      setLicenseStore(store => store ? ensureDemoOrderLicenses(next, store) : store);
    }) : null;
    return csrfToken ? createApiPaymentService(csrfToken, () => { setCommerceReload(n => n + 1); setCatalogReload(n => n + 1); }) : null;
  }, [csrfToken, customerData, paymentEvents]);
  const filtered = filterProducts(products.filter(product=>status==="Archived"?product.archived:!product.archived).filter(product=>status!=="Low stock"||lowStock(product)), query, category, ["Archived","Low stock"].includes(status)?"All":status).sort(
    (a, b) =>
      sort === "price"
        ? a.price - b.price
        : sort === "sales"
          ? b.sales - a.sales
          : b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
  const filteredOrders = availableOrders.filter(
    (o) =>
      `${o.id} ${o.customer} ${o.product}`
        .toLowerCase()
        .includes(query.toLowerCase().trim()) &&
      (status === "All" || o.status === status),
  );
  const customerList = useMemo(() => customerData ? getCustomerRows(customerData) : [], [customerData]);
  const activeCustomer = customerList.find((customer) => customer.id === customerId);
  const customerNow = customerData ? Date.parse(customerData.asOf) : 0;
  const customerRows = filterCustomers(customerList, query, status, sort, customerNow, period, customerData?.logins);

  function openCustomer(id: string, tab: CustomerTab = "overview") {
    setCustomerId(id);
    setCustomerTab(tab);
    navigate("customer-details", `#customers/${id}/${tab}`);
    setGroups((current) => current.includes("Customers") ? current : [...current, "Customers"]);
  }

  function openCustomers(filter = "All", search = "") {
    navigate("customers");
    setStatus(filter);
    setQuery(search);
  }

  function exportCustomers(rows = customerRows) {
    download("all-in-one-admin-customers", [
      ["Customer ID", "Name", "Email", "Country", "Orders", "Total earn (INR)", "Joined (UTC)", "Last sign-in (UTC)", "Data source"],
      ...rows.map((customer) => [customer.id, customer.name, customer.email, customer.country, customer.orders.length, customer.totalSpent, customer.createdAt, customer.lastLoginAt ?? "Never signed in", customerData?.source ?? "live"]),
    ]);
  }

  function openNewCustomer() {
    setCustomerFormError("");
    setModal("new-customer");
  }

  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (customerSaving) return;
    const fields = new FormData(event.currentTarget); setCustomerSaving(true); setCustomerFormError("");
    try {
      if (adminDemoMode) {
        if (!customerData || customerData.source !== "demo") throw new Error("Wait for demo customers to load.");
        const customer = createDemoCustomer({ name: String(fields.get("name") ?? ""), email: String(fields.get("email") ?? ""), country: String(fields.get("country") ?? "") }, customerData.customers);
        setCustomerData({ ...customerData, asOf: new Date().toISOString(), customers: [...customerData.customers, customer] });
        openCustomers(); setToast("Customer saved in your preview."); return;
      }
      const result = await commerceRequest<{ data: unknown }>("/api/admin/customers", { name: fields.get("name"), email: fields.get("email"), country: fields.get("country") });
      if (!isLiveCustomerData(result.data)) throw new Error("Invalid customer response. Refresh before trying again.");
      setCustomerData(result.data); openCustomers(); setToast("Customer saved to the database.");
    } catch (error) { setCustomerFormError(error instanceof Error ? error.message : "Customer could not be added."); }
    finally { setCustomerSaving(false); }
  }
  const toggleGroup = (group: string) => {
    setCollapsed(false);
    setGroups((current) =>
      current.includes(group)
        ? current.filter((g) => g !== group)
        : [...current, group],
    );
  };
  const pageSize = 6;
  const totalPages = Math.max(
    1,
    Math.ceil(
      (["products", "inventory"].includes(view)
        ? filtered.length
        : view === "orders"
          ? filteredOrders.length
          : customerRows.length) / pageSize,
    ),
  );

  function download(name: string, rows: (string | number)[][]) {
    const url = URL.createObjectURL(
      new Blob(["\ufeff", toCsv(rows)], { type: "text/csv;charset=utf-8;" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast(`${name.replaceAll("-", " ")} exported.`);
  }
  function editProduct(product: Product) {
    const current = products.find((item) => item.id === product.id);
    if (!current) { setToast("Reload the catalogue before editing this product."); return; }
    navigate("new-product");
    setEditing(current);
  }
  async function saveProduct(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (catalogSaving || imageUploading) return;
    const form = new FormData(e.currentTarget);
    setProductFormError("");
    try {
      const input = { details: JSON.parse(String(form.get("details"))), variants: JSON.parse(String(form.get("variants"))), archived: form.get("archived")==="on", name: form.get("name"), category: form.get("category"), price: form.get("price"), status: form.get("status"), sku: form.get("sku"), stock: form.get("stock"), version: editing?.version, seo: seoFromForm(form) };
      catalogInput(input, categories);
      await saveCatalog(editing ? `/api/admin/products/${encodeURIComponent(editing.id)}` : "/api/admin/products", editing ? "PATCH" : "POST", input);
      setToast(adminDemoMode ? "Product saved in your preview." : editing ? "Product changes saved to the database." : "Product saved to the database.");
      navigate("products");
    } catch (error) { setProductFormError(error instanceof Error ? error.message : "Could not save the product. Check your connection and try again."); }
  }
  async function importProducts(rows: ProductImportRow[]) {
    if (!rows.length || rows.some((row) => row.errors.length || !row.product)) throw new Error("Fix every row before importing products.");
    await saveCatalog("/api/admin/products/import", "POST", { products: rows.map((row) => row.product) });
    return rows.length;
  }
  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (catalogSaving) return;
    const form = new FormData(event.currentTarget);
    const name = form.get("categoryName");
    setCategoryFormError("");
    try {
      await saveCatalog("/api/admin/categories", "POST", { name, seo: seoFromForm(form) });
      setModal(null);
      setToast(adminDemoMode ? "Category saved in your preview." : "Category saved to the database.");
    } catch (error) { setCategoryFormError(error instanceof Error ? error.message : "Could not save the category. Check your connection and try again."); }
  }
  async function saveCategorySeo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (catalogSaving) return;
    setCategoryFormError("");
    try {
      await saveCatalog("/api/admin/categories", "PATCH", { name: seoCategory, version: categorySeo[seoCategory]?.version, seo: seoFromForm(new FormData(event.currentTarget)) });
      setModal(null);
      setToast(adminDemoMode ? "Category SEO saved in your preview." : "Category SEO saved to the database.");
    } catch (error) { setCategoryFormError(error instanceof Error ? error.message : "Could not save category SEO. Try again."); }
  }
  const navGroups: {
    name: string;
    icon: LucideIcon;
    links: (View | { label: string })[];
  }[] = [
    {
      name: "Products",
      icon: Package,
      links: [
        "products",
        "collections",
        "inventory",
        "new-product",
      ],
    },
    {
      name: "Orders",
      icon: ShoppingBag,
      links: [
        "orders",
        "shipping",
      ],
    },
    {
      name: "Customers",
      icon: ContactRound,
      links: [
        "customer-dashboard",
        "customers",
      ],
    },
    {
      name: "Payments",
      icon: WalletCards,
      links: [
        "payments",
        "payment-transactions",
        "payment-refunds",
        "payment-invoices",

      ],
    },
    {
      name: "Analytics",
      icon: ChartNoAxesCombined,
      links: [
        "analytics",
        ...["Forecast", "Revenue", "Subscriptions", "Reports"].map((label) => ({
          label,
        })),
      ],
    },
    {
      name: "Accounts",
      icon: UserRound,
      links: [
        "settings",
        ...["Activity", "Referrals", "Pricing", "Invoice", "Users"].map(
          (label) => ({ label }),
        ),
      ],
    },
  ];

  function pagination(count: number) {
    return (
      <div className="pagination">
        <span>
          {count
            ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, count)} of ${count}`
            : "0 results"}
        </span>
        <div>
          <button
            className="icon-button"
            aria-label="Previous page"
            disabled={page === 1}
            onClick={() => setPage((p) => p - 1)}
          >
            <ChevronLeft size={17} />
          </button>
          {Array.from({ length: totalPages }, (_, i) => (
            <button
              className={`page-number ${page === i + 1 ? "selected" : ""}`}
              key={i}
              aria-label={`Page ${i + 1}`}
              aria-current={page === i + 1 ? "page" : undefined}
              onClick={() => setPage(i + 1)}
            >
              {i + 1}
            </button>
          ))}
          <button
            className="icon-button"
            aria-label="Next page"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`app-shell ${collapsed ? "nav-collapsed" : ""}`}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      {mobileNav && (
        <button
          className="sidebar-backdrop"
          tabIndex={-1}
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside
        ref={sidebarRef}
        role={mobileNav ? "dialog" : undefined}
        aria-modal={mobileNav || undefined}
        className={`sidebar ${mobileNav ? "mobile-open" : ""}`}
        aria-label="Main navigation"
      >
        <button
          className="mobile-nav-close icon-button"
          aria-label="Close sidebar"
          onClick={() => setMobileNav(false)}
        >
          <X size={18} />
        </button>
        <a
          className="brand"
          href="#dashboard"
          onClick={(e) => {
            e.preventDefault();
            navigate("dashboard");
          }}
          title="Neha Admin dashboard"
        >
          <img
            src="/neha-logo.png"
            alt="Neha Collection logo"
            width="28"
            height="28"
          />
          <span>
            Neha <b>Admin</b>
          </span>
        </a>
        <nav>
          <div className="nav-label">APPS</div>
          <a
            className={`nav-parent ${view === "dashboard" ? "group-active" : ""}`}
            href="#dashboard"
            aria-current={view === "dashboard" ? "page" : undefined}
            title="Dashboard"
            onClick={(e) => {
              e.preventDefault();
              navigate("dashboard");
            }}
          >
            <LayoutDashboard size={20} strokeWidth={1.65} />
            <span>Dashboard</span>
          </a>
          {navGroups.map(({ name, icon: Icon, links }) => (
            <div
              className={`nav-group ${groups.includes(name) ? "expanded" : ""}`}
              key={name}
            >
              <button
                className={`nav-parent ${links.includes(activeNavView) ? "group-active" : ""}`}
                onClick={() => toggleGroup(name)}
                aria-expanded={groups.includes(name)}
                aria-controls={`nav-${name.toLowerCase()}`}
                title={name}
              >
                <Icon size={20} strokeWidth={1.65} />
                <span>{name}</span>
                <ChevronDown size={15} className="nav-chevron" />
              </button>
              <div
                className="nav-collapse"
                id={`nav-${name.toLowerCase()}`}
                aria-hidden={!groups.includes(name) || collapsed}
                inert={!groups.includes(name) || collapsed}
              >
                <div className="nav-collapse-content">
                  <div className="nav-children">
                    {links.map((link) =>
                      typeof link === "string" ? (
                        <a
                          key={link}
                          href={`#${link}`}
                          aria-current={activeNavView === link ? "page" : undefined}
                          className={activeNavView === link ? "active" : ""}
                          onClick={(e) => {
                            e.preventDefault();
                            navigate(link);
                          }}
                        >
                          {link === "analytics" || link === "customer-dashboard" || link === "payments" ? "Dashboard" : link === "licenses" ? "All Keys" : link === "license-packages" ? "Packages" : viewNames[link]}
                        </a>
                      ) : (
                        <button
                          key={link.label}
                          title={link.label === "New Order" ? "Create order" : "This screen is not implemented"}
                          onClick={() =>
                            link.label === "New Order" ? adminDemoMode ? setToast("Demo orders are shown in preview. New order creation is available with live data.") : setModal("new-order") : link.label === "Edit Order" ? navigate("orders") : setToast(`${link.label} is not implemented yet.`)
                          }
                        >
                          {link.label}
                        </button>
                      ),
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
          <div className="nav-label nav-section">OTHERS</div>
          <button className="nav-parent" disabled title="Your website can be connected after its design is ready.">
            <Globe size={20} strokeWidth={1.65} />
            <span>Website not connected</span>
          </button>
          <button className="nav-parent" onClick={() => setModal("help")}>
            <CircleHelp size={20} strokeWidth={1.65} />
            <span>Help &amp; support</span>
          </button>
          <button className="nav-parent" onClick={signOut} disabled={signingOut} title="Sign out">
            <LogOut size={20} strokeWidth={1.65} />
            <span>{signingOut ? "Signing out…" : "Sign out"}</span>
          </button>
        </nav>
        <button
          className="sidebar-profile"
          onClick={() => {
            navigate("settings");
            setGroups((current) =>
              current.includes("Accounts") ? current : [...current, "Accounts"],
            );
          }}
          title="Workspace settings"
        >
          <span className="avatar">
            {user.name.slice(0, 1).toUpperCase()}
            <i />
          </span>
          <span>
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </span>
          <Settings2 size={16} />
        </button>
      </aside>
      <div className="main-frame" inert={mobileNav}>
        <header className={`topbar ${searchOpen ? "search-open" : ""}`}>
          <div className="header-left">
            <IconButton
              icon={collapsed ? PanelLeftOpen : PanelLeftClose}
              label={collapsed ? "Expand sidebar" : "Toggle sidebar"}
              onClick={() => {
                if (window.innerWidth <= 1023) setMobileNav((v) => !v);
                else setCollapsed((v) => !v);
              }}
            />
            <div
              className={`workspace-search ${searchOpen ? "is-open" : ""}`}
              ref={searchRef}
              role="search"
              aria-label="Workspace"
              onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeSearch();
              }}
            >
              <button
                type="button"
                ref={searchTriggerRef}
                className="icon-button search-trigger"
                aria-label="Search workspace"
                aria-expanded={searchOpen}
                aria-controls="workspace-search-results"
                aria-keyshortcuts="Control+k Meta+k"
                onClick={openSearch}
              >
                <Search size={20} strokeWidth={1.6} />
              </button>
              <div className="workspace-search-entry" inert={!searchOpen} aria-hidden={!searchOpen}>
                <input
                  ref={searchInputRef}
                  placeholder="Search pages, designs, customers…"
                  aria-label="Search workspace items"
                  aria-controls="workspace-search-results"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close search"
                  onClick={() => {
                    closeSearch();
                    searchTriggerRef.current?.focus();
                  }}
                >
                  <X size={16} />
                </button>
              </div>
              <div
                id="workspace-search-results"
                className="workspace-search-panel"
                role="region"
                aria-label="Workspace search results"
                aria-hidden={!searchOpen}
                inert={!searchOpen}
              >
                <div className="command-results">
                  <p className="nav-label">PAGES</p>
                  {validViews
                    .filter((v) =>
                      viewNames[v as View]
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                    )
                    .map((v) => (
                      <button
                        key={v}
                        onClick={() => navigate(v as View)}
                      >
                        <LayoutDashboard size={17} />
                        <span>{viewNames[v as View]}</span>
                        <ArrowUpRight size={16} />
                      </button>
                    ))}
                  {search.trim() && (
                    <>
                      <p className="nav-label">PRODUCTS</p>
                      {products
                        .filter((p) =>
                          p.name.toLowerCase().includes(search.trim().toLowerCase()),
                        )
                        .map((p) => (
                          <button
                            key={p.id}
                            onClick={() => editProduct(p)}
                          >
                            <Package size={17} />
                            <span>
                              {p.name}
                              <small>{p.category}</small>
                            </span>
                            <span>{money(p.price)}</span>
                          </button>
                        ))}
                      <p className="nav-label">CUSTOMERS</p>
                      {customerList
                        .filter((o) =>
                          `${o.name} ${o.email}`
                            .toLowerCase()
                            .includes(search.trim().toLowerCase()),
                        )
                        .map((o) => (
                          <button
                            key={o.id}
                            onClick={() => openCustomer(o.id)}
                          >
                            <UserRound size={17} />
                            <span>
                              {o.name}
                              <small>{o.email}</small>
                            </span>
                            <ArrowUpRight size={16} />
                          </button>
                        ))}
                      {!validViews.some((v) =>
                        viewNames[v as View]
                          .toLowerCase()
                          .includes(search.toLowerCase()),
                      ) &&
                        !products.some((p) =>
                          p.name.toLowerCase().includes(search.trim().toLowerCase()),
                        ) &&
                        !customerList.some((o) =>
                          `${o.name} ${o.email}`
                            .toLowerCase()
                            .includes(search.trim().toLowerCase()),
                        ) && (
                          <div className="empty-state" role="status">
                            <Search size={25} />
                            <h3>No results for “{search}”</h3>
                            <p>Try a page, product or customer name.</p>
                          </div>
                        )}
                    </>
                  )}
                </div>
                <div className="command-footer">
                  <kbd>esc</kbd> to close <span>Search your All in One Admin workspace</span>
                </div>
              </div>
            </div>
          </div>
          <div className="header-right" ref={popoverRef}>
            <span className="sr-only">
              Database-backed admin workspace.
            </span>
            <div className="popover-anchor">
              <IconButton
                icon={Bell}
                label="Notifications"
                onClick={() =>
                  setPopup(popup === "notifications" ? null : "notifications")
                }
              >
                {!readNotifications && availableOrders.length > 0 && <i className="notification-dot" />}
              </IconButton>
              {popup === "notifications" && (
                <div className="popover notification-popover">
                  <div className="popover-heading">
                    <strong>Notifications</strong>
                    <button onClick={() => setReadNotifications(true)}>
                      {readNotifications ? "All read" : "Mark all read"}
                    </button>
                  </div>
                  <p className="popover-caption">Recent orders</p>
                  {availableOrders.slice(0, 5).map(order => <button className="notification-item" key={order.id} onClick={() => { setReadNotifications(true); setPopup(null); openOrder(order); }}><span><ShoppingBag size={18} /></span><div><strong>{order.customer}</strong><p>{order.product} · {order.status}</p><small>{new Date(order.date).toLocaleString()}</small></div></button>)}
                  {!availableOrders.length && <p className="popover-caption">No order notifications yet.</p>}
                </div>
              )}
            </div>
            <span
              className="language-indicator"
              role="img"
              aria-label="English"
              title="English"
            >
              <svg viewBox="0 0 60 60" aria-hidden="true">
                <defs>
                  <pattern
                    id="flag-stripes"
                    width="60"
                    height="9.24"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="60" height="9.24" fill="#fff" />
                    <rect width="60" height="4.62" fill="#b22234" />
                  </pattern>
                </defs>
                <rect width="60" height="60" fill="url(#flag-stripes)" />
                <rect width="30" height="32.3" fill="#3c3b6e" />
                {[6, 13, 20, 27].map((y) =>
                  [5, 12, 19, 26].map((x) => (
                    <circle
                      key={`${x}-${y}`}
                      cx={x}
                      cy={y}
                      r="1.3"
                      fill="white"
                    />
                  )),
                )}
              </svg>
            </span>
            <div className="popover-anchor">
              <IconButton
                icon={Settings}
                label="Appearance"
                onClick={() => setPopup(popup === "theme" ? null : "theme")}
              />
              {popup === "theme" && (
                <div className="popover theme-popover">
                  <strong>Appearance</strong>
                  {[
                    { value: "light", label: "Light", icon: Sun },
                    { value: "dark", label: "Dark", icon: Moon },
                    { value: "system", label: "System", icon: Monitor },
                  ].map((t) => (
                    <button
                      key={t.value}
                      onClick={() => {
                        setTheme(t.value);
                        setPopup(null);
                      }}
                    >
                      <t.icon size={17} />
                      {t.label}
                      {theme === t.value && <Check size={16} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>
        <main key={view} id="main-content" className={view === "customer-dashboard" ? "ncrm-page" : view === "customer-details" ? "ncustomer-page" : undefined}>
          {["products", "collections", "inventory", "new-product", "bulk-products"].includes(view) && catalogLoading && <p role="status" className="crm-demo-notice">{adminDemoMode ? "Loading demo catalogue…" : "Loading catalogue from the database…"}</p>}
          {["products", "collections", "inventory", "new-product", "bulk-products"].includes(view) && catalogError && <div className="payment-error" role="alert"><span>{catalogError}</span><button className="button" onClick={() => adminDemoMode ? window.location.reload() : setCatalogReload((value) => value + 1)}>Reload catalogue</button></div>}
          {commerceError && <div className="payment-error" role="alert"><span>{commerceError}</span><button className="button" onClick={() => setCommerceReload(n => n + 1)}>Reload backend</button></div>}
          {(view === "dashboard" || view === "analytics") && <LiveAnalytics title={view === "analytics" ? "Analytics overview" : undefined} name={profile.name} customers={customerData} categories={categories} onCategory={category => { navigate("products"); setCategory(category); }} />}
          {view === "seller-kyc" && <SellerKycAdmin onToast={setToast} />}
          {view === "all-sellers" && <SellerSettings section="directory" onReviewKyc={() => navigate("seller-kyc")} />}
          {view === "seller-settings" && <SellerSettings onReviewKyc={() => navigate("seller-kyc")} />}
          {view === "seller-earnings" && <SellerSettings section="earnings" onReviewKyc={() => navigate("seller-kyc")} />}
          {view === "seller-payouts" && <SellerSettings section="payouts" onReviewKyc={() => navigate("seller-kyc")} />}
          {view === "bulk-products" && catalogReady && <BulkProducts products={products} categories={categories} onBack={() => navigate("products")} onImport={importProducts} onDownload={download} />}
          {view === "collections" && <Collections products={products} catalogReady={catalogReady} />}
          {["products", "inventory"].includes(view) && (
            <>
              <div className="page-heading">
                <div>
                  <div className="breadcrumb">
                    Products <ChevronRight size={13} />
                    Product List
                  </div>
                  <h1>{view === "inventory" ? "Inventory" : "Product List"}</h1>
                  <p>Manage your physical products, categories and available stock.</p>
                </div>
                <div className="heading-actions product-heading-actions">
                  <button className="button" disabled={!catalogReady || catalogSaving} onClick={() => { setCategoryFormError(""); setCategoryName(""); setModal("new-category"); }}><Plus size={16} />Add category</button>
                  <button className="button" disabled={!catalogReady || catalogSaving || !categories.length} onClick={() => { setCategoryFormError(""); setSeoCategory(categories[0]); setModal("category-seo"); }}><Globe size={16} />Category SEO</button>
                  <button className="icon-button" aria-label="Refresh catalogue" disabled={catalogLoading || catalogSaving} onClick={() => setCatalogReload((value) => value + 1)}><RefreshCw size={17} /></button>
                  <button
                    className="button"
                    disabled={!catalogReady}
                    onClick={() =>
                      download("all-in-one-admin-products", [
                        [
                          "ID",
                          "Product",
                          "Category",
                          "Price (INR)",
                          "Status",
                          "Sales",
                          "SKU",
                          "Available stock", "MRP (INR)", "Archived", "Low-stock threshold", "Weight (g)", "Length (cm)", "Width (cm)", "Height (cm)", "Variants (JSON)", "Images (JSON)",
                        ],
                        ...filtered.map((p) => [
                          p.id,
                          p.name,
                          p.category,
                          p.price,
                          p.status,
                          p.sales,
                          p.sku ?? p.id,
                          p.stock ?? 0, p.details?.mrp??"", p.archived?"Yes":"No", p.details?.lowStockThreshold??5, p.details?.weightGrams??0, p.details?.lengthCm??0, p.details?.widthCm??0, p.details?.heightCm??0, JSON.stringify(p.variants??[]), JSON.stringify(p.details?.images??[]),
                        ]),
                      ])
                    }
                  >
                    <ArrowDownToLine size={16} />
                    Export
                  </button>
                  <button
                    className="button primary"
                    disabled={!catalogReady || catalogSaving}
                    onClick={() => navigate("new-product")}
                  >
                    <Plus size={17} />
                    Add product
                  </button>
                  <button className="button" onClick={() => navigate("bulk-products")} disabled={!catalogReady || catalogSaving}>
                    <Upload size={17} />
                    Bulk products
                  </button>
                </div>
              </div>
              {products.some(product=>!product.archived && product.status==="Published" && lowStock(product)) && <div className="crm-demo-notice" role="status"><Package size={18}/><span>{products.filter(product=>!product.archived && product.status==="Published" && lowStock(product)).length} products have sold-out or low-stock options.</span><button className="text-button" onClick={()=>{setStatus("Low stock");setPage(1);}}>Review stock</button></div>}
              <section className="product-summary-row" aria-label="Product overview">
                
                {[
                  { label: "Total products", value: products.length, icon: Package, description: "All products in your catalogue" },
                  { label: "Published", value: products.filter((p) => p.status === "Published" && !p.archived).length, icon: BadgeCheck, description: "Products with Published status" },
                  { label: "Drafts", value: products.filter((p) => p.status === "Draft" && !p.archived).length, icon: Pencil, description: "Products with Draft status" },
                ].map(({ label, value, icon: Icon, description }) => (
                  <div className="customer-summary-item" key={label}>
                    <div className="customer-summary-label">
                      <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
                      <span>{label}</span>
                      <span className="customer-summary-info" tabIndex={0} aria-label={description}>
                        <Info size={12} strokeWidth={1.7} aria-hidden="true" />
                        <span role="tooltip">{description}</span>
                      </span>
                    </div>
                    <div className="customer-summary-bottom">
                      <div className="customer-summary-value">
                        <strong>{catalogReady ? value.toLocaleString("en-IN") : "—"}</strong>
                      </div>
                      <SummarySparkline values={productCreationTrend(products, new Date(customerData?.asOf ?? new Date().toISOString()), label === "Published" ? "Published" : label === "Drafts" ? "Draft" : undefined)} />
                    </div>
                  </div>
                ))}
              </section>
              <section className="card list-card">
                <div className="list-toolbar">
                  <label className="search-field">
                    <Search size={18} />
                    <input
                      placeholder="Search products…"
                      aria-label="Search products"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setPage(1);
                      }}
                    />
                  </label>
                  <div className="filter-controls">
                    <select
                      aria-label="Filter category"
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="All">All categories</option>
                      {categories.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter product status"
                      value={status}
                      onChange={(e) => {
                        setStatus(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="All">All statuses</option>
                      <option>Published</option>
                      <option>Draft</option><option>Low stock</option><option>Archived</option>
                    </select>
                    <select
                      aria-label="Sort products"
                      value={sort}
                      onChange={(e) => {
                        setSort(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="newest">Newest first</option>
                      <option value="price">Price: low to high</option>
                      <option value="sales">Best selling</option>
                    </select>
                  </div>
                </div>
                <div className="table-scroll">
                  <table className="data-table product-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Category</th>
                        <th>Price</th>
                        <th>Available stock</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered
                        .slice((page - 1) * pageSize, page * pageSize)
                        .map((p) => (
                          <tr key={p.id}>
                            <td>
                              <div className="product-cell">
                                {p.details?.images[0] ? <img className="product-list-image" src={p.details.images[0].url} alt={p.details.images[0].alt||p.name}/> : <Pattern color={p.color} small />}
                                <div>
                                  <button
                                    className="text-button semibold"
                                    onClick={() => {
                                      editProduct(p);
                                    }}
                                  >
                                    {p.name}
                                  </button>
                                  <small>{p.sku ?? p.id}</small>
                                </div>
                              </div>
                            </td>
                            <td>{p.category}</td>
                            <td className="semibold">{money(p.price)}</td>
                            <td><strong>{p.stock ?? 0}</strong><small className="payment-order-id">{p.archived?"Archived":(p.stock ?? 0) === 0 ? "Sold out" : lowStock(p)?"Low stock":"Available"}</small></td>
                            <td>
                              <span
                                className={`status ${p.status.toLowerCase()}`}
                              >
                                <i />
                                {p.archived?"Archived":p.status}
                              </span>
                            </td>
                            <td>
                              <button
                                className="subtle-button"
                                aria-label={`Edit ${p.name}`}
                                onClick={() => {
                                  editProduct(p);
                                }}
                              >
                                <Pencil size={16} />
                              </button>
                              <button className="text-button" disabled={catalogSaving} onClick={async()=>{try{await saveCatalog(`/api/admin/products/${encodeURIComponent(p.id)}`,"PATCH",{...p,archived:!p.archived});setToast(p.archived?"Product restored.":"Product archived; existing orders are preserved.");}catch(error){setToast(error instanceof Error?error.message:"Could not change archive state.");}}}>{p.archived?"Restore":"Archive"}</button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                {catalogReady && filtered.length === 0 && (
                  <div className="empty-state">
                    <Search size={28} />
                    <h3>{products.length ? "No products found" : "Your catalogue is ready"}</h3>
                    <p>{products.length ? "Try another search or clear your filters." : "Add your first product or import a CSV. Products are saved to your workspace database."}</p>
                    <button
                      className="button"
                      onClick={() => {
                        if (products.length) { setQuery(""); setCategory("All"); setStatus("All"); }
                        else navigate("new-product");
                      }}
                    >
                      {products.length ? "Clear filters" : "Add product"}
                    </button>
                  </div>
                )}
                {pagination(filtered.length)}
              </section>
            </>
          )}
          {view === "new-product" && <ProductEditor key={editing?.id ?? "new"} product={editing} categories={categories} catalogReady={catalogReady} saving={catalogSaving} error={productFormError} onSubmit={saveProduct} onCancel={() => navigate("products")} onUploading={setImageUploading} />}

          {view === "orders" && <RetailOrders products={products} customers={customerData} initialOrderId={retailOrderId} onChanged={() => { setCatalogReload(n => n+1); setCommerceReload(n => n+1); }} />}
          {view === "shipping" && <RetailShipping />}
          {view === "customer-dashboard" && <CustomerDashboard data={customerData} filters={crmFilters} onConfigure={() => setModal("customer-config")} onReport={() => exportCustomers()} />}
          {view === "customer-details" && (
            customerData && activeCustomer ? <CustomerDetails key={activeCustomer.id} customer={activeCustomer} data={customerData} tab={customerTab} onTabChange={(tab) => openCustomer(activeCustomer.id, tab)} author={profile.name} onOrder={(id) => { const order = availableOrders.find(order => order.id === id); if (order) openOrder(order); }} /> : customerData ? <div className="empty-state"><UserRound size={32} /><h3>Customer not found</h3><p>This customer was not found in the database.</p><button className="button" onClick={() => openCustomers()}>View customers</button></div> : <p role="status">Loading customer details…</p>
          )}
          {(view === "payments" || view === "payment-transactions" || view === "payment-refunds" || view === "payment-invoices") && (
            <PaymentWorkspace view={view} service={paymentService} gatewayMode={gatewayMode} merchant={profile.workspace} onNavigate={navigate} onViewCustomer={openCustomer} onViewOrder={(id) => { const order = availableOrders.find((order) => order.id === id); if (order) openOrder(order); else setToast("Order not found. Refresh the payment list and try again."); }} onExport={download} onToast={setToast} />
          )}
          {(view === "licenses" || view === "license-packages") && (
            <LicenseWorkspace view={view} data={customerData} store={licenseStore} onChange={setLicenseStore} onNavigate={navigate} onCustomer={openCustomer} onOrder={(id) => { const order = availableOrders.find((order) => order.id === id); if (order) openOrder(order); }} onExport={download} onToast={setToast} />
          )}
          {view === "customers" && (
            <>
              <CustomerOverview data={customerData} period={period} onPeriod={setPeriod} onExport={() => exportCustomers()} onAddCustomer={openNewCustomer} />
              <div className="crm-demo-notice"><UsersRound size={17} /><span>{adminDemoMode ? "Demo customer records and activity · Website not connected. All dates use UTC." : "Customer records and authenticated activity from the database. All dates use UTC."}</span></div>
              <div className="crm-customer-tabs" aria-label="Customer activity filters">
                {[...customerFilters, ...(!customerFilters.includes(status) ? [status] : [])].map((filter) => <button key={filter} className={status === filter ? "selected" : ""} aria-pressed={status === filter} onClick={() => { setStatus(filter); setPage(1); }}>{filter === "All" ? "All customers" : filter}<span>{filterCustomers(customerList, "", filter, "newest", customerNow, period, customerData?.logins).length}</span></button>)}
              </div>
              <section className="card list-card">
                <div className="list-toolbar">
                  <label className="search-field">
                    <Search size={18} />
                    <input
                      placeholder="Search name, email or country…"
                      aria-label="Search customers"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setPage(1);
                      }}
                    />
                  </label>
                  <div className="crm-heading-actions"><span className="muted caption">{customerRows.length} customers</span><label className="select-wrap"><span className="sr-only">Sort customers</span><select aria-label="Sort customers" value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}><option value="newest">Newest first</option><option value="name">Name A–Z</option><option value="spent">Highest spend</option><option value="login">Latest sign-in</option></select><ChevronDown size={14} /></label></div>
                </div>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Country</th>
                        <th>Activity</th>
                        <th>Orders</th>
                        <th>Total earn</th>
                        <th>Last sign-in (UTC)</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customerRows
                        .slice((page - 1) * pageSize, page * pageSize)
                        .map((o) => (
                          <tr key={o.id}>
                            <td>
                              <div className="customer-cell">
                                <span className="avatar small-avatar">
                                  {o.name
                                    .split(" ")
                                    .map((n) => n[0])
                                    .join("")}
                                </span>
                                <button
                                  className="text-button semibold"
                                  onClick={() => openCustomer(o.id)}
                                >
                                  {o.name}
                                  <small className="crm-customer-email">{o.email}</small>
                                </button>
                              </div>
                            </td>
                            <td>{o.country}</td>
                            <td><span className={`status ${isCustomerOnline(o, customerNow) ? "active" : o.lastLoginAt ? "draft" : "pending"}`}>{isCustomerOnline(o, customerNow) ? "Online" : o.lastLoginAt ? "Offline" : "Never signed in"}</span></td>
                            <td>{o.orders.length}</td>
                            <td className="semibold">
                              {money(o.totalSpent)}
                            </td>
                            <td>{o.lastLoginAt ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(o.lastLoginAt)) : "Never signed in"}</td>
                            <td>
                              <button
                                className="subtle-button customer-details-button"
                                aria-label={`View details for ${o.name}`}
                                onClick={() => openCustomer(o.id)}
                              >
                                <Eye size={18} aria-hidden="true" />
                                <span>View details</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                {!customerRows.length && (
                  <div className="empty-state">
                    <UsersRound size={28} />
                    <h3>No customers found</h3>
                    <p>Try a different name, email, country or activity filter.</p>
                    <button className="button" onClick={() => { setQuery(""); setStatus("All"); setPage(1); }}>Clear filters</button>
                  </div>
                )}
                {pagination(customerRows.length)}
              </section>
            </>
          )}
          {view === "settings" && (
            <>
              <div className="page-heading">
                <div>
                  <div className="breadcrumb">
                    Accounts <ChevronRight size={13} />
                    Settings
                  </div>
                  <h1>Workspace Settings</h1>
                  <p>Make this space your own.</p>
                </div>
              </div>
              <div className="settings-grid">
                <form
                  className="card settings-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    const name = String(form.get("name")).trim();
                    const email = String(form.get("email")).trim();
                    const workspace = String(form.get("workspace")).trim();
                    if (!name || !email || !workspace) {
                      setToast("Please complete all fields.");
                      return;
                    }
                    setProfile({ name, email, workspace });
                    setToast("Workspace preferences saved in this browser.");
                  }}
                >
                  <h2>Profile &amp; workspace</h2>
                  <p className="muted caption">
                    Personalize your workspace. These details do not create a
                    login account.
                  </p>
                  <label>
                    Your name
                    <input
                      name="name"
                      defaultValue={profile.name}
                      required
                      maxLength={50}
                    />
                  </label>
                  <label>
                    Email address
                    <input
                      name="email"
                      type="email"
                      defaultValue={profile.email}
                      required
                      maxLength={150}
                    />
                  </label>
                  <label>
                    Workspace name
                    <input
                      name="workspace"
                      defaultValue={profile.workspace}
                      required
                      maxLength={60}
                    />
                  </label>
                  <button className="button primary" type="submit">
                    Save preferences
                  </button>
                </form>
                <div>
                  <section className="card appearance-card">
                    <h2>Appearance</h2>
                    <p className="muted caption">
                      Choose what feels right for you.
                    </p>
                    <div className="theme-options">
                      {[
                        { v: "light", label: "Light", icon: Sun },
                        { v: "dark", label: "Dark", icon: Moon },
                        { v: "system", label: "System", icon: Monitor },
                      ].map((t) => (
                        <button
                          className={theme === t.v ? "selected" : ""}
                          key={t.v}
                          onClick={() => setTheme(t.v)}
                          aria-pressed={theme === t.v}
                        >
                          <t.icon size={23} />
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </section>
                  <section className="card connection-card">
                    <span className="connection-icon">
                      <Store size={21} />
                    </span>
                    <h2>Workspace backend</h2>
                    <p>
                      {adminDemoMode ? "Your admin currently shows the original demo data. Preview changes stay on this device; the backend is available separately." : "Products, customers, orders and commerce records are saved to your workspace database. Appearance preferences stay on this device."}
                    </p>
                    <span className="status pending">
                      <i />
                      {adminDemoMode ? "Demo preview active" : "Storefront integration pending"}
                    </span>
                    <p className="caption muted">
                      Connect your storefront to this backend’s authenticated APIs.
                      Configure Razorpay and private file scanning before live checkout.
                    </p>
                  </section>
                </div>
              </div>
            </>
          )}
          {view !== "dashboard" && view !== "analytics" && view !== "customer-dashboard" && (
            <footer>
              <span>
                © 2026 <strong>{profile.workspace}</strong>. All rights
                reserved.
              </span>
              <span>Made for creators. Built for growth.</span>
            </footer>
          )}
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          <span>
            <Check size={17} />
          </span>
          {toast}
          <button
            className="subtle-button"
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {modal === "new-category" && <Modal title="Add category" onClose={() => setModal(null)} preventClose={catalogSaving}>
        <form className="customer-create-form" onSubmit={saveCategory} aria-busy={catalogSaving}>
          <p className="muted caption">Categories are shared by all products in this workspace.</p>
          <label>Category name<input name="categoryName" value={categoryName} onChange={event => setCategoryName(event.target.value)} autoFocus required maxLength={80} disabled={catalogSaving} placeholder="e.g. Digital prints" /></label>
          <SeoFields name={categoryName} kind="categories" disabled={catalogSaving} />
          {categoryFormError && <p className="bulk-error" role="alert">{categoryFormError}</p>}
          <div className="modal-actions"><button className="button" type="button" data-close-dialog disabled={catalogSaving}>Cancel</button><button className="button primary" type="submit" disabled={catalogSaving}>{catalogSaving ? "Saving…" : "Add category"}</button></div>
        </form>
      </Modal>}
      {modal === "category-seo" && <Modal title="Category SEO" onClose={() => setModal(null)} preventClose={catalogSaving}>
        <form className="category-seo-form" onSubmit={saveCategorySeo} aria-busy={catalogSaving}>
          <label>Category<select value={seoCategory} onChange={event => { setSeoCategory(event.target.value); setCategoryFormError(""); }} disabled={catalogSaving} required>{categories.map(name => <option key={name}>{name}</option>)}</select></label>
          <SeoFields key={seoCategory} name={seoCategory} seo={categorySeo[seoCategory]} kind="categories" disabled={catalogSaving} />
          {categoryFormError && <p className="bulk-error" role="alert">{categoryFormError}</p>}
          <div className="modal-actions"><button className="button" type="button" data-close-dialog disabled={catalogSaving}>Cancel</button><button className="button primary" type="submit" disabled={catalogSaving}>{catalogSaving ? "Saving…" : "Save SEO"}</button></div>
        </form>
      </Modal>}
      {modal === "help" && (
        <Modal title="Welcome to Neha Admin" onClose={() => setModal(null)}>
          <div className="help-content">
            <span className="help-icon">
              <Sparkles size={26} />
            </span>
            <h3>Your marketplace. One clear view.</h3>
            <p>
              Explore your dashboard, filter orders, manage designs and
              export reports.
            </p>
            <ul>
              <li>
                <strong>Search quickly</strong>
                <span>Use ⌘/Ctrl + K to jump to a page or design.</span>
              </li>
              <li>
                <strong>Make it yours</strong>
                <span>Update your profile and appearance in Settings.</span>
              </li>
              <li>
                <strong>Manage your workspace</strong>
                <span>
                  Commerce changes are saved to the server. The existing
                  storefront has not been connected.
                </span>
              </li>
            </ul>
            <button
              data-close-dialog
              className="button primary"
              onClick={() => setModal(null)}
            >
              Got it <ArrowRight size={16} />
            </button>
          </div>
        </Modal>
      )}
      {selectedOrder && (
        <Modal
          title={`Order #${selectedOrder.id}`}
          onClose={() => setSelectedOrder(null)}
        >
          <div className="detail-summary">
            <span className={`status ${selectedOrder.status.toLowerCase()}`}>
              <i />
              {selectedOrder.status}
            </span>
            <span className="muted">{selectedOrder.date}</span>
          </div>
          <div className="detail-person">
            <span className="avatar">{selectedOrder.customer.slice(0, 1)}</span>
            <div>
              <strong>{selectedOrder.customer}</strong>
              <p>{selectedOrder.email}</p>
            </div>
          </div>
          <div className="order-product">
            <Pattern small />
            <div>
              <strong>{selectedOrder.product}</strong>
              <p>Digital design · Quantity 1</p>
            </div>
            <strong>{money(selectedOrder.amount)}</strong>
          </div>
          <dl className="order-totals">
            <div>
              <dt>Total</dt>
              <dd>{money(selectedOrder.amount)}</dd>
            </div>
            <div>
              <dt>Payment status</dt>
              <dd>{selectedOrder.status}</dd>
            </div>
          </dl>
          <p className="form-info">
            <CircleHelp size={18} />
            Payment status is confirmed by the provider. Manage captures and refunds in Payments.
          </p>
          <div className="modal-actions">
            <button
              className="button"
              onClick={() =>
                download(`order-${selectedOrder.id}`, [
                  ["Order", "Customer", "Product", "Amount (INR)", "Status"],
                  [
                    selectedOrder.id,
                    selectedOrder.customer,
                    selectedOrder.product,
                    selectedOrder.amount,
                    selectedOrder.status,
                  ],
                ])
              }
            >
              <ArrowDownToLine size={16} />
              Export order
            </button>
            {!adminDemoMode && selectedOrder.status === "Pending" && <button className="button" onClick={async () => { try { const result = await commerceRequest<{ providerOrderId: string; mode: string }>(`/api/admin/orders/${selectedOrder.id}/checkout`, {}); setToast(`Razorpay ${result.mode} checkout ready: ${result.providerOrderId}`); } catch (error) { setToast(error instanceof Error ? error.message : "Checkout could not be prepared."); } }}>Prepare checkout</button>}
            <button
              className="button primary"
              data-close-dialog
              onClick={() => setSelectedOrder(null)}
            >
              Done
            </button>
          </div>
        </Modal>
      )}
      {modal === "customer-config" && <Modal title="Configuration" drawer onClose={() => setModal(null)}><CustomerConfiguration filters={crmFilters} onChange={setCrmFilters} customerData={customerData} onViewCustomers={openCustomers} /></Modal>}
      {!adminDemoMode && modal === "new-order" && customerData && <CommerceOrder data={customerData} products={products} onClose={() => setModal(null)} onCreated={() => { setModal(null); setCommerceReload(n => n + 1); setToast("Pending order created."); }} />}
      {modal === "new-customer" && (
        <Modal title="Add new customer" onClose={() => setModal(null)}>
          <form className="customer-create-form" onSubmit={saveCustomer}>
            <p className="muted caption">{adminDemoMode ? "Add a customer to your demo preview on this device." : "Add a customer record to your workspace database."}</p>
            {customerFormError && <p className="customer-form-error" role="alert">{customerFormError}</p>}
            <label>Name<input name="name" autoComplete="name" required minLength={2} maxLength={100} placeholder="Customer name" autoFocus /></label>
            <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} placeholder="customer@example.com" /></label>
            <label>Country<input name="country" autoComplete="country-name" required minLength={2} maxLength={80} defaultValue="India" /></label>
            <div className="modal-actions"><button className="button" type="button" data-close-dialog onClick={() => setModal(null)}>Cancel</button><button className="button primary" type="submit" disabled={customerSaving}>{customerSaving ? "Saving…" : "Add customer"}</button></div>
          </form>
        </Modal>
      )}


    </div>
  );
}
