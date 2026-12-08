import React, { useEffect, useRef, useState } from "react";
import {
  Apple,
  BarChart3,
  Candy,
  Check,
  Coffee,
  CupSoda,
  LayoutGrid,
  Milk,
  Package,
  ScanBarcode,
  Search,
  ShoppingCart,
  Users,
  Wheat,
} from "lucide-react";
import { money, useCountUp, useInView, useReducedMotion } from "./motion";

// Synthetic sample data for the animated preview. No real shop or account.
const products = [
  { name: "Coca-Cola 0.5 L", price: 14500, stock: 31, icon: CupSoda, tone: "rose" },
  { name: "Non (buxanka)", price: 4000, stock: 48, icon: Wheat, tone: "amber" },
  { name: "Sut 1 L", price: 13000, stock: 24, icon: Milk, tone: "sky" },
  { name: "Choy 100 g", price: 9500, stock: 18, icon: Coffee, tone: "green" },
  { name: "Olma 1 kg", price: 18000, stock: 26, icon: Apple, tone: "violet" },
  { name: "Shakar 1 kg", price: 15000, stock: 40, icon: Candy, tone: "peach" },
];
const picks = [
  { product: 0, qty: 1 },
  { product: 1, qty: 2 },
  { product: 2, qty: 1 },
];
const STEPS = 9;
const STILL = 3;
const BASE_TODAY = 4825000;
const bars = [42, 58, 47, 66, 54, 72, 61];

/** The hero's live preview: three items reach the cart, the sale is paid, stock and the day's total follow. */
export default function HeroDemo() {
  const root = useRef(null);
  const window_ = useRef(null);
  const reduced = useReducedMotion();
  const inView = useInView(root, 0.2);
  const [running, setStep] = useState(0);
  const step = reduced ? STILL : running;

  useEffect(() => {
    if (reduced || !inView) return undefined;
    let timer = 0;
    const tick = () => {
      if (!document.hidden) setStep((value) => (value + 1) % STEPS);
      timer = window.setTimeout(tick, 1100);
    };
    timer = window.setTimeout(tick, 900);
    return () => window.clearTimeout(timer);
  }, [inView, reduced]);

  const added = picks.slice(0, Math.min(step, 3));
  const total = added.reduce(
    (sum, pick) => sum + products[pick.product].price * pick.qty,
    0,
  );
  const paid = step >= 5;
  const shownTotal = useCountUp(total, reduced);
  const today = useCountUp(BASE_TODAY + (paid ? 35500 : 0), reduced);
  const picked = step >= 1 && step <= 3 ? picks[step - 1].product : -1;

  const tilt = (event) => {
    if (event.pointerType !== "mouse" || reduced) return;
    const rect = root.current.getBoundingClientRect();
    window_.current.style.setProperty(
      "--lp-rx",
      `${(-((event.clientY - rect.top) / rect.height - 0.5) * 5).toFixed(2)}deg`,
    );
    window_.current.style.setProperty(
      "--lp-ry",
      `${(((event.clientX - rect.left) / rect.width - 0.5) * 6).toFixed(2)}deg`,
    );
  };
  const untilt = () => {
    window_.current.style.setProperty("--lp-rx", "0deg");
    window_.current.style.setProperty("--lp-ry", "0deg");
  };

  return (
    <div
      className="lp-demo"
      ref={root}
      data-step={step}
      onPointerMove={tilt}
      onPointerLeave={untilt}
      aria-label="ILBI kassasining jonli namunasi. Namuna ma’lumotlar."
      role="img"
    >
      <div className="lp-demo-stage">
      <div className="lp-demo-window" ref={window_}>
        <div className="lp-demo-bar">
          <span className="lp-demo-dots">
            <i />
            <i />
            <i />
          </span>
          <span className="lp-demo-address">ilbi.uz/pos</span>
        </div>
        <div className="lp-demo-body">
          <div className="lp-demo-rail">
            <span className="is-active">
              <ShoppingCart size={15} />
            </span>
            <span>
              <LayoutGrid size={15} />
            </span>
            <span>
              <Package size={15} />
            </span>
            <span>
              <Users size={15} />
            </span>
            <span>
              <BarChart3 size={15} />
            </span>
          </div>
          <div className="lp-demo-catalog">
            <div className="lp-demo-search">
              <Search size={13} />
              <span key={picked} className={picked >= 0 ? "is-typing" : ""}>
                {picked >= 0 ? products[picked].name : "Mahsulot yoki shtrix-kod"}
              </span>
              <ScanBarcode size={14} />
            </div>
            <div className="lp-demo-chips">
              <span className="is-active">Hammasi</span>
              <span>Ichimlik</span>
              <span>Non</span>
              <span>Sut</span>
            </div>
            <div className="lp-demo-grid">
              {products.map((product, index) => {
                const Icon = product.icon;
                return (
                  <div
                    key={product.name}
                    className={`lp-demo-tile ${picked === index ? "is-picked" : ""}`}
                  >
                    <span className={`lp-demo-art lp-tone-${product.tone}`}>
                      <Icon size={20} />
                    </span>
                    <strong>{product.name}</strong>
                    <small>
                      {money(product.price)} so‘m
                      <em>
                        {index === 0 && paid ? product.stock - 1 : product.stock} ta
                      </em>
                    </small>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="lp-demo-cart">
            <div className="lp-demo-cart-head">
              <strong>Savat</strong>
              <span>{added.length}</span>
            </div>
            <ul>
              {added.map((pick) => {
                const product = products[pick.product];
                return (
                  <li key={product.name}>
                    <span>
                      {product.name}
                      <small>× {pick.qty}</small>
                    </span>
                    <b>{money(product.price * pick.qty)}</b>
                  </li>
                );
              })}
              {!added.length && <li className="lp-demo-empty">Savat bo‘sh</li>}
            </ul>
            <div className="lp-demo-total">
              <span>Jami</span>
              <strong>{money(shownTotal)} so‘m</strong>
            </div>
            <span className={`lp-demo-pay ${step === 4 ? "is-pressed" : ""}`}>
              To‘lash
            </span>
            {paid && (
              <div className="lp-demo-done">
                <span>
                  <Check size={20} strokeWidth={3} />
                </span>
                <strong>Savdo yakunlandi</strong>
                <small>Chek mijozga yuborildi</small>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
      <div className={`lp-demo-float lp-demo-stock ${paid ? "is-updated" : ""}`}>
        <span className="lp-demo-float-icon">
          <Package size={16} />
        </span>
        <span>
          <small>Ombor qoldig‘i</small>
          <strong>Coca-Cola: {paid ? 30 : 31} ta</strong>
        </span>
      </div>
      <div className="lp-demo-phone">
        <div className="lp-demo-notch" />
        <div className="lp-demo-phone-card">
          <small>Bugungi savdo</small>
          <strong>{money(today)}</strong>
          <span>so‘m · {paid ? 129 : 128} ta chek</span>
          <div className="lp-demo-bars">
            {bars.map((height, index) => (
              <i
                key={index}
                style={{
                  "--h": `${index === bars.length - 1 && paid ? height + 18 : height}%`,
                }}
              />
            ))}
          </div>
        </div>
        <div className="lp-demo-phone-row">
          <span>
            <ShoppingCart size={12} />
          </span>
          <small>Oxirgi savdo</small>
          <b>{paid ? "35 500" : "12 000"}</b>
        </div>
        <div className="lp-demo-phone-row">
          <span>
            <Package size={12} />
          </span>
          <small>Kam qolgan</small>
          <b>3 ta</b>
        </div>
      </div>
    </div>
  );
}
