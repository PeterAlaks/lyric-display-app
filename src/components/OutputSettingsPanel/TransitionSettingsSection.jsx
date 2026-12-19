import { Shuffle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { DisclosureSetting, SettingRow, outputButtonClass, outputFieldClass, outputMenuClass, outputTextClass } from '../OutputSettingsShared';
import { sanitizeIntegerInput, sanitizeNumberInput } from '../../utils/numberInput';
import { LYRIC_TRANSITION_ANIMATION_OPTIONS } from '../../../shared/transitionSettings.js';
import {
  KINETIC_INTENSITY_OPTIONS,
  KINETIC_LOOP_HOLD_LIMITS,
  KINETIC_PRESET_IDS,
  KINETIC_PRESETS,
  KINETIC_TRANSITION,
  KINETIC_VARIATION_OPTIONS,
  normalizeKineticSettings,
} from '../../../shared/kineticTypography.js';

const KINETIC_SEED_LIMIT = 0x7fffffff;

const presetChipClass = (darkMode, active) => cn(
  'inline-flex h-8 items-center rounded-lg border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50',
  active
    ? (darkMode ? 'border-white bg-white text-gray-900' : 'border-gray-900 bg-gray-900 text-white')
    : (darkMode
      ? 'border-white/12 text-gray-300 hover:bg-white/7 hover:text-white'
      : 'border-black/15 text-gray-600 hover:bg-black/4 hover:text-gray-900')
);

const KineticSettings = ({ darkMode, settings, update }) => {
  const kinetic = normalizeKineticSettings(settings);
  const fieldClass = outputFieldClass(darkMode);
  const menuClass = outputMenuClass(darkMode);

  const togglePreset = (presetId) => {
    const enabled = kinetic.pool.includes(presetId)
      ? kinetic.pool.filter((id) => id !== presetId)
      : [...kinetic.pool, presetId];
    if (enabled.length === 0) return;
    // Store "all presets" as an empty pool so presets added later are included automatically.
    update(
      'kineticPresetPool',
      enabled.length === KINETIC_PRESET_IDS.length ? [] : KINETIC_PRESET_IDS.filter((id) => enabled.includes(id))
    );
  };

  return (
    <>
      <SettingRow
        sub
        label="Variation"
        tooltip="Per song part keeps one look for each section, so every chorus animates the same way"
        darkMode={darkMode}
      >
        <Select value={kinetic.variation} onValueChange={(value) => update('kineticVariation', value)}>
          <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Kinetic variation">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={menuClass}>
            {KINETIC_VARIATION_OPTIONS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>

      <SettingRow
        sub
        label="Intensity"
        tooltip="How far words travel and how long lines take to settle"
        darkMode={darkMode}
      >
        <Select value={kinetic.intensity} onValueChange={(value) => update('kineticIntensity', value)}>
          <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Kinetic intensity">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={menuClass}>
            {KINETIC_INTENSITY_OPTIONS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>

      <SettingRow
        sub
        label="Hold motion"
        tooltip="Slowly drift or float the line while it stays on screen"
        darkMode={darkMode}
      >
        <Switch
          checked={kinetic.holdMotion}
          onCheckedChange={(checked) => update('kineticHoldMotion', checked)}
          aria-label="Toggle kinetic hold motion"
          size="small"
          variant="control"
        />
      </SettingRow>

      <SettingRow
        sub
        label="Replay while live"
        tooltip="Keep replaying the line's animation for as long as it stays on screen"
        darkMode={darkMode}
      >
        <Switch
          checked={kinetic.loop}
          onCheckedChange={(checked) => update('kineticLoop', checked)}
          aria-label="Toggle replaying kinetic animation while the line is live"
          size="small"
          variant="control"
        />
      </SettingRow>

      {kinetic.loop && (
        <SettingRow
          sub
          label="Replay every (s)"
          tooltip="How long the line rests on screen before it plays again"
          darkMode={darkMode}
        >
          <Input
            type="number"
            min={KINETIC_LOOP_HOLD_LIMITS.min / 1000}
            max={KINETIC_LOOP_HOLD_LIMITS.max / 1000}
            step="0.5"
            value={(settings.kineticLoopHoldMs ?? kinetic.loopHoldMs) / 1000}
            onChange={(e) => update(
              'kineticLoopHoldMs',
              Math.round(sanitizeNumberInput(
                e.target.value,
                kinetic.loopHoldMs / 1000,
                {
                  min: KINETIC_LOOP_HOLD_LIMITS.min / 1000,
                  max: KINETIC_LOOP_HOLD_LIMITS.max / 1000,
                  clampMin: false,
                }
              ) * 1000)
            )}
            aria-label="Replay interval in seconds"
            className={cn('w-20', fieldClass)}
          />
        </SettingRow>
      )}

      <div className="space-y-3 py-3 pl-7 pr-4" data-output-setting-subrow>
        <div className="flex items-center justify-between gap-3">
          <Tooltip content="Effects the output picks from. Keep at least one selected." side="right">
            <span className={cn(outputTextClass, 'font-medium leading-5', darkMode ? 'text-gray-300' : 'text-gray-700')}>Effects</span>
          </Tooltip>
          <Tooltip content="Deal a new set of looks for every song" side="top">
            <button
              type="button"
              onClick={() => update('kineticSeed', Math.floor(Math.random() * KINETIC_SEED_LIMIT))}
              className={cn('inline-flex items-center gap-1.5 rounded-lg border px-2.5 [&_svg]:h-3.5 [&_svg]:w-3.5', outputButtonClass(darkMode), 'h-8 text-[13px]')}
            >
              <Shuffle aria-hidden />
              Shuffle
            </button>
          </Tooltip>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {KINETIC_PRESETS.map(({ id, label }) => {
            const active = kinetic.pool.includes(id);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => togglePreset(id)}
                className={presetChipClass(darkMode, active)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
};

const TransitionSettingsSection = ({
  darkMode,
  setTransitionAdvancedExpanded,
  settings,
  transitionAdvancedExpanded,
  update,
}) => {
  const transitionAnimation = settings.transitionAnimation ?? 'none';
  const isKinetic = transitionAnimation === KINETIC_TRANSITION;
  const fieldClass = outputFieldClass(darkMode);

  return (
    <DisclosureSetting
      expanded={transitionAdvancedExpanded}
      darkMode={darkMode}
      row={(
        <SettingRow
          label="Transition"
          tooltip="Choose animation style when lyrics change on display. Kinetic animates each word or letter."
          darkMode={darkMode}
          disclosure={{
            expanded: transitionAdvancedExpanded,
            onToggle: () => setTransitionAdvancedExpanded(!transitionAdvancedExpanded),
          }}
        >
          <Select
            value={transitionAnimation}
            onValueChange={(val) => {
              update('transitionAnimation', val);
              if (val === KINETIC_TRANSITION) setTransitionAdvancedExpanded(true);
            }}
          >
            <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Transition style">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className={outputMenuClass(darkMode)}>
              {LYRIC_TRANSITION_ANIMATION_OPTIONS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      )}
    >
      {isKinetic ? (
        <KineticSettings darkMode={darkMode} settings={settings} update={update} />
      ) : (
        <SettingRow
          sub
          label="Speed (ms)"
          tooltip="How long each transition takes"
          darkMode={darkMode}
          disabled={transitionAnimation === 'none'}
        >
          <Input
            type="number"
            value={settings.transitionSpeed ?? 150}
            onChange={(e) => update(
              'transitionSpeed',
              sanitizeIntegerInput(
                e.target.value,
                settings.transitionSpeed ?? 150,
                { min: 100, max: 2000, clampMin: false }
              )
            )}
            min="100"
            max="2000"
            step="50"
            disabled={transitionAnimation === 'none'}
            aria-label="Transition speed in milliseconds"
            className={cn('w-24', fieldClass)}
          />
        </SettingRow>
      )}
    </DisclosureSetting>
  );
};

export default TransitionSettingsSection;
