import type { Card } from './types';

/** One stable id per card in the deck. */
export function cardId(card: Card): string {
  if (card.kind === 'standard') return `s-${card.suit}-${card.rank}`;
  return `${card.kind}-${card.id}`;
}
