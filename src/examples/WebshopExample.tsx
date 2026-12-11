import { useRef, useState } from "react";
import { ExampleFrame } from "./ExampleFrame";
import { useExampleChannel } from "./useExampleChannel";

const KEY = "example-webshop";
const PRODUCTS = [
  { id: "mug", name: "Ceramic mug", price: 12.5 },
  { id: "notebook", name: "Dotted notebook", price: 8 },
  { id: "pen", name: "Fountain pen", price: 24 },
  { id: "bag", name: "Canvas tote bag", price: 15 },
];

interface Shop {
  cart: Record<string, number>;
  inclVat: boolean;
}
const EMPTY: Shop = { cart: {}, inclVat: true };

function isShop(value: unknown): value is Shop {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const cart = candidate.cart;
  return (
    typeof candidate.inclVat === "boolean" &&
    typeof cart === "object" &&
    cart !== null &&
    !Array.isArray(cart) &&
    Object.values(cart).every((qty) => typeof qty === "number" && qty > 0)
  );
}

function load(): Shop {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as {
      cart?: Record<string, unknown>;
      inclVat?: unknown;
    };
    const cart: Record<string, number> = {};
    for (const p of PRODUCTS) {
      const qty = parsed.cart?.[p.id];
      if (typeof qty === "number" && qty > 0) cart[p.id] = qty;
    }
    return { cart, inclVat: parsed.inclVat !== false };
  } catch {
    return EMPTY;
  }
}

function save(shop: Shop) {
  try {
    localStorage.setItem(KEY, JSON.stringify(shop));
  } catch {
    /* storage unavailable */
  }
}

export default function WebshopExample() {
  const [shop, setShop] = useState<Shop>(load);
  const shopRef = useRef(shop);
  const { tabId, send, log } = useExampleChannel("example-webshop", (msg) => {
    if (msg.kind === "state-changed" && isShop(msg.data)) {
      shopRef.current = msg.data;
      setShop(msg.data);
    }
  });

  function update(next: Shop) {
    shopRef.current = next;
    save(next);
    setShop(next);
    send("state-changed", next);
  }

  const price = (p: number) => (shop.inclVat ? p : p / 1.21).toFixed(2);
  const items = PRODUCTS.filter((p) => shop.cart[p.id]);
  const count = items.reduce((n, p) => n + shop.cart[p.id], 0);
  const total = items.reduce((sum, p) => sum + p.price * shop.cart[p.id], 0);

  return (
    <ExampleFrame
      title="Webshop: cart and settings in sync"
      intro="Add items in one window and watch the cart change in the other. No reload needed."
      tabId={tabId}
      log={log}
    >
      <p>
        Items in cart: <strong data-testid="cart-count">{count}</strong>
      </p>
      <label>
        <input
          type="checkbox"
          checked={shop.inclVat}
          data-testid="vat-toggle"
          onChange={(e) =>
            update({ ...shopRef.current, inclVat: e.target.checked })
          }
        />{" "}
        Show prices including VAT
      </label>

      <div className="ex-card">
        <h2>Products</h2>
        {PRODUCTS.map((p) => (
          <div className="ex-row" key={p.id}>
            <span>
              {p.name} <span className="ex-muted">€{price(p.price)}</span>
            </span>
            <button
              onClick={() =>
                update({
                  ...shopRef.current,
                  cart: {
                    ...shopRef.current.cart,
                    [p.id]: (shopRef.current.cart[p.id] ?? 0) + 1,
                  },
                })
              }
              data-testid={`add-${p.id}`}
            >
              Add to cart
            </button>
          </div>
        ))}
      </div>

      <div className="ex-card">
        <h2>Your cart</h2>
        {items.length === 0 && <p className="ex-muted">The cart is empty.</p>}
        {items.map((p) => (
          <div className="ex-row" key={p.id}>
            <span>
              {shop.cart[p.id]} × {p.name}
            </span>
            <button
              onClick={() => {
                const cart = { ...shopRef.current.cart };
                delete cart[p.id];
                update({ ...shopRef.current, cart });
              }}
              data-testid={`remove-${p.id}`}
            >
              Remove
            </button>
          </div>
        ))}
        {items.length > 0 && <p>Total: €{price(total)}</p>}
      </div>
      <p className="ex-muted">
        The cart is saved in the browser, so a window opened later starts with
        it. The channel only tells the windows that are already open to read it
        again.
      </p>
    </ExampleFrame>
  );
}
