import React, {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BadgePercent,
  BarChart3,
  Check,
  ChevronDown,
  CircleHelp,
  DatabaseBackup,
  Globe,
  HandCoins,
  History,
  KeyRound,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
  Package,
  Phone,
  Printer,
  RotateCcw,
  ScanBarcode,
  Send,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Sun,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import IlbiLogo from "../components/common/IlbiLogo";
import { CONTACTS } from "../content/contacts";
import IlbiLoader from "../components/common/IlbiLoader";
import { paths } from "../components/common/ilbi/logo";
import { useTheme } from "../context/ThemeContext";
import { useAuth } from "../hooks/useAuth";
import { docsApi } from "../api/client";
import HeroDemo from "../components/landing/HeroDemo";
import {
  money,
  useInView,
  useReducedMotion,
  useReveal,
} from "../components/landing/motion";
import "./Landing.css";

const MarkdownViewer = lazy(() => import("../components/docs/MarkdownViewer"));

const ticker = [
  "Shtrix-kod skaneri",
  "Elektron tarozi",
  "Yorliq chop etish",
  "Nasiya daftari",
  "Aralash to‘lov",
  "Chegirma va aksiyalar",
  "Bonus ballar",
  "Excel hisobotlar",
  "Telegram xabarlari",
  "Bir nechta do‘kon",
  "Kunlik zaxira nusxa",
  "Rol va ruxsatlar",
];

const steps = [
  {
    icon: ShoppingCart,
    tag: "Kassa",
    title: "Kassada sotasiz",
    text: "Mahsulotni skaner, tarozi yoki nom orqali topasiz. To‘lov naqd, karta, nasiya yoki aralash bo‘lishi mumkin.",
    value: "14 500 so‘m",
    note: "Coca-Cola 0.5 L · naqd",
  },
  {
    icon: Package,
    tag: "Ombor",
    title: "Qoldiq o‘zi kamayadi",
    text: "Sotilgan mahsulot ombordan darhol ayriladi. Kam qolsa, ILBI oldindan ogohlantiradi.",
    value: "31 → 30 ta",
    note: "Asosiy ombor · qoldiq yangilandi",
  },
  {
    icon: HandCoins,
    tag: "Mijoz",
    title: "Mijoz hisobiga yoziladi",
    text: "Savdo mijozga biriktiriladi. Nasiya bo‘lsa, qarz va keyingi to‘lovlar alohida yuritiladi.",
    value: "Aziza R.",
    note: "Xaridlar tarixi · bonus ball",
  },
  {
    icon: BarChart3,
    tag: "Hisobot",
    title: "Natija hisobotda ko‘rinadi",
    text: "Kun yakuni, foyda va eng ko‘p sotilganlar tayyor. Xohlasangiz Excelga yuklab olasiz.",
    value: "+14 500 so‘m",
    note: "Bugungi tushumga qo‘shildi",
  },
];

const devices = [
  {
    icon: Monitor,
    title: "Windows dasturi",
    text: "Kassa uchun asosiy joy.",
    points: [
      "Internet uzilsa ham savdo davom etadi",
      "Chek printeri va shtrix-kod skaneri",
      "Smena va kassa hisoboti",
    ],
  },
  {
    icon: Globe,
    title: "Brauzer orqali",
    text: "ilbi.uz da istalgan kompyuterdan.",
    points: [
      "Hech narsa o‘rnatish shart emas",
      "Ombor, hisobot va sozlamalar",
      "Bir nechta do‘konni boshqarish",
    ],
  },
  {
    icon: Smartphone,
    title: "Android ilova",
    text: "Do‘kon cho‘ntagingizda.",
    points: [
      "Telefonda savdo va katalog",
      "Kunlik savdoni kuzatish",
      "Barmoq izi bilan tez kirish",
    ],
  },
];

const security = [
  {
    icon: ShieldCheck,
    title: "Ikki bosqichli kirish",
    text: "Paroldan tashqari Telegram’ga yuborilgan kod so‘raladi.",
  },
  {
    icon: KeyRound,
    title: "Rol va ruxsatlar",
    text: "Kassir, omborchi va menejer faqat o‘z bo‘limini ko‘radi.",
  },
  {
    icon: History,
    title: "Amallar tarixi",
    text: "Kim, qachon va nimani o‘zgartirgani yozib boriladi.",
  },
  {
    icon: DatabaseBackup,
    title: "Kunlik zaxira nusxa",
    text: "Ma’lumotlar har kecha alohida joyga nusxalanadi.",
  },
];

const faqs = [
  [
    "ILBI qanday biznes uchun?",
    "Mahsulot sotadigan do‘konlar uchun: oziq-ovqat, kiyim, qurilish mollari, dorixona va boshqalar. Kassa, ombor, mijozlar, nasiya va jamoa hisobi bitta platformada.",
  ],
  [
    "Internet uzilsa nima bo‘ladi?",
    "Windows dasturida internetsiz ishlashni yoqsangiz, kassa savdoni davom ettiradi. Internet qaytgach, savdolar serverga o‘zi yuboriladi.",
  ],
  [
    "Bir nechta do‘konni boshqarsa bo‘ladimi?",
    "Ha. Hisobingizga biriktirilgan do‘konlar orasida almashasiz, har birining mahsulotlari, qoldiqlari va jamoasi bilan alohida ishlaysiz.",
  ],
  [
    "Xodimlar hamma ma’lumotni ko‘radimi?",
    "Yo‘q. Xodim faqat roliga va do‘kon egasi bergan ruxsatlarga mos bo‘limlarni ko‘radi.",
  ],
  [
    "Ishlash uchun nima kerak?",
    "Internetga ulangan kompyuter yoki telefon va ILBI hisobi. Skaner, chek printeri va tarozini ham ulash mumkin.",
  ],
  [
    "Qanday boshlayman?",
    "Hisobingiz bo‘lsa, “Tizimga kirish” tugmasini bosing. Hali hisobingiz bo‘lmasa, yordam sahifasida murojaat qoldiring: ulanish tartibini tushuntirib beramiz.",
  ],
];

function keepDialogFocus(event) {
  if (event.key !== "Tab") return;
  const focusable = [
    ...event.currentTarget.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]',
    ),
  ].filter((node) => node.getClientRects().length);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

function LegalDialog({ documentKey, onClose }) {
  const dialog = useRef(null);
  const [content, setContent] = useState("");
  const [state, setState] = useState("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const node = dialog.current;
    const previousFocus = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (previousFocus?.isConnected)
        previousFocus.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    let alive = true;
    docsApi
      .getDoc(documentKey)
      .then((data) => {
        if (!alive) return;
        setContent(data.content || "Hujjat matni hozircha mavjud emas.");
        setState("ready");
      })
      .catch(() => {
        if (alive) setState("error");
      });
    return () => {
      alive = false;
    };
  }, [documentKey, retry]);
  return (
    <dialog
      ref={dialog}
      className="lp-dialog lp-legal"
      aria-labelledby="lp-legal-title"
      onKeyDown={keepDialogFocus}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="lp-dialog-top">
        <h2 id="lp-legal-title">
          {documentKey === "maxfiylik_siyosati"
            ? "Maxfiylik siyosati"
            : "Foydalanish qoidalari"}
        </h2>
        <button
          type="button"
          className="lp-icon-button"
          onClick={onClose}
          aria-label="Hujjatni yopish"
        >
          <X size={20} />
        </button>
      </div>
      <div className="lp-legal-body">
        {state === "loading" ? (
          <p role="status">
            <IlbiLoader label="Hujjat yuklanmoqda…" />
          </p>
        ) : state === "error" ? (
          <div role="alert">
            <p>Hujjatni yuklab bo‘lmadi. Qayta urinib ko‘ring.</p>
            <button
              type="button"
              className="lp-button lp-button-primary"
              onClick={() => {
                setState("loading");
                setRetry((value) => value + 1);
              }}
            >
              Qayta yuklash
              <RotateCcw size={16} />
            </button>
          </div>
        ) : (
          <Suspense
            fallback={
              <p>
                <IlbiLoader label="Hujjat tayyorlanmoqda…" />
              </p>
            }
          >
            <MarkdownViewer content={content} />
          </Suspense>
        )}
      </div>
    </dialog>
  );
}

/** The logo mark assembles itself when it comes into view: dot, stem, bowl, then the ribbon. */
function AssemblingMark() {
  const id = `lp-mark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      className="lp-mark"
      viewBox="0 0 280 280"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id={`${id}-ribbon`}
          x1="90"
          y1="5"
          x2="165"
          y2="266"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#c77dff" />
          <stop offset=".43" stopColor="#8e3beb" />
          <stop offset="1" stopColor="#5a189a" />
        </linearGradient>
        <linearGradient id={`${id}-shine`}>
          <stop stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".7" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}-clip`}>
          <path d={paths.ribbon} />
        </clipPath>
      </defs>
      <path className="lp-mark-dot" d={paths.dot} />
      <path className="lp-mark-stem" d={paths.stem} />
      <path className="lp-mark-bowl" d={paths.bowl} />
      <g className="lp-mark-ribbon">
        <path d={paths.ribbon} fill={`url(#${id}-ribbon)`} />
        <path
          d={paths.ribbonFace}
          fill="#8e3beb"
          clipPath={`url(#${id}-clip)`}
        />
        <path d={paths.ribbonTurn} fill="#7425c9" />
        <g clipPath={`url(#${id}-clip)`}>
          <rect
            className="lp-mark-shine"
            x="-60"
            y="-20"
            width="110"
            height="320"
            fill={`url(#${id}-shine)`}
          />
        </g>
      </g>
    </svg>
  );
}

function FeatureCard({ className = "", icon: Icon, title, text, children, index }) {
  return (
    <article
      className={`lp-card lp-bento-card ${className}`}
      data-reveal
      style={{ "--i": index }}
    >
      <div className="lp-viz" aria-hidden="true">
        {children}
      </div>
      <div className="lp-card-copy">
        <span className="lp-card-icon">
          <Icon size={18} />
        </span>
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
    </article>
  );
}

function Workflow() {
  const section = useRef(null);
  const reduced = useReducedMotion();
  const inView = useInView(section, 0.35);
  const [active, setActive] = useState(0);
  const [manual, setManual] = useState(false);
  const tabs = useRef([]);
  const base = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  useEffect(() => {
    if (reduced || manual || !inView) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) setActive((value) => (value + 1) % steps.length);
    }, 3400);
    return () => window.clearInterval(timer);
  }, [reduced, manual, inView]);

  const choose = (index, focus = false) => {
    setManual(true);
    setActive(index);
    if (focus) tabs.current[index]?.focus();
  };
  const onKey = (event) => {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (event.key in keys) {
      event.preventDefault();
      choose((active + keys[event.key] + steps.length) % steps.length, true);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      choose(event.key === "Home" ? 0 : steps.length - 1, true);
    }
  };
  const step = steps[active];
  const StepIcon = step.icon;
  return (
    <section
      id="jarayon"
      className="lp-section lp-container"
      aria-labelledby="lp-flow-title"
      ref={section}
    >
      <div className="lp-section-head" data-reveal>
        <span className="lp-kicker">Qanday ishlaydi</span>
        <h2 id="lp-flow-title">
          Bitta savdo. <span>To‘rt joyda natija.</span>
        </h2>
        <p>
          Kassada bir marta bosasiz, qolganini ILBI o‘zi bog‘laydi. Hech narsani
          ikki marta yozish kerak emas.
        </p>
      </div>
      <div
        className={`lp-flow ${manual ? "is-manual" : ""}`}
        data-reveal
        style={{ "--step": active, "--steps": steps.length }}
      >
        <div
          className="lp-flow-tabs"
          role="tablist"
          aria-label="Savdo jarayoni bosqichlari"
          aria-orientation="vertical"
          onKeyDown={onKey}
        >
          <span className="lp-flow-line" aria-hidden="true">
            <i />
          </span>
          {steps.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.tag}
                ref={(node) => {
                  tabs.current[index] = node;
                }}
                type="button"
                role="tab"
                id={`${base}-tab-${index}`}
                aria-selected={index === active}
                aria-controls={`${base}-panel`}
                tabIndex={index === active ? 0 : -1}
                className={`lp-flow-tab ${index === active ? "is-active" : ""} ${index < active ? "is-done" : ""}`}
                onClick={() => choose(index)}
              >
                <span className="lp-flow-num">
                  <Icon size={18} />
                </span>
                <span className="lp-flow-copy">
                  <strong>{item.title}</strong>
                  <small>{item.text}</small>
                </span>
              </button>
            );
          })}
        </div>
        <div
          className="lp-flow-panel"
          role="tabpanel"
          id={`${base}-panel`}
          aria-labelledby={`${base}-tab-${active}`}
          tabIndex={0}
        >
          <div className="lp-flow-orbit" aria-hidden="true" />
          <div className="lp-flow-result" key={active}>
            <span className="lp-flow-badge">
              <StepIcon size={16} /> {step.tag}
            </span>
            <strong>{step.value}</strong>
            <small>{step.note}</small>
            <span className="lp-flow-check">
              <Check size={15} strokeWidth={3} /> {active + 1}/{steps.length}{" "}
              bosqich
            </span>
          </div>
          <div className="lp-flow-chain" aria-hidden="true">
            {steps.map((item, index) => {
              const Icon = item.icon;
              return (
                <span
                  key={item.tag}
                  className={index <= active ? "is-lit" : ""}
                >
                  <Icon size={16} />
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Landing() {
  const { isDark, toggleTheme } = useTheme();
  const { hash } = useLocation();
  const root = useRef(null);
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [legal, setLegal] = useState(null);
  const [year] = useState(() => new Date().getFullYear());
  useReveal(root);

  useEffect(() => {
    if (!hash) return;
    const target = document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView({ behavior: "instant", block: "start" });
  }, [hash]);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 8);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (event) => {
      if (event.key === "Escape") {
        setMenu(false);
        document.getElementById("lp-menu-toggle")?.focus();
      }
    };
    const outside = (event) => {
      if (!event.target.closest(".lp-header")) setMenu(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", outside);
    };
  }, [menu]);

  // A signed-in visitor sees that at once: the public page never looks signed out
  // while its links would open the account.
  const { isAuthenticated, isAdmin } = useAuth();
  const destination = isAuthenticated ? "/dashboard" : "/login";
  const entry = isAuthenticated
    ? isAdmin
      ? "Boshqaruv paneli"
      : "Ish stoliga o‘tish"
    : "Tizimga kirish";
  const nav = [
    ["#imkoniyatlar", "Imkoniyatlar"],
    ["#jarayon", "Qanday ishlaydi"],
    ["#qurilmalar", "Qurilmalar"],
    ["#savollar", "Savollar"],
    ["#aloqa", "Aloqa"],
    ["/download", "Yuklab olish"],
  ];

  return (
    <div className="ilbi-landing" ref={root}>
      <a className="lp-skip" href="#asosiy">
        Asosiy mazmunga o‘tish
      </a>
      <div className="lp-progress" aria-hidden="true" />
      <header className={`lp-header ${scrolled ? "is-scrolled" : ""}`}>
        <div className="lp-container lp-header-inner">
          <Link to="/" aria-label="ILBI bosh sahifa" className="lp-brand">
            <IlbiLogo size={34} />
          </Link>
          <nav
            className={`lp-nav ${menu ? "is-open" : ""}`}
            id="lp-navigation"
            aria-label="Asosiy navigatsiya"
          >
            {nav.map(([href, label]) =>
              href.startsWith("#") ? (
                <a key={href} href={href} onClick={() => setMenu(false)}>
                  {label}
                </a>
              ) : (
                <Link key={href} to={href} onClick={() => setMenu(false)}>
                  {label}
                </Link>
              ),
            )}
            <Link
              to={destination}
              className="lp-mobile-entry"
              onClick={() => setMenu(false)}
            >
              {entry}
              <ArrowUpRight size={16} />
            </Link>
          </nav>
          <div className="lp-header-actions">
            <button
              type="button"
              className="lp-icon-button"
              onClick={toggleTheme}
              aria-label={
                isDark ? "Kunduzgi rejimga o‘tish" : "Tungi rejimga o‘tish"
              }
            >
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <Link className="lp-header-entry" to={destination}>
              {entry}
              <ArrowUpRight size={16} />
            </Link>
            <button
              id="lp-menu-toggle"
              type="button"
              className="lp-icon-button lp-menu-button"
              onClick={() => setMenu((value) => !value)}
              aria-expanded={menu}
              aria-controls="lp-navigation"
              aria-label={menu ? "Menyuni yopish" : "Menyuni ochish"}
            >
              {menu ? <X size={21} /> : <Menu size={21} />}
            </button>
          </div>
        </div>
      </header>

      <main id="asosiy">
        <section className="lp-hero" aria-labelledby="lp-title">
          <div className="lp-aurora" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div className="lp-grid-bg" aria-hidden="true" />
          <div className="lp-container lp-hero-inner">
            <span className="lp-pill lp-enter" style={{ "--d": 0 }}>
              <Sparkles size={14} />
              Yangi: tarozi, yorliqlar va mahsulot kartasi
            </span>
            <h1 id="lp-title" className="lp-enter" style={{ "--d": 1 }}>
              Savdo, ombor va hisobot{" "}
              <span className="lp-gradient-text">bitta joyda.</span>
            </h1>
            <p className="lp-lead lp-enter" style={{ "--d": 2 }}>
              ILBI do‘koningizning kassasi, ombori, mijozlari va hisobotini
              bitta tizimga jamlaydi. Kompyuterda, telefonda va brauzerda bir xil
              ishlaydi.
            </p>
            <div className="lp-hero-actions lp-enter" style={{ "--d": 3 }}>
              <Link
                to={isAuthenticated ? destination : "/support"}
                className="lp-button lp-button-primary lp-button-lg"
              >
                {isAuthenticated ? entry : "Ulanish uchun yozing"}
                <ArrowRight size={18} />
              </Link>
              <Link
                to="/download"
                className="lp-button lp-button-ghost lp-button-lg"
              >
                Dasturni yuklab olish
              </Link>
            </div>
            <ul className="lp-hero-facts lp-enter" style={{ "--d": 4 }}>
              <li>
                <Monitor size={16} /> Windows
              </li>
              <li>
                <Smartphone size={16} /> Android
              </li>
              <li>
                <Globe size={16} /> Brauzer
              </li>
              <li>
                <WifiOff size={16} /> Internetsiz kassa
              </li>
            </ul>
          </div>
          <div
            className="lp-container lp-hero-visual lp-enter"
            style={{ "--d": 4 }}
          >
            <HeroDemo />
          </div>
        </section>

        <div className="lp-ticker" aria-label="ILBI imkoniyatlari">
          <div className="lp-ticker-track">
            {[0, 1].map((copy) => (
              <ul key={copy} aria-hidden={copy === 1 || undefined}>
                {ticker.map((item) => (
                  <li key={item}>
                    <span className="lp-ticker-dot" />
                    {item}
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>

        <section
          id="imkoniyatlar"
          className="lp-section lp-container"
          aria-labelledby="lp-features-title"
        >
          <div className="lp-section-head" data-reveal>
            <span className="lp-kicker">Imkoniyatlar</span>
            <h2 id="lp-features-title">
              Do‘konga kerak bo‘lgan <span>hamma narsa.</span>
            </h2>
            <p>
              Har kuni ishlatiladigan amallar oddiy va tez. Murakkab hisob-kitobni
              ILBI o‘z zimmasiga oladi.
            </p>
          </div>
          <div className="lp-bento">
            <FeatureCard
              className="lp-span-2 lp-viz-scan"
              icon={ScanBarcode}
              title="Tez kassa"
              text="Shtrix-kod, tarozi kodi yoki nom bo‘yicha toping. Naqd, karta, nasiya yoki aralash to‘lov bir oynada."
              index={0}
            >
              <div className="lp-scan">
                <div className="lp-barcode">
                  <i className="lp-laser" />
                  <span>4 780012 345678</span>
                </div>
                <div className="lp-scan-result">
                  <span className="lp-scan-check">
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <span>
                    <b>Coca-Cola 0.5 L</b>
                    <small>Savatga qo‘shildi</small>
                  </span>
                  <strong>14&nbsp;500</strong>
                </div>
                <div className="lp-scan-pay">
                  <span>Naqd</span>
                  <span className="is-on">Karta</span>
                  <span>Nasiya</span>
                  <span>Aralash</span>
                </div>
              </div>
            </FeatureCard>
            <FeatureCard
              className="lp-viz-stock"
              icon={Package}
              title="Ombor nazorati"
              text="Kirim, ko‘chirish va inventarizatsiya. Kam qolgan mahsulotni oldindan bilasiz."
              index={1}
            >
              <ul className="lp-stock">
                <li style={{ "--v": "82%" }}>
                  <span>Non</span>
                  <i />
                  <b>48</b>
                </li>
                <li style={{ "--v": "54%" }}>
                  <span>Sut 1 L</span>
                  <i />
                  <b>24</b>
                </li>
                <li className="is-low" style={{ "--v": "9%" }}>
                  <span>Choy</span>
                  <i />
                  <b>3</b>
                </li>
              </ul>
            </FeatureCard>
            <FeatureCard
              className="lp-viz-debt"
              icon={HandCoins}
              title="Nasiya daftari"
              text="Kim qancha qarz, qachon to‘lashi kerak: hammasi mijoz kartasida."
              index={2}
            >
              <ul className="lp-debts">
                <li>
                  <span className="lp-avatar">AR</span>
                  <span>Aziza R.</span>
                  <b>120&nbsp;000</b>
                </li>
                <li className="is-paid">
                  <span className="lp-avatar">BT</span>
                  <span>Bekzod T.</span>
                  <b>
                    <em>
                      <Check size={12} strokeWidth={3} /> To‘landi
                    </em>
                  </b>
                </li>
                <li>
                  <span className="lp-avatar">MS</span>
                  <span>Malika S.</span>
                  <b>40&nbsp;000</b>
                </li>
              </ul>
            </FeatureCard>
            <FeatureCard
              className="lp-span-2 lp-viz-chart"
              icon={BarChart3}
              title="Hisobot va tahlil"
              text="Kunlik savdo, foyda, ABC tahlil va qoldiq. Istalgan davrni bir bosishda Excelga yuklab olasiz."
              index={3}
            >
              <div className="lp-chart">
                <div className="lp-chart-head">
                  <span>
                    <small>Haftalik tushum</small>
                    <b>{money(31480000)} so‘m</b>
                  </span>
                  <em>+18%</em>
                </div>
                <svg viewBox="0 0 320 110" preserveAspectRatio="none">
                  <path
                    className="lp-chart-area"
                    d="M0 92 C30 86 44 70 72 72 S120 52 150 58 S205 30 232 36 S290 14 320 10 V110 H0 Z"
                  />
                  <path
                    className="lp-chart-line"
                    pathLength="1"
                    d="M0 92 C30 86 44 70 72 72 S120 52 150 58 S205 30 232 36 S290 14 320 10"
                  />
                </svg>
                <div className="lp-chart-days">
                  {["Du", "Se", "Ch", "Pa", "Ju", "Sh", "Ya"].map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </div>
              </div>
            </FeatureCard>
            <FeatureCard
              className="lp-viz-team"
              icon={Users}
              title="Jamoa va ruxsatlar"
              text="Har bir xodimga o‘z roli. Kassir narxni o‘zgartira olmaydi, agar siz ruxsat bermasangiz."
              index={4}
            >
              <ul className="lp-roles">
                <li>
                  <span>Savdo qilish</span>
                  <i className="is-on" />
                </li>
                <li>
                  <span>Narxni o‘zgartirish</span>
                  <i />
                </li>
                <li>
                  <span>Hisobotni ko‘rish</span>
                  <i className="is-on lp-late" />
                </li>
              </ul>
            </FeatureCard>
            <FeatureCard
              className="lp-viz-promo"
              icon={BadgePercent}
              title="Aksiya va bonus"
              text="Chegirma, to‘plam narxi va bonus ballar mijozni qaytaradi."
              index={5}
            >
              <div className="lp-tag">
                <span className="lp-tag-hole" />
                <small>Choy 100 g</small>
                <s>10&nbsp;500</s>
                <strong>9&nbsp;500</strong>
                <em>−10%</em>
              </div>
            </FeatureCard>
            <FeatureCard
              className="lp-span-2 lp-viz-label"
              icon={Printer}
              title="Yorliq va tarozi"
              text="Narx yorliqlarini chop eting. Tarozi yorlig‘idagi og‘irlik kassaga o‘zi tushadi."
              index={6}
            >
              <div className="lp-printer">
                <span className="lp-printer-slot" />
                <div className="lp-label">
                  <small>Olma, 1 kg</small>
                  <strong>18&nbsp;000</strong>
                  <i className="lp-label-code" />
                </div>
              </div>
            </FeatureCard>
            <FeatureCard
              className="lp-span-2 lp-viz-telegram"
              icon={Send}
              title="Telegram xabarlari"
              text="Kun yakuni va muhim hodisalar telefoningizga o‘zi keladi."
              index={7}
            >
              <div className="lp-chat">
                <span className="lp-typing">
                  <i />
                  <i />
                  <i />
                </span>
                <div className="lp-bubble">
                  <b>ILBI · Kun yakuni</b>
                  <span>Tushum: 4&nbsp;860&nbsp;500 so‘m</span>
                  <span>Cheklar: 129 ta</span>
                </div>
              </div>
            </FeatureCard>
          </div>
        </section>

        <Workflow />

        <section
          id="qurilmalar"
          className="lp-section lp-container"
          aria-labelledby="lp-devices-title"
        >
          <div className="lp-section-head" data-reveal>
            <span className="lp-kicker">Qurilmalar</span>
            <h2 id="lp-devices-title">
              Qaysi qurilmada bo‘lsangiz ham, <span>ma’lumot bitta.</span>
            </h2>
            <p>
              Kassada sotilgan mahsulot telefoningizdagi hisobotda bir zumda
              ko‘rinadi. Hamma qurilma bir bazaga ulangan.
            </p>
          </div>
          <div className="lp-devices">
            <span className="lp-sync" aria-hidden="true">
              <i />
            </span>
            {devices.map((device, index) => {
              const Icon = device.icon;
              return (
                <article
                  key={device.title}
                  className="lp-card lp-device"
                  data-reveal
                  style={{ "--i": index }}
                >
                  <span className="lp-device-icon">
                    <Icon size={24} />
                  </span>
                  <h3>{device.title}</h3>
                  <p>{device.text}</p>
                  <ul>
                    {device.points.map((point) => (
                      <li key={point}>
                        <Check size={15} strokeWidth={2.6} />
                        {point}
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
          <div className="lp-center" data-reveal>
            <Link to="/download" className="lp-button lp-button-ghost">
              Yuklab olish sahifasi <ArrowRight size={17} />
            </Link>
          </div>
        </section>

        <section
          id="xavfsizlik"
          className="lp-security"
          aria-labelledby="lp-security-title"
        >
          <div className="lp-security-glow" aria-hidden="true" />
          <div className="lp-container lp-security-inner">
            <div className="lp-section-head lp-security-head" data-reveal>
              <span className="lp-kicker">Xavfsizlik</span>
              <h2 id="lp-security-title">
                Ma’lumotlaringiz <span>himoyada.</span>
              </h2>
              <p>
                Do‘kon hisobi biznesning yuragi. Shuning uchun kirish, ruxsat va
                zaxira masalasiga alohida e’tibor berilgan.
              </p>
            </div>
            <div className="lp-security-grid">
              {security.map((item, index) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.title}
                    className="lp-security-item"
                    data-reveal
                    style={{ "--i": index }}
                  >
                    <span>
                      <Icon size={20} />
                    </span>
                    <h3>{item.title}</h3>
                    <p>{item.text}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section
          id="savollar"
          className="lp-section lp-container lp-faq-section"
          aria-labelledby="lp-faq-title"
        >
          <div className="lp-section-head" data-reveal>
            <span className="lp-kicker">Savollar</span>
            <h2 id="lp-faq-title">
              Ko‘p so‘raladigan <span>savollar.</span>
            </h2>
            <p>
              Javob topilmadimi?{" "}
              <Link to="/support" className="lp-text-link">
                Yordam sahifasida yozing
              </Link>
              .
            </p>
          </div>
          <div className="lp-faq-list" data-reveal>
            {faqs.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section
          id="aloqa"
          className="lp-section lp-container lp-contact-section"
          aria-labelledby="lp-contact-title"
        >
          <div className="lp-section-head" data-reveal>
            <span className="lp-kicker">Aloqa</span>
            <h2 id="lp-contact-title">
              Biz bilan <span>bog‘laning.</span>
            </h2>
            <p>
              Ulanish, narx yoki ish jarayoni bo‘yicha savolingiz bo‘lsa, o‘zingizga
              qulay yo‘lni tanlang. Buning uchun akkaunt shart emas.
            </p>
          </div>
          <div className="lp-contact-grid" data-reveal>
            <a className="lp-contact-card" href={`tel:${CONTACTS.phone}`}>
              <span className="lp-contact-icon" aria-hidden="true">
                <Phone size={24} />
              </span>
              <span className="lp-contact-label">Qo‘ng‘iroq qiling</span>
              <strong className="lp-contact-value">{CONTACTS.phoneDisplay}</strong>
              <span className="lp-contact-note">To‘g‘ridan-to‘g‘ri gaplashamiz.</span>
              <span className="lp-contact-action">
                Qo‘ng‘iroq qilish <ArrowRight size={16} />
              </span>
            </a>
            <a
              className="lp-contact-card"
              href={CONTACTS.telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="lp-contact-icon" aria-hidden="true">
                <Send size={24} />
              </span>
              <span className="lp-contact-label">Telegramda yozing</span>
              <strong className="lp-contact-value">@{CONTACTS.telegram}</strong>
              <span className="lp-contact-note">Operator bilan yozishma.</span>
              <span className="lp-contact-action">
                Telegramni ochish <ArrowUpRight size={16} />
              </span>
            </a>
            <Link className="lp-contact-card" to="/support">
              <span className="lp-contact-icon" aria-hidden="true">
                <MessageCircle size={24} />
              </span>
              <span className="lp-contact-label">Saytda yozing</span>
              <strong className="lp-contact-value">Yordam markazi</strong>
              <span className="lp-contact-note">
                Murojaat qoldiring, javob shu chatga keladi.
              </span>
              <span className="lp-contact-action">
                Murojaat yozish <ArrowRight size={16} />
              </span>
            </Link>
          </div>
        </section>

        <section className="lp-container lp-final-section" data-reveal>
          <div className="lp-final">
            <div className="lp-final-rings" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <div className="lp-final-mark">
              <AssemblingMark />
            </div>
            <h2>Do‘koningizni ILBI bilan boshqaring</h2>
            <p>
              Ulanish, mahsulotlarni kiritish va xodimlarni qo‘shishda yordam
              beramiz.
            </p>
            <div className="lp-final-actions">
              <Link to="/support" className="lp-button lp-button-light">
                Ulanish uchun yozing <ArrowRight size={17} />
              </Link>
              <Link to={destination} className="lp-button lp-button-outline">
                {entry}
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container">
          <div className="lp-footer-top">
            <Link to="/" aria-label="ILBI bosh sahifa">
              <IlbiLogo size={32} />
            </Link>
            <p>Savdo, ombor va hisobot bitta joyda.</p>
            <address className="lp-footer-contacts" aria-label="Aloqa">
              <a href={`tel:${CONTACTS.phone}`}>
                <Phone size={15} aria-hidden="true" />
                {CONTACTS.phoneDisplay}
              </a>
              <a href={CONTACTS.telegramUrl} target="_blank" rel="noopener noreferrer">
                <Send size={15} aria-hidden="true" />@{CONTACTS.telegram}
              </a>
            </address>
            <a
              href="#asosiy"
              className="lp-back-top"
              aria-label="Sahifa boshiga qaytish"
            >
              <ArrowUpRight size={20} />
            </a>
          </div>
          <div className="lp-footer-bottom">
            <span>© {year} ILBI</span>
            <nav aria-label="Qo‘shimcha havolalar">
              <Link to="/download">Yuklab olish</Link>
              <button
                type="button"
                onClick={() => setLegal("maxfiylik_siyosati")}
              >
                Maxfiylik siyosati
              </button>
              <button
                type="button"
                onClick={() => setLegal("foydalanish_qoidalari")}
              >
                Foydalanish qoidalari
              </button>
              <Link to="/support">
                <CircleHelp size={14} />
                Yordam
              </Link>
            </nav>
            <span>ilbi.uz</span>
          </div>
        </div>
      </footer>
      {legal && (
        <LegalDialog
          key={legal}
          documentKey={legal}
          onClose={() => setLegal(null)}
        />
      )}
    </div>
  );
}
