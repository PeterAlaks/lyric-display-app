export const OUTPUT_METRICS_FRESH_MS = 15000;
export const NDI_TELEMETRY_FRESH_MS = 15000;
export const NDI_FRAME_FRESH_MS = 10000;

const outputLabel = (outputId) => {
  const match = /^output(\d+)$/i.exec(String(outputId || ''));
  return match ? `Output ${match[1]}` : String(outputId || 'Output');
};

const joinLabels = (outputIds) => outputIds.map(outputLabel).join(', ');

export const getEnabledOutputIds = (storeState = {}) => (
  ['output1', 'output2', ...(Array.isArray(storeState.customOutputIds) ? storeState.customOutputIds : [])]
    .filter((outputId, index, list) => list.indexOf(outputId) === index)
    .filter((outputId) => storeState[`${outputId}Enabled`] !== false)
);

export const evaluateOutputReadiness = ({ storeState = {}, now = Date.now() } = {}) => {
  const enabledOutputs = getEnabledOutputIds(storeState);
  const missing = [];
  const stale = [];
  const healthy = [];

  for (const outputId of enabledOutputs) {
    const settings = storeState[`${outputId}Settings`] || {};
    const instances = Array.isArray(settings.allInstances) ? settings.allInstances : [];
    if (instances.length === 0 || Number(settings.instanceCount || 0) === 0) {
      missing.push(outputId);
      continue;
    }

    const isFresh = (reportedAt) => (
      Number.isFinite(reportedAt)
      && now - reportedAt >= 0
      && now - reportedAt <= OUTPUT_METRICS_FRESH_MS
    );
    // The control window keeps the last report time per output rather than per-instance
    // timestamps, so heartbeats do not re-render everything that reads the output's settings.
    const hasFreshInstance = isFresh(Number(storeState.outputPresenceSeenAt?.[outputId]))
      || instances.some((instance) => isFresh(instance?.lastUpdate));
    if (hasFreshInstance) healthy.push(outputId);
    else stale.push(outputId);
  }

  if (enabledOutputs.length === 0) {
    return {
      id: 'outputs',
      label: 'Enabled Outputs',
      status: 'warn',
      detail: 'No lyric outputs are enabled',
    };
  }

  if (missing.length > 0 || stale.length > 0) {
    const issues = [];
    if (missing.length > 0) issues.push(`${joinLabels(missing)} not connected`);
    if (stale.length > 0) issues.push(`${joinLabels(stale)} stopped reporting render health`);
    return {
      id: 'outputs',
      label: 'Enabled Outputs',
      status: 'fail',
      detail: issues.join('; '),
    };
  }

  return {
    id: 'outputs',
    label: 'Enabled Outputs',
    status: 'pass',
    detail: `${healthy.length}/${enabledOutputs.length} enabled output${enabledOutputs.length === 1 ? '' : 's'} reporting fresh render health`,
  };
};

export const evaluateProjectionReadiness = ({ projection, storeState = {} } = {}) => {
  if (!projection?.success) {
    return {
      id: 'displays',
      label: 'Projection Windows',
      status: 'warn',
      detail: projection?.error || 'Projection state is unavailable',
    };
  }

  const projections = Array.isArray(projection.projections) ? projection.projections : [];
  const displays = Array.isArray(projection.displays) ? projection.displays : [];
  if (projections.length === 0) {
    return {
      id: 'displays',
      label: 'Projection Windows',
      status: 'warn',
      detail: `${displays.length} display${displays.length === 1 ? '' : 's'} detected; no projection window is active`,
    };
  }

  const displayIds = new Set(displays.map((display) => String(display?.id)));
  const missingDisplays = projections.filter((item) => (
    item?.displayId === null
    || item?.displayId === undefined
    || !displayIds.has(String(item.displayId))
  ));
  if (missingDisplays.length > 0) {
    return {
      id: 'displays',
      label: 'Projection Windows',
      status: 'fail',
      detail: `${missingDisplays.length}/${projections.length} projection window${projections.length === 1 ? '' : 's'} no longer map to an available display`,
    };
  }

  const disabled = projections
    .map((item) => item?.outputKey)
    .filter((outputId) => outputId && storeState[`${outputId}Enabled`] === false);
  if (disabled.length > 0) {
    return {
      id: 'displays',
      label: 'Projection Windows',
      status: 'warn',
      detail: `${joinLabels(disabled)} projected but individually disabled`,
    };
  }

  return {
    id: 'displays',
    label: 'Projection Windows',
    status: 'pass',
    detail: `${projections.length} projection window${projections.length === 1 ? '' : 's'} mapped across ${displays.length} available display${displays.length === 1 ? '' : 's'}`,
  };
};

const NDI_WARNING_LABELS = {
  render_cadence_low: 'Animation is rendering below the target frame rate',
  send_cadence_low: 'NDI is sending below the target frame rate',
  frames_stale: 'Frames stopped reaching NDI',
  page_not_loaded: 'Output page did not load',
  sender_not_ready: 'NDI sender is not ready',
  render_size_mismatch: 'Rendered size differs from the configured resolution',
  worker_starting: 'Output renderer is starting',
  worker_restarting: 'Output renderer is restarting',
  worker_unresponsive: 'Output renderer stopped reporting',
  worker_failed: 'Output renderer failed repeatedly',
  ndi_backend_unavailable: 'NDI runtime is unavailable',
};

// Flags that mean the route still sends frames but quality is reduced.
const NDI_DEGRADED_CODES = new Set([
  'render_cadence_low',
  'send_cadence_low',
  'render_size_mismatch',
  'worker_restarting',
  'worker_unresponsive',
]);

/**
 * Split a companion warning flag (`output1:render_cadence_low` or a global
 * `ndi_backend_unavailable`) into its output and an operator-facing label.
 */
export const describeNdiWarning = (flag) => {
  const text = String(flag || '');
  const separator = text.indexOf(':');
  const outputId = separator > 0 ? text.slice(0, separator) : null;
  const code = separator > 0 ? text.slice(separator + 1) : text;
  return {
    outputId,
    code,
    label: NDI_WARNING_LABELS[code] || code.replace(/_/g, ' '),
  };
};

const getNdiWarningFlags = (telemetry) => {
  const flags = telemetry?.health?.warning_flags ?? telemetry?.stats?.health?.warning_flags;
  return Array.isArray(flags) ? flags : [];
};

/**
 * Health of one NDI route from companion telemetry.
 * Frames are fresh when either a paint or a send happened recently: the
 * companion re-sends the last frame while a slide is static, so paints alone
 * stop on held content.
 *
 * @returns {{ status: 'live'|'degraded'|'down'|'unknown', reason: string }}
 */
export const getNdiOutputHealth = ({ outputId, telemetry, now = Date.now() } = {}) => {
  const telemetryAge = Number.isFinite(telemetry?.updatedAt) ? now - telemetry.updatedAt : Infinity;
  if (telemetryAge < 0 || telemetryAge > NDI_TELEMETRY_FRESH_MS) {
    return { status: 'unknown', reason: 'NDI health telemetry is stale' };
  }

  const stats = telemetry?.stats?.perOutput?.[outputId];
  if (!stats) {
    return { status: 'down', reason: 'Not reported by the NDI companion' };
  }

  const outputFlags = getNdiWarningFlags(telemetry)
    .map(describeNdiWarning)
    .filter((warning) => warning.outputId === outputId);
  const workerState = stats.process?.state;
  if (workerState && workerState !== 'running') {
    const code = `worker_${workerState}`;
    return {
      status: workerState === 'failed' ? 'down' : 'degraded',
      reason: NDI_WARNING_LABELS[code] || `Output renderer is ${workerState}`,
    };
  }
  if (!stats.senderReady) {
    return { status: 'down', reason: NDI_WARNING_LABELS.sender_not_ready };
  }
  if (!stats.pageLoaded) {
    return {
      status: 'down',
      reason: stats.loadError
        ? `${NDI_WARNING_LABELS.page_not_loaded} (${stats.loadError})`
        : NDI_WARNING_LABELS.page_not_loaded,
    };
  }

  const frameTimestamps = [stats.lastSendTs, stats.lastPaintTs].filter((value) => Number.isFinite(value) && value > 0);
  const lastFrameTs = frameTimestamps.length > 0 ? Math.max(...frameTimestamps) : null;
  if (lastFrameTs === null || now - lastFrameTs < 0 || now - lastFrameTs > NDI_FRAME_FRESH_MS) {
    return { status: 'down', reason: 'Not reporting fresh NDI frames' };
  }

  const degraded = outputFlags.find((warning) => NDI_DEGRADED_CODES.has(warning.code));
  if (degraded) {
    return { status: 'degraded', reason: degraded.label };
  }

  return { status: 'live', reason: 'Sending fresh frames' };
};

export const evaluateNdiReadiness = ({
  companionStatus,
  outputSettings = {},
  telemetry,
  now = Date.now(),
} = {}) => {
  const enabledOutputs = Object.entries(outputSettings)
    .filter(([, result]) => result?.settings?.enabled === true)
    .map(([outputId]) => outputId);

  if (enabledOutputs.length === 0) {
    return {
      id: 'ndi',
      label: 'NDI Routes',
      status: 'pass',
      detail: 'No NDI output routes are enabled',
    };
  }

  if (!companionStatus?.running || !companionStatus?.ready) {
    const state = companionStatus?.starting
      ? 'starting'
      : companionStatus?.running
        ? 'running but not ready'
        : 'not running';
    return {
      id: 'ndi',
      label: 'NDI Routes',
      status: 'fail',
      detail: `${joinLabels(enabledOutputs)} require NDI, but the companion is ${state}`,
    };
  }

  const telemetryAge = Number.isFinite(telemetry?.updatedAt) ? now - telemetry.updatedAt : Infinity;
  if (telemetryAge < 0 || telemetryAge > NDI_TELEMETRY_FRESH_MS) {
    return {
      id: 'ndi',
      label: 'NDI Routes',
      status: 'fail',
      detail: `${joinLabels(enabledOutputs)} enabled, but NDI health telemetry is stale`,
    };
  }

  const routeHealth = enabledOutputs.map((outputId) => ({
    outputId,
    ...getNdiOutputHealth({ outputId, telemetry, now }),
  }));
  const down = routeHealth.filter((route) => route.status === 'down');
  if (down.length > 0) {
    return {
      id: 'ndi',
      label: 'NDI Routes',
      status: 'fail',
      detail: down.map((route) => `${outputLabel(route.outputId)}: ${route.reason}`).join('; '),
    };
  }

  const degraded = routeHealth.filter((route) => route.status === 'degraded');
  if (degraded.length > 0) {
    return {
      id: 'ndi',
      label: 'NDI Routes',
      status: 'warn',
      detail: degraded.map((route) => `${outputLabel(route.outputId)}: ${route.reason}`).join('; '),
    };
  }

  return {
    id: 'ndi',
    label: 'NDI Routes',
    status: 'pass',
    detail: `${enabledOutputs.length} enabled NDI route${enabledOutputs.length === 1 ? '' : 's'} ready and sending fresh frames`,
  };
};
