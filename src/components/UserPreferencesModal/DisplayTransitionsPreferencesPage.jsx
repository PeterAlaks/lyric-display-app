import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DEFAULT_APPEARANCE_TRANSITIONS,
  MAX_TRANSITION_DURATION_MS,
  MIN_TRANSITION_DURATION_MS,
  TRANSITION_ANIMATION_OPTIONS,
} from '../../../shared/transitionSettings.js';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-group';

const TRANSITION_FIELDS = [
  {
    title: 'Timer and clock',
    description: 'When the Time Display switches between the global clock and an active timer.',
    animationKey: 'timerStateTransitionAnimation',
    durationKey: 'timerStateTransitionDuration',
  },
  {
    title: 'Full-screen background',
    description: 'When an output changes from one full-screen image or video background to another.',
    animationKey: 'backgroundMediaTransitionAnimation',
    durationKey: 'backgroundMediaTransitionDuration',
  },
  {
    title: 'Output visibility',
    description: 'When all outputs or an individual output is turned on or off.',
    animationKey: 'outputVisibilityTransitionAnimation',
    durationKey: 'outputVisibilityTransitionDuration',
  },
];

const DisplayTransitionsPreferencesPage = ({
  darkMode,
  getNumberPreferenceInputProps,
  inputClass,
  labelClass,
  mutedClass,
  onBack,
  preferences,
  selectContentClass,
  updatePreference,
}) => (
  <div>
    <div className="mb-6 flex min-w-0 items-center gap-2">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        onClick={onBack}
        aria-label="Back from Display Transitions"
        className="-ml-1.5 h-8 w-8 shrink-0"
      >
        <ArrowLeft className="h-4 w-4" />
      </Button>
      <div className="min-w-0">
        <h3 className={`truncate text-xl font-semibold tracking-[-0.01em] ${labelClass}`}>Display Transitions</h3>
        <p className={`text-[13px] ${mutedClass}`}>Choose None for an instant change</p>
      </div>
    </div>

    <SettingsGroup darkMode={darkMode}>
      {TRANSITION_FIELDS.map((field) => {
        const animation = preferences.appearance?.[field.animationKey]
          ?? DEFAULT_APPEARANCE_TRANSITIONS[field.animationKey];
        const durationDisabled = animation === 'none';

        return (
          <SettingsRow
            key={field.animationKey}
            label={field.title}
            description={field.description}
            darkMode={darkMode}
          >
            <Select
              value={animation}
              onValueChange={(value) => updatePreference('appearance', field.animationKey, value)}
            >
              <SelectTrigger
                aria-label={`${field.title} animation`}
                className={`w-40 ${inputClass}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentClass}>
                {TRANSITION_ANIMATION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className={`flex items-center gap-1.5 ${durationDisabled ? 'opacity-50' : ''}`}>
              <Input
                type="number"
                min={MIN_TRANSITION_DURATION_MS}
                max={MAX_TRANSITION_DURATION_MS}
                step="50"
                disabled={durationDisabled}
                aria-label={`${field.title} duration in milliseconds`}
                {...getNumberPreferenceInputProps('appearance', field.durationKey, {
                  min: MIN_TRANSITION_DURATION_MS,
                  max: MAX_TRANSITION_DURATION_MS,
                  fallbackValue: DEFAULT_APPEARANCE_TRANSITIONS[field.durationKey],
                })}
                className={`w-24 ${inputClass}`}
              />
              <span className={`text-xs ${mutedClass}`}>ms</span>
            </div>
          </SettingsRow>
        );
      })}
    </SettingsGroup>
  </div>
);

export default DisplayTransitionsPreferencesPage;
