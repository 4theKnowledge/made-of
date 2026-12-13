import { ActionGroup, ActionRow } from '@/components/action-row';
import { type Palette } from '@/constants/theme';

import type { CombineView } from './api';
import { isChallengeLevel, type LevelReward } from './core';
import { rewardNote, rewardTitle } from './format';
import { Sheet, SheetHeader } from './sheets';

/** GameState field for each helper reward, for "you have N". */
const HELD: Record<Extract<LevelReward, { kind: 'helpers' }>['helper'], keyof CombineView> = {
  mv: 'mv',
  swap: 'swaps',
  clear: 'clears',
  hint: 'hints',
  shore: 'shore',
  pluck: 'pluck',
  pull: 'pulls',
};

/**
 * The level-up reward choice (T-0720): three rewards, take one. It must be
 * answered, like the recipe picker: closing it brings it back, and the
 * board waits until a pick.
 */
export function RewardSheet({
  open,
  onClose,
  view,
  colors,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  colors: Palette;
  onPick: (i: number) => void;
}) {
  const offer = view.levelReward ?? [];
  const detail = (r: LevelReward) => {
    const note = rewardNote(r);
    if (r.kind === 'redraw') return `${note} You have ${view.redraws ?? 0}.`;
    if (r.kind !== 'helpers') return note;
    const have = Number(view[HELD[r.helper]] ?? 0);
    return `${note} You have ${have}.`;
  };
  return (
    <Sheet open={open && offer.length > 0} onClose={onClose} colors={colors} label={`Level ${view.chapter + 1}. Pick a reward`}>
      <SheetHeader kicker="Level up · pick one" title={`Level ${view.chapter + 1}`} note={view.chapter > 0 && isChallengeLevel(view.chapter - 1) ? `Level ${view.chapter} done. Take a reward.` : 'Three missions done. Take a reward.'} colors={colors} center />
      <ActionGroup>
        {offer.map((r, i) => (
          <ActionRow key={`${r.kind}:${i}`} first={i === 0} label={rewardTitle(r)} detail={detail(r)} onPress={() => onPick(i)} />
        ))}
      </ActionGroup>
    </Sheet>
  );
}
