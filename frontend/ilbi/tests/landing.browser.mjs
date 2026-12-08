// Exercise the production React app in Chrome. Every API call stays in this
// synthetic browser fixture; this test never signs in or writes to a real API.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { launchBrowser } from "./browser/chrome.mjs";
import { auditTheme } from "./helpers/themeAudit.js";

const dist = resolve(process.env.ILBI_LANDING_DIST_DIR || "dist");
const out = resolve(
  process.env.ILBI_LANDING_QA_DIR ||
    "../../branding/ilbi-motion-studio/qa/landing",
);
await mkdir(out, { recursive: true });
await readFile(resolve(dist, "index.html")); // Run npm run build first.
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path.startsWith("/api/")) {
    res.writeHead(502);
    res.end("Real API calls are disabled during landing QA.");
    return;
  }
  const file = resolve(dist, "." + decodeURIComponent(path));
  if (!file.startsWith(dist + sep) && file !== dist) {
    res.writeHead(403);
    res.end();
    return;
  }
  let body,
    type = mime[extname(file)];
  try {
    body = await readFile(file);
  } catch {
    if (extname(path)) {
      res.writeHead(404);
      res.end();
      return;
    }
    body = await readFile(resolve(dist, "index.html"));
    type = "text/html";
  }
  res.writeHead(200, { "Content-Type": type || "application/octet-stream" });
  res.end(body);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = {
  source: "Production build + headless Chrome + synthetic browser API fixtures",
  checks: [],
  states: [],
  browserErrors: [],
};
const checkFilter = process.env.ILBI_LANDING_CHECK_FILTER
  ? new RegExp(process.env.ILBI_LANDING_CHECK_FILTER)
  : null;
const legalContent = await readFile(
  resolve("../../docs/hujjatlar/maxfiylik_siyosati.md"),
  "utf8",
);
let browser;

async function wait(expression) {
  for (let i = 0; i < 140; i++) {
    if (await browser.evaluate(`Boolean(${expression})`)) return;
    await delay(60);
  }
  throw new Error("Timed out: " + expression);
}
async function open(path = "/") {
  await browser.call("Page.navigate", { url: base + path });
  await wait(
    "document.readyState === 'complete' && document.querySelector('#root')?.children.length && !document.querySelector('.ilbi-loading')",
  );
  await browser.evaluate("document.fonts.ready");
}
async function click(selector) {
  await wait(`document.querySelector(${JSON.stringify(selector)})`);
  await browser.evaluate(
    `document.querySelector(${JSON.stringify(selector)}).click()`,
  );
  await delay(60);
}
async function key(key, code = key, windowsVirtualKeyCode = 0) {
  const text = key === "Enter" ? "\r" : key === " " ? " " : undefined;
  await browser.call("Input.dispatchKeyEvent", {
    type: "keyDown",
    key,
    code,
    windowsVirtualKeyCode,
    ...(text ? { text, unmodifiedText: text } : {}),
  });
  await browser.call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key,
    code,
    windowsVirtualKeyCode,
  });
}
async function scroll(selector) {
  await browser.evaluate(
    `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({behavior:'instant', block:'start'})`,
  );
  await delay(80);
}
async function top() {
  await browser.evaluate("window.scrollTo({top:0, behavior:'instant'})");
  await delay(80);
  assert.equal(
    await browser.evaluate("window.scrollY"),
    0,
    "The document must be the scrolling surface",
  );
}
async function screenshot(name, full = false) {
  let clip;
  if (full) {
    const { cssContentSize } = await browser.call("Page.getLayoutMetrics");
    clip = {
      x: 0,
      y: 0,
      width: cssContentSize.width,
      height: cssContentSize.height,
      scale: 1,
    };
  }
  const data = await browser.call("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: full,
    ...(clip ? { clip } : {}),
  });
  await writeFile(
    resolve(out, name + ".png"),
    Buffer.from(data.data, "base64"),
  );
}
async function audit(name) {
  const result = await browser.evaluate(`(${auditTheme.toString()})()`);
  report.states.push({ name, ...result });
  assert.equal(
    result.horizontalOverflow,
    false,
    name + ": horizontal overflow",
  );
  assert.deepEqual(result.failures, [], name + ": text/icon contrast");
  const clipped = await browser.evaluate(
    `[...document.querySelectorAll('.lp-header-actions > *, .lp-brand')].filter(e=>{const r=e.getBoundingClientRect();return r.width && (r.left<0||r.right>innerWidth)}).map(e=>e.textContent)`,
  );
  assert.deepEqual(clipped, [], name + ": clipped header");
}
async function check(name, task) {
  if (checkFilter && !checkFilter.test(name)) return;
  await task();
  report.checks.push(name);
  console.log("PASS " + name);
}

try {
  browser = await launchBrowser({
    width: 1440,
    height: 1000,
    reducedMotion: true,
  });
  await browser.call("Network.setBlockedURLs", {
    urls: ["*fonts.googleapis.com*", "*fonts.gstatic.com*"],
  });
  await browser.call("Page.addScriptToEvaluateOnNewDocument", {
    source: `{
    if (!localStorage.getItem('ilbi_theme')) localStorage.setItem('ilbi_theme','light');
    const account = sessionStorage.getItem('landing_qa_account');
    for(const prefix of ['ilbi_','inventra_']) for(const name of ['access_token','refresh_token','user','session_mark']) {localStorage.removeItem(prefix+name);sessionStorage.removeItem(prefix+name);}
    const profile = {id:900001,username:'synthetic-owner',first_name:'Sinov',role:'owner',terms_accepted:account!=='terms',tenants:[],permissions:[]};
    // A signed-in browser holds only the mark of its sign-in; the cookie with the refresh token
    // is the server's, so this double keeps it out of the page's reach.
    const expires=Math.floor(Date.now()/1000)+3600;
    let cookie=Boolean(account);
    if(account)localStorage.setItem('ilbi_session_mark',JSON.stringify({id:'landing-qa',exp:expires,idle:0}));
    const access=btoa('{}')+'.'+btoa(JSON.stringify({user_id:profile.id,role:profile.role,exp:expires}))+'.synthetic';
    window.__landingQaRequests=[];
    const originalFetch=window.fetch.bind(window);
    window.fetch=async (url,options={})=>{
      const path=new URL(typeof url==='string'?url:url.url,location.origin).pathname;
      if(!path.startsWith('/api/'))return originalFetch(url,options);
      const method=options.method||'GET',web=options.headers?.['X-ILBI-Session']==='web';window.__landingQaRequests.push({path,method,web});
      const answer=(value,status=200)=>new Response(value===null?null:JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
      if(method==='POST'&&path==='/api/v1/auth/token/refresh/')return web&&cookie?answer({access,session:{client:'web',idle_seconds:0,expires_at:expires}}):answer({detail:'Synthetic: no sign-in',code:'session_missing'},401);
      if(method==='POST'&&path==='/api/v1/auth/logout/'){if(web)cookie=false;return answer(null,204);}
      if(method!=='GET')throw new Error('Writes are disabled in landing QA: '+path);
      let body;
      if(path==='/api/v1/auth/me/')body=profile;
      else if(path==='/api/v1/docs/'){
        if(window.__landingQaDocError)return new Response(JSON.stringify({error:{message:'Synthetic temporary failure'}}),{status:503,headers:{'content-type':'application/json'}});
        body={content:${JSON.stringify(legalContent)}};
      }else if(path.startsWith('/api/v1/support/'))body={count:0,results:[],unread_total:0};
      else throw new Error('Unexpected API request: '+path);
      return new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
    };
  }`,
  });
  await open();
  await check(
    "Public root renders without login, intro, support polling or private page bundles",
    async () => {
      await wait("document.querySelector('.ilbi-landing')");
      assert.equal(await browser.evaluate("location.pathname"), "/");
      assert.equal(
        await browser.evaluate("document.querySelectorAll('h1').length"),
        1,
      );
      assert.equal(
        await browser.evaluate(
          "Boolean(document.querySelector('.ilbi-intro, .support-launcher'))",
        ),
        false,
      );
      assert.deepEqual(
        await browser.evaluate("window.__landingQaRequests"),
        [],
      );
      assert.deepEqual(
        await browser.evaluate(
          "performance.getEntriesByType('resource').filter(e=>/\\/(Layout|Dashboard|HelpLauncher|Support)-.*\\.js/.test(e.name)).map(e=>e.name)",
        ),
        [],
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelector('meta[name=robots]').content",
        ),
        "index, follow",
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelector('link[rel=canonical]')?.href",
        ),
        "https://ilbi.uz/",
      );
    },
  );
  await check(
    "Both themes at 320, 390, 601, 768, 1024 and 1440 px: full page contrast, header and overflow",
    async () => {
      for (const theme of ["light", "dark"]) {
        if (
          (await browser.evaluate("document.documentElement.dataset.theme")) !==
          theme
        )
          await click(".lp-header-actions button");
        for (const width of [320, 390, 601, 768, 1024, 1440]) {
          await browser.resize(width, width < 700 ? 844 : 1000);
          await delay(80);
          await top();
          await audit(`${theme}-${width}-hero`);
          if (width === 390 || width === 1440)
            await screenshot(
              `${width === 390 ? "mobile" : "desktop"}-${theme}`,
            );
          for (const selector of [
            "#imkoniyatlar",
            ".lp-bento-card:nth-child(4)",
            ".lp-bento-card:nth-child(7)",
            "#jarayon",
            "#qurilmalar",
            "#xavfsizlik",
            "#savollar",
            ".lp-final-section",
            ".lp-footer",
          ]) {
            await scroll(selector);
            await audit(`${theme}-${width}-${selector}`);
          }
          assert.ok(
            await browser.evaluate("window.scrollY>100"),
            "window scroll position must update",
          );
          if (width === 1440) {
            await top();
            await screenshot(`full-${theme}`, true);
          }
        }
      }
    },
  );
  await check(
    "Reduced motion: the sale preview holds a still, complete cart and nothing animates",
    async () => {
      await open();
      await delay(1500);
      assert.equal(
        await browser.evaluate("document.querySelector('.lp-demo').dataset.step"),
        "3",
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelectorAll('.lp-demo-cart li:not(.lp-demo-empty)').length",
        ),
        3,
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelector('.lp-demo-total strong').textContent",
        ),
        "35 500 so‘m",
      );
      assert.equal(
        await browser.evaluate("Boolean(document.querySelector('.lp-demo-done'))"),
        false,
      );
      assert.equal(
        await browser.evaluate(
          "[...document.querySelectorAll('[data-reveal]')].every(e=>e.hasAttribute('data-shown')&&getComputedStyle(e).opacity==='1')",
        ),
        true,
        "Every block is readable without motion",
      );
      assert.deepEqual(
        await browser.evaluate(
          "document.getAnimations().filter(a=>a.playState==='running').map(a=>a.animationName)",
        ),
        [],
      );
    },
  );
  await check(
    "Workflow steps respond to mouse and arrow keys",
    async () => {
      await scroll("#jarayon");
      const tabs = "#jarayon [role=tab]";
      assert.equal(
        await browser.evaluate(`document.querySelectorAll('${tabs}').length`),
        4,
      );
      await click(`${tabs}:nth-of-type(3)`);
      assert.equal(
        await browser.evaluate(
          `document.querySelectorAll('${tabs}')[2].getAttribute('aria-selected')`,
        ),
        "true",
      );
      // Choosing a step re-renders the block's classes; it must stay shown (it used to vanish).
      await delay(900);
      assert.deepEqual(
        await browser.evaluate(
          "(()=>{const f=document.querySelector('.lp-flow');return {manual:f.classList.contains('is-manual'),shown:f.hasAttribute('data-shown'),opacity:getComputedStyle(f).opacity};})()",
        ),
        { manual: true, shown: true, opacity: "1" },
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelector('.lp-flow-result strong').textContent",
        ),
        "Aziza R.",
      );
      await browser.evaluate(
        `document.querySelectorAll('${tabs}')[2].focus()`,
      );
      await key("ArrowDown", "ArrowDown", 40);
      await delay(60);
      assert.equal(
        await browser.evaluate(
          `document.activeElement===document.querySelectorAll('${tabs}')[3]&&document.activeElement.getAttribute('aria-selected')==='true'`,
        ),
        true,
      );
      await key("Home", "Home", 36);
      await delay(60);
      assert.equal(
        await browser.evaluate(
          "document.querySelector('.lp-flow-result strong').textContent",
        ),
        "14 500 so‘m",
      );
      await audit("workflow-keyboard");
    },
  );
  await check("FAQ disclosure works with mouse and keyboard", async () => {
    await scroll("#savollar");
    await click(".lp-faq-list summary");
    assert.equal(
      await browser.evaluate(
        "document.querySelector('.lp-faq-list details').open",
      ),
      true,
    );
    await browser.evaluate(
      "document.querySelector('.lp-faq-list summary').focus()",
    );
    await key("Enter", "Enter", 13);
    await delay(60);
    assert.equal(
      await browser.evaluate(
        "document.querySelector('.lp-faq-list details').open",
      ),
      false,
    );
  });
  await check(
    "Public legal document loads existing content; temporary failure has working retry",
    async () => {
      await scroll(".lp-footer");
      await click(".lp-footer-bottom nav button");
      await wait("document.querySelector('.lp-legal .doc-viewer')");
      assert.ok(
        (
          await browser.evaluate(
            "document.querySelector('.lp-legal-body').textContent",
          )
        ).includes("ILBI"),
      );
      await audit("legal-dialog");
      await click(".lp-legal .lp-icon-button");
      await browser.evaluate("window.__landingQaDocError=true");
      await click(".lp-footer-bottom nav button");
      await wait("document.querySelector('.lp-legal [role=alert]')");
      await browser.evaluate("window.__landingQaDocError=false");
      await click(".lp-legal [role=alert] button");
      await wait("document.querySelector('.lp-legal .doc-viewer')");
      await key("Escape", "Escape", 27);
      await wait("!document.querySelector('.lp-legal')");
    },
  );
  await check(
    "Mobile menu: anchor navigation, automatic close, Escape and focus restoration",
    async () => {
      await browser.resize(390, 844);
      await delay(80);
      await top();
      await click("#lp-menu-toggle");
      assert.equal(
        await browser.evaluate(
          "document.querySelector('#lp-menu-toggle').getAttribute('aria-expanded')",
        ),
        "true",
      );
      await audit("mobile-menu-open");
      await screenshot("mobile-menu");
      await click('.lp-nav a[href="#imkoniyatlar"]');
      await wait("location.hash==='#imkoniyatlar'");
      assert.equal(
        await browser.evaluate(
          "document.querySelector('#lp-menu-toggle').getAttribute('aria-expanded')",
        ),
        "false",
      );
      await click("#lp-menu-toggle");
      await key("Escape", "Escape", 27);
      assert.equal(
        await browser.evaluate("document.activeElement.id"),
        "lp-menu-toggle",
      );
    },
  );
  await check(
    "Normal motion plays the sale, reveals every block on scroll and stops when reduced motion is turned on",
    async () => {
      await browser.resize(1440, 1000);
      await browser.call("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
      });
      try {
        await open();
        assert.equal(
          await browser.evaluate(
            "getComputedStyle(document.querySelector('#imkoniyatlar [data-reveal]')).opacity",
          ),
          "0",
          "Blocks below the fold wait for the visitor",
        );
        await wait("document.querySelector('.lp-demo-done')");
        assert.ok(
          (
            await browser.evaluate(
              "document.querySelector('.lp-demo-stock').textContent",
            )
          ).includes("30 ta"),
        );
        await screenshot("motion-sale-done");
        const height = await browser.evaluate(
          "document.documentElement.scrollHeight",
        );
        for (let y = 0; y < height; y += 400) {
          await browser.evaluate(`window.scrollTo({top:${y},behavior:'instant'})`);
          await delay(70);
        }
        await wait(
          "[...document.querySelectorAll('[data-reveal]')].every(e=>e.hasAttribute('data-shown'))",
        );
        await scroll("#imkoniyatlar");
        await delay(1200);
        await screenshot("motion-features");
        await top();
        await browser.call("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value: "reduce" }],
        });
        await wait("document.querySelector('.lp-demo').dataset.step==='3'");
        assert.equal(
          await browser.evaluate(
            "Boolean(document.querySelector('.lp-demo-done'))",
          ),
          false,
        );
      } finally {
        await browser.call("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value: "reduce" }],
        });
      }
    },
  );
  await check("Theme choice persists after reload", async () => {
    await click(".lp-header-actions button");
    const selected = await browser.evaluate(
      "document.documentElement.dataset.theme",
    );
    await open();
    assert.equal(
      await browser.evaluate("document.documentElement.dataset.theme"),
      selected,
    );
  });
  await check(
    "Login CTA and guest /dashboard guard; login brand returns to the public page",
    async () => {
      await click(".lp-header-entry");
      await wait(
        "location.pathname==='/login' && !document.querySelector('.ilbi-intro')",
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelector('meta[name=robots]').content",
        ),
        "noindex, nofollow",
      );
      assert.equal(
        await browser.evaluate("document.querySelector('link[rel=canonical]')"),
        null,
      );
      await click('a[aria-label="ILBI bosh sahifaga qaytish"]');
      await wait("document.querySelector('.ilbi-landing')");
      await open("/dashboard");
      await wait("location.pathname==='/login'");
    },
  );
  await check(
    "A signed-in visitor sees their own entry on the public page and is never signed in by surprise; the login page starts a fresh sign-in",
    async () => {
      await browser.evaluate(
        "sessionStorage.setItem('landing_qa_account','owner')",
      );
      await open();
      // The owner's report of 2026-12-07: the page said "Tizimga kirish" while its help
      // links opened the account. A signed-in browser now says so on the public page.
      await wait(
        "document.querySelector('.lp-header-entry')?.textContent.includes('Ish stoliga o‘tish')",
      );
      assert.equal(await browser.evaluate("location.pathname"), "/");
      assert.deepEqual(
        await browser.evaluate(
          `[...document.querySelectorAll('.lp-header-entry, .lp-mobile-entry, .lp-final-actions .lp-button-outline')].map(link=>({href:link.getAttribute('href'),text:link.textContent.trim()}))`,
        ),
        Array.from({ length: 3 }, () => ({
          href: "/dashboard",
          text: "Ish stoliga o‘tish",
        })),
      );
      assert.equal(
        await browser.evaluate(
          "/synthetic|eyJ/.test(JSON.stringify({...localStorage,...sessionStorage})+document.cookie)",
        ),
        false,
        "No token is kept where a script of the page can read it",
      );
      assert.equal(
        await browser.evaluate(
          "window.__landingQaRequests.filter(request=>request.path==='/api/v1/auth/token/refresh/').every(request=>request.web)",
        ),
        true,
        "A sign-in is renewed only with the browser's own header",
      );
      await open("/login");
      await wait(
        "location.pathname==='/login' && document.querySelector('input[type=password]') && !document.querySelector('.ilbi-intro')",
      );
      await delay(400);
      assert.equal(
        await browser.evaluate("location.pathname"),
        "/login",
        "The login URL stays on the login form",
      );
      assert.equal(
        await browser.evaluate(
          "Boolean(document.querySelector('.app-header'))",
        ),
        false,
      );
      assert.equal(
        await browser.evaluate(
          "!localStorage.getItem('ilbi_session_mark')&&window.__landingQaRequests.some(request=>request.method==='POST'&&request.path==='/api/v1/auth/logout/'&&request.web)",
        ),
        true,
        "Explicitly opening login ends the sign-in here and on the server",
      );
      assert.equal(
        await browser.evaluate(
          "window.__landingQaRequests.some(request=>request.path.startsWith('/api/v1/auth/admin-login'))",
        ),
        false,
        "Opening login must not submit credentials",
      );
      // Each document of this fixture starts signed in again: the public entry opens the account.
      await open();
      await wait(
        "document.querySelector('.lp-header-entry')?.textContent.includes('Ish stoliga o‘tish')",
      );
      await click(".lp-header-entry");
      await wait(
        "location.pathname==='/dashboard' && document.querySelector('.app-header')",
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelector('.sidebar a[aria-current=page]')?.getAttribute('href') || document.querySelector('aside a[aria-current=page]')?.getAttribute('href')",
        ),
        "/dashboard",
      );
      assert.equal(
        await browser.evaluate(
          "document.querySelector('meta[name=robots]').content",
        ),
        "noindex, nofollow",
      );
    },
  );
  await check(
    "Unaccepted terms still guard dashboard while the public page remains accessible",
    async () => {
      await browser.evaluate(
        "sessionStorage.setItem('landing_qa_account','terms')",
      );
      await open();
      assert.equal(await browser.evaluate("location.pathname"), "/");
      await open("/dashboard");
      await wait("location.pathname==='/accept-terms'");
    },
  );
  report.browserErrors = browser.errors.filter(
    (error) => !error.includes("ERR_BLOCKED_BY_CLIENT"),
  );
  assert.deepEqual(
    report.browserErrors,
    [],
    "Unexpected browser or resource errors",
  );
  report.measured = report.states.reduce(
    (sum, state) => sum + state.measured,
    0,
  );
  console.log(
    `${report.checks.length} functional checks; ${report.states.length} visual states; ${report.measured} contrast measurements; no browser errors.`,
  );
} finally {
  await writeFile(
    resolve(out, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
