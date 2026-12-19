import { CircleHelp, Fullscreen, Palette, Power, Save, Trash2 } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { formatOutputLabel } from '../../utils/outputLabels';
import { PanelHeader, PanelToolbarButton, PanelToolbarDivider } from '../OutputSettingsShared';

const PanelHeaderActions = ({
  applySettings,
  darkMode,
  hideLiveActions = false,
  handleToggleOutput,
  handleFullScreenToggle,
  fullScreenModeChecked,
  isOutputEnabled,
  onDeleteOutput,
  outputKey,
  title,
  settings,
  showModal,
  showToast,
}) => {
  const outputLabel = formatOutputLabel(outputKey);

  const openNdiSettings = async () => {
    const status = await window.electronAPI?.ndi?.checkInstalled();
    if (!status?.installed) {
      showToast({
        title: 'NDI Unavailable',
        message: 'Download the NDI companion to enable broadcasting.',
        variant: 'info',
        duration: 8000,
        actions: [{
          label: 'Download',
          onClick: () => {
            showModal({
              title: 'Preferences',
              component: 'UserPreferences',
              variant: 'info',
              size: 'lg',
              customLayout: true,
              initialCategory: 'ndi',
              actions: []
            });
          }
        }]
      });
      return;
    }
    showModal({
      title: 'NDI Output Settings',
      headerDescription: `Configure NDI broadcast for ${outputLabel}`,
      component: 'NdiOutputSettings',
      variant: 'info',
      size: 'lg',
      outputKey,
      customLayout: true,
      dismissLabel: 'Close',
    });
  };

  const openSaveTemplate = () => {
    showModal({
      title: 'Save as Template',
      headerDescription: 'Save your current output settings as a reusable template',
      component: 'SaveTemplate',
      variant: 'info',
      size: 'sm',
      actions: [],
      templateType: 'output',
      settings,
      onSave: (template) => {
        showToast({
          title: 'Template Saved',
          message: `"${template.name}" has been saved successfully`,
          variant: 'success',
        });
      }
    });
  };

  const openTemplates = () => {
    showModal({
      title: 'Choose an output look',
      headerDescription: `Preview a style, then apply it to ${outputLabel}`,
      component: 'OutputTemplates',
      variant: 'info',
      size: 'xl',
      icon: <Palette className="h-6 w-6" />,
      customLayout: true,
      actions: [],
      outputKey,
      onApplyTemplate: (template) => {
        const templateSettings = template.getSettings
          ? template.getSettings(outputKey)
          : template.settings;
        applySettings(templateSettings);
        showToast({
          title: 'Template Applied',
          message: `${template.title} template has been applied successfully`,
          variant: 'success',
        });
      }
    });
  };

  const openHelp = () => {
    showModal({
      title: 'Output Settings Help',
      component: 'OutputSettingsHelp',
      variant: 'info',
      size: 'large',
      dismissLabel: 'Got it'
    });
  };

  return (
    <PanelHeader darkMode={darkMode} title={title || outputLabel}>
      {onDeleteOutput && (
        <Tooltip content={`Delete ${outputLabel}`} side="bottom">
          <PanelToolbarButton
            darkMode={darkMode}
            tone="danger"
            onClick={() => onDeleteOutput(outputKey)}
            aria-label={`Delete ${outputLabel}`}
          >
            <Trash2 />
          </PanelToolbarButton>
        </Tooltip>
      )}

      {!hideLiveActions && (
        <>
          <Tooltip content={isOutputEnabled ? `Turn off ${outputLabel}` : `Turn on ${outputLabel}`} side="bottom">
            <PanelToolbarButton
              darkMode={darkMode}
              tone={isOutputEnabled ? 'default' : 'alert'}
              onClick={handleToggleOutput}
              aria-label={isOutputEnabled ? `Turn off ${outputLabel}` : `Turn on ${outputLabel}`}
              aria-pressed={!isOutputEnabled}
            >
              <Power />
            </PanelToolbarButton>
          </Tooltip>

          <Tooltip content={fullScreenModeChecked ? 'Turn off full screen mode' : 'Turn on full screen mode'} side="bottom">
            <PanelToolbarButton
              darkMode={darkMode}
              tone={fullScreenModeChecked ? 'active' : 'default'}
              onClick={() => handleFullScreenToggle(!fullScreenModeChecked)}
              aria-label="Toggle full screen mode"
              aria-pressed={fullScreenModeChecked}
            >
              <Fullscreen />
            </PanelToolbarButton>
          </Tooltip>

          <Tooltip content="NDI Broadcasting" side="bottom">
            <PanelToolbarButton
              darkMode={darkMode}
              onClick={openNdiSettings}
              aria-label="NDI broadcasting"
              className="text-[11px] font-bold tracking-wide"
            >
              NDI
            </PanelToolbarButton>
          </Tooltip>

          <PanelToolbarDivider darkMode={darkMode} />
        </>
      )}

      <Tooltip content="Save current settings as a reusable template" side="bottom">
        <PanelToolbarButton darkMode={darkMode} onClick={openSaveTemplate} aria-label="Save as template">
          <Save />
        </PanelToolbarButton>
      </Tooltip>

      <Tooltip content="Choose from professionally designed output templates" side="bottom">
        <PanelToolbarButton darkMode={darkMode} onClick={openTemplates} aria-label="Output templates">
          <Palette />
        </PanelToolbarButton>
      </Tooltip>

      <Tooltip content="Settings Panel Help" side="bottom">
        <PanelToolbarButton darkMode={darkMode} onClick={openHelp} aria-label="Output settings help">
          <CircleHelp />
        </PanelToolbarButton>
      </Tooltip>
    </PanelHeader>
  );
};

export default PanelHeaderActions;
