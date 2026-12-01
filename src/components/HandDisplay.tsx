import { useEffect, useRef, useState } from 'react';
import type { Card } from '../lib/types';
import { CardImage } from './CardImage';
import { cardId } from '../lib/cardId';
import { CheckIcon } from './Icons';
import { playCardSetSound } from '../lib/sounds';
import { getUIZoom } from '../hooks/useUIScale';

type Props = {
  hand: Card[] | null;
  legal?: boolean[];
  /** May return a promise resolving to false when the play was rejected —
   * the card is then restored to the fan immediately. */
  onPlay?: (index: number) => void | boolean | Promise<boolean | void>;
  isMyTurn?: boolean;
  /** Pre-select: while it is not your turn, a tap sets (or clears) the
   * card that plays by itself when the turn comes. Gets the card's id,
   * or null to clear. */
  onQueue?: (cardId: string | null) => void;
  queuedId?: string | null;
};

// The beat between the turn arriving and a pre-selected card going down,
// so the card before it is seen landing first.
const QUEUED_PLAY_DELAY_MS = 350;
// Pre-selecting takes two taps on the same card, so a stray touch never
// sets one: the first tap arms it ("TAP AGAIN") for this long.
const ARM_MS = 3000;

type DragState = {
  index: number;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
};

// A card the user just played (tap or drop) that the server hasn't
// confirmed out of the hand yet. Hidden from the fan so the optimistic
// copy in the trick area is the only one on screen — showing both read
// as "my card is stuck".
type PendingState = {
  cardId: string;
};

// Card sizes match CardImage's size prop (lg = 96, md = 64, sm = 48). Going
// smaller for big hands keeps every card pickable on a phone screen.
const CARD_W_BY_SIZE = { lg: 96, md: 64, sm: 48 } as const;
const CARD_H_BY_SIZE = { lg: 135, md: 90, sm: 67 } as const;
type CardSize = keyof typeof CARD_W_BY_SIZE;

// Wrap to two rows once a hand passes this size.
const TWO_ROW_THRESHOLD = 6;
// Vertical separation between the upper and lower fans when wrapped.
const ROW_GAP = 80;
// How far the outermost cards may reach past the hand's box into the
// page gutter. The fan is sized so its rotated corners stay inside this on
// both sides, which keeps it centred (it used to carry a fixed 12 px
// rightward nudge to clear the left edge, and ran off the right one).
const FAN_EDGE_ALLOWANCE = 6;


export function HandDisplay({ hand, legal, onPlay, isMyTurn, onQueue, queuedId }: Props) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const [pending, setPending] = useState<PendingState | null>(null);
  const pendingTimerRef = useRef<number | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  useEffect(() => {
    if (!armedId) return;
    const t = window.setTimeout(() => setArmedId(null), ARM_MS);
    return () => window.clearTimeout(t);
  }, [armedId]);
  const moveRafRef = useRef<number | null>(null);
  const lastMoveRef = useRef<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerW, setContainerW] = useState(360);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const next = el.clientWidth || 360;
      setContainerW((prev) => (Math.abs(prev - next) < 2 ? prev : next));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Un-hide bookkeeping once Firestore confirms the play (card leaves the
  // hand). The setState here syncs visual state with the external
  // (Firestore) hand snapshot.
  useEffect(() => {
    if (!pending) return;
    if (!hand?.some((c) => cardId(c) === pending.cardId)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPending(null);
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    }
  }, [hand, pending]);

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
      if (moveRafRef.current !== null) {
        cancelAnimationFrame(moveRafRef.current);
      }
    };
  }, []);

  // A pre-selected card plays itself once the turn is here. The timer only
  // depends on "can play" and the card's id (stable values), and reads the
  // rest through a ref, so a snapshot arriving mid-beat cannot cancel it.
  // Hide the card from the fan, fire the play, and restore the card right
  // away if the play reports failure (otherwise the hand snapshot or the
  // safety timeout below clears the pending state).
  function playWithPending(index: number) {
    if (!onPlay || !hand) return;
    const id = cardId(hand[index]);
    setPending({ cardId: id });
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
    }
    // Safety: restore the card if nothing confirmed the play within 8s.
    // (Was 2.5s — a slow transaction on a phone outlived it, so the card
    // popped back into the hand and then vanished again once the server
    // confirmed. Real failures un-hide immediately via `ok === false`.)
    pendingTimerRef.current = window.setTimeout(() => {
      setPending((p) => (p?.cardId === id ? null : p));
      pendingTimerRef.current = null;
    }, 8000);
    Promise.resolve(onPlay(index)).then((ok) => {
      if (ok === false) {
        setPending((p) => (p?.cardId === id ? null : p));
      }
    });
  }

  const firePreselectRef = useRef<() => void>(() => {});
  useEffect(() => {
    firePreselectRef.current = () => {
      if (!queuedId || !hand) return;
      const idx = hand.findIndex((c) => cardId(c) === queuedId);
      onQueue?.(null);
      if (idx < 0 || (legal && !legal[idx])) return;
      playWithPending(idx);
    };
  });
  const canPlay = !!onPlay;
  useEffect(() => {
    if (!canPlay || !queuedId) return;
    const t = window.setTimeout(() => firePreselectRef.current(), QUEUED_PLAY_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [canPlay, queuedId]);

  if (!hand) {
    return (
      <div className="text-navy-200 text-sm text-center py-8">
        Waiting for cards…
      </div>
    );
  }
  if (hand.length === 0) {
    return (
      <div className="text-navy-200 text-sm text-center py-8">
        No cards left.
      </div>
    );
  }

  const count = hand.length;
  const useTwoRows = count > TWO_ROW_THRESHOLD;
  // Drop to medium cards once we'd otherwise have to cram a long single row.
  // With two rows the per-row count stays moderate so we keep lg cards.
  const cardSize: CardSize = !useTwoRows && count > 8 ? 'md' : 'lg';
  const cardW = CARD_W_BY_SIZE[cardSize];
  const cardH = CARD_H_BY_SIZE[cardSize];

  // Split the hand into rows. Top row holds the first half (ceil); bottom
  // row holds the rest. Each row fans independently.
  const topCount = useTwoRows ? Math.ceil(count / 2) : count;
  const bottomCount = useTwoRows ? count - topCount : 0;

  function rowMetricsFor(rowCount: number) {
    const maxFanDeg = Math.min(40, 6 * rowCount);
    const centerIdx = (rowCount - 1) / 2;
    const angleStep = rowCount > 1 ? maxFanDeg / (rowCount - 1) : 0;
    const idealStep =
      cardW * (rowCount <= 5 ? 0.65 : rowCount <= 10 ? 0.5 : 0.4);
    // The outermost card turns about its bottom centre, so its top outer
    // corner reaches half a card width plus the card's height times the
    // sine of the tilt past its centre line.
    const tilt = ((maxFanDeg / 2) * Math.PI) / 180;
    const reach = (cardW / 2) * Math.cos(tilt) + cardH * Math.sin(tilt);
    const maxStep =
      rowCount <= 1
        ? 0
        : Math.max(16, (containerW / 2 + FAN_EDGE_ALLOWANCE - reach) / centerIdx);
    const step = Math.min(idealStep, maxStep);
    return { centerIdx, angleStep, step };
  }

  const topMetrics = rowMetricsFor(topCount);
  const bottomMetrics = useTwoRows ? rowMetricsFor(bottomCount) : topMetrics;

  function metricsForCard(i: number) {
    if (!useTwoRows) return topMetrics;
    return i < topCount ? topMetrics : bottomMetrics;
  }
  function rowIndex(i: number) {
    return useTwoRows && i >= topCount ? 1 : 0;
  }
  function indexInRow(i: number) {
    return useTwoRows && i >= topCount ? i - topCount : i;
  }

  function handlePointerDown(e: React.PointerEvent, i: number) {
    if (!onPlay && !onQueue) return;
    const ok = legal ? legal[i] : true;
    if (!ok) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      index: i,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
    });
  }

  // Coalesce pointer moves to one state update per animation frame —
  // updating on every raw move re-renders the whole fan and made drags
  // stutter on phones.
  function handlePointerMove(e: React.PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    lastMoveRef.current = { x: e.clientX, y: e.clientY };
    if (moveRafRef.current !== null) return;
    moveRafRef.current = requestAnimationFrame(() => {
      moveRafRef.current = null;
      const m = lastMoveRef.current;
      if (!m) return;
      setDrag((d) => {
        if (!d) return d;
        const dx = m.x - d.startX;
        const dy = m.y - d.startY;
        const moved = d.moved || dx * dx + dy * dy > 100;
        return { ...d, x: m.x, y: m.y, moved };
      });
    });
  }

  function handlePointerUp(e: React.PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const { index } = drag;
    // Recompute movement from the release point — the rAF-coalesced moved
    // flag can lag one frame behind a fast flick.
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const moved = drag.moved || dx * dx + dy * dy > 100;
    // A queued rAF move is now moot — the drag is over.
    if (moveRafRef.current !== null) {
      cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }

    let dropped = false;
    if (moved) {
      const node = e.currentTarget as HTMLElement;
      const prevVis = node.style.visibility;
      node.style.visibility = 'hidden';
      const el = document.elementFromPoint(e.clientX, e.clientY);
      // Accept the trick area itself plus the whole table frame around it
      // (padding/border ring) so near-miss drops still count.
      dropped = !!el?.closest('[data-drop="trick"], [data-trick-area-frame]');
      node.style.visibility = prevVis;
      // A clear upward flick from the hand is an unambiguous play even
      // when the finger lets go short of (or beside) the trick area —
      // those near-misses were "my card came back to my hand".
      if (!dropped && dy < -70) dropped = true;
    }

    setDrag(null);
    if (!moved || dropped) {
      if (onPlay) {
        // Tapping any card on your turn plays it; a pre-selection is moot.
        if (queuedId) onQueue?.(null);
        playWithPending(index);
      } else if (onQueue) {
        const id = cardId(hand![index]);
        if (queuedId === id) {
          // One tap clears a pick.
          onQueue(null);
          setArmedId(null);
        } else if (armedId === id || (moved && dropped)) {
          // Second tap on the armed card, or a drag onto the table.
          onQueue(id);
          setArmedId(null);
          playCardSetSound();
        } else {
          setArmedId(id);
        }
      }
    }
  }

  function handlePointerCancel() {
    setDrag(null);
  }

  const containerH = useTwoRows ? 160 + ROW_GAP : 160;

  return (
    <div
      ref={containerRef}
      className="relative select-none"
      style={{ height: containerH }}
    >
      <div
        className="absolute inset-x-0 bottom-0"
        style={{ height: containerH }}
      >
        {hand.map((card, i) => {
          const cardLegal = legal ? legal[i] : true;
          const showGlow = cardLegal && !!isMyTurn;
          const m = metricsForCard(i);
          const idxInRow = indexInRow(i);
          const angle = (idxInRow - m.centerIdx) * m.angleStep;
          const offset = (idxInRow - m.centerIdx) * m.step;
          const rowOffsetY = rowIndex(i) === 0 && useTwoRows ? -ROW_GAP : 0;
          const isDragging = drag?.index === i && drag.moved;
          const id = cardId(card);
          const isPending = pending?.cardId === id;
          const isQueued = queuedId === id && !isPending;
          // Armed only shows while waiting: on your turn a tap just plays.
          const isArmed = armedId === id && !onPlay && !isQueued && !isPending;
          const liftY = isQueued ? -22 : isArmed ? -10 : 0;

          const cardKey = `${card.kind}-${i}-${
            card.kind === 'standard' ? `${card.suit}${card.rank}` : card.id
          }`;

          // Single DOM node across fan + drag states so pointer capture
          // stays attached and drops land correctly.
          // Pointer events report visual viewport pixels, but body { zoom }
          // scales position:fixed values — divide by the current zoom so
          // the dragged card stays under the cursor at any scale.
          const zoom = getUIZoom();
          const fixedStyle: React.CSSProperties | undefined =
            isDragging && drag
              ? {
                  position: 'fixed',
                  left: drag.x / zoom,
                  top: drag.y / zoom,
                  transform: 'translate(-50%, -55%) rotate(0deg)',
                  transformOrigin: 'center center',
                  transition: 'none',
                  zIndex: 1000,
                  touchAction: 'none',
                  willChange: 'transform, left, top',
                }
              : undefined;

          const fanStyle: React.CSSProperties = {
            position: 'absolute',
            left: '50%',
            bottom: 0,
            transform: `translate(calc(-50% + ${offset}px), ${rowOffsetY + liftY}px) rotate(${angle}deg)`,
            transformOrigin: 'bottom center',
            transition: 'transform 0.2s ease-out',
            zIndex: i,
            touchAction: 'none',
            // Played-but-unconfirmed: the optimistic copy in the trick
            // area is the visible one. Keep this node mounted (indices
            // stay stable) but hide it.
            ...(isPending
              ? { visibility: 'hidden' as const, pointerEvents: 'none' as const }
              : null),
          };

          return (
            <div
              key={cardKey}
              data-hand-card={id}
              data-queued={isQueued ? '' : undefined}
              data-armed={isArmed ? '' : undefined}
              onPointerDown={(e) => handlePointerDown(e, i)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              className={[
                'rounded-md',
                cardLegal ? 'cursor-grab active:cursor-grabbing' : '',
                showGlow && !isDragging && !isPending
                  ? 'animate-legal-glow'
                  : '',
                isQueued && !isDragging ? 'card-queued' : '',
                isArmed && !isDragging ? 'card-armed' : '',
                isDragging
                  ? 'ring-4 ring-gold-300 shadow-[0_0_30px_rgba(254,205,70,0.95)]'
                  : '',
              ].join(' ')}
              style={fixedStyle ?? fanStyle}
            >
              <CardImage card={card} size={cardSize} faded={!cardLegal} />
              {isArmed && !isDragging && (
                <span className="card-queued-tag card-armed-tag">TAP AGAIN</span>
              )}
              {isQueued && !isDragging && (
                <span className="card-queued-tag">
                  <CheckIcon size={10} />
                  NEXT
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
