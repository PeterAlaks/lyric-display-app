import { useCallback } from 'react';
import { formatOutputLabel } from '../../utils/outputLabels';

const useOutputToggle = ({ outputKey, isOutputEnabled, setOutputEnabled, emitIndividualOutputToggle, showToast }) => {
  const handleToggleOutput = useCallback(() => {
    const outputName = outputKey === 'stage'
      ? 'Stage Display'
      : formatOutputLabel(outputKey);

    const newState = !isOutputEnabled;
    // The emitter reports a refused command itself; the switch must not claim it went through.
    if (emitIndividualOutputToggle({ output: outputKey, enabled: newState }) === false) return;
    setOutputEnabled(newState);

    if (newState) {
      showToast({
        title: `${outputName} Enabled`,
        message: `${outputName} has been turned on.`,
        variant: 'success',
      });
      return;
    }

    showToast({
      title: `${outputName} Turned Off`,
      message: `${outputName} has been disabled.`,
      variant: 'success',
      duration: 6000,
      actions: [
        {
          label: 'Undo',
          onClick: () => {
            if (emitIndividualOutputToggle({ output: outputKey, enabled: true }) === false) return;
            setOutputEnabled(true);
            showToast({
              title: `${outputName} Restored`,
              message: `${outputName} has been re-enabled.`,
              variant: 'success',
            });
          }
        }
      ]
    });
  }, [emitIndividualOutputToggle, isOutputEnabled, outputKey, setOutputEnabled, showToast]);

  return { handleToggleOutput };
};

export default useOutputToggle;