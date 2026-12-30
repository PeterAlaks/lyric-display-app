import React from 'react';
import { useDarkModeState } from '../../hooks/useStoreSelectors';
import useModal from '../../hooks/useModal';
import { Button } from '../ui/button';
import { SegmentGroup, SettingsGroup, SettingsNotice, SettingsRow, segmentButtonClass } from '../ui/settings-group';
import { t } from '../../lib/i18n';

const PERFORMANCE_MODES = [
  { value: 'faster', label: 'Faster' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'best', label: 'Best' },
];

const PROGRESS_LABELS = {
  drawing: 'Drawing lyrics',
  encoding: 'Creating video',
  complete: 'Finishing',
};

const formatMp4Name = (name) => {
  const trimmed = String(name || 'Untitled Video 1').trim() || 'Untitled Video 1';
  return trimmed.toLowerCase().endsWith('.mp4') ? trimmed : `${trimmed}.mp4`;
};

const getMissingRequirement = ({ audioAttached, audioExportable, hasTimedLyrics }) => {
  if (!audioAttached) return t('Add the song audio before exporting.');
  if (!audioExportable) return t('Choose the audio file again from this computer so it can be exported.');
  if (!hasTimedLyrics) return t('Add lyrics with timings (LRC) before exporting.');
  return null;
};

function LyricVideoExportBody({
  settings,
  projectName,
  audioAttached,
  audioExportable,
  hasTimedLyrics,
  ffmpegReadiness,
  isExporting,
  progress,
  result,
  performanceMode,
  onPerformanceModeChange,
  onSelectFfmpeg,
  onRefreshReadiness,
  onOpenFfmpegDownload,
}) {
  const { darkMode } = useDarkModeState();
  const percent = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
  const progressLabel = PROGRESS_LABELS[progress?.phase] || 'Preparing';
  const ffmpegChecking = ffmpegReadiness?.checking || !ffmpegReadiness;
  const ffmpegReady = ffmpegReadiness?.available === true;
  const ffmpegActionsDisabled = isExporting || ffmpegChecking;
  const missing = getMissingRequirement({ audioAttached, audioExportable, hasTimedLyrics });
  const mutedClass = darkMode ? 'text-gray-400' : 'text-gray-500';
  const valueClass = `text-[13px] tabular-nums ${darkMode ? 'text-gray-300' : 'text-gray-600'}`;

  return (
    <div className="space-y-4">
      {missing && <SettingsNotice tone="warning" darkMode={darkMode}>{missing}</SettingsNotice>}

      <SettingsGroup darkMode={darkMode} footer="Make sure you have the rights to publish the finished video.">
        <SettingsRow label="File" darkMode={darkMode}>
          <span className={`max-w-72 truncate ${valueClass}`}>{formatMp4Name(projectName)}</span>
        </SettingsRow>
        <SettingsRow label="Video" darkMode={darkMode}>
          <span className={valueClass}>{settings.width} × {settings.height}, {settings.fps} fps</span>
        </SettingsRow>
        <SettingsRow
          label="Quality"
          description="Faster uses the graphics card when it can."
          darkMode={darkMode}
          disabled={isExporting}
        >
          <SegmentGroup darkMode={darkMode} label="Export quality">
            {PERFORMANCE_MODES.map((mode) => (
              <button
                key={mode.value}
                type="button"
                disabled={isExporting}
                aria-pressed={performanceMode === mode.value}
                onClick={() => onPerformanceModeChange(mode.value)}
                className={segmentButtonClass(darkMode, performanceMode === mode.value)}
              >
                {mode.label}
              </button>
            ))}
          </SegmentGroup>
        </SettingsRow>
        <SettingsRow
          label="FFmpeg"
          description={ffmpegChecking ? 'Checking…' : ffmpegReady
            ? <span className="block truncate" title={ffmpegReadiness.ffmpegPath}>{ffmpegReadiness.ffmpegPath || 'Ready'}</span>
            : (ffmpegReadiness?.error || 'Needed to create the video. Choose the downloaded zip, its folder, or the program itself.')}
          darkMode={darkMode}
        >
          {!ffmpegReady && !ffmpegChecking && (
            <Button type="button" variant="outline" size="sm" onClick={onOpenFfmpegDownload} disabled={ffmpegActionsDisabled}>Get FFmpeg</Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={onSelectFfmpeg} disabled={ffmpegActionsDisabled}>
            {ffmpegReady ? 'Change' : 'Choose'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onRefreshReadiness} disabled={ffmpegActionsDisabled}>Recheck</Button>
        </SettingsRow>
      </SettingsGroup>

      {isExporting && (
        <div className="space-y-2 px-0.5">
          <div className={`flex justify-between text-[13px] ${mutedClass}`}>
            <span>{progressLabel}</span>
            <span className="tabular-nums">{percent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Export progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className={`h-1 overflow-hidden rounded-full ${darkMode ? 'bg-white/10' : 'bg-black/10'}`}
          >
            <div className={`h-full transition-[width] ${darkMode ? 'bg-white' : 'bg-gray-900'}`} style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}

      {result?.success && (
        <SettingsNotice darkMode={darkMode}>
          <span className="wrap-break-word">Saved to {result.outputPath}</span>
        </SettingsNotice>
      )}

      {result?.error && (
        <SettingsNotice tone="danger" darkMode={darkMode}>
          <div className="max-h-32 overflow-y-auto whitespace-pre-wrap wrap-break-word">{result.error}</div>
        </SettingsNotice>
      )}
    </div>
  );
}

export default function LyricVideoExportModal({
  open,
  settings,
  projectName,
  audioAttached,
  audioExportable,
  hasTimedLyrics,
  ffmpegReadiness,
  isExporting,
  progress,
  result,
  onSelectFfmpeg,
  onRefreshReadiness,
  onOpenFfmpegDownload,
  onStartExport,
  onCancelExport,
  onClose,
}) {
  const { showModal } = useModal();
  const [performanceMode, setPerformanceMode] = React.useState('balanced');
  const openRef = React.useRef(false);
  const latestRef = React.useRef({ onClose });
  const ffmpegReady = ffmpegReadiness?.available === true;
  const canExport = audioAttached && audioExportable && hasTimedLyrics && ffmpegReady && !isExporting;

  React.useEffect(() => {
    latestRef.current = { onClose };
  }, [onClose]);

  React.useEffect(() => {
    if (!open) return;

    const promise = showModal({
      title: 'Export video',
      variant: 'info',
      size: 'md',
      scrollBehavior: 'scroll',
      allowBackdropClose: false,
      dismissible: !isExporting,
      modalKey: 'lyricVideo-export-settings',
      body: (
        <LyricVideoExportBody
          settings={settings}
          projectName={projectName}
          audioAttached={audioAttached}
          audioExportable={audioExportable}
          hasTimedLyrics={hasTimedLyrics}
          ffmpegReadiness={ffmpegReadiness}
          isExporting={isExporting}
          progress={progress}
          result={result}
          performanceMode={performanceMode}
          onPerformanceModeChange={setPerformanceMode}
          onSelectFfmpeg={onSelectFfmpeg}
          onRefreshReadiness={onRefreshReadiness}
          onOpenFfmpegDownload={onOpenFfmpegDownload}
        />
      ),
      actions: isExporting
        ? [
            {
              label: 'Cancel export',
              value: 'cancel',
              variant: 'outline',
              closeOnClick: false,
              onSelect: onCancelExport,
            },
          ]
        : [
            {
              label: 'Close',
              value: 'close',
              variant: 'outline',
            },
            {
              label: 'Export',
              value: 'export',
              variant: 'default',
              disabled: !canExport,
              closeOnClick: false,
              onSelect: () => onStartExport(performanceMode),
            },
          ],
    });

    if (!openRef.current) {
      openRef.current = true;
      promise.finally(() => {
        openRef.current = false;
        latestRef.current.onClose?.();
      });
    }
  }, [
    audioAttached,
    audioExportable,
    canExport,
    hasTimedLyrics,
    ffmpegReadiness,
    isExporting,
    onCancelExport,
    onOpenFfmpegDownload,
    onRefreshReadiness,
    onSelectFfmpeg,
    onStartExport,
    open,
    performanceMode,
    progress,
    projectName,
    result,
    settings,
    showModal,
  ]);

  return null;
}
