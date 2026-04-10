const WebSocket = require('ws');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { PoolRegistry } = require('./lib/pool-registry');
const { CommandHandler } = require('./lib/command-handler');

// --- Wire Protocol helpers (exported for testing) ---

function buildRegister(nodeName, token, pools, version) {
  return JSON.stringify({ type: 'register', token, node: nodeName, pools, version });
}

function buildHeartbeat(nodeName, pools) {
  return JSON.stringify({
    type: 'heartbeat',
    node: nodeName,
    ts: new Date().toISOString(),
    pools
  });
}

function buildResponse(id, status, data, error) {
  const msg = { type: 'response', id, status };
  if (data) msg.data = data;
  if (error) msg.error = error;
  return JSON.stringify(msg);
}

function buildLog(nodeName, pool, source, entry) {
  return JSON.stringify({ type: 'log', node: nodeName, pool, source, entry });
}

function buildTaskSignal(nodeName, pool, agent, signal, summary, taskId) {
  return JSON.stringify({ type: 'task_signal', node: nodeName, pool, agent, signal, summary, task_id: taskId });
}

function parseCommand(raw) {
  const msg = JSON.parse(raw);
  if (msg.type !== 'command') throw new Error('Not a command message');
  return msg;
}

// --- Main daemon ---

function loadConfig() {
  const configPath = process.argv[2] || path.join(__dirname, 'pool-node.json');
  if (!fs.existsSync(configPath)) {
    console.error(`Config not found: ${configPath}`);
    console.error('Copy pool-node.json.example to pool-node.json and edit it.');
    process.exit(1);
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

  // Security: validate gateway URL
  const url = new URL(config.gateway);
  if (url.protocol === 'ws:' && !['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    console.error(`[SECURITY] Plain ws:// not allowed for remote host '${url.hostname}'.`);
    console.error('Use wss:// for production. ws:// is only allowed for localhost.');
    process.exit(1);
  }

  if (config.token === 'generate-with-openssl-rand-hex-32') {
    console.error('[SECURITY] Default placeholder token detected. Generate a real token:');
    console.error('  openssl rand -hex 32');
    process.exit(1);
  }

  return config;
}

function startDaemon() {
  const config = loadConfig();
  const registry = new PoolRegistry(config.pools_dir);
  const handler = new CommandHandler();

  // Scan for existing pools
  registry.scan();
  console.log(`[pool-node] ${config.name}: found ${registry.list().length} pools`);

  const { LogWatcher } = require('./lib/log-watcher');
  const logWatcher = new LogWatcher();

  // Watch all discovered pools
  for (const pool of registry.list()) {
    logWatcher.watchPool(pool.name, pool.ipc_dir);
  }

  logWatcher.on('log', (event) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(buildLog(config.name, event.pool, event.source, event.entry));
    }
  });

  logWatcher.on('task_signal', (event) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(buildTaskSignal(config.name, event.pool, event.agent, event.signal, event.summary));
    }
  });

  let ws;
  let heartbeatTimer;
  let reconnectDelay = 1000;

  function connect() {
    console.log(`[pool-node] Connecting to ${config.gateway}...`);
    ws = new WebSocket(config.gateway);

    ws.on('open', () => {
      console.log('[pool-node] Connected to gateway');
      reconnectDelay = 1000;

      // Send registration
      ws.send(buildRegister(config.name, config.token, registry.toJSON(), '1.5.0'));

      // Start heartbeat
      const interval = (config.heartbeat_interval || 30) * 1000;
      heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          registry.scan(); // refresh status
          ws.send(buildHeartbeat(config.name, registry.toJSON()));
        }
      }, interval);
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());

        if (msg.type === 'register_ack') {
          console.log(`[pool-node] Registered as ${msg.node_id || config.name}`);
          return;
        }

        if (msg.type === 'command') {
          handleCommand(msg);
          return;
        }
      } catch (err) {
        console.error('[pool-node] Message parse error:', err.message);
      }
    });

    ws.on('close', () => {
      console.log('[pool-node] Disconnected from gateway');
      clearInterval(heartbeatTimer);
      scheduleReconnect();
    });

    ws.on('error', (err) => {
      console.error('[pool-node] WebSocket error:', err.message);
    });
  }

  function handleCommand(msg) {
    const { id, command, args } = msg;

    try {
      let resolvedArgs = { ...args };
      if (typeof args.pool === 'string') {
        const pool = registry.get(args.pool);
        if (!pool) {
          ws.send(buildResponse(id, 'error', null, `pool '${args.pool}' not registered`));
          return;
        }
        resolvedArgs.pool = pool;
      }

      const result = handler.execute(command, resolvedArgs);
      ws.send(buildResponse(id, 'ok', { result }));
    } catch (err) {
      ws.send(buildResponse(id, 'error', null, err.message));
    }
  }

  function scheduleReconnect() {
    console.log(`[pool-node] Reconnecting in ${reconnectDelay / 1000}s...`);
    setTimeout(() => {
      reconnectDelay = Math.min(reconnectDelay * 2, 60000);
      connect();
    }, reconnectDelay);
  }

  connect();

  // --- Health endpoint (localhost only) ---
  const healthServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        node: config.name,
        connected: ws && ws.readyState === WebSocket.OPEN,
        pools: registry.toJSON(),
        uptime: process.uptime(),
        version: require('./package.json').version || '2.1.0'
      }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  healthServer.listen(config.health_port || 18790, '127.0.0.1', () => {
    console.log(`[pool-node] Health endpoint on http://127.0.0.1:${config.health_port || 18790}/health`);
  });

  // --- Graceful shutdown ---
  let shuttingDown = false;

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[pool-node] ${signal} received, shutting down...`);

    // Notify gateway
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'deregister', node: config.name }));
      } catch {}
    }

    // Close connections (with timeout)
    const forceExit = setTimeout(() => {
      console.log('[pool-node] Drain timeout, forcing exit.');
      process.exit(0);
    }, 30000);

    try {
      if (ws) ws.close();
      if (typeof healthServer !== 'undefined') healthServer.close();
      if (typeof logWatcher !== 'undefined' && logWatcher.close) logWatcher.close();
    } catch {}

    clearTimeout(forceExit);
    console.log('[pool-node] Shutdown complete.');
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Export for testing
module.exports = { buildRegister, buildHeartbeat, buildResponse, buildLog, buildTaskSignal, parseCommand };

// Run if main
if (require.main === module) {
  startDaemon();
}
