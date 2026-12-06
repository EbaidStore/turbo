#!/usr/bin/env node
/* Small operator CLI for the local bridge. */
const BASE = process.env.SHIFT_BRIDGE_URL || 'http://127.0.0.1:8090';
const TOKEN = process.env.SHIFT_OPERATOR_TOKEN || '';

function usage() {
  console.log(`Usage: node bridge/cli.mjs <command> [options]

Commands:
  state                                  Show device/session state
  enroll                                 Print the agent provisioning file
  start --minutes 60 [--customer NAME] [--rate 25]
  extend --add 30
  end [--reason cashier|timeout|server]
  lock [--mode overlay|input]
  unlock
  config [--warn 300] [--lock overlay|input|off]
`);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    out[key] = value;
  }
  return out;
}

async function request(method, path, body) {
  const headers = {};
  if (TOKEN) headers['x-operator-token'] = TOKEN;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status}: ${text}`);
  }
  return { text, contentType: response.headers.get('content-type') || '' };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);

  switch (command) {
    case 'state': {
      const { text } = await request('GET', '/operator/state');
      console.log(JSON.stringify(JSON.parse(text), null, 2));
      break;
    }
    case 'enroll': {
      const { text } = await request('GET', '/operator/enroll');
      process.stdout.write(text);
      break;
    }
    case 'start': {
      const body = {
        minutes: Number(args.minutes),
        customer: args.customer || '',
        rate_minor: args.rate === undefined ? 2500 : Math.round(Number(args.rate) * 100),
        currency: args.currency || 'EGP',
      };
      const { text } = await request('POST', '/operator/session/start', body);
      console.log(JSON.stringify(JSON.parse(text), null, 2));
      break;
    }
    case 'extend': {
      const { text } = await request('POST', '/operator/session/extend', {
        add_minutes: Number(args.add || args.minutes),
      });
      console.log(JSON.stringify(JSON.parse(text), null, 2));
      break;
    }
    case 'end': {
      const { text } = await request('POST', '/operator/session/end', {
        reason: args.reason || 'cashier',
      });
      console.log(JSON.stringify(JSON.parse(text), null, 2));
      break;
    }
    case 'lock': {
      const { text } = await request('POST', '/operator/device/lock', {
        mode: args.mode || 'overlay',
      });
      console.log(JSON.stringify(JSON.parse(text), null, 2));
      break;
    }
    case 'unlock': {
      const { text } = await request('POST', '/operator/device/unlock', {});
      console.log(JSON.stringify(JSON.parse(text), null, 2));
      break;
    }
    case 'config': {
      const body = {};
      if (args.warn !== undefined) body.warn_sec = Number(args.warn);
      if (args.lock !== undefined) body.lock_mode = args.lock;
      const { text } = await request('POST', '/operator/config', body);
      console.log(JSON.stringify(JSON.parse(text), null, 2));
      break;
    }
    case 'help':
    case undefined:
      usage();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      usage();
      process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
