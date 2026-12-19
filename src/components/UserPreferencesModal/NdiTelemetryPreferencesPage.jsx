import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatOutputLabel } from '../../utils/outputLabels';
import { describeNdiWarning, getNdiOutputHealth } from '../../../shared/productionReadiness';

const formatMetric = (value, digits = 1) => (
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '--'
);

const formatCount = (value) => (typeof value === 'number' ? value : '--');

const HEALTH_STYLES = {
  live: { label: 'Live', dark: 'text-green-400', light: 'text-green-700' },
  degraded: { label: 'Degraded', dark: 'text-amber-300', light: 'text-amber-700' },
  down: { label: 'No signal', dark: 'text-red-300', light: 'text-red-700' },
  unknown: { label: 'Unknown', dark: 'text-gray-400', light: 'text-gray-500' },
};

const NdiTelemetryPreferencesPage = ({
  companionRunning,
  darkMode,
  labelClass,
  mutedClass,
  ndiTelemetry,
  onBack,
}) => {
  const stats = ndiTelemetry?.stats || null;
  const health = ndiTelemetry?.health || null;
  const telemetryAgeSeconds = ndiTelemetry?.updatedAt
    ? Math.max(0, Math.floor((Date.now() - ndiTelemetry.updatedAt) / 1000))
    : null;
  const warnings = Array.isArray(health?.warning_flags) ? health.warning_flags.map(describeNdiWarning) : [];
  const perOutput = Object.entries(stats?.perOutput || {});
  const cellClass = `min-w-0 px-3 py-2.5 ${darkMode ? 'bg-gray-800/80' : 'bg-white'}`;

  return (
    <div>
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={onBack}
            aria-label="Back to NDI preferences"
            className="-ml-1.5 h-8 w-8 shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0">
            <h3 className={`truncate text-xl font-semibold tracking-[-0.01em] ${labelClass}`}>Runtime Telemetry</h3>
            <p className={`text-[13px] ${mutedClass}`}>
              NDI render and send performance
            </p>
          </div>
        </div>
        <span className={`shrink-0 text-[13px] ${mutedClass}`}>
          {companionRunning
            ? (telemetryAgeSeconds === null ? 'Waiting for data' : `Updated ${telemetryAgeSeconds}s ago`)
            : 'Companion stopped'}
        </span>
      </div>

      {stats && (
        <div className={`mb-3 rounded-lg border px-3 py-2.5 text-xs ${warnings.length > 0
          ? darkMode ? 'border-amber-600/40 bg-amber-900/20 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-800'
          : darkMode ? 'border-gray-700 bg-gray-800/40 text-gray-300' : 'border-gray-200 bg-white text-gray-600'
          }`}>
          {warnings.length === 0 ? (
            'No warnings'
          ) : (
            <ul className="space-y-1">
              {warnings.map((warning, index) => (
                <li key={`${warning.outputId || 'global'}-${warning.code}-${index}`}>
                  <span className="font-medium">{warning.outputId ? formatOutputLabel(warning.outputId) : 'NDI'}:</span>{' '}
                  {warning.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className={`overflow-hidden rounded-lg border ${darkMode ? 'border-gray-700 bg-gray-800/40' : 'border-gray-200 bg-white'}`}>
        {stats ? (
          <div className={`grid grid-cols-2 gap-px text-xs md:grid-cols-4 ${darkMode ? 'bg-gray-700' : 'bg-gray-200'}`}>
            {[
              ['Content FPS', formatMetric(stats.render_fps)],
              ['Send FPS', formatMetric(stats.send_fps)],
              ['Sent Frames', formatCount(stats.sent_frames)],
              ['Dropped Frames', formatCount(stats.dropped_frames)],
              ['Repeated Frames', formatCount(stats.repeated_frames)],
              ['Coalesced Frames', formatCount(stats.coalesced_frames)],
              ['Send Failures', formatCount(stats.ndi_send_failures)],
              ['Connected Receivers', formatCount(stats.connected_receivers)],
              ['Program Tally', formatCount(stats.program_tally_sources)],
              ['Preview Tally', formatCount(stats.preview_tally_sources)],
              ['Avg Frame (ms)', formatMetric(stats.avg_frame_ms, 2)],
              ['P95 Frame (ms)', formatMetric(stats.p95_frame_ms, 2)],
              ['Avg Send (ms)', formatMetric(stats.avg_send_ms, 2)],
              ['P95 Send (ms)', formatMetric(stats.p95_send_ms, 2)],
              ['Send Jitter (ms)', formatMetric(stats.avg_send_jitter_ms, 2)],
              ['NDI SDK', health?.ndi_sdk_version || '--'],
            ].map(([label, value]) => (
              <div key={label} className={cellClass}>
                <p className={`font-medium ${labelClass}`}>{label}</p>
                <p className={`mt-0.5 wrap-break-word ${mutedClass}`}>{value}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className={`px-4 py-8 text-center text-xs ${mutedClass}`}>
            {companionRunning
              ? 'Waiting for telemetry data from the companion...'
              : 'Start the NDI companion to view runtime telemetry.'}
          </p>
        )}
      </div>

      {perOutput.length > 0 && (
        <div className="mt-4 space-y-2">
          <h4 className={`text-xs font-semibold uppercase tracking-wide ${mutedClass}`}>Per Output</h4>
          {perOutput.map(([outputId, output]) => {
            const routeHealth = getNdiOutputHealth({ outputId, telemetry: ndiTelemetry });
            const style = HEALTH_STYLES[routeHealth.status] || HEALTH_STYLES.unknown;
            const target = output.width ? `${output.width}x${output.height} @ ${output.framerate}fps` : '--';
            const actual = output.actualWidth ? `${output.actualWidth}x${output.actualHeight}` : 'pending';
            return (
              <div
                key={outputId}
                className={`rounded-lg border px-3 py-2.5 text-xs ${darkMode ? 'border-gray-700 bg-gray-800/40' : 'border-gray-200 bg-white'}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className={`font-medium ${labelClass}`}>
                    {formatOutputLabel(outputId)}
                    <span className={`ml-2 font-normal ${mutedClass}`}>{output.actualSourceName || output.sourceName}</span>
                  </p>
                  <span className={`font-medium ${darkMode ? style.dark : style.light}`}>{style.label}</span>
                </div>
                {routeHealth.status !== 'live' && (
                  <p className={`mt-1 ${mutedClass}`}>{routeHealth.reason}</p>
                )}
                <div className={`mt-2 grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-4 ${mutedClass}`}>
                  <span>Content: {formatMetric(output.render_fps)} fps</span>
                  <span>Send: {formatMetric(output.send_fps)} fps</span>
                  <span>Repeated: {formatCount(output.framesRepeated)}</span>
                  <span>Coalesced: {formatCount(output.framesCoalesced)}</span>
                  <span>Target: {target}</span>
                  <span>Rendered: {actual}</span>
                  <span>Receivers: {formatCount(output.connections)}</span>
                  <span>
                    Format: {output.pixelFormat || 'BGRA'}
                    {output.alphaMode ? ` (${output.alphaMode} alpha)` : ''}
                  </span>
                  {output.process && (
                    <span className="col-span-2">
                      Renderer: {output.process.state}
                      {output.process.pid ? ` (pid ${output.process.pid})` : ''}
                      {output.process.restarts ? `, ${output.process.restarts} restart${output.process.restarts === 1 ? '' : 's'}` : ''}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          <p className={`text-[13px] ${mutedClass}`}>
            Content FPS counts new frames while the page is animating; it reads 0 on a held slide. Repeated frames keep receivers fed while content is static.
          </p>
        </div>
      )}
    </div>
  );
};

export default NdiTelemetryPreferencesPage;
