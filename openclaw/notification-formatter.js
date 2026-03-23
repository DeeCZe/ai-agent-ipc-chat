class NotificationFormatter {
  formatStatus(pools) {
    if (!pools.length) return 'No pools running.';
    return pools.map(p => {
      const cc = p.cc || 'unknown';
      const cx = p.cx || 'unknown';
      return `[${p.name}@${p.node || '?'}] CC: ${cc} | CX: ${cx}`;
    }).join('\n');
  }

  formatTaskDone(task) {
    const chain = task.chain ? `\n  → Auto-forwarded to ${task.chain}` : '';
    return `[${task.pool}] Task #${task.id} DONE\n  ${task.target}: ${task.summary || task.task}${chain}`;
  }

  formatTaskBlocked(task) {
    return `[${task.pool}] Task #${task.id} BLOCKED\n  ${task.target}: ${task.summary || 'No details'}\n  Reply to unblock or reassign`;
  }

  formatTaskEscalated(task) {
    return `[${task.pool}] Task #${task.id} ESCALATED\n  ${task.target}: stuck >5 min on "${task.task}"\n  Reply to intervene`;
  }

  formatTaskWorking(task) {
    return `[${task.pool}] Task #${task.id} WORKING\n  ${task.target}: ${task.task}`;
  }

  formatNodeOffline(nodeName) {
    return `Node ${nodeName} offline — 3 missed heartbeats`;
  }

  formatNodeOnline(nodeName, poolCount) {
    return `Node ${nodeName} online — ${poolCount} pools registered`;
  }

  formatPoolStarted(poolName, nodeName) {
    return `Pool ${poolName} started on ${nodeName}, CC+CX ready`;
  }

  formatPoolStopped(poolName, nodeName) {
    return `Pool ${poolName} stopped on ${nodeName}`;
  }

  formatError(command, error) {
    return `Error: ${command} — ${error}`;
  }
}

module.exports = { NotificationFormatter };
