/**
 * Pool Router — parses message prefixes and resolves target pool/node.
 */

class PoolRouter {
  constructor() {
    this.lastActivePool = null;
    this.lastActiveNode = null;
  }

  parse(message) {
    const trimmed = message.trim();

    if (/^status$/i.test(trimmed)) {
      return { type: 'status', pool: null, node: null, message: trimmed };
    }

    const allMatch = trimmed.match(/^all:\s*(.+)$/i);
    if (allMatch) {
      return { type: 'broadcast', pool: null, node: null, message: allMatch[1] };
    }

    const nodeMatch = trimmed.match(/^@([\w-]+):\s*(.+)$/);
    if (nodeMatch) {
      this.lastActiveNode = nodeMatch[1];
      return { type: 'node', pool: null, node: nodeMatch[1], message: nodeMatch[2] };
    }

    const agentMatch = trimmed.match(/^(CC|CX):\s*(.+)$/i);
    if (agentMatch) {
      return {
        type: 'agent',
        pool: this.lastActivePool,
        node: this.lastActiveNode,
        target: agentMatch[1].toUpperCase(),
        message: agentMatch[2]
      };
    }

    const RESERVED = new Set(['status', 'all', 'cc', 'cx', 'help', 'version']);
    const poolMatch = trimmed.match(/^([\w-]+):\s*(.+)$/);
    if (poolMatch && !RESERVED.has(poolMatch[1].toLowerCase()) && !poolMatch[1].startsWith('@')) {
      this.lastActivePool = poolMatch[1];
      return { type: 'pool', pool: poolMatch[1], node: null, message: poolMatch[2] };
    }

    return {
      type: 'default',
      pool: this.lastActivePool,
      node: this.lastActiveNode,
      message: trimmed
    };
  }

  setLastActive(pool, node) {
    if (pool) this.lastActivePool = pool;
    if (node) this.lastActiveNode = node;
  }
}

module.exports = { PoolRouter };
