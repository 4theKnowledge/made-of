import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';

/**
 * A scripted, looping timeline for the welcome demos: returns the current
 * beat, advancing after `durations[beat]` ms and wrapping. Pauses (and
 * later resumes) while `active` is false, so off-screen cards stand still.
 * With reduced motion on it never runs and sits on `finalBeat`, the
 * finished picture.
 */
export function useBeats(durations: readonly number[], active: boolean, finalBeat: number) {
  const reduced = useReducedMotion();
  const [beat, setBeat] = useState(0);
  const at = useRef(0);

  useEffect(() => {
    if (!active || reduced) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        at.current = (at.current + 1) % durations.length;
        setBeat(at.current);
        schedule();
      }, durations[at.current]);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [active, reduced, durations]);

  return { beat: reduced ? finalBeat : beat, reduced };
}
