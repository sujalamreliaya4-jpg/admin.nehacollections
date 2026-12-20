import type { RetailOrder } from "../lib/retail";

const date = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));

export default function OrderTracking({ order, admin = false }: { order: RetailOrder; admin?: boolean }) {
  return <div className="shop-page"><header className="shop-header"><a className="seller-portal-brand" href={admin ? "/#orders" : "/shop"}><img src="/neha-logo.png" width="50" height="50" alt="Neha Collection"/><strong>Neha Collection</strong></a><a className="button" href={admin ? "/#orders" : "/shop"}>Back to {admin ? "orders" : "shop"}</a></header><main className="shop-main">
    <div className="page-heading"><div><h1>Order tracking</h1><p>{order.id}</p></div><a className="button" href={`/orders/${encodeURIComponent(order.id)}/tracking`}>Refresh status</a></div>
    {order.id.startsWith("NC-DEMO-") && <p className="payment-demo-notice">Demo tracking · Sample order and AWB. No parcel has been dispatched.</p>}
    <section className="card shop-orders"><h2>{order.status}</h2><p>Last updated: <time dateTime={order.updatedAt}>{date(order.updatedAt)} IST</time></p>
      {order.status === "Cancelled" ? <p>This order was cancelled.</p> : order.status === "Delivery failed" ? <p>The delivery attempt failed. Contact the store for the next update.</p> : order.status === "Delivered" ? <p>Your order is marked as delivered.</p> : <p>Delivery updates are recorded by the store. Refresh to see the latest saved status.</p>}
      <dl className="shop-totals"><div><dt>Courier</dt><dd>{order.shipment.courier || "Not assigned yet"}</dd></div><div><dt>AWB / tracking number</dt><dd>{order.shipment.awb || "Not assigned yet"}</dd></div><div><dt>Deliver to</dt><dd>{order.address.name} · {order.address.city}, {order.address.pin}</dd></div></dl>
      {order.shipment.trackingUrl && <a className="button" href={order.shipment.trackingUrl} target="_blank" rel="noreferrer">Track with courier</a>}
    </section>
    <section className="card shop-orders"><h2>Tracking history</h2><ol className="payment-history">{order.history.map((event,index) => <li key={index}><i/><div><strong>{event.detail}</strong><p><time dateTime={event.at}>{date(event.at)} IST</time></p></div></li>)}</ol><p className="muted caption">Courier scans and delivery estimates are available through the courier link when provided.</p></section>
    <section className="card shop-orders"><h2>Order items</h2>{order.items.map(item => <p key={item.productId}>{item.name} · {item.sku} × {item.quantity}</p>)}</section>
  </main></div>;
}
