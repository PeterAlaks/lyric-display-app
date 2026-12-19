import { useEffect, useState } from 'react';
import { Check, ChevronRight, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '@/components/ui/settings-group';

// The OSC address reference comes from the controller itself, so it always matches
// the configured address prefix.
const OscAddressReference = ({ darkMode, labelClass, mutedClass }) => {
  const [addresses, setAddresses] = useState([]);

  useEffect(() => {
    let cancelled = false;
    window.electronAPI?.osc?.getSupportedAddresses?.()
      .then((result) => {
        if (!cancelled && result?.success && Array.isArray(result.addresses)) setAddresses(result.addresses);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  if (addresses.length === 0) return null;

  return (
    <details
      className={`group rounded-lg border ${darkMode ? 'border-white/[0.08] bg-white/[0.02]' : 'border-black/[0.09] bg-white'}`}
    >
      <summary className={`flex cursor-pointer select-none items-center justify-between px-4 py-3 text-sm font-medium ${labelClass}`}>
        Supported OSC addresses
        <ChevronRight className={`h-4 w-4 transition-transform group-open:rotate-90 ${mutedClass}`} aria-hidden />
      </summary>
      <div className={`max-h-72 overflow-y-auto border-t px-4 pb-3 ${darkMode ? 'border-white/[0.06]' : 'border-black/[0.06]'}`}>
        <table className="w-full text-left text-[13px]">
          <tbody>
            {addresses.map((entry) => (
              <tr key={entry.address} className={`border-b last:border-b-0 ${darkMode ? 'border-white/[0.05]' : 'border-black/[0.05]'}`}>
                <td className={`py-2 pr-4 align-top font-mono text-xs ${labelClass}`}>
                  {entry.address}
                  {entry.args ? <span className={`ml-1 ${mutedClass}`}>{entry.args}</span> : null}
                </td>
                <td className={`py-2 align-top ${mutedClass}`}>{entry.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
};

const ExternalControlPreferencesSection = ({
  darkMode,
  handleMidiRefreshPorts,
  handleMidiSelectPort,
  handleMidiToggle,
  handleOscFeedbackPortChange,
  handleOscFeedbackToggle,
  handleOscAllowedSourcesChange,
  handleOscPortChange,
  handleOscRateLimitChange,
  handleOscRemoteAccessToggle,
  handleOscToggle,
  getNumberPreferenceInputProps,
  inputClass,
  labelClass,
  midiRefreshing,
  midiStatus,
  mutedClass,
  onOpenMidiMappings,
  oscStatus,
}) => {
  const selectContentClass = darkMode
    ? 'border-white/10 bg-[#232327] text-gray-100'
    : 'border-black/10 bg-white';
  const midiMappingCount = Object.keys(midiStatus?.mappings?.notes || {}).length
    + Object.keys(midiStatus?.mappings?.controlChanges || {}).length;
  const numberFieldClass = `w-28 ${inputClass}`;

  return (
    <div className="space-y-8">
      {!midiStatus?.initialized ? (
        <SettingsGroup title="MIDI" darkMode={darkMode}>
          <p className={`px-4 py-4 text-[13px] ${mutedClass}`}>MIDI support requires the @julusian/midi package.</p>
        </SettingsGroup>
      ) : (
        <SettingsGroup title="MIDI" darkMode={darkMode}>
          <SettingsRow label="Enable MIDI" description="Process incoming MIDI messages" darkMode={darkMode}>
            <Switch
              checked={midiStatus?.enabled || false}
              onCheckedChange={handleMidiToggle}
              disabled={midiStatus?.selectedPortIndex < 0}
              size="small"
              variant="control"
            />
          </SettingsRow>

          <SettingsRow label="Input Device" description="The MIDI device LyricDisplay listens to" darkMode={darkMode}>
            <Select
              value={String(midiStatus?.selectedPortIndex ?? -1)}
              onValueChange={handleMidiSelectPort}
            >
              <SelectTrigger className={`w-56 ${inputClass}`}>
                <SelectValue placeholder="Select MIDI device..." />
              </SelectTrigger>
              <SelectContent className={selectContentClass}>
                <SelectItem value="-1">None</SelectItem>
                {midiStatus?.availablePorts?.map((port) => (
                  <SelectItem key={port.index} value={String(port.index)}>
                    {port.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="icon"
              onClick={handleMidiRefreshPorts}
              disabled={midiRefreshing}
              aria-label={midiRefreshing ? 'Refreshing MIDI devices' : 'Refresh MIDI devices'}
              title="Refresh devices"
            >
              <RefreshCw className={`h-4 w-4 ${midiRefreshing ? 'animate-spin' : ''}`} />
            </Button>
          </SettingsRow>

          <SettingsLinkRow
            label="MIDI Mappings"
            description="View mappings and assign actions to MIDI controls"
            meta={midiMappingCount}
            onClick={onOpenMidiMappings}
            ariaLabel={`Manage ${midiMappingCount} MIDI ${midiMappingCount === 1 ? 'mapping' : 'mappings'}`}
            darkMode={darkMode}
          />
        </SettingsGroup>
      )}

      {!oscStatus?.initialized ? (
        <SettingsGroup title="OSC" darkMode={darkMode}>
          <p className={`px-4 py-4 text-[13px] ${mutedClass}`}>OSC server failed to start. Check if port is in use.</p>
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup
            title="OSC"
            darkMode={darkMode}
            footer={oscStatus?.connectedClients > 0 ? (
              <span className={`inline-flex items-center gap-1.5 ${darkMode ? 'text-green-400' : 'text-green-700'}`}>
                <Check className="h-3.5 w-3.5" />
                {oscStatus.connectedClients} client{oscStatus.connectedClients !== 1 ? 's' : ''} connected
              </span>
            ) : null}
          >
            <SettingsRow label="Enable OSC" description="Process incoming OSC messages" darkMode={darkMode}>
              <Switch
                checked={oscStatus?.enabled || false}
                onCheckedChange={handleOscToggle}
                size="small"
                variant="control"
              />
            </SettingsRow>

            <SettingsRow label="Listening Port" description="Requires restart to take effect" darkMode={darkMode}>
              <Input
                type="number"
                min="1"
                max="65535"
                {...getNumberPreferenceInputProps('externalControl', 'oscPort', {
                  min: 1,
                  max: 65535,
                  fallbackValue: 8000,
                  currentValue: oscStatus?.port,
                  parse: 'int',
                }, handleOscPortChange)}
                className={numberFieldClass}
              />
            </SettingsRow>

            <SettingsRow
              label="Allow OSC from LAN"
              description="Off binds OSC to this computer only. Interface changes require restart."
              darkMode={darkMode}
            >
              <Switch
                checked={oscStatus?.remoteAccessEnabled || false}
                onCheckedChange={handleOscRemoteAccessToggle}
                size="small"
                variant="warning"
              />
            </SettingsRow>

            {oscStatus?.remoteAccessEnabled && (
              <SettingsRow
                label="Allowed Source IPs"
                description="Comma-separated IPv4 addresses. Leave empty only on a trusted production network."
                layout="stacked"
                darkMode={darkMode}
              >
                <Input
                  key={(oscStatus?.allowedSources || []).join(',')}
                  type="text"
                  defaultValue={(oscStatus?.allowedSources || []).join(', ')}
                  placeholder="Empty allows any LAN source"
                  onBlur={(event) => handleOscAllowedSourcesChange(event.target.value)}
                  className={inputClass}
                />
              </SettingsRow>
            )}

            <SettingsRow
              label="Messages per Second"
              description="Per-source limit; excess packets are dropped before reaching live controls."
              darkMode={darkMode}
            >
              <Input
                type="number"
                min="5"
                max="200"
                {...getNumberPreferenceInputProps('externalControl', 'oscRateLimit', {
                  min: 5,
                  max: 200,
                  fallbackValue: 30,
                  currentValue: oscStatus?.rateLimit,
                  parse: 'int',
                }, handleOscRateLimitChange)}
                className={numberFieldClass}
              />
            </SettingsRow>

            <SettingsRow label="Send Feedback" description="Send state updates to OSC clients" darkMode={darkMode}>
              <Switch
                checked={oscStatus?.feedbackEnabled || false}
                onCheckedChange={handleOscFeedbackToggle}
                size="small"
                variant="control"
              />
            </SettingsRow>

            {oscStatus?.feedbackEnabled && (
              <SettingsRow label="Feedback Port" darkMode={darkMode}>
                <Input
                  type="number"
                  min="1"
                  max="65535"
                  {...getNumberPreferenceInputProps('externalControl', 'oscFeedbackPort', {
                    min: 1,
                    max: 65535,
                    fallbackValue: 9000,
                    currentValue: oscStatus?.feedbackPort,
                    parse: 'int',
                  }, handleOscFeedbackPortChange)}
                  className={numberFieldClass}
                />
              </SettingsRow>
            )}
          </SettingsGroup>

          <OscAddressReference darkMode={darkMode} labelClass={labelClass} mutedClass={mutedClass} />
        </>
      )}
    </div>
  );
};

export default ExternalControlPreferencesSection;
