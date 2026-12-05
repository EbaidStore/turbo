#!/usr/bin/env node
/*
 * Layout QA without Playwright/Puppeteer.
 * Drives headless Chrome over the DevTools protocol, emulates phone/tablet
 * widths, and reports horizontal overflow plus the elements causing it.
 *
 * Usage (server must be running on port 4173):
 *   node tools/qa-layout.js
 *   node tools/qa-layout.js http://localhost:4173/landing/index.html 390 768
 */
'use strict';

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9400 + Math.floor(Math.random() * 300);
const DEFAULT_PAGES = [
  'http://localhost:4173/landing/index.html',
  'http://localhost:4173/prototype/mobile.html',
  'http://localhost:4173/report.html',
];
const DEFAULT_WIDTHS = [390, 768, 1024, 1280];

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForJson(url, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
    await delay(120);
  }
  throw new Error('Timed out waiting for ' + url);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const out = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (out.exceptionDetails) {
      throw new Error(out.exceptionDetails.text || 'Evaluation failed');
    }
    return out.result.value;
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

const metricScript = `(() => {
  const vw = innerWidth;
  const root = document.documentElement;
  const offenders = [];
  const seen = new Set();
  const insideScroller = (el) => {
    let p = el.parentElement;
    while (p && p !== document.body) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
      p = p.parentElement;
    }
    return false;
  };
  document.querySelectorAll('body *').forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    if (el.classList.contains('skip')) return;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    if (r.right <= vw + 1 && r.left >= -1) return;
    if (insideScroller(el)) return;
    const key = el.tagName + '#' + el.id + '.' + String(el.className || '');
    if (seen.has(key)) return;
    seen.add(key);
    offenders.push({
      tag: el.tagName,
      id: el.id || null,
      cls: String(el.className || '').slice(0, 70),
      left: Math.round(r.left),
      right: Math.round(r.right),
      width: Math.round(r.width),
    });
  });
  const cols = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    return getComputedStyle(el).gridTemplateColumns;
  };
  return {
    title: document.title,
    width: vw,
    height: innerHeight,
    scrollWidth: root.scrollWidth,
    clientWidth: root.clientWidth,
    overflow: root.scrollWidth > vw + 1,
    scrollHeight: root.scrollHeight,
    offenders: offenders.slice(0, 14),
    layout: {
      nav: document.querySelector('.nav-links') ? getComputedStyle(document.querySelector('.nav-links')).display : null,
      menu: document.querySelector('#menuBtn') ? getComputedStyle(document.querySelector('#menuBtn')).display : null,
      h1: document.querySelector('h1') ? getComputedStyle(document.querySelector('h1')).fontSize : null,
      plans: cols('.plans'),
      features: cols('.features'),
      pains: cols('.pain-grid'),
      kpis: cols('.kpis'),
      deviceGrid: cols('.device-grid'),
      tabs: document.querySelector('.tabbar') ? Math.round(document.querySelector('.tabbar').getBoundingClientRect().width) : null,
    },
  };
})()`;

async function runPage(cdp, url, width) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height: 844,
    deviceScaleFactor: 1,
    mobile: width < 700,
  });
  await cdp.send('Page.navigate', { url });
  const start = Date.now();
  while (Date.now() - start < 15000) {
    try {
      const state = await cdp.evaluate('document.readyState');
      if (state === 'complete') break;
    } catch {}
    await delay(120);
  }
  await delay(450);
  return cdp.evaluate(metricScript);
}

async function main() {
  const args = process.argv.slice(2);
  const pages = args.filter((a) => /^https?:/.test(a));
  const widths = args.filter((a) => /^\d+$/.test(a)).map(Number);
  const targetPages = pages.length ? pages : DEFAULT_PAGES;
  const targetWidths = widths.length ? widths : DEFAULT_WIDTHS;

  if (!fs.existsSync(CHROME)) {
    throw new Error('Chrome not found at ' + CHROME + ' (set CHROME env var)');
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shifter-qa-'));
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-allow-origins=*',
    '--disable-background-networking',
    '--window-size=' + targetWidths[0] + ',844',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp;
  const results = [];
  try {
    const targets = await waitForJson('http://127.0.0.1:' + PORT + '/json/list');
    const page = targets.find((t) => t.type === 'page');
    if (!page) throw new Error('No page target in headless Chrome');
    cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    for (const url of targetPages) {
      for (const width of targetWidths) {
        const metrics = await runPage(cdp, url, width);
        results.push({ url, width, ...metrics });
      }
    }
  } finally {
    if (cdp) cdp.close();
    chrome.kill();
    await delay(150);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }

  let failed = 0;
  for (const r of results) {
    const label = r.url.replace('http://localhost:4173', '');
    const state = r.overflow || r.offenders.length ? 'FAIL' : 'ok';
    if (state === 'FAIL') failed++;
    console.log('\n' + state + '  ' + label + '  @' + r.width + 'px');
    console.log('  scrollWidth=' + r.scrollWidth + ' clientWidth=' + r.clientWidth + ' height=' + r.scrollHeight);
    if (r.layout.nav !== null) console.log('  nav=' + r.layout.nav + ' menu=' + r.layout.menu + ' h1=' + r.layout.h1);
    if (r.layout.plans) console.log('  plans=' + r.layout.plans);
    if (r.layout.features) console.log('  features=' + r.layout.features);
    if (r.layout.kpis) console.log('  kpis=' + r.layout.kpis);
    if (r.offenders.length) {
      console.log('  offenders:');
      r.offenders.forEach((o) => {
        console.log('   - <' + o.tag.toLowerCase() + (o.id ? '#' + o.id : '') + '> ' +
          (o.cls ? '.' + o.cls.replace(/\s+/g, '.') : '') +
          ' [' + o.left + '…' + o.right + '] width=' + o.width);
      });
    }
  }
  console.log('\n' + (failed ? failed + ' failing view(s)' : 'All views clean'));
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => {
  console.error(err.stack || err.message || err);
  process.exitCode = 1;
});
