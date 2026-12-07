/** What a deck publishes: where it rests, and how many places it can rest. */
export interface DeckState {
  /** The current index: the snap point the viewport is resting at. */
  index: number;
  /** How many snap points the viewport has. One means every slide fits. */
  count: number;
  /** The current slide: the first slide resting at the current snap point. */
  slide: number;
  /** The focal slide: the slide nearest the snap alignment point, read from
   * the current slide's `scroll-snap-align`. Not the current slide where
   * several slides are in view; -1 if no slide snaps. */
  focal: number;
  /** Whether a looping deck has fallen back to rendering copies rather than
   * shells (ADR-0013): true once the run is too short for a shell to have
   * room beside its own slide -- its length less than the viewport plus
   * its widest slide -- measured the same way whichever is rendered, so
   * this never oscillates between the two ways of measuring it. Always
   * false without `loop`, where every slide fits, or where an effect
   * stacks the slides: a stacked deck's shells are never translated, so a
   * short run needs no room beside them, and this fallback never raises
   * for it. The caller decides what to render from it. */
  copies: boolean;
  /** The number of real slides: the run measured, shells and copies
   * excluded (ADR-0009, ADR-0013). Follows a slide added or removed after
   * mount. */
  slideCount: number;
}

/** The axis a deck scrolls along. Horizontal follows the writing direction,
 * so in a right-to-left document the deck starts at the right. */
export type Orientation = 'horizontal' | 'vertical';

export interface DeckOptions {
  /** The snap point to start at, clamped to the snap points there are. */
  index: number;
  /** Defaults to horizontal. */
  orientation?: Orientation;
  /** Whether the deck loops (ADR-0009, ADR-0013, amended for #196): read
   * once here and kept current by `setLoop`, the same pattern
   * `orientation` and `setOrientation` already have. Defaults to false.
   * The engine never infers this from what shells, copies or snap
   * targets happen to be mounted: a deck that falls to "nothing to loop"
   * (every slide fits) still carries whatever this says, so turning loop
   * back on, or widening the viewport back past the boundary, loops
   * again. */
  loop?: boolean;
  /** Called when the current index, the snap point count, the current slide
   * or the focal slide changes: when a scroll settles, never during one. */
  onChange: (state: DeckState) => void;
}

export interface DeckEngine {
  /** Scrolls to a snap point, clamped to the snap points there are. Does
   * nothing for a non-finite index, or while there are no snap points. With
   * loop, `direct` (the default) goes within the slides, never round the
   * seam; `short` goes whichever way is shorter, across the seam if need be.
   * Without loop the two are the same. */
  scrollTo(index: number, way?: 'direct' | 'short'): void;
  next(): void;
  prev(): void;
  /** The snap point a scroll the engine started is heading to, until it
   * ends or the user's scroll takes over; null when none is in flight. */
  target(): number | null;
  /** Re-reads the snap points, as after slides are added or removed. Where
   * loop's copies or an effect's snap targets came or went, which moves the
   * snap points under the viewport, the deck keeps its current index: at
   * rest it goes back there at once, and a move in flight ends on its
   * target. */
  refresh(): void;
  /** Turns mouse drag on or off; on from the start. A drag already under way
   * finishes. */
  setDrag(enabled: boolean): void;
  /** Turns click-to-focus on or off; off from the start. On, a pointer click
   * on a slide scrolls to the snap point of its page: with one slide to a
   * page, where that slide is at the alignment point, or as near as the
   * scroll range allows. A click that ends a mouse drag never reaches it,
   * and a keyboard click is ignored. */
  setClickToFocus(enabled: boolean): void;
  /** Changes the axis the deck scrolls along, and re-reads the snap points
   * on it. */
  setOrientation(orientation: Orientation): void;
  /** Changes whether the deck loops (ADR-0009, ADR-0013, amended for
   * #196), and re-reads the snap points: "is there room to loop" depends
   * on this alone, never on what is currently mounted. */
  setLoop(enabled: boolean): void;
  destroy(): void;
}

/**
 * Tracks the snap point a native scroll container rests at and asks it to
 * move. The browser does the scrolling and snapping; the engine reads where
 * it settled from layout, so slide size, gap and alignment stay plain CSS.
 *
 * The slides are the viewport's children, except snap targets, copies,
 * shells and spacers (see `slidesOf`): where an effect stacks the slides in
 * one place, an empty snap target per slide, or per shell with loop, lays
 * out along the axis in its stead, and the engine measures each slide by
 * its target.
 *
 * Loop: each slide mounts once (ADR-0013, as built in #144). Two in-flow
 * spacers push the slides two sets in, and five sets of empty, inert,
 * `aria-hidden` shells -- marked `data-carouseldeck-shell`, `-2` to `2`, `0`
 * the slides' own set -- carry the snap points either side of them, and in
 * their own set's stead: the real slides carry `scroll-snap-align: none`
 * unconditionally instead. Whichever real slide is nearest the viewport is
 * moved onto its shell by `translate`, driven by a `ScrollTimeline`
 * animation on the compositor where the browser supports placing that way
 * (ADR-0013, as built in #145), or by a scroll listener on the main thread
 * everywhere else (Firefox today), in the same task as the scroll event
 * that moved it, so there is never a blank frame at the seam (`place`,
 * `pinPlaced`). A set of slides too narrow for a shell to have room
 * beside its own slide -- its length less than the viewport plus its widest
 * slide -- falls back to rendering full copies instead (clone and jump,
 * ADR-0006, as built in ADR-0009): a copy of every slide before the slides
 * and another after them, each marked `data-carouseldeck-copy` (`before` or
 * `after`; DOM order does not matter), inert and `aria-hidden`, the
 * caller's to render. `DeckState.copies` says which the caller should be
 * rendering.
 *
 * Either way, scrolling past the last snap point arrives at the first, and
 * back, with no visible jump. Only the slides' own snap points are counted:
 * a step across the seam scrolls on past them, onto a shell or a copy, and
 * once the viewport comes to rest on one the engine jumps it, instantly, a
 * set of slides back onto the identical slide's snap point. Never
 * mid-motion: a jump then would show and stop momentum. But a touch or pen
 * pressed past the slides, a mouse drag starting there, or a wheel event
 * there along the axis, moves the deck a set onto the slides at once, where
 * nothing shows, so swipes and trackpad or wheel flicks chained faster than
 * the deck rests never run out of room (`shiftOffCopies`, `moveBy`). A set
 * of slides no longer than the viewport has nothing to loop: the engine
 * then reports one snap point, as for any deck whose slides all fit, and
 * the caller should drop whichever it was rendering.
 *
 * It also writes to each slide, and each copy, for CSS to read -- never a
 * shell, which has no content for a consumer's CSS to read -- once a frame
 * while the viewport scrolls and whenever it settles, never through
 * `onChange` (ADR-0003):
 *
 * - `--deck-slide-progress`: the slide's progress, its signed distance from the
 *   focal position in slides. 0 at the focal position, -1 one slide before
 *   it, 2.25 two and a quarter slides after it, the way the deck runs, so a
 *   vertical or right-to-left deck reads the same. The focal position is the
 *   snap alignment point of the slide resting at the current snap point (see
 *   `DeckState.focal`), placed between the slides by where their own
 *   alignment points are: with a slide exactly at the focal position, every
 *   slide's progress is a whole number whatever the gap. Where the scroll
 *   range keeps the focal slide from reaching it, as at either end of a
 *   centred deck, progress stays fractional at rest. Measured from the
 *   slides' boxes as they are drawn (their snap targets', where there are
 *   any), so an effect should not move a slide's alignment point: scale
 *   about it (`transform-origin`), not away from it.
 * - `data-in-view`: present on each slide with at least one pixel inside the
 *   viewport's scrollport, partly in view included. It hides nothing.
 *
 * It also writes to the viewport alone, as plain, unitless numbers
 * (ADR-0014), only at measure time -- mount, resize, a slide added or
 * removed -- and only where a value differs, never per scroll frame or
 * through `onChange`:
 *
 * - `--deck-viewport-step`: the distance from one real slide to the next
 *   along the axis (its size plus the gap), measured from the real slides'
 *   own measuring boxes (their snap targets or shells, where the deck has
 *   any), independent of a consumer's own centred `scale` on them
 *   (ADR-0014). Where they differ in size, the mean distance from one's
 *   start to the next's. Unset with fewer than two real slides, which have
 *   no "next" to measure a step from.
 * - `--deck-viewport-span`: the viewport's size along the axis, in
 *   multiples of `--deck-viewport-step`. Unset wherever
 *   `--deck-viewport-step` is.
 */

/** Shells mode only (ADR-0013): a real slide's current placement -- the
 * slot it sits over (-2 to 2, 0 its own), the logical translate (along
 * the axis) that puts it there, and the axis' `sign` it was written
 * under: a change of direction since leaves the physical translate,
 * `offset * sign`, where it was. */
interface Placed {
  slot: number;
  offset: number;
  sign: 1 | -1;
}
type PlacedAt = WeakMap<Element, Placed>;

export function createDeck(
  viewport: HTMLElement,
  options: DeckOptions
): DeckEngine {
  // Not a reachable state, so the first settle always publishes.
  let state: DeckState = {
    index: -1,
    count: 0,
    slide: -1,
    focal: -1,
    copies: false,
    slideCount: -1
  };
  // Whether `settle` has ever run (#333): a natural-rest mount defers its
  // own first measurement to its first `ResizeObserver` callback, so
  // `keepPlace`, below, tells its ordinary job -- a later layout change
  // keeping an already-settled deck at its current index -- apart from
  // that still-pending first one, which has no settled index to keep yet.
  let everSettled = false;

  const publish = (next: DeckState) => {
    if (
      next.index === state.index &&
      next.count === state.count &&
      next.slide === state.slide &&
      next.focal === state.focal &&
      next.copies === state.copies &&
      next.slideCount === state.slideCount
    ) {
      return;
    }
    state = next;
    options.onChange(state);
  };

  let vertical = options.orientation === 'vertical';
  // `axisOf` reads the computed `direction` once, to fix `sign` for the
  // rest of that Axis's life (ADR-0003): read on every call before, so on
  // every scroll and paint (#333). Cached here instead, and reused until
  // `vertical` or the direction it was read under could have changed:
  // dropped, so the next call reads afresh, in `refresh` (a resize, a
  // slide added or removed, loop or an effect changing), `onDir` (an
  // ancestor's `dir` attribute) and `setOrientation`. Left unset through a
  // natural-rest mount (below), so the constructor itself reads nothing.
  let cachedAxis: Axis | null = null;
  const axis = () => (cachedAxis ??= axisOf(viewport, vertical));

  // The deck's snap alignment, read at each settle from the slide resting at
  // the snap point: a slide that does not snap, as within a page, has none.
  // Progress is measured from it; with no slide snapping, from the start.
  let align = 'start';

  // Progress and in-view, written at most once a frame while scrolling.
  let frame = 0;
  const paint = (along = axis(), reads: Reads = liveReads) => {
    cancelAnimationFrame(frame);
    frame = 0;
    writeProgress(
      viewport,
      along,
      align,
      (slide, i) => slotOf(slide, i, along),
      reads
    );
  };

  // Whether the viewport holds loop's copies and an effect's snap targets,
  // as of the last settle or refresh (see `shapeOf`).
  let shape = '';
  // The snap points as of the last settle, for a press to read where the
  // deck is without measuring (see `shiftOffCopies`), and the kind they were
  // read under (`kindOf`): `compensateShift` reads this back, since a slide
  // added or removed moves `known` to a shape that is still this one's own
  // kind -- its coordinates read the same way, only shifted -- while `loop`
  // or an effect changing is a kind of its own, never this one's to read.
  let known: Geometry = { points: [], slides: [], length: 0, sets: 0 };
  let knownKind = '';

  // `layoutShells` reads a slide's offset to measure its home independent
  // of it; `writeProgress`, `onClick` and `onFocusIn` read a slide's slot
  // to find where it currently reads as placed. Never read from computed
  // style, which cannot tell the engine's own translate apart from a
  // consumer's. A `WeakMap` needs no cleanup as slides come and go.
  const placedAt: PlacedAt = new WeakMap();
  // The axis `placedAt` was last recorded under (ADR-0013, #154): `null`
  // before the first measurement. `placedAt`'s own offset runs along
  // whichever axis was current when `writePlaced` wrote it; an axis change
  // leaves it there, physically, until a slide's slot next changes
  // overwrites it. `measureShells` forgets every entry on a mismatch,
  // right before `layoutShells` reads them, the same way `syncPlacers`
  // forgets every placer on its own `placersVertical` mismatch: otherwise
  // `layoutShells` subtracts an old-axis offset along the new axis, as if
  // it still applied there, corrupting L until that forgotten rewrite.
  let placedVertical: boolean | null = null;
  // The geometry `place` needs to keep placing every real slide with no
  // further box read, mid-scroll: cached by the last `layoutShells`, null
  // outside shells mode.
  let placement: Placement | null = null;

  // CSS path only (ADR-0013, #145): true where the browser can place a
  // real slide with a `ScrollTimeline`'s step keyframes, on the compositor,
  // rather than the scroll listener below (Firefox today, and Safari
  // before 26). Read once, here, in `createDeck`'s own scope, so a test
  // can stub `CSS.supports` before mount, and the check never changes once
  // the engine starts.
  const timelines =
    typeof ScrollTimeline === 'function' &&
    supports('animation-timeline: scroll()');
  // Each real slide's own placement animation, kept in step with
  // `placement` wherever it is (re)assigned (`syncPlacers`, below): a
  // `ScrollTimeline` whose own axis is read-only once made, so an axis
  // change discards and remakes every one of them. Empty, and untouched,
  // on the JS path.
  const placers = new Map<Element, Animation>();
  // What `placers`' keyframes were last built from, so an unrelated settle
  // or refresh does not rebuild every slide's keyframes for nothing.
  let placerSignature = '';
  // The axis `placers` were last made on; `null` before the first sync.
  let placersVertical: boolean | null = null;
  // The slides a pin currently holds at an inline `!important` translate
  // (ADR-0013, #145), until the shared rAF below lifts them.
  let pinned: Element[] = [];
  let unpinFrame = 0;

  // Cancels and forgets every placer: the deck has left shells mode, or
  // never was in it, so nothing should be left running against a
  // `ScrollTimeline` on a viewport that no longer places this way.
  const forgetPlacers = () => {
    for (const animation of placers.values()) animation.cancel();
    placers.clear();
    placerSignature = '';
  };

  // CSS path only (ADR-0013, #145): keeps `placers` in step with `geometry`,
  // as `layoutShells` last measured it -- run wherever `placement` is
  // (re)assigned. A no-op, after forgetting any placer there is, outside
  // shells mode or off the CSS path. An axis change needs new animations,
  // not just new keyframes: a `ScrollTimeline`'s own `axis` cannot change
  // once made.
  const syncPlacers = (along: Axis, geometry: Placement | null) => {
    if (!timelines || !geometry) {
      forgetPlacers();
      return;
    }
    if (placersVertical !== null && placersVertical !== along.vertical) {
      forgetPlacers();
    }
    placersVertical = along.vertical;
    const { slides } = slidesOf(viewport);
    const signature = [
      geometry.centres.join(),
      geometry.length,
      geometry.view,
      geometry.max,
      along.sign
    ].join('|');
    const changed = signature !== placerSignature;
    placerSignature = signature;
    // A slide no longer among them -- removed, or shells mode just left --
    // keeps no animation of its own.
    for (const [slide, animation] of placers) {
      if (!slides.includes(slide)) {
        animation.cancel();
        placers.delete(slide);
      }
    }
    slides.forEach((slide, i) => {
      const keyframes = placerKeyframes(geometry.centres[i], geometry, along);
      const existing = placers.get(slide);
      if (!existing) {
        placers.set(
          slide,
          slide.animate(keyframes, {
            timeline: new ScrollTimeline({
              source: viewport,
              axis: along.vertical ? 'y' : 'x'
            }),
            fill: 'both'
          })
        );
      } else if (changed) {
        (existing.effect as KeyframeEffect).setKeyframes(keyframes);
      }
    });
  };

  // Shells mode's CSS path only (ADR-0013, #145): pins every real slide
  // onto its own `nearestSlot`, the same function the placers' keyframes
  // encode, with `!important`: a beat where a scroll timeline cannot yet
  // see the engine's own write -- a late
  // `ResizeObserver` or rAF write in WebKit, or a placer's own first,
  // still-`pending` frame -- would otherwise show the slide at its old
  // slot, or at `none`, for a frame. The pins hand straight back once
  // every placer has sampled the position that moved them (`unpinPlaced`,
  // the shared rAF below).
  const pinPlaced = (along: Axis, geometry: Placement) => {
    const { centres, length, view } = geometry;
    if (length === 0) return;
    const centre = along.position + view / 2;
    const { slides } = slidesOf(viewport);
    pinned = slides;
    slides.forEach((slide, i) => {
      if (!(slide instanceof HTMLElement)) return;
      const slot = nearestSlot(centre - centres[i], length);
      const offset = slot * length;
      const value =
        slot === 0
          ? 'none'
          : along.vertical
            ? `0px ${offset}px`
            : `${offset * along.sign}px 0px`;
      slide.style.setProperty('translate', value, 'important');
    });
    cancelAnimationFrame(unpinFrame);
    unpinFrame = requestAnimationFrame(unpinPlaced);
  };

  // The shared unpin (ADR-0013, #145): re-schedules itself for as long as any
  // placer is still `pending` (WebKit, a newly (re)created animation), so
  // it never lifts a pin before the animation it uncovers has a sampled
  // value of its own; otherwise removes the pin from every slide it holds.
  const unpinPlaced = () => {
    unpinFrame = 0;
    for (const animation of placers.values()) {
      if (animation.pending) {
        unpinFrame = requestAnimationFrame(unpinPlaced);
        return;
      }
    }
    for (const slide of pinned) {
      if (slide instanceof HTMLElement) slide.style.removeProperty('translate');
    }
    pinned = [];
  };

  // CSS path only (ADR-0013, #145): torn down wherever `clearShells` itself
  // runs -- leaving shells mode altogether (`refresh`'s own call, `loop`
  // turning off or narrowing to copies) and the deck going away
  // (`destroy`) -- so no placer, pin rAF or pinned inline `translate` ever
  // outlives shells mode. `syncPlacers` already forgets every placer on
  // its own, through `measureShells`'s call wherever `placement` goes
  // null; this also cancels the pin, which nothing else does, and makes
  // the teardown explicit at `clearShells`'s own call sites rather than a
  // side effect of them.
  const forgetPlaced = () => {
    forgetPlacers();
    cancelAnimationFrame(unpinFrame);
    unpinFrame = 0;
    for (const slide of pinned) {
      if (slide instanceof HTMLElement) slide.style.removeProperty('translate');
    }
    pinned = [];
  };

  // Shells mode only (ADR-0013, #145): wraps `layoutShells` on the CSS
  // path -- translate neutralised with an `!important` pin first, so the
  // measurement reads each slide's untranslated home the same way the JS
  // path's own `placedAt` already gives it -- then restored to whatever it
  // read before, so the neutralising pin never outlives this one
  // measurement: the caller's own `placeOrPin`, exactly where it already
  // runs on the JS path, decides the slide's next slot. Also syncs the
  // placers' own keyframes to the fresh geometry. A passthrough on the JS
  // path.
  const measureShells = (along: Axis): Placement | null => {
    const { sets, stacked, slides } = slidesOf(viewport);
    // Read before the writes below, and only where they follow: a deck
    // outside shells mode writes nothing here, so it reads nothing either
    // (#339) -- `layoutShells` answers null for it.
    const max = sets === 2 ? along.max() : 0;
    // An axis change leaves `placedAt`'s own offset along the old axis
    // (ADR-0013, #154): forgotten here, before `layoutShells` reads it
    // below, so it is never subtracted along the new one.
    if (placedVertical !== null && placedVertical !== along.vertical) {
      for (const slide of slides) placedAt.delete(slide);
    }
    placedVertical = along.vertical;
    const inShells = timelines && sets === 2 && !stacked;
    const saved = inShells
      ? slides.map((slide) =>
          slide instanceof HTMLElement
            ? {
                value: slide.style.translate,
                priority: slide.style.getPropertyPriority('translate')
              }
            : null
        )
      : null;
    if (saved) {
      for (const slide of slides) {
        if (slide instanceof HTMLElement) {
          slide.style.setProperty('translate', 'none', 'important');
        }
      }
    }
    const next = layoutShells(viewport, along, placedAt);
    if (next) next.max = max;
    if (timelines) syncPlacers(along, next);
    if (saved) {
      slides.forEach((slide, i) => {
        const was = saved[i];
        if (!(slide instanceof HTMLElement) || !was) return;
        if (was.value)
          slide.style.setProperty('translate', was.value, was.priority);
        else slide.style.removeProperty('translate');
      });
    }
    return next;
  };

  // Shells mode only (ADR-0013, #145): writes every real slide's currently
  // nearest slot: `place` on the JS path; a pin on the CSS path, where the
  // placers' own animations do the rest.
  const placeOrPin = (along: Axis) => {
    if (timelines) {
      if (placement) pinPlaced(along, placement);
    } else {
      place(viewport, along, placement, placedAt);
    }
  };

  // Shells mode only (ADR-0013, #145): a real slide's currently placed
  // slot, for `writeProgress`, `onClick` and `onFocusIn` to read. On the
  // JS path, `placedAt`'s own slot, as `place` last wrote it. On the CSS
  // path, `placedAt` is never written: the same `nearestSlot`
  // the placers' keyframes encode, read fresh against the slide's own
  // index `i` among the real slides, so it agrees with the painted slot
  // except within `ε` of a boundary.
  const slotOf = (slide: Element, i: number, along: Axis): number => {
    if (!timelines || !placement) return placedAt.get(slide)?.slot ?? 0;
    const { centres, length, view } = placement;
    const centre = along.position + view / 2;
    return nearestSlot(centre - centres[i], length);
  };

  // Shells mode only (ADR-0013): the real slides `settle` currently has
  // the deck's own `ResizeObserver` watching, so a slide no longer among
  // them -- the deck has left shells mode, or the slide itself is gone --
  // is unobserved in the same settle, rather than going on to fire
  // `refresh` for an engine that has stopped caring where it sits. Empty
  // outside shells mode.
  let observedSlides = new Set<Element>();

  // `settle` and `refresh` both re-measure the shells before anything else
  // runs, then keep scroll snapping off for as long as a resize moves L
  // (ADR-0013, "Snapping, off while shells are relaid out"): a mandatory
  // snapping scrollport can otherwise re-snap mid-write, undoing
  // `compensateShift`'s own write before it is even read back. Off only
  // where a resize actually moves L -- a call that writes nothing new
  // would only risk the phantom `scrollend` a bare toggle can fire, with
  // nothing to show for it. `relayout` does whatever `layoutShells` call
  // each caller needs; it runs after `previous` is captured, so either
  // caller's own read of it is the same.
  const beginShellsRelayout = (
    along: Axis,
    relayout: () => Placement | null
  ) => {
    const previous = placement;
    placement = relayout();
    const resized = !!(
      previous &&
      placement &&
      lengthMoved(placement.length, previous.length)
    );
    const { style } = viewport;
    const snap = style.scrollSnapType;
    if (resized) style.scrollSnapType = 'none';
    return {
      previous,
      endRelayout: () => {
        if (resized) style.scrollSnapType = snap;
      }
    };
  };

  // Whether the deck loops, from `options.loop` (ADR-0013, amended for
  // #196): kept current by `setLoop`, the same pattern `vertical` and
  // `setOrientation` already have, rather than inferred from whatever
  // shells, copies or neither the DOM happens to show right now. A settle
  // that finds the viewport rendering neither, because `snapPoints` itself
  // just found nothing to loop a moment before and dropped them, is still
  // this same deck's own rest, not a deck that never meant to loop at all
  // -- and a deck whose `loop` prop has since turned off reads as one that
  // never looped, not as whatever it last happened to render.
  let loopOn = options.loop ?? false;
  const snapPoints = (along: Axis, reads: Reads = liveReads): Geometry =>
    measureSnapPoints(viewport, along, placement, loopOn, reads);

  // Where the last settle left the viewport, read before it wrote anything
  // (#339), for `refresh`'s `relaidAt`: null while a settle runs, and left
  // so by one that rests off a snap point (`resnap`), whose own scroll the
  // viewport must be read after.
  let settledAt: number | null = null;
  const settle = (snapshot?: Snapshot) => {
    everSettled = true;
    settledAt = null;
    refreshOwed = false;
    shifted = null;
    userInput = false;
    userScroll = false;
    // Read once: `knownKind`, below, is this same read, not a second one.
    const kind = kindOf(viewport);
    shape = [kind, slidesOf(viewport).first].join();
    placeOwed = null;
    const raw = axis();
    // `placement` still holds whichever shell geometry the engine last
    // measured, from this same settle's own last run or a `refresh` in
    // between -- compared against the fresh one below, this tells apart a
    // resize that only moves L (`compensateShift` keeps the picture) from
    // no change at all. A settle can find L already moved with no
    // `refresh` in between: a late `scrollend`, after a resize's CSS lands
    // but before its `ResizeObserver` entry fires, is not rare in WebKit.
    // Shells' own re-measure reads `raw`, never the cache below: its own
    // write (a spacer's size) moves what it is about to read next.
    const { previous, endRelayout } = beginShellsRelayout(raw, () =>
      measureShells(raw)
    );
    // Shells mode only (ADR-0013): a real slide's own resize, as content
    // loading can bring with no resize of the viewport at all, must still
    // move the shells and the spacers -- `layoutShells` caches L across
    // scroll events, so nothing else would notice. The same
    // `ResizeObserver` already watches the viewport; a slide this deck
    // already observes is left alone, so a settle never re-observes it. A
    // slide no longer among them -- the deck has left shells mode, as
    // `clearShells` already strips its inline styles for, or the slide
    // itself has gone -- is unobserved here instead, so it never fires
    // `refresh` for an engine that has moved on.
    const nowObserved = placement
      ? new Set(slidesOf(viewport).slides)
      : new Set<Element>();
    for (const slide of observedSlides) {
      if (!nowObserved.has(slide)) resizes.unobserve(slide);
    }
    for (const slide of nowObserved) resizes.observe(slide);
    observedSlides = nowObserved;
    // One snapshot for the rest of this settle (#339): each box's rect and
    // `getComputedStyle` declaration, and the viewport's own view and max,
    // each taken at most once (a primed deck's style values are copied up
    // front; any other deck reads properties live off the declaration) and
    // reused by `snapPoints`, `writeGeometry`, `paint`, `focalSlide`,
    // `resnap` and `fallbackToCopies` below, whichever box they read (a
    // slide, a copy, or, in shells mode, a shell). `reads`
    // may already hold `refresh`'s own first read of a box (`alignCopies`,
    // just below) when it called here; a scroll this same settle makes,
    // below (`jumpOffCopies`), moves every box on screen, so it forgets
    // the cached rects itself, right after, so nothing after it reads one
    // that is now stale.
    const along = snapshot?.along ?? memoizeAxis(raw);
    const reads = snapshot?.reads ?? cachedReads();
    try {
      alignCopies(viewport, reads);
      if (previous && placement) compensateShift(previous, raw);
      const geometry = snapPoints(along, reads);
      known = geometry;
      knownKind = kind;
      jumpOffCopies(along, geometry, reads);
      placeOrPin(along);
      // Its own settle reports where the deck comes to rest.
      if (resnap(along, geometry, reads)) return;
      const { points, slides } = geometry;
      const index = indexAt(geometry, along.position);
      const slide = slides.indexOf(index);
      const run = slidesOf(viewport);
      align =
        slide === -1
          ? 'start'
          : along.snapAlign(run.boxes[run.first + slide], reads);
      settledAt = along.position;
      writeGeometry(viewport, along, run, reads);
      paint(along, reads);
      publish({
        index,
        count: points.length,
        slide,
        focal: slide === -1 ? -1 : focalSlide(viewport, along, align, reads),
        copies: fallbackToCopies(viewport, along, placement, geometry, reads),
        slideCount: run.slides.length
      });
    } finally {
      endRelayout();
    }
  };

  // Resting on a copy, jump one set of slides onto the identical slide: only
  // on a snap point, as the browser would snap a jump that lands off one,
  // which shows (ADR-0006). The copy's rest is measured, as the browser
  // rests it: WebKit can rest a copy a pixel or two off its slide's rest
  // plus a set's length.
  const jumpOffCopies = (
    along: Axis,
    geometry: Geometry,
    reads: Reads = liveReads
  ) => {
    if (geometry.length === 0) return;
    const at = along.position;
    const { slides, boxes, first } = slidesOf(viewport);
    const restOf = snapRest(viewport, along, false, reads);
    const near = (box: Element) => {
      const rest = restOf(box);
      return rest !== null && Math.abs(rest - at) <= 1;
    };
    const own = (i: number) => i >= first && i < first + slides.length;
    if (boxes.some((box, i) => own(i) && near(box))) return;
    const copy = boxes.findIndex((box, i) => !own(i) && near(box));
    if (copy === -1) return;
    const point = geometry.slides[wrap(copy - first, slides.length)];
    if (point !== -1) {
      jumping = true;
      along.scrollTo(geometry.points[point], 'instant');
      // The scroll moves every box on screen: a rect cached before it is
      // stale for whatever this same settle still has to read (#339).
      reads.forgetRects?.();
    }
  };

  // Moves the deck by `delta` without it ever looking like it moved (#144,
  // decisions 3 and 8): snapping off for the write, as the browser would
  // otherwise snap it, which shows (a drag has it off already; measured in
  // Chromium, snapping put back while a finger is down, or mid wheel
  // gesture, snaps nothing), then placed again at once, in the same task,
  // so nothing paints a wrong frame. `shiftOffCopies` uses it to move the
  // deck a set onto the slides; the spacer compensation below, for a
  // resize that moves L, uses it to keep the picture still. Either way,
  // positions kept from before the move go with it; `jumping`, `relaidOut`
  // and `userScroll` are untouched; a no-op move leaves it so.
  const moveBy = (delta: number, along: Axis) => {
    if (delta === 0) return;
    const { style } = viewport;
    const snap = style.scrollSnapType;
    style.scrollSnapType = 'none';
    along.scrollTo(along.position + delta, 'instant');
    style.scrollSnapType = snap;
    placeOrPin(along);
    if (drag === 'dragging') dragAt += delta;
    if (taken) taken.at += delta;
    if (resnapFrom !== null) resnapFrom += delta;
  };

  // Shells mode only (ADR-0013, "The resize compensation"): keeps the
  // picture steady when a resize or a slide change moves L. `layoutShells`
  // reads a slide's home before the spacer's own new size lands, so this
  // re-measures, with the new spacer already in place, into every slide's
  // true, settled position. The current index's own shell, read fresh
  // against that settled placement and compared with `known`'s reading of
  // it from before this layout, is then the whole shift to undo: the
  // spacer's own share plus whatever a slide before the current one adds.
  // `known` must be the same kind's own reading (`kindOf`): a kind change
  // -- stacked to shells, or shells to copies -- is `keepPlace`'s shift to
  // make, never this one's.
  const compensateShift = (previous: Placement, along: Axis) => {
    if (!placement || !lengthMoved(placement.length, previous.length)) return;
    placement = measureShells(along);
    if (!placement) return;
    // Re-measuring above, into `placement`, runs regardless: a resize can
    // move centres or length without the shift below having anything to
    // undo, and the CSS path's placers still need the fresh geometry
    // (`measureShells`'s own `syncPlacers`). Only the shift itself, against
    // `known`, is this kind's alone to make.
    //
    // On the CSS path, wherever this leaves without a `moveBy` shift to
    // place the slides on the fresh geometry (`moveBy` itself does, once
    // it moves the deck), it does so itself: a resize can move a slide onto
    // a different slot with no shift of its own to make.
    let shifted = false;
    if (kindOf(viewport) === knownKind) {
      const idx = state.index;
      if (idx >= 0 && idx < known.points.length) {
        const now = snapPoints(along);
        const to = now.points[idx];
        if (to !== undefined && to !== known.points[idx]) {
          moveBy(to - known.points[idx], along);
          shifted = true;
        }
      }
    }
    if (!shifted && timelines) placeOrPin(along);
  };

  // A touch or pen pressed on the viewport, or a mouse drag as it starts,
  // or a wheel event along the axis, while it is on the copies, nearer a
  // copy's snap point than any slide's, moves it a set onto the slides at
  // once, to the same place among them (ADR-0009, amended for #48 and #96).
  // Swipes or trackpad flicks chained faster than the deck comes to rest are
  // one long scroll with no settle to jump at, and would run through the
  // copies to an end of the scroll range; now each swipe starts with a full
  // set of copies ahead of it, and a flick's own wheel events keep one
  // ahead. The slides show what the copies did, so nothing shows: the
  // shift's scroll paints progress and in-view before the frame that draws
  // it, and nothing is published. A mouse click scrolls nothing, and a tap
  // leaves a move going, so neither shifts: the move ends on its target and
  // jumps there as ever. A pan or a drag takes the move over first.
  //
  // Every press and wheel event runs it, so it reads no layout off the
  // copies: where the deck is is read against the snap points of the last
  // settle. Those can be stale, as when a slide resizes and the viewport
  // does not, so on the copies the shift is measured afresh, from the
  // copy's own rest to its slide's, as `jumpOffCopies` measures: WebKit can
  // rest a copy a pixel or two off its slide's rest plus a set's length.
  // Returns where the shift put the deck, or null if it did not shift.
  // `force` skips the guard on a move in flight: a step from Next or Prev
  // (#146) never waits for one to settle before it steps again, unlike a
  // tap or a wheel event, so it must correct the position into the middle
  // set itself, synchronously, before every step, whether or not a move is
  // going -- the same shift, just not held for a move to finish first.
  const shiftOffCopies = (force = false) => {
    const { points, length, sets } = known;
    const count = points.length;
    if ((move && !force) || length === 0 || count === 0) return null;
    const along = axis();
    const at = along.position;
    let nearest = 0;
    const distance = (i: number) => Math.abs(positionOf(known, i) - at);
    for (let i = -sets * count; i < (sets + 1) * count; i++) {
      if (distance(i) < distance(nearest)) nearest = i;
    }
    const set = Math.floor(nearest / count);
    if (set === 0) return null;
    const point = nearest - set * count;
    const slide = known.slides.indexOf(point);
    const { slides, boxes, first } = slidesOf(viewport);
    const own = boxes[first + slide];
    const copy = boxes[first + slide + set * slides.length];
    if (slide === -1 || !own || !copy) return null;
    // One read of the viewport for both: the slide's rest is clamped to the
    // scroll range, as `snapPoints` has it.
    const restOf = snapRest(viewport, along, false);
    const to = restOf(own);
    const from = restOf(copy);
    if (to === null || from === null) return null;
    const shift = Math.min(Math.max(to, 0), along.max()) - from;
    // `moveBy` turns snapping off for the write and places again at once,
    // in the same task as the shift's scroll (ADR-0013): no waiting on the
    // browser's own, possibly later, scroll event for a frame to paint
    // correctly.
    moveBy(shift, along);
    return at + shift;
  };

  // Where snap point `index` rests, as measured: with loop, a copy's from
  // the copy's own box (see `jumpOffCopies`).
  const restAt = (along: Axis, geometry: Geometry, index: number) => {
    const count = geometry.points.length;
    const set = Math.floor(index / count);
    if (set === 0 || geometry.length === 0) return positionOf(geometry, index);
    const slide = geometry.slides.indexOf(index - set * count);
    const { slides, boxes, first } = slidesOf(viewport);
    const box = boxes[first + slide + set * slides.length];
    const rest = slide === -1 || !box ? null : snapRest(viewport, along)(box);
    return rest ?? positionOf(geometry, index);
  };

  // At rest off every snap point under mandatory snapping, move to a snap
  // point, as the browser would have snapped it (ADR-0006): a long task can
  // leave the deck there, and the browser never snaps it back. The nearest
  // one, or where the user's scroll took a move over, the nearest the way
  // that scroll went: the browser can carry the move's scroll on after it,
  // and stop part way back toward the move's target. Where quiet ended a
  // move short, the nearest the way the move went: its scroll may go on.
  // With loop, the copies' snap points count, and the move's settle jumps
  // off a copy as ever. Only
  // once quiet confirms the deck is still there: an end event can come late,
  // as the browser's own snap begins. Never while the user has the deck: a
  // pointer pressed on it, a drag, or a scroll still going, which only an end
  // event tells apart from a finger held still. Not with proximity snapping,
  // where resting between snap points is the browser's own choice. Where the
  // browser still holds the deck off the snap points as measured, a re-snap
  // from there moves nothing, and the deck settles there at the next try.
  // Returns whether the settle waits: for quiet, or for the move it started.
  let resnapFrom: number | null = null;
  // Waiting for quiet to confirm a re-snap, then due once it has.
  let confirm: 'waiting' | 'due' | null = null;
  // Whether the viewport is already resting on a snap point -- a slide's
  // own, or with loop a copy's -- within a pixel (#163): used both to skip
  // `resnap` below and to tell quiet a scroll clamped there, with no
  // `scrollend` or `scrollsnapchange` of its own to confirm it, has nowhere
  // left to be cut short from.
  const restsOnSnapPoint = (along: Axis, reads: Reads = liveReads) => {
    const at = along.position;
    const restOf = snapRest(viewport, along, true, reads);
    const copyRestOf = snapRest(viewport, along, false, reads);
    const { slides, boxes, first } = slidesOf(viewport);
    return boxes.some((box, i) => {
      const own = i >= first && i < first + slides.length;
      const rest = (own ? restOf : copyRestOf)(box);
      return rest !== null && Math.abs(rest - at) <= 1;
    });
  };

  const resnap = (
    along: Axis,
    geometry: Geometry,
    reads: Reads = liveReads
  ) => {
    const at = along.position;
    const count = geometry.points.length;
    if (count === 0) return false;
    const reach = geometry.length > 0 ? geometry.sets * count : 0;
    const indexes = Array.from(
      { length: count + 2 * reach },
      (_, i) => i - reach
    );
    // Each slide's and copy's rest as measured: a copy's can differ from
    // its slide's by a set's length by a pixel or two of rounding. A copy's
    // past an end of the scroll range, as a centred deck's last copies' are,
    // is no rest: the browser rests it at the end, but the deck could not
    // jump off it, as its slide a set back would rest on no snap point
    // (#48). So a deck there re-snaps to one within the scroll range.
    if (restsOnSnapPoint(along, reads)) {
      resnapFrom = null;
      taken = null;
      confirm = null;
      return false;
    }
    if (
      !hasScrollEnd ||
      drag !== 'idle' ||
      !reads.style(viewport).scrollSnapType.includes('mandatory') ||
      (resnapFrom !== null && Math.abs(at - resnapFrom) < 1)
    ) {
      confirm = null;
      return false;
    }
    // The last pointer to let go settles the deck again.
    if (pressed.size > 0) {
      settleOwed = true;
      confirm = null;
      return false;
    }
    if (confirm !== 'due') {
      confirm = 'waiting';
      awaitQuiet();
      return true;
    }
    confirm = null;
    const way = taken ? taken.way || Math.sign(at - taken.at) : 0;
    const rest = (i: number) => restAt(along, geometry, i);
    const distance = (i: number) => Math.abs(rest(i) - at);
    const ahead = (i: number) => (rest(i) - at) * way > 1;
    const reached = indexes.filter((i) => reachable(geometry, along, i));
    const onward = reached.filter(ahead);
    const nearest = (onward.length > 0 ? onward : reached).reduce((a, b) =>
      distance(b) < distance(a) ? b : a
    );
    resnapFrom = at;
    scrollTo(nearest, true);
    return move !== null;
  };

  // The engine's move, a scroll it started (ADR-0006): null when idle, or
  // moving to `target`, the snap point it heads to, until it ends or the
  // user's scroll takes over. A second press steps on from the target, not
  // from where the viewport last rested. With loop it may be a set of slides
  // past either end, on the copies there (see `positionOf`). `stalled` once
  // a quiet has found it short of its target, until its next scroll event.
  // `startMove` and `endMove` below own it, with the quiet that ends it.
  let move: { target: number; stalled: boolean } | null = null;
  // The way a re-snap goes (see `resnap`): from where the user's scroll took
  // a move or the wait for a re-snap over, and the way it went along the
  // axis, 1 or -1, where the input says; 0 where it does not, as for a touch
  // pan. Or the way a move quiet ended short went. Until the deck next rests
  // on a snap point, or a new move starts.
  let taken: { at: number; way: number } | null = null;
  // The move has arrived: the viewport is at its target, its end not seen.
  const arrived = ({ target }: { target: number }) => {
    const along = axis();
    const geometry = snapPoints(along);
    return Math.abs(along.position - restAt(along, geometry, target)) < 1;
  };

  // Mouse drag (ADR-0006): see the pointer handlers below.
  let dragEnabled = true;
  let drag: 'idle' | 'dragging' | 'releasing' = 'idle';
  // The mouse button pressed on the viewport, until it lets go; -1 if none.
  let pointer = -1;
  let startX = 0;
  let startY = 0;
  // The axis a drag moves along, fixed when the button is pressed: read
  // only there (`onPointerDown`), never here, so a natural-rest mount
  // (#333) forces no read before the first drag.
  let dragAxis: Axis;
  // Where the pointer last was along it.
  let last = 0;
  // How far the pointer has dragged the deck forward, in scroll pixels.
  let travel = 0;
  // Where the drag has put the deck, as the browser clamped it. The drag
  // goes on, and is released, from here, not from where the viewport is:
  // measured in Playwright's WebKit under load (#123), the browser's own
  // handling of the mouse press can scroll the viewport back between the
  // drag's moves, and the deck came to rest where the drag began. But it
  // never fights the user (ADR-0006): where the user scrolls the deck by
  // other means mid-drag, a wheel or a key, or a new layout moves it, the
  // drag goes on from where the viewport is (see `followViewport`).
  let dragAt = 0;
  // Until when the drag reads where it is from the viewport, or null: it
  // reads it at least once after `followViewport`.
  let follow: number | null = null;
  // For `ms`: the user's wheel or key scrolls for a while after its event;
  // a new layout's scroll is done by the drag's next move or its release.
  const followViewport = (ms: number) => {
    if (drag !== 'dragging') return;
    follow = Math.max(follow ?? 0, performance.now() + ms);
  };
  const dragPosition = () => {
    if (follow !== null) {
      dragAt = dragAxis.position;
      if (performance.now() > follow) follow = null;
    }
    return dragAt;
  };
  let samples: { t: number; travel: number }[] = [];
  // A move asked for while the pointer held the deck.
  let deferred: { index: number; across: boolean } | null = null;
  // The viewport's inline styles a drag overrides, while it does.
  let saved: { snap: string; select: string } | null = null;

  const removeSnap = () => {
    if (saved) return;
    const { style } = viewport;
    saved = { snap: style.scrollSnapType, select: style.userSelect };
    style.scrollSnapType = 'none';
    // No text selection follows the pointer across the slides.
    style.userSelect = 'none';
  };
  const restoreSnap = () => {
    if (!saved) return;
    const { style } = viewport;
    // A value the consumer set mid-drag is newer than the saved one, and
    // React would not set it again.
    if (style.scrollSnapType === 'none') style.scrollSnapType = saved.snap;
    if (style.userSelect === 'none') style.userSelect = saved.select;
    saved = null;
  };

  // Set by any scroll, cleared when it ends. A position read mid-scroll is
  // not a settled one, so a refresh then waits for the scroll's end.
  let scrolling = false;
  // Quiet (ADR-0006): a scroll has ended once no scroll event has come for
  // this long. It ends every scroll where `scrollend` is missing, and a move
  // in every engine, as the move's end event may never come. A move short of
  // its target ends only at a second quiet with no scroll between: the
  // first can come just after a long task held the main thread, before the
  // browser has gone on with the scroll, or sent its scroll events.
  //
  // A quiet that would find a scroll stopped, a move's short of its target
  // or the one a re-snap waits on, waits for a frame to render with no
  // scroll event first (#123). Measured in Playwright's WebKit under load,
  // no frame renders for 300ms and more while the main thread is idle and
  // timers run, and a scroll in flight goes nowhere until frames come back.
  // Quiet then took the move for stalled and re-snapped it short of its
  // target, or took a keyboard scroll's early `scrollend` for its end and
  // re-snapped the deck back. A hidden document renders no frame, so there
  // quiet decides at once, and a move in a background tab still settles.
  const hasScrollEnd = 'onscrollend' in window;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let quietFrame = 0;
  const stopQuiet = () => {
    clearTimeout(quiet);
    cancelAnimationFrame(quietFrame);
    quietFrame = 0;
  };
  const awaitQuiet = () => {
    stopQuiet();
    quiet = setTimeout(onQuiet, SCROLL_END_DEBOUNCE_MS);
  };
  const onQuiet = () => {
    const short = move !== null && !arrived(move);
    if (
      (!short && !inputPending() && confirm !== 'waiting') ||
      viewport.ownerDocument.visibilityState === 'hidden'
    ) {
      quieted(false);
      return;
    }
    // A scroll event before the frame awaits quiet again, which cancels it.
    quietFrame = requestAnimationFrame(() => {
      quietFrame = 0;
      quieted(short);
    });
  };
  const quieted = (short: boolean) => {
    if (short && move && !move.stalled) {
      move.stalled = true;
      awaitQuiet();
      return;
    }
    relaidAt = null;
    // Input with no scroll since is not the user's scroll: a scroll after
    // this quiet is not taken for one.
    if (!userScroll) userInput = false;
    if (confirm === 'waiting') confirm = 'due';
    // Nothing scrolled since the last end, or a scroll the engine did not
    // start, which ends at its own end event: but one a refresh found going
    // ends here, unless it is the user's (see `refreshOwed`), and so does
    // one whose end a wheel's shift took for its own (see `shifted`). A
    // key scroll already resting on a snap point is the one exception
    // (#163): unlike a wheel or pointer gesture, which can always still be
    // going -- a finger yet to lift -- a key has nothing left to wait on
    // once it is quiet, so settling it here never cuts it short, where a
    // rapid run of presses can otherwise end clamped on a point with no
    // `scrollend` or `scrollsnapchange` of its own to confirm it. `onScroll`
    // re-arms this quiet for as long as the key scroll keeps scrolling, so
    // it only checks the rest once the viewport has actually gone still.
    else if (
      !move &&
      !shifted?.ended &&
      (!scrolling ||
        (hasScrollEnd &&
          (!refreshOwed || userScroll) &&
          !(keyScroll && restsOnSnapPoint(axis()))))
    ) {
      refreshOwed = false;
      return;
    }
    scrollEnded();
  };
  const onScroll = () => {
    // Shells mode, JS path (ADR-0013): placed on every scroll event,
    // reading no box or computed style, before anything else, so a real
    // slide is never a frame late onto its nearest slot. On the CSS path
    // the placers' own animations already read the new scroll position, no
    // script needed (#145): a drag's direct write to `dragAxis.position`
    // and a reduced-motion instant `scrollTo` rely on this scroll event for
    // placement on the JS path, and need no pin either, since they run in
    // an input handler or a task, not a frame a scroll timeline cannot yet
    // see.
    if (!timelines) place(viewport, axis(), placement, placedAt);
    frame ||= requestAnimationFrame(() => paint());
    // The scroll a refresh's new layout makes, to where it settled the
    // deck, is no scroll (see `relaidAt`).
    if (
      relaidAt !== null &&
      !move &&
      Math.abs(axis().position - relaidAt) < 1
    ) {
      return;
    }
    scrolling = true;
    if (userInput) userScroll = true;
    // The user's scroll goes on from the shift: its end is to come.
    if (shifted && Math.abs(axis().position - shifted.at) >= 1) shifted = null;
    if (move) move.stalled = false;
    // A key scroll re-arms quiet on every scroll event too (#163): its rest
    // check above only means something once the scroll itself has stopped,
    // not merely 100ms after the key that started it.
    if (!hasScrollEnd || move || confirm || refreshOwed || keyScroll) {
      awaitQuiet();
    }
  };
  // A scroll whose end event never comes must not leave `scrolling` set for
  // good: a refresh would then only paint, a settle owed to a pointer would
  // be dropped and a new layout would not keep the deck's place, so its
  // count and a controlled `index` go stale (#87). Chromium sends no
  // `scrollend` for the scroll a shorter scroll range makes, as when slides
  // are removed from under the viewport, only a `scrollsnapchange`, and
  // after a touch fling on another scroller was cut short, as when a page
  // leaves mid-fling, not even that. So a refresh that settles notes where,
  // until the next quiet: a scroll to there is the new layout's, and leaves
  // the deck at rest. A refresh that finds a scroll going, neither a move
  // nor the user's, settles at its end event or at quiet, whichever comes
  // first. The user's scroll is never cut short: it settles at its own end.
  let relaidAt: number | null = null;
  let refreshOwed = false;
  // Where a wheel's shift put the deck (see `onWheel`), until the user's
  // scroll goes on from there or the deck settles. The shift's instant
  // scroll ends with an end event of its own, mid-scroll, which must not
  // settle the deck: an end there is taken for it (`ended`). If the user's
  // scroll then goes no further, quiet ends it instead.
  let shifted: { at: number; ended: boolean } | null = null;
  // The user's input, until the next quiet or settle, and whether a scroll
  // followed it, until the next settle: input that scrolls nothing, as a
  // vertical wheel over a horizontal deck, leaves a refresh owed to settle
  // at quiet, and makes no later scroll the user's.
  let userInput = false;
  let userScroll = false;
  // Input taken for the user's, with no scroll from it yet (#208): a wheel,
  // key or pointer just taken over, whose own scroll a slow frame still has
  // not delivered. Settling here, or deciding at quiet, would read the
  // viewport at rest and forget the input (`settle` clears both), so either
  // must wait, the same way each already waits for a scroll already going,
  // rather than settle, or decide, out from under it.
  const inputPending = () => userInput && !userScroll;
  // Whether the user's current input is a keyboard key, not a wheel or
  // pointer gesture (#163): a key has no finger left resting on it once it
  // stops, unlike those, so once a key scroll is quiet and already on a
  // snap point, quiet may settle it with no `scrollend` or
  // `scrollsnapchange` of its own to confirm it -- a rapid run of key
  // presses can leave its last one clamped with neither. Set by every
  // `takeOver`, so a later wheel or pointer gesture clears it as surely as
  // a key sets it, and cleared once it settles (`scrollEnded`), so a later
  // scroll of the engine's own does not inherit its re-arming of quiet.
  let keyScroll = false;
  // Whether the engine's own jump off a copy (`jumpOffCopies`) has a scroll
  // still pending with the browser: set where it starts that scroll,
  // cleared once it ends (`scrollEnded`) or the user takes the deck over
  // (`takeOver`). `keepPlace` reads it to tell the jump apart from anyone
  // else's scroll, the page's own included, which stands like the user's.
  let jumping = false;
  // The layout moved the snap points while something the engine started was
  // still settling (see `keepPlace`): a move in flight, or the jump still
  // pending (`jumping`). A move rests on its target once it ends; the jump
  // rests on the current index instead, as `keepPlace` would have put it at
  // once, had the jump's scroll not still been going (#146). `startMove` and
  // `endMove` clear it, as a new move's target, or the user's own scroll
  // taking over, counts the new snap points.
  let relaidOut = false;
  const startMove = (target: number) => {
    move = { target, stalled: false };
    relaidOut = false;
    taken = null;
    confirm = null;
    awaitQuiet();
  };
  // Ends the move, if any, without a settle. Where `scrollend` is there, a
  // scroll the engine did not start ends at its own end event, not quiet.
  const endMove = () => {
    move = null;
    relaidOut = false;
    // Quiet still ends the window after a refresh (see `relaidAt`).
    if (hasScrollEnd && relaidAt === null) stopQuiet();
  };
  // The user's scroll ends the move, if any, going `way` along the axis
  // where the input says. It also ends the wait for a re-snap, and its way
  // is the one a re-snap then goes: the user's scroll settles at its own
  // end.
  const takeOver = (way = 0, key = false) => {
    if (move || confirm) taken = { at: axis().position, way };
    confirm = null;
    userInput = true;
    keyScroll = key;
    jumping = false;
    endMove();
    // Quiet still ends what a refresh is owed, if this input scrolls
    // nothing, and ends the input. A key re-arms it on every press, not
    // only the gesture's first (#163): `endMove` just stopped whatever
    // quiet an already-going scroll was relying on, and a rapid run of key
    // presses keeps `userScroll` true throughout, so only re-arming here
    // ever gives it another chance to confirm a scroll `restsOnSnapPoint`
    // left with no end event of its own.
    if (!userScroll || key) awaitQuiet();
  };

  // Pointers pressed on the viewport, by id, with their type, until they
  // let go. While one is down the deck does not settle, so it never jumps
  // off a copy under a finger or the mouse; the settle waits for the last
  // to let go. A release must never go unheard, or the deck would never
  // settle again: the window hears every pointerup and pointercancel first,
  // before any listener can stop it; a pointer that moves or comes over
  // anything with no button down has let go; losing focus lets go of all,
  // as the release may then come to another window; and a primary pointer
  // pressed lets go of any other of its type, as none can still be down.
  const pressed = new Map<number, string>();
  let settleOwed = false;
  // The layout moved the snap points while a pointer held the deck (see
  // `keepPlace`): the snap point the deck goes back to once it lets go, its
  // current index or a move's target. Any settle before then clears it.
  let placeOwed: number | null = null;
  // Lets go of pointer `id`, or of every pointer.
  const letGo = (id?: number) => {
    if (id === undefined) pressed.clear();
    else if (!pressed.delete(id)) return;
    payOwed();
  };
  // Whether the browser sends touch events: then a touch lets go when the
  // last finger lifts, not at the `pointercancel` that hands its pan to the
  // browser. The finger is still down then, and the pan has sent no scroll
  // yet, so a settle owed would jump off a copy under the finger, and
  // report, as the pan begins (#48). The pan settles at its own end.
  const touchEvents = 'ontouchstart' in window;
  const onTouchEnd = (event: TouchEvent) => {
    for (const touch of event.changedTouches) {
      if ((touch as StylusTouch).touchType === 'stylus') liftPen();
    }
    if (event.touches.length > 0) return;
    unholdTouch();
    let held = false;
    for (const [id, type] of pressed) {
      if (type === 'touch') held = pressed.delete(id);
    }
    if (held) payOwed();
  };
  // A touch's `touchend` goes to the node it began on, and never reaches
  // the window if that node has left the page, as when a consumer swaps a
  // slide's content mid-pan. The node itself still hears it.
  let touched: EventTarget | null = null;
  const unholdTouch = () => {
    for (const type of ['touchend', 'touchcancel']) {
      touched?.removeEventListener(type, onTouchEnd as EventListener);
    }
    touched = null;
  };
  const holdTouch = (target: EventTarget | null) => {
    unholdTouch();
    if (!touchEvents || !target) return;
    touched = target;
    for (const type of ['touchend', 'touchcancel']) {
      target.addEventListener(type, onTouchEnd as EventListener);
    }
  };
  // A pen the browser pans, as a touch, lets go when it lifts, not at the
  // `pointercancel` that hands its pan to the browser (#97): a settle owed
  // would jump off a copy under the pen, and report, as the pan begins. The
  // browser sends none of the pen's events after the cancel, its `pointerup`
  // included, so it lets go at the first of: the lift of a touch that is the
  // pen's own, as Safari marks Apple Pencil's (`touchType` 'stylus'), never
  // a finger's; the lifted pen hovering, with no button down, under any
  // pointer id; any other way a pointer lets go (`onWindowPointer`); or, as
  // the pen may lift with none of these, a bounded wait from the cancel. The
  // pan's `scrollend` is no lift: the shift off the copies at the cancel
  // ends with one of its own.
  let penPan: ReturnType<typeof setTimeout> | null = null;
  const liftPen = () => {
    if (penPan === null) return;
    clearTimeout(penPan);
    penPan = null;
    let held = false;
    for (const [id, type] of pressed) {
      if (type === 'pen') held = pressed.delete(id);
    }
    if (held) payOwed();
  };
  const payOwed = () => {
    if (pressed.size > 0 || !(settleOwed || placeOwed !== null)) return;
    const place = placeOwed;
    settleOwed = false;
    placeOwed = null;
    // A scroll since, as a touch pan, settles at its own end.
    if (scrolling || move || drag === 'dragging') return;
    if (place === null) settle();
    else restOn(place);
  };
  const onWindowPointer = (event: PointerEvent) => {
    if (event.type === 'pointercancel') {
      if (event.pointerType === 'touch' && touchEvents) return;
      if (event.pointerType === 'pen') {
        if (penPan !== null) clearTimeout(penPan);
        penPan = setTimeout(liftPen, PEN_LIFT_MS);
        return;
      }
    }
    // A hovering pen may come back under another id than the panned one's.
    if (event.pointerType === 'pen' && event.buttons === 0) liftPen();
    if (
      event.type === 'pointerup' ||
      event.type === 'pointercancel' ||
      event.buttons === 0
    ) {
      letGo(event.pointerId);
    }
  };
  const onBlur = () => letGo();
  const WINDOW_POINTER = [
    'pointerup',
    'pointercancel',
    'pointermove',
    'pointerover'
  ] as const;

  const scrollEnded = () => {
    // The pointer, not the browser, says where a drag ends.
    if (drag === 'dragging') return;
    // A drag's release rests on its snap point now: snapping can come back
    // without moving it.
    if (drag === 'releasing') {
      drag = 'idle';
      restoreSnap();
    }
    scrolling = false;
    jumping = false;
    // The key scroll this settles, if any, is over: a later scroll with
    // nothing to do with it, the engine's own included, must not inherit
    // its re-arming of quiet (#163).
    keyScroll = false;
    // A new layout may have moved the snap points under a move or the jump
    // still going (`relaidOut`): rest on the move's target, or the jump's,
    // the current index.
    let target: number | null = null;
    if (relaidOut) {
      target = move ? wrapMove(move.target, state.count) : state.index;
    }
    // Quiet ended the move short of its target: a re-snap goes on its way,
    // as the browser may still be scrolling there (`resnap`).
    if (target === null && move && !arrived(move)) {
      const along = axis();
      const to = positionOf(snapPoints(along), move.target);
      taken = { at: along.position, way: Math.sign(to - along.position) };
    }
    endMove();
    if (pressed.size > 0) {
      if (target === null) settleOwed = true;
      else placeOwed = target;
      return;
    }
    if (target === null) settle();
    else restOn(target);
  };

  // `scrollend` and `scrollsnapchange` end a move only once it has arrived.
  // Before that, an end is not the move's: it is the late end of an earlier
  // scroll, which Chromium sends a few milliseconds after the viewport
  // arrives, after a move started in those milliseconds, or of a scroll that
  // interrupted the move; or `scrollsnapchange` as the move begins. Quiet
  // ends the move then.
  const onEnd = () => {
    if (move && !arrived(move)) return;
    if (shifted && Math.abs(axis().position - shifted.at) < 1) {
      shifted.ended = true;
      awaitQuiet();
      return;
    }
    scrollEnded();
  };

  // The user's scroll ends a move without a settle: the scroll in flight
  // ends as the user's, and nothing the engine asked for resumes. A wheel,
  // a key that scrolls, a touch or pen pan, which the browser takes over
  // with `pointercancel`, and a mouse drag (below). Focus entering a slide
  // scrolls it into view, so it is the user's scroll too, and the deck goes
  // on to it (below). Input that scrolls nothing leaves the move going: a
  // click, even one that focuses a control in another slide, Enter, and a
  // key in a text field or one the page has prevented. Focus within a slide
  // or on the viewport, as Tab out of a slide gives, scrolls, but the move
  // resumes to its target (below).
  // `at` reads a wheel's delta along the axis, signed the way the deck
  // runs, as it reads a point: the way the wheel scrolls the deck.
  //
  // A wheel event along the axis on the copies shifts the deck a set onto
  // the slides (#96): chained trackpad or wheel flicks press nothing, each
  // goes on from the momentum of the one before, and the deck would never
  // rest to jump off a copy. A wheel that scrolls nothing along the axis, as
  // a vertical wheel over a horizontal deck, shifts nothing.
  const onWheel = (event: WheelEvent) => {
    const way = Math.sign(
      axis().at({ clientX: event.deltaX, clientY: event.deltaY })
    );
    takeOver(way);
    if (way === 0) return;
    followViewport(USER_SCROLL_MS);
    const at = shiftOffCopies();
    if (at !== null) shifted = { at, ended: false };
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !SCROLL_KEYS.has(event.key)) return;
    const on = event.target;
    if (
      on instanceof HTMLElement &&
      (on.isContentEditable ||
        on.matches('input, textarea, select') ||
        // Space presses a button rather than scroll.
        (event.key === ' ' && on.matches('button, summary')))
    ) {
      return;
    }
    takeOver(0, true);
    followViewport(USER_SCROLL_MS);
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') {
      takeOver();
      // The browser takes the press over as a pan, and the pan any move.
      // Measured in Chromium, a fling goes on past the press until then,
      // and undoes a shift made at the press.
      shiftOffCopies();
    }
    onPointerUp(event);
  };
  // Focus in the viewport during a move scrolls the focus into view, and in
  // Chromium that stops the move's scroll where it is (ADR-0006). Focus
  // entering a slide from outside it, as Tab does, is the user's: focus
  // wins, and the move is replaced by one to the snap point of the focused
  // slide's page, so the deck rests with the focus in view. Focus within a
  // slide or on the viewport is not: the move goes on to its own target.
  // Either way the move's scroll starts again two frames on: the browser
  // scrolls the focus into view after this event, and Chromium ignores a
  // smooth scroll asked for until a frame after that, to the stopped
  // scroll's target above all. A looping move's target may be on the
  // copies, so the scroll may go across the seam. A new move's target is
  // set now, so the end of the stopped scroll is a late one. A pointer
  // pressed on the viewport, as a mouse pressing a control in a slide, is a
  // click: it leaves the move going.
  let focusFrame = 0;
  const resume = () => {
    const focused = move;
    cancelAnimationFrame(focusFrame);
    focusFrame = requestAnimationFrame(() => {
      focusFrame = requestAnimationFrame(() => {
        if (focused && move === focused) scrollTo(focused.target, true);
      });
    });
  };
  const onFocusIn = (event: FocusEvent) => {
    if (!move || pressed.size > 0) return;
    let slide = event.target instanceof Element ? event.target : null;
    while (slide && slide.parentElement !== viewport) {
      slide = slide.parentElement;
    }
    const from = event.relatedTarget;
    if (!slide || (from instanceof Node && slide.contains(from))) {
      resume();
      return;
    }
    const { slides: own, boxes, first, sets } = slidesOf(viewport);
    const index = own.indexOf(slide);
    if (index === -1) return;
    const along = axis();
    const geometry = snapPoints(along);
    const owner = pageOwner(viewport, along, geometry.slides, index);
    // Shells mode (ADR-0013): the shell at the slide's own currently
    // placed slot, not always its mid one, so this reads where the slide
    // actually is.
    const placed =
      sets === 2
        ? first + index + slotOf(slide, index, along) * own.length
        : first + index;
    // A slide in no page, as one before the first snap point where the
    // slides snap to their start, goes to the snap point nearest its start,
    // so the deck still rests on a snap point.
    const target =
      owner === -1
        ? indexAt(
            geometry,
            along.position +
              alignOffset(along, along.view(), boxes[placed], 'start')
          )
        : geometry.slides[owner];
    startMove(target);
    resume();
  };

  // `ahead` is a resize's own reads (#339), taken by `prime` before any
  // deck wrote: every box the settle below reads is already in it. Without
  // it, `refresh` reads as it goes.
  const relayout = (ahead?: Snapshot) => {
    followViewport(0);
    // A resize, a slide added or removed, loop or an effect changing: any
    // of them can land here with the writing direction having changed too
    // (ADR-0003), so the cached Axis (above) is dropped and read afresh
    // (`prime` already did, for a primed one).
    if (!ahead) cachedAxis = null;
    const along = axis();
    // Shells mode, leaving it or staying (ADR-0013): `placement` still
    // holds the geometry from before this layout, measured the same way
    // whichever is now rendered, so comparing it against the fresh one
    // below tells apart a resize that only moves L, which keeps the
    // picture still, from a move out of shells altogether (`loop` off, or
    // a switch to copies), which strips what shells wrote onto the real
    // slides instead. Stacked shells write neither translate nor spacers,
    // so `placement` is always null there: this never runs for them.
    // `seedPlacedAt`, just below, keeps a slide still on its own CSS
    // estimate matching it first.
    const { previous, endRelayout } = beginShellsRelayout(along, () => {
      if (!timelines) seedPlacedAt(along, placedAt, slidesOf(viewport).slides);
      return measureShells(along);
    });
    if (previous && !placement && slidesOf(viewport).sets !== 2) {
      clearShells(slidesOf(viewport).slides, placedAt);
      if (timelines) forgetPlaced();
    }
    // Shared with `settle` below (#339), so a box `alignCopies` reads here
    // is not read again there.
    const snapshot = ahead ?? { reads: cachedReads() };
    try {
      alignCopies(viewport, snapshot.reads);
      if (previous && placement) compensateShift(previous, along);
      // Loop's copies or an effect's snap targets came or went, as when
      // `loop` or an effect changes on a mounted deck: the snap points
      // moved under the viewport, and where the browser puts it then is
      // no snap point of the deck's own choosing. Noted at once, so a
      // later refresh, as the resize the new layout can bring, does not
      // count it twice.
      const next = shapeOf(viewport);
      if (next !== shape) {
        shape = next;
        if (keepPlace(snapshot)) return;
      }
      if (!scrolling && !move && drag !== 'dragging' && !inputPending()) {
        settle(snapshot);
        // Where the settle read it before writing, unless its own scroll
        // moved it: then read now, after that write, on purpose.
        relaidAt = settledAt ?? axis().position;
        awaitQuiet();
      } else {
        paint();
        // A move settles at its own end, and so do a drag and the user's
        // scroll (see `relaidAt`).
        if (!move && drag === 'idle' && !userScroll) {
          refreshOwed = true;
          awaitQuiet();
        }
      }
    } finally {
      endRelayout();
    }
  };

  const refresh = () => relayout();

  // What a resize's settle reads, read ahead of every deck's writes (#339):
  // the axis, with its view, max and position, every box's rect and style,
  // and so the snap points. Only for a deck whose settle would read nothing
  // after a write of its own -- no shells (their re-measure reads right
  // after its own spacer writes, and a deck still holding `placement` may
  // be leaving them, its relayout stripping what they wrote onto the
  // slides) and no copies (`alignCopies` may write one
  // before `snapPoints` reads it) -- and that would settle at all, as
  // `relayout` decides, which includes no pointer held down, whose own
  // paint reads live; any other deck reads as it goes, in its own write
  // phase, after every primed deck's.
  const prime = (): Snapshot | null => {
    const { first, sets, boxes } = slidesOf(viewport);
    if (
      first > 0 ||
      sets > 0 ||
      placement ||
      scrolling ||
      move ||
      drag === 'dragging' ||
      pressed.size > 0 ||
      inputPending()
    ) {
      return null;
    }
    cachedAxis = null;
    const along = memoizeAxis(axis());
    const reads = cachedReads();
    for (const el of [viewport, ...boxes]) reads.copyStyle(el);
    snapPoints(along, reads);
    for (const box of boxes) reads.rect(box);
    return { along, reads };
  };

  // Before the engine's own first measurement -- a natural-rest mount
  // deferred to its first `ResizeObserver` callback (#333) -- `shape` is
  // still its own unmeasured `''`, and `state` the sentinel it was
  // constructed with: `step`'s own shortcut for a deck with nothing to
  // loop, below, reads `state.index` as if it had already settled there.
  // Measures now instead, the same way that first callback would, so a
  // step taken before it pays for the read itself, never the mount.
  const ensureSettled = () => {
    if (shape === '') refresh();
  };

  // `across` lets a looping deck's move run past either end onto the copies
  // there, as a step across the seam does; otherwise it stays on the slides.
  const scrollTo = (index: number, across = false) => {
    // The pointer holds the deck: go there once it lets go.
    if (drag === 'dragging') {
      deferred = { index, across };
      return;
    }
    const along = axis();
    const geometry = snapPoints(along);
    const count = geometry.points.length;
    // Nowhere to scroll to: a move started now would never arrive either.
    if (!Number.isFinite(index) || count === 0) return;
    let next = across && geometry.length > 0 ? index : clamp(index, count);
    // A loop has no end, but a move can only run as far as the copies: a
    // move past them, as when presses come faster than the deck moves, goes
    // to the same slide's nearest copy, or the slide, ahead of the viewport
    // the way the move goes. Where none is ahead, as when presses come about
    // as fast as the deck moves and the viewport has overtaken them, it goes
    // to the furthest snap point ahead the copies reach, and a press beyond
    // that is dropped. So the deck passes fewer slides than were pressed, but
    // never moves against a press, never jumps mid-motion, and only ever
    // goes where it reports it rests (ADR-0009). Ahead means at least half
    // a snap point on: the viewport as read can trail the scroll by a frame.
    // A copy's snap point past either end of the scroll range, as a centred
    // deck's last copies' are, is out of reach like one past the copies.
    if (across && geometry.length > 0 && !reachable(geometry, along, next)) {
      const at = along.position;
      const ahead = Math.sign(positionOf(geometry, next) - at) || 1;
      const margin = geometry.length / count / 2;
      const distance = (i: number) => (positionOf(geometry, i) - at) * ahead;
      const { sets } = geometry;
      const onward = Array.from({ length: 2 * sets + 1 }, (_, i) => i - sets)
        .map((set) => wrap(next, count) + set * count)
        .filter((i) => reachable(geometry, along, i) && distance(i) > margin);
      if (onward.length > 0) {
        next = onward.reduce((a, b) => (distance(b) < distance(a) ? b : a));
      } else {
        let furthest = ahead > 0 ? (sets + 1) * count - 1 : -sets * count;
        while (!reachable(geometry, along, furthest)) furthest -= ahead;
        // Already there, or heading there: the press is dropped.
        if (furthest === move?.target || distance(furthest) <= margin) {
          return;
        }
        next = furthest;
      }
    }
    const to = restAt(along, geometry, next);
    // A scroll to where the viewport already rests is no move: there is
    // nowhere to go.
    if (!move && Math.abs(along.position - to) < 1) return;
    // A move in flight, arrived or not, is superseded: it never settles.
    startMove(next);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    along.scrollTo(to, reduce ? 'instant' : 'smooth');
  };

  // Rests the viewport, instantly, on snap point `index`, clamped, and
  // settles.
  // `snapshot` is a resize's own, where `refresh` read every box before any
  // deck wrote (#339): used as is by the settle, which a scroll made here
  // first leaves stale, so its rects are dropped and read afresh -- a read
  // after a write, on purpose.
  const restOn = (index: number, snapshot?: Snapshot) => {
    const along = snapshot?.along ?? axis();
    const { points } = snapPoints(along, snapshot?.reads);
    const to = points[clamp(index, points.length)] ?? 0;
    if (Math.abs(along.position - to) >= 1) {
      along.scrollTo(to, 'instant');
      snapshot?.reads.forgetRects?.();
    }
    settle(snapshot);
  };

  // A deck that starts resting where the browser already rests a plain
  // scroller -- index 0, or a non-finite index, which rests the same way
  // through `restOn`'s own `?? 0` fallback, as core already treats it --
  // with no loop and no shells or copies rendered yet, needs no
  // measurement to get there: nothing below would move it. Skipping every
  // read here lets the first `ResizeObserver` callback (`resizes`, below),
  // which fires after layout, make the deck's first measurement instead of
  // this constructor forcing a style and layout pass before the first
  // paint (#333): its `refresh` finds `shape` still its own unmeasured
  // `''`, differing from the real one, and calls `keepPlace`, which settles
  // the deck at whatever its own first measurement finds -- the natural
  // rest this skipped, or wherever a scroll already moved it in the
  // meantime, never forced back to it (`keepPlace`'s own `everSettled`
  // check). A non-zero index, a loop, or shells still measure synchronously
  // below, to move the viewport before the first paint (the WebKit write
  // issue, #144).
  const naturalRest =
    (!Number.isFinite(options.index) || options.index <= 0) &&
    !loopOn &&
    slidesOf(viewport).sets === 0;

  if (!naturalRest && !timelines) {
    seedPlacedAt(axis(), placedAt, slidesOf(viewport).slides);
  }

  // With one slide per snap point, server HTML already rests here where the
  // browser honours `scroll-initial-target`, and this scroll is a no-op.
  // Where slides share snap points, slide `index` may rest at another snap
  // point, so the first paint may correct: server HTML cannot measure.
  // Shells need their own first pass, and their alignment copied from the
  // slides, before `restOn`'s own read of the snap points, which runs
  // before `settle`'s (ADR-0013): without it, the mid shells have no
  // `scroll-snap-align` yet, and there is nowhere to rest.
  // A resize can add or remove snap points without any scroll, and only
  // Chromium reports that through `scrollsnapchange`. Created before the
  // mount's own first `settle` (below), which, in shells mode, observes
  // every real slide with it too (ADR-0013): that first settle
  // runs synchronously, within this very constructor, outside the
  // natural-rest case above.
  let readAhead: Snapshot | null = null;
  const resizes = observeResizes({
    root: viewport,
    read: (nested) => {
      readAhead = nested ? null : prime();
      return readAhead !== null;
    },
    write: () => {
      const ahead = readAhead;
      readAhead = null;
      relayout(ahead ?? undefined);
    }
  });
  resizes.observe(viewport);
  const beforeStart = naturalRest ? 0 : axis().position;
  // Shells mode only (ADR-0013): whether a buffer set's shell could even be
  // where a dropped write below leaves the deck resting, which is the only
  // way this is wrong -- a deck with no shells rests wherever the browser
  // puts it, same as it always has on main.
  const shellsAtMount = !naturalRest && slidesOf(viewport).sets === 2;
  // A deck mounted late, on server HTML the user has already scrolled (an
  // app that loads the deck only near the viewport), keeps where the user
  // left it. Server HTML rests at the start, or at `options.index` where the
  // browser honours `scroll-initial-target`: anywhere else, the user moved
  // it. Where it does not (WebKit), the start is snapped to the first point,
  // which viewport padding moves past 0 (#389). A scroll back to the very
  // start cannot be told apart, and rests on `options.index`. A looping
  // deck is `seenBeforeMount`'s, below.
  const scrolledBeforeMount = (() => {
    if (naturalRest || loopOn || slidesOf(viewport).sets !== 0) return false;
    const along = axis();
    const { points } = snapPoints(along);
    const rest = points[clamp(options.index, points.length)] ?? 0;
    const start = supports('scroll-initial-target: nearest')
      ? 0
      : (points[0] ?? 0);
    return (
      Math.abs(along.position) >= 1 &&
      Math.abs(along.position - start) >= 1 &&
      Math.abs(along.position - rest) >= 1
    );
  })();
  // A looping deck in shells mode keeps it too (#383). Its server geometry
  // is only an estimate until the first settle (ADR-0013), so the same
  // position can show another slide once measured: what it keeps is the
  // real slide resting at the position now, before the measurement below
  // moves anything. Until then the real slides are the snap areas, with
  // their own `scroll-snap-align`; the shells have none yet. The user has
  // not moved the deck if it still rests where server HTML does: the start,
  // or slide `options.index` (its `scroll-initial-target`) snapped to the
  // nearest slide that snaps, or, where the browser has no
  // `scroll-initial-target` (WebKit), the start snapped the same way. Then
  // it rests on `options.index` (-1), as a scroll back to that rest cannot
  // be told apart. A stacking effect paints every slide in one place, so
  // none.
  const seenBeforeMount = (() => {
    const { slides, sets, stacked } = slidesOf(viewport);
    if (naturalRest || !loopOn || sets !== 2 || stacked) return -1;
    if (slides.length === 0) return -1;
    const along = axis();
    if (Math.abs(along.position) < 1) return -1;
    const reads = cachedReads();
    const restOf = snapRest(viewport, along, true, reads);
    const rests = slides.map(restOf);
    const nearest = (to: number) => {
      let best = -1;
      let distance = Infinity;
      rests.forEach((rest, i) => {
        if (rest !== null && Math.abs(rest - to) < distance) {
          best = i;
          distance = Math.abs(rest - to);
        }
      });
      return best;
    };
    const at = (i: number) => (i === -1 ? null : rests[i]);
    const resting = (rest: number | null) =>
      rest !== null && Math.abs(along.position - rest) < 1;
    // Where server HTML puts slide `options.index`: its own rest, or, where
    // it does not snap, its start aligned at the start, then snapped.
    const start = Number.isInteger(options.index)
      ? clamp(options.index, slides.length)
      : 0;
    const view = along.view();
    const target =
      rests[start] ??
      along.position + alignOffset(along, view, slides[start], 'start', reads);
    if (resting(at(nearest(target)))) return -1;
    if (
      !supports('scroll-initial-target: nearest') &&
      resting(at(nearest(0)))
    ) {
      return -1;
    }
    return nearest(along.position);
  })();
  if (!naturalRest) {
    placement = measureShells(axis());
    alignCopies(viewport);
    if (scrolledBeforeMount) settle();
    else {
      const point =
        seenBeforeMount === -1
          ? -1
          : (snapPoints(axis()).slides[seenBeforeMount] ?? -1);
      restOn(point === -1 ? options.index : point);
    }
  }

  // WebKit can silently drop a `scrollLeft` write made before the document's
  // first paint (confirmed in the prototype, #144): the write above takes no
  // effect there, and the deck is left resting wherever the browser put it
  // instead, a buffer set included. Checked again once the first frame has
  // drawn, and only where the position has not moved at all since just
  // before that write: anyone else's, a press, a move or a scroll
  // included, already has its own rest by then, wherever that leaves it,
  // which this must not override -- and the only way the position can
  // still equal what it was then, with nothing else having touched it, is
  // that the write itself never took. Ported from the prototype's
  // `settleInitialScroll`. Cancelled in `destroy`.
  let startFrame = shellsAtMount
    ? requestAnimationFrame(() => {
        startFrame = 0;
        const along = axis();
        if (along.position !== beforeStart) return;
        const { points } = snapPoints(along);
        const to = points[clamp(state.index, points.length)] ?? 0;
        if (Math.abs(along.position - to) >= 1) restOn(state.index);
      })
    : 0;

  // A new layout that moves the snap points under the viewport keeps the
  // deck at its current index: a `dir` change (below), or loop's copies or
  // an effect's snap targets coming or going (`refresh`). Where the browser
  // puts the viewport then differs by browser, and a move in flight can stop
  // short in any of them. So a deck at rest goes back to its snap point, as
  // if it had mounted that way, before the browser renders the new layout,
  // and a moving deck rests on its move's target once the move ends
  // (`scrollEnded`). A deck a pointer holds goes back, or on to the
  // target, once it lets go (`letGo`). A scroll of the user's stands, a
  // touch pan or a mouse drag included: it settles at its own end, and so
  // does anyone else's, the page's own `scrollTo` or `scrollIntoView`
  // included. Only the engine's own jump off a copy (`jumping`), still
  // being reported by the browser, goes back to the current index once it
  // ends too, not wherever it leaves the viewport. Where the new layout has
  // fewer snap points, the deck rests on the last, and reports it. Returns
  // whether the deck has kept its place, or will once the pointer lets go
  // or the scroll ends, so nothing settles before then.
  const keepPlace = (snapshot?: Snapshot) => {
    if (drag === 'dragging') return false;
    if (move) {
      relaidOut = true;
      return false;
    }
    if (pressed.size > 0) {
      // A still-pending first-ever settle (#333): a bare press moves
      // nothing on its own, so measuring now, before the drag threshold a
      // move would need, disrupts nothing a later release would otherwise
      // have to undo -- unless the user has already taken the deck over
      // some other way (a wheel, a key, a touch the browser now pans) and
      // that input's own scroll has not reached the engine yet
      // (`inputPending`): reading now would read the viewport as settled
      // and forget it is still coming (#208), so this still waits, the
      // same way it already does below with no press at all.
      if (!everSettled && !inputPending()) {
        settle(snapshot);
        return true;
      }
      placeOwed = state.index;
      paint();
      // Where the browser puts the viewport may be a scroll with no end
      // event: it ends at quiet, unless the user scrolls (see `relaidAt`).
      refreshOwed = !userScroll;
      awaitQuiet();
      return true;
    }
    if (scrolling) {
      if (jumping) relaidOut = true;
      return false;
    }
    if (everSettled) {
      // A later layout change, once the deck has settled at least once,
      // rests back on its own current index, as ever.
      restOn(state.index, snapshot);
      return true;
    }
    // Still the deck's still-pending first-ever settle (#333): nothing
    // settled yet to rest back on, and, past the same `inputPending` wait
    // as above, the position read here is already wherever the browser,
    // or a scroll too quick for `scrolling` to have caught yet, left it --
    // never forced back to the natural-rest index the constructor skipped
    // measuring for.
    if (inputPending()) return false;
    settle(snapshot);
    return true;
  };

  // Writing direction is read from the computed `direction` (ADR-0003), and
  // a live switch is followed when a `dir` attribute changes on the viewport
  // or an ancestor, as a locale switch makes; a change of `direction` in CSS
  // alone is not watched, nor, as `contains` stops at a shadow root, a
  // change on an ancestor outside the deck's shadow root. It lays a
  // horizontal deck out the other way. Chromium keeps a deck at rest on its
  // snap target; Firefox and WebKit put it back at its new start.
  const onDir = (records: MutationRecord[]) => {
    if (records.some(({ target }) => target.contains(viewport))) {
      cachedAxis = null;
      followViewport(0);
      keepPlace();
    }
  };
  const dirs = new MutationObserver(onDir);
  dirs.observe(viewport.ownerDocument.documentElement, {
    attributeFilter: ['dir'],
    subtree: true
  });

  // Every listener the deck adds for its whole life goes with this one
  // abort, in `destroy`.
  const listening = new AbortController();
  const { signal } = listening;
  // `scrollsnapchange` reports a settled snap target where it exists, no
  // later than `scrollend`; `publish` drops whichever report comes second.
  viewport.addEventListener('scroll', onScroll, { passive: true, signal });
  viewport.addEventListener('scrollsnapchange', onEnd, { signal });
  viewport.addEventListener('scrollend', onEnd, { signal });
  viewport.addEventListener('wheel', onWheel, { passive: true, signal });
  viewport.addEventListener('keydown', onKeyDown, { signal });
  viewport.addEventListener('focusin', onFocusIn, { signal });
  // A media query can change which slides snap, as when a breakpoint changes
  // the page size, without resizing the viewport at all.
  window.addEventListener('resize', refresh, { signal });

  // Mouse drag (ADR-0006). Touch, pen and trackpad scroll natively. While
  // the primary button drags, snapping is off and the pointer moves the
  // scroll position. On release the velocity is projected to a snap point,
  // the engine scrolls there with snapping still off, and snapping comes back
  // when that scroll ends. Restoring snapping at release instead lets the
  // browser re-snap before the next frame, ignoring a flick.
  const onPointerDown = (event: PointerEvent) => {
    // A mouse's other buttons open menus, which can swallow the pointerup.
    if (event.pointerType !== 'mouse' || event.button === 0) {
      if (event.isPrimary) {
        for (const [id, type] of pressed) {
          if (type === event.pointerType) pressed.delete(id);
        }
      }
      // A new pen down: any pen the browser panned has lifted.
      if (event.pointerType === 'pen' && penPan !== null) {
        clearTimeout(penPan);
        penPan = null;
      }
      pressed.set(event.pointerId, event.pointerType);
      if (event.pointerType === 'touch') holdTouch(event.target);
      // A touch or pen, before the browser pans. A mouse shifts only where
      // its drag starts: a click must leave a scroll in flight alone.
      if (event.pointerType !== 'mouse') shiftOffCopies();
    }
    if (
      !dragEnabled ||
      event.pointerType !== 'mouse' ||
      event.button !== 0 ||
      drag === 'dragging'
    ) {
      return;
    }
    pointer = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    dragAxis = axis();
    last = dragAxis.at(event);
    travel = 0;
    samples = [{ t: event.timeStamp, travel: 0 }];
  };

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    // The button let go where the viewport did not hear it.
    if ((event.buttons & 1) === 0) {
      release(event);
      return;
    }
    if (drag !== 'dragging') {
      if (!dragEnabled) return;
      // Under the threshold a press is still a click.
      const moved = Math.hypot(event.clientX - startX, event.clientY - startY);
      if (moved < DRAG_THRESHOLD_PX) return;
      try {
        viewport.setPointerCapture(pointer);
      } catch {
        // A busy main thread can deliver this move after the pointer
        // itself is gone, and the capture throws (#140). Tried before
        // anything else changes, so a throw here leaves the drag never
        // started.
        return;
      }
      // The drag takes over any scroll in flight, its own release included:
      // where the deck goes now is decided when the pointer lets go.
      drag = 'dragging';
      takeOver();
      removeSnap();
      // Before the drag first moves the deck (see `shiftOffCopies`).
      shiftOffCopies();
      dragAt = dragAxis.position;
      follow = null;
    }
    // The deck follows the pointer: a pointer moving toward the deck's start
    // drags it forward.
    const at = dragAxis.at(event);
    const delta = last - at;
    last = at;
    dragAxis.position = dragPosition() + delta;
    dragAt = dragAxis.position;
    travel += delta;
    samples.push({ t: event.timeStamp, travel });
    if (samples.length > MAX_SAMPLES) samples.shift();
  };

  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId === pointer) release(event);
  };

  // Lost mid-drag, the capture may never deliver the pointerup. After a
  // pointerup, which releases the capture, the pointer is already let go.
  const onLostCapture = (event: PointerEvent) => {
    if (event.pointerId === pointer && drag === 'dragging') release(event);
  };

  const release = (event: PointerEvent) => {
    pointer = -1;
    if (drag !== 'dragging') return;
    suppressClick();
    // With loop, the copies' snap points too, a set of slides either way.
    const geometry = snapPoints(dragAxis);
    const reach =
      geometry.length > 0 ? geometry.sets * geometry.points.length : 0;
    const points = Array.from(
      { length: geometry.points.length + 2 * reach },
      (_, i) => positionOf(geometry, i - reach)
    );
    const position = dragPosition();
    follow = null;
    const velocity = releaseVelocity(samples, event.timeStamp);
    let next = nearest(points, position + velocity * MOMENTUM_MS);
    // A flick always moves at least one snap point the way it was thrown.
    if (
      Math.abs(velocity) > FLICK_PX_PER_MS &&
      (points[next] - position) * velocity <= 0
    ) {
      const ahead =
        velocity > 0
          ? points.findIndex((point) => point > position)
          : points.filter((point) => point < position).length - 1;
      if (ahead !== -1) next = ahead;
    }
    drag = 'releasing';
    if (deferred) scrollTo(deferred.index, deferred.across);
    else scrollTo(next - reach, true);
    deferred = null;
    // Already resting there, or nowhere to go: no scroll will end.
    if (!move) scrollEnded();
  };

  // A drag ends in a click on whatever the pointer pressed, such as a link
  // in a slide: swallow that one click.
  const suppressClick = () => {
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    viewport.addEventListener('click', swallow, { capture: true, once: true });
    // The click, if any, comes in the same task as the release.
    setTimeout(() => viewport.removeEventListener('click', swallow, true));
  };

  // A pressed link or image would start the browser's own drag and drop.
  const onDragStart = (event: Event) => {
    if (pointer !== -1) event.preventDefault();
  };

  viewport.addEventListener('pointerdown', onPointerDown, { signal });
  viewport.addEventListener('pointermove', onPointerMove, { signal });
  viewport.addEventListener('pointerup', onPointerUp, { signal });
  viewport.addEventListener('pointercancel', onPointerCancel, { signal });
  for (const type of WINDOW_POINTER) {
    window.addEventListener(type, onWindowPointer, { capture: true, signal });
  }
  window.addEventListener('blur', onBlur, { signal });
  window.addEventListener('touchend', onTouchEnd, { capture: true, signal });
  window.addEventListener('touchcancel', onTouchEnd, { capture: true, signal });
  viewport.addEventListener('lostpointercapture', onLostCapture, { signal });
  viewport.addEventListener('dragstart', onDragStart, { signal });

  let clickToFocus = false;
  // A bubbling listener: the click ending a drag is swallowed before it.
  // A pointer affordance: a keyboard click (detail 0) leaves the deck alone,
  // as focus moving into a slide already scrolls it into view.
  const onClick = (event: MouseEvent) => {
    if (!clickToFocus || state.slide === -1 || event.detail === 0) return;
    let slide = event.target instanceof Element ? event.target : null;
    while (slide && slide.parentElement !== viewport) {
      slide = slide.parentElement;
    }
    const along = axis();
    const { run, slides: own, first, sets } = slidesOf(viewport);
    let index: number;
    let set: number;
    // Shells mode (ADR-0013): a real slide is never inert, so a click on
    // one reaches it directly; map it to the slot it currently reads as
    // placed, not its own mid shell.
    if (sets === 2 && slide && own.includes(slide)) {
      index = own.indexOf(slide);
      set = slotOf(slide, index, along);
    } else {
      // A loop's copy, or a shell, is inert, so a click there reaches the
      // viewport itself: the one under the pointer is the one in `run`.
      let at = slide ? run.indexOf(slide) : -1;
      if (at === -1 && event.target === viewport) {
        const point = along.at(event);
        at = run.findIndex((box) => {
          const [start, end] = along.span(box.getBoundingClientRect());
          return start <= point && point < end;
        });
      }
      if (at === -1) return;
      index = wrap(at - first, own.length);
      set = Math.floor((at - first) / own.length);
    }
    // The snap point of the clicked slide's page. One slide to a page, that
    // is the slide's own. A copy's, or a shell's, is a set of slides on
    // from its slide's, the way it is from the slides, so the deck moves
    // to it across the seam.
    const { points, slides } = snapPoints(along);
    const owner = pageOwner(viewport, along, slides, index);
    if (owner !== -1) scrollTo(slides[owner] + set * points.length, true);
  };
  viewport.addEventListener('click', onClick, { signal });

  // From the snap point a scroll in flight is heading to, if any. With loop,
  // a step from the last snap point goes on across the seam to the first.
  // At rest, from the snap point the viewport is at, a copy's included, so
  // a step from a copy the deck could not jump off still goes the way it is
  // pressed.
  const step = (delta: number) => {
    ensureSettled();
    // #146: presses faster than the deck settles never let a move reach a
    // rest to jump off a copy or shell at (`jumpOffCopies`), and could run
    // it past the sets the scroll range reaches, where the browser clamps
    // the write and fires no event to correct at, pinning the deck there
    // for good. Correcting the position first, synchronously, before every
    // step keeps a full set of room ahead of it regardless.
    shiftOffCopies(true);
    if (move) {
      // Since a new layout, the target counts the old snap points: go on
      // from the slides' snap point it stands for.
      scrollTo(
        (relaidOut ? wrapMove(move.target, state.count) : move.target) + delta,
        true
      );
      return;
    }
    const along = axis();
    const geometry = snapPoints(along);
    const count = geometry.points.length;
    if (geometry.length === 0 || count === 0) {
      scrollTo(state.index + delta, true);
      return;
    }
    let here = 0;
    const distance = (i: number) =>
      Math.abs(positionOf(geometry, i) - along.position);
    for (let i = -geometry.sets * count; i < (geometry.sets + 1) * count; i++) {
      if (distance(i) < distance(here)) here = i;
    }
    scrollTo(here + delta, true);
  };

  return {
    scrollTo(index, way = 'direct') {
      const along = axis();
      const geometry = snapPoints(along);
      const count = geometry.points.length;
      if (way === 'direct' || geometry.length === 0) {
        scrollTo(index);
        return;
      }
      if (!Number.isFinite(index) || count === 0) return;
      // The slide's snap point or either copy of it, whichever is nearest.
      const same = [-1, 0, 1].map((set) => clamp(index, count) + set * count);
      const distance = (i: number) =>
        Math.abs(positionOf(geometry, i) - along.position);
      scrollTo(
        same.reduce((a, b) => (distance(b) < distance(a) ? b : a)),
        true
      );
    },
    next: () => step(1),
    prev: () => step(-1),
    // A target on the copies is the slides' snap point it copies.
    target: () => (move ? wrapMove(move.target, state.count) : null),
    refresh,
    setDrag(enabled) {
      dragEnabled = enabled;
    },
    setClickToFocus(enabled) {
      clickToFocus = enabled;
    },
    setOrientation(orientation) {
      const next = orientation === 'vertical';
      // The same value Root already passed to this same call's own
      // constructor, as the mount effect that calls this one also does
      // (#333): nothing to change, and a natural-rest mount has nothing
      // measured yet for `refresh` to redo.
      if (next === vertical) return;
      vertical = next;
      cachedAxis = null;
      refresh();
    },
    setLoop(enabled) {
      if (enabled === loopOn) return;
      loopOn = enabled;
      refresh();
    },
    destroy() {
      stopQuiet();
      if (penPan !== null) clearTimeout(penPan);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(focusFrame);
      cancelAnimationFrame(startFrame);
      const atDestroy = slidesOf(viewport);
      for (const slide of atDestroy.run) {
        slide.removeAttribute(IN_VIEW);
        if (slide instanceof HTMLElement) slide.style.removeProperty(PROGRESS);
      }
      viewport.style.removeProperty(STEP);
      viewport.style.removeProperty(SPAN);
      // Shells mode writes onto the real slides, which are never in `run`
      // there (ADR-0013): removed here too (`clearShells`), along with
      // any placer and its pin, on the CSS path (`forgetPlaced`).
      if (atDestroy.sets === 2) clearShells(atDestroy.slides, placedAt);
      if (timelines) forgetPlaced();
      listening.abort();
      resizes.disconnect();
      dirs.disconnect();
      unholdTouch();
      restoreSnap();
    }
  };
}

const SCROLL_END_DEBOUNCE_MS = 100;
/** How long a drag follows the viewport after the user's wheel or key
 * mid-drag: as long as the browser's smooth scroll for it can run. */
const USER_SCROLL_MS = 500;
/** Safari's `Touch`, which says whether a stylus made it. */
type StylusTouch = Touch & { touchType?: 'direct' | 'stylus' };
/** A pen the browser panned lets go this long after the pan began, if its
 * lift has not been heard by then. */
const PEN_LIFT_MS = 1000;
/** Keys a focused scroller scrolls by. */
const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' '
]);

const PROGRESS = '--deck-slide-progress';
const STEP = '--deck-viewport-step';
const SPAN = '--deck-viewport-span';
/** Decimal digits written to a `--deck-*` custom property: `writeProgress`
 * and `writeGeometry` share it, so a step or a span reads to the same
 * precision as progress does, finer than any layout rounds to. */
const ROUND_PRECISION = 1000;
/** Marks a viewport child as a snap target rather than a slide. */
export const SNAP_TARGET = 'data-carouseldeck-snap-target';
/** Marks a viewport child as a loop's copy of a slide rather than a slide:
 * `before` the slides, or `after` them. Only a deck whose set of slides is
 * too narrow for shells renders these (ADR-0013, `DeckState.copies`); every
 * other looping deck renders shells instead. */
export const COPY = 'data-carouseldeck-copy';
/** Marks a viewport child as a shell (ADR-0013): an empty, inert,
 * `aria-hidden` stand-in for a slide, out of flow, carrying its snap point
 * and its `scroll-snap-align`. The value is which set it is in, from -2 to
 * 2, 0 being the real slides' own set. */
export const SHELL = 'data-carouseldeck-shell';
/** Marks a viewport child as one of shells' two in-flow spacers, `before`
 * the real slides or `after` them (ADR-0013): each two sets long, so the
 * shells either side have room to sit, out of flow, over the scroll range
 * a five-set copies layout would have. */
export const SPACER = 'data-carouseldeck-spacer';
const IN_VIEW = 'data-in-view';
/** How much of a slide the scrollport must show for it to be in view. */
const IN_VIEW_MIN_PX = 1;

/** How far a mouse moves with its button down before a press is a drag. */
const DRAG_THRESHOLD_PX = 5;
/** Below this release speed, a drag places the deck rather than flicks it. */
const FLICK_PX_PER_MS = 0.4;
/** How far a flick carries: this long at its release speed. */
const MOMENTUM_MS = 220;
/** How many of the drag's latest moves it keeps to measure release speed. */
const MAX_SAMPLES = 8;
/** A pointer held still this long before letting go releases at rest. */
const STILL_MS = 60;
/** Release speed is measured over the drag's moves this long before its
 * last one. */
const VELOCITY_WINDOW_MS = 80;

/** Scroll pixels per ms over the drag's last moments; 0 if the pointer held
 * still before letting go. */
function releaseVelocity(
  samples: { t: number; travel: number }[],
  now: number
): number {
  const last = samples[samples.length - 1];
  if (now - last.t > STILL_MS) return 0;
  const first =
    samples.find((s) => last.t - s.t <= VELOCITY_WINDOW_MS) ?? samples[0];
  const dt = last.t - first.t;
  return dt > 0 ? (last.travel - first.travel) / dt : 0;
}

/** `CSS.supports`, false where there is no `CSS` (jsdom). */
const supports = (condition: string) =>
  typeof CSS !== 'undefined' && CSS.supports(condition);

const clamp = (index: number, count: number) =>
  Math.min(Math.max(index, 0), count - 1);

/** Whether `L` moved enough to be a real resize, not the float epsilon two
 * reads of the same, unchanged layout can differ by (`layoutShells` measures
 * subpixel boxes): read a slide apart, mid-settle, before and after a write
 * that never touched a slide's size at all, as `compensateShift`'s own
 * caller does, and they can disagree in the last decimal despite nothing
 * having moved. The tolerance stays sub-pixel, not a whole one: a slide's
 * own resize that only moves `L` by a fraction of a pixel is still a real
 * resize, and should still be compensated, where the noise two reads of an
 * untouched layout differ by is finer still. */
const lengthMoved = (a: number, b: number) => Math.abs(a - b) >= 0.01;

/** `index` wrapped onto 0 up to `count`, as a loop's copies are onto the
 * slides. */
const wrap = (index: number, count: number) =>
  ((index % count) + count) % count;

// `state.count` is still its sentinel 0 before the engine's first settle
// (a natural-rest mount, #333): a move a caller started there has no loop
// to wrap across -- natural rest requires `!loopOn` -- so its own target is
// already the index to use, and `wrap`'s divide by the sentinel would give
// `NaN`.
const wrapMove = (target: number, count: number) =>
  count > 0 ? wrap(target, count) : target;

/** Where snap point `index` rests. With loop, an index up to a set of slides
 * past either end is on the copies there: -1 is the last slide's copy before
 * the slides. */
function positionOf({ points, length }: Geometry, index: number): number {
  const set = Math.floor(index / points.length);
  return points[index - set * points.length] + set * length;
}

/** Whether a looping deck can rest at snap point `index`: a slide's, or a
 * copy's up to a set past either end that the scroll range reaches. */
function reachable(geometry: Geometry, axis: Axis, index: number): boolean {
  const count = geometry.points.length;
  const { sets } = geometry;
  if (index < -sets * count || index > (sets + 1) * count - 1) return false;
  const position = positionOf(geometry, index);
  return position >= -1 && position <= axis.max() + 1;
}

/** The snap point nearest `position`; with loop, once a position on the
 * copies is wrapped onto the slides. */
function indexAt({ points, length }: Geometry, position: number): number {
  if (length === 0) return nearest(points, position);
  const start = points[0];
  const wrapped = start + wrap(position - start, length);
  // Just short of a set past the first point is the first point again.
  return nearest([...points, start + length], wrapped) % points.length;
}

function nearest(points: number[], position: number): number {
  let best = 0;
  points.forEach((point, i) => {
    if (Math.abs(point - position) < Math.abs(points[best] - position)) {
      best = i;
    }
  });
  return best;
}

/**
 * The viewport's slides; the run of slides along the axis, which with loop is
 * the copies before the slides (children marked `data-carouseldeck-copy=before`),
 * the slides and the copies after them, and without is the slides; and the
 * box each of the run is measured by: its own, or where the viewport holds
 * snap targets (children marked `data-carouseldeck-snap-target`), the target in
 * the same place among them. Snap targets and copies are not slides. An effect
 * that stacks the slides in one place, where none of them could mark a snap
 * point, lays out one per slide, and per copy, along the axis instead.
 * `first` is where slide 0 is in the run.
 */
function slidesOf(viewport: HTMLElement): {
  slides: Element[];
  run: Element[];
  boxes: Element[];
  first: number;
  /** With loop, how many sets of copies, or of shells, sit before the
   * slides (and after them); 0 without. Shells always give 2. */
  sets: number;
  /** Shells mode only (ADR-0013): whether the shells are also an effect's
   * snap targets, each stacking its own slide in one place rather than
   * standing in for one out of flow. Always false outside shells. */
  stacked: boolean;
  /** Whether the run's own boxes are snap targets at all (ADR-0007,
   * ADR-0013, amended for #196): `stacked`'s own reading in shells mode,
   * or whether this same walk saw any stand-alone ones otherwise. Decided
   * once here, where every child is already walked, rather than a second
   * query over the same children elsewhere. */
  targeted: boolean;
} {
  const slides: Element[] = [];
  const before: Element[] = [];
  const after: Element[] = [];
  const targets: Element[] = [];
  const shellSets = new Map<number, Element[]>();
  for (const child of viewport.children) {
    if (child.hasAttribute(SPACER)) continue;
    if (child.hasAttribute(SHELL)) {
      const set = Number(child.getAttribute(SHELL));
      const shells = shellSets.get(set);
      if (shells) shells.push(child);
      else shellSets.set(set, [child]);
      continue;
    }
    if (child.hasAttribute(SNAP_TARGET)) targets.push(child);
    else if (!child.hasAttribute(COPY)) slides.push(child);
    else (child.getAttribute(COPY) === 'before' ? before : after).push(child);
  }
  // Shells carry their own snap points (ADR-0013): the run is the shells,
  // in set order, and the slides are never in it. `first` is where the
  // slides' own set of shells starts, two sets in.
  if (shellSets.size > 0) {
    const run = [-2, -1, 0, 1, 2].flatMap((set) => shellSets.get(set) ?? []);
    // A shell is also a snap target only where an effect stacks the slides
    // (ADR-0013): every shell carries both markers then, so the first one
    // answers for all of them.
    const stacked = run.length > 0 && run[0].hasAttribute(SNAP_TARGET);
    return {
      slides,
      run,
      boxes: run,
      first: 2 * slides.length,
      sets: 2,
      stacked,
      targeted: stacked
    };
  }
  const run = [...before, ...slides, ...after];
  const boxes =
    targets.length === 0 ? run : run.map((slide, i) => targets[i] ?? slide);
  return {
    slides,
    run,
    boxes,
    targeted: targets.length > 0,
    first: before.length,
    sets: slides.length > 0 ? before.length / slides.length : 0,
    stacked: false
  };
}

/**
 * Whether the viewport holds loop's copies, and whether it holds snap
 * targets or shells: which of the three, as `loop` or an effect changes,
 * decides how its coordinates read -- copies, snap targets and shells are
 * three different mechanisms, each its own coordinate space, never
 * interchangeable (`compensateShift` reads this back, as `knownKind`, for
 * exactly that reason). `shapeOf` folds `first` in too: a slide added to or
 * removed from a looping deck, as its copy before the slides moves every
 * slide by one (#146), moves the snap points under the viewport the same as
 * the other three do, but within the very same kind -- its own coordinates
 * still read the same way, only shifted.
 */
const kindOf = (viewport: HTMLElement) =>
  [COPY, SNAP_TARGET, SHELL]
    .map((marker) => viewport.querySelector(`:scope > [${marker}]`) !== null)
    .join();

/**
 * Whether the viewport holds loop's copies, and whether it holds snap
 * targets: when either comes or goes, as when `loop` or an effect changes,
 * the snap points move under the viewport (ADR-0007, ADR-0009). So does a
 * slide added to or removed from a looping deck, as its copy before the
 * slides moves every slide by one (#146): the copies before the slides are
 * counted. Slides added to a deck that does not loop, or snap targets added
 * to those already there, leave it as it is.
 */
const shapeOf = (viewport: HTMLElement) =>
  [kindOf(viewport), slidesOf(viewport).first].join();

/**
 * Gives each loop copy, or shell, its slide's snap alignment, inline: CSS
 * that picks the slides that snap by their place among the viewport's
 * children, as `:nth-child()` does for pages, would pick other copies or
 * shells. With shells, the real slides carry `scroll-snap-align: none`
 * unconditionally instead (ADR-0013): their shells carry the snap points,
 * so their own inline override is cleared first, to read the consumer's
 * computed value beneath it, then put back in the same task; their
 * `scroll-margin` is copied onto the shells too, since shells have none of
 * their own. Written only where it differs, so a settle lays out once.
 */
function alignCopies(viewport: HTMLElement, reads: Reads = liveReads) {
  const { slides, run, first, sets, stacked } = slidesOf(viewport);
  const shells = sets === 2;
  // Stacked mode (ADR-0013): the real slides keep the alignment the effect
  // gives them (`none`), and the shells its targets' (`start`), neither
  // read from nor copied onto the other.
  if ((first === 0 && !shells) || (shells && stacked)) return;
  const own = slides.filter(
    (slide): slide is HTMLElement => slide instanceof HTMLElement
  );
  if (shells) for (const slide of own) slide.style.scrollSnapAlign = '';
  // The whole value, both axes, not the axis's: a copy or shell must snap
  // as its slide does on either axis, so it is copied as it is, not read.
  const aligns = slides.map((slide) => reads.style(slide).scrollSnapAlign);
  const margins = shells
    ? slides.map((slide) => reads.style(slide).scrollMargin)
    : [];
  if (shells) {
    for (const slide of own) {
      if (slide.style.scrollSnapAlign !== 'none') {
        slide.style.scrollSnapAlign = 'none';
      }
    }
  }
  run.forEach((copy, i) => {
    if (!shells && i >= first && i < first + slides.length) return;
    const index = wrap(i - first, slides.length);
    const align = aligns[index];
    if (copy instanceof HTMLElement && copy.style.scrollSnapAlign !== align) {
      copy.style.scrollSnapAlign = align;
    }
    if (shells && copy instanceof HTMLElement) {
      const margin = margins[index];
      if (copy.style.scrollMargin !== margin) copy.style.scrollMargin = margin;
    }
  });
}

/** Shells mode only (ADR-0013): the geometry `layoutShells` measures, and
 * `place` needs to go on placing every real slide with no further box
 * read, mid-scroll. */
interface Placement {
  /** Each real slide's own centre, content-coordinate, with no
   * translate: `place` compares the viewport's centre against these. */
  centres: number[];
  /** The run's length, `L` (ADR-0013). */
  length: number;
  /** The viewport's own size along the axis, cached here so `place` reads
   * no box. */
  view: number;
  /** The scroll range (`along.max()`), read once here, after the spacers'
   * own new size lands (#145): the CSS path's keyframes turn a boundary
   * into the `[0, 1]` progress a scroll timeline reports, and
   * `layoutShells` already measures everything else they need. */
  max: number;
}

/** `style`'s border-box size along `dimension`, subpixel and independent of
 * any `scale` or `translate` (#144): `getBoundingClientRect` bakes a
 * `scale` in, and `offsetWidth`/`offsetHeight` round to the nearest
 * whole pixel, off by up to half a pixel for an `end`- or `center`-aligned
 * rest. `width`/`height` is the content box under the default `box-sizing`,
 * so its padding and border are added back; `border-box` counts them
 * already. */
function borderBoxSize(style: Style, dimension: 'width' | 'height'): number {
  const base = parseFloat(style[dimension]) || 0;
  if (style.boxSizing === 'border-box') return base;
  const sides =
    dimension === 'width'
      ? (['Left', 'Right'] as const)
      : (['Top', 'Bottom'] as const);
  return sides.reduce(
    (size, side) =>
      size +
      (parseFloat(style[`padding${side}`]) || 0) +
      (parseFloat(style[`border${side}Width`]) || 0),
    base
  );
}

/**
 * Keeps `placedAt` matching a real slide's own CSS estimate,
 * `--carouseldeck-placed` (ADR-0013), for as long as the slide is still on
 * it -- no inline `translate` of its own yet. `layoutShells`, right after,
 * reads every slide's current rect to find its home with that translate
 * removed, through `placedAt`, never computed style; a slide still on its
 * estimate has no entry there yet (at mount, or entering non-stacked
 * shells mode mid-life), so without this it would read a translated
 * slide's rect as its home outright, off by the estimate's own translate.
 * The estimate's `calc()` scales with the slide's own size, so its offset,
 * `k` sets times the slide count, is read fresh here each time too, and
 * written inline in its place: WebKit resolves the estimate's percentage
 * against the box snapped to device pixels, so a subpixel slide does not
 * render where `placedAt` would say, and `layoutShells` would measure L
 * off by `k` times the slide count times the snapping. Once the slide
 * carries an inline `translate`, this leaves it alone.
 */
function seedPlacedAt(along: Axis, placedAt: PlacedAt, slides: Element[]) {
  for (const slide of slides) {
    if (!(slide instanceof HTMLElement) || slide.style.translate) continue;
    const kTimesCount = parseFloat(
      slide.style.getPropertyValue('--carouseldeck-placed')
    );
    if (!Number.isFinite(kTimesCount) || kTimesCount === 0) continue;
    const size = borderBoxSize(
      getComputedStyle(slide),
      along.vertical ? 'height' : 'width'
    );
    writePlaced(
      slide,
      along,
      placedAt,
      kTimesCount / slides.length,
      kTimesCount * size
    );
  }
}

/** Records a real slide's slot and offset in `placedAt`, and writes the
 * same offset as its inline `translate`, so the two never disagree. */
function writePlaced(
  slide: Element,
  along: Axis,
  placedAt: PlacedAt,
  slot: number,
  offset: number
) {
  placedAt.set(slide, { slot, offset, sign: along.sign });
  if (!(slide instanceof HTMLElement)) return;
  const value =
    slot === 0
      ? 'none'
      : along.vertical
        ? `0px ${offset}px`
        : `${offset * along.sign}px 0px`;
  if (slide.style.translate !== value) slide.style.translate = value;
}

/**
 * Shells mode only (ADR-0013): measures the real slides' home positions —
 * where each sits now, in content coordinates, independent of any
 * `translate` the engine itself has placed there (read from `placedAt`,
 * never from computed style: it can hold several components, and a
 * vertical deck's or an RTL one's is not simply its first) — and the run's
 * length `L`, from a slide to its own shell a set over -- the distance
 * from the first slide's start to the last slide's end, plus its trailing
 * margin, the viewport's gap and the first slide's own leading margin,
 * each with its own already-placed translate removed first, so a slide
 * sitting over a buffer shell never throws `L` off by a multiple of
 * itself. The spacers each take `2L` less one gap, so the scroll range
 * matches a five-set copies layout; shell `(k, i)` sits at slide `i`'s home
 * plus `k·L`, sized to match it, placed with logical insets so RTL needs
 * no special case. Written only where a value differs, so a settle lays
 * out once. Returns the geometry `place` needs to go on working from with
 * no further box read; null outside shells mode.
 */
function layoutShells(
  viewport: HTMLElement,
  along: Axis,
  placedAt: PlacedAt
): Placement | null {
  const { slides, run, sets, stacked } = slidesOf(viewport);
  const n = slides.length;
  // Stacked mode (ADR-0013, "The stacked progress range"): the shells are
  // an effect's own snap targets, laid out and sized by it (a CSS grid
  // track), never out of flow or positioned by measuring the slides --
  // there is no spacer and no translate either, so nothing here applies.
  if (sets !== 2 || n === 0 || stacked) return null;
  const write = (
    el: Element,
    prop: 'insetInlineStart' | 'insetBlockStart' | 'width' | 'height' | 'flex',
    value: string
  ) => {
    if (el instanceof HTMLElement && el.style[prop] !== value) {
      el.style[prop] = value;
    }
  };

  const gap = along.gap(getComputedStyle(viewport));
  const spans = slides.map((slide) =>
    along.span(slide.getBoundingClientRect())
  );
  // The engine's own last-written translate (logical, along the axis),
  // read from `placedAt`, never from computed style, which cannot tell a
  // consumer's own `translate` apart from the engine's: a slide not yet
  // placed has none. Written under the other direction, it reads the
  // other way along this one.
  const offsets = slides.map((slide) => {
    const placed = placedAt.get(slide);
    return placed ? placed.offset * placed.sign * along.sign : 0;
  });
  // Each slide's own computed style, read once: its border-box size, below,
  // comes from it rather than its rendered rect's (#144) or
  // `offsetWidth`/`offsetHeight`'s -- a consumer's progress-driven `scale`
  // (ADR-0003's own docs example) shrinks or grows the rect
  // `along.span` reads, and `offsetWidth`/`offsetHeight` round to the
  // nearest whole pixel, off by up to half a pixel for an `end`- or
  // `center`-aligned rest; this stays the slide's true, subpixel size
  // regardless.
  const styles = slides.map((slide) => getComputedStyle(slide));
  const sizes = styles.map((style) =>
    borderBoxSize(style, along.vertical ? 'height' : 'width')
  );
  // Each slide's start, from its span's own centre -- unmoved by a centred
  // `scale`, unlike either edge -- less half its true size, with its own
  // already-placed translate removed: independent of a consumer's scale
  // and of where `place` last put it.
  const starts = spans.map(
    ([start, end], i) => (start + end) / 2 - sizes[i] / 2 - offsets[i]
  );

  // `length` (L) comes from the slides' own geometry alone, never from
  // where the spacers put them: computed first, so the spacers can be
  // sized from it before anything reads a slide's position.
  const [marginStart0] = along.insets(styles[0], 'margin', 0);
  const [, marginEndN] = along.insets(styles[n - 1], 'margin', 0);
  const start0 = starts[0];
  const endN = starts[n - 1] + sizes[n - 1];
  const length = endN + marginEndN + gap + marginStart0 - start0;

  // The spacers, before the real slides' positions are read: on a layout
  // that moves them, as the first settle's does, the slides' own position
  // already reflects it once this write lands.
  const spacerSize = `0 0 ${Math.max(0, 2 * length - gap)}px`;
  for (const side of ['before', 'after'] as const) {
    const spacer = viewport.querySelector(`:scope > [${SPACER}="${side}"]`);
    if (spacer) write(spacer, 'flex', spacerSize);
  }

  const view = along.view();
  const position = along.position;
  // Each slide's home, with its own already-placed translate removed, so
  // it is independent of where `place` last put it.
  const homes = starts.map((start) => start - view[0] + position);

  // Each slide's own border-box size across the axis, the same subpixel
  // way (#144).
  const crosses = styles.map((style) =>
    borderBoxSize(style, along.vertical ? 'width' : 'height')
  );

  const insetProp = along.vertical ? 'insetBlockStart' : 'insetInlineStart';
  const sizeProp = along.vertical ? 'height' : 'width';
  const crossProp = along.vertical ? 'width' : 'height';
  run.forEach((shell, idx) => {
    const i = idx % n;
    const set = Math.floor(idx / n) - 2;
    write(shell, insetProp, `${homes[i] + set * length}px`);
    write(shell, sizeProp, `${sizes[i]}px`);
    write(shell, crossProp, `${crosses[i]}px`);
  });

  return {
    centres: homes.map((home, i) => home + sizes[i] / 2),
    length,
    view: view[1] - view[0],
    max: 0
  };
}

/** The real slides' own run length, L (ADR-0013, amended for #196):
 * `layoutShells`'s own formula for it (see there), reading only the real
 * slides, with no translate to remove -- outside shells mode a real
 * slide never carries one of the engine's own (`clearShells` strips it
 * on the way out, and copies and a plain deck never write one). Where
 * `placement`, shells mode's own measurement, already read it this way,
 * `snapPoints` uses that instead. 0 with no slides. */
function runLength(
  viewport: HTMLElement,
  along: Axis,
  reads: Reads = liveReads
): number {
  const { slides } = slidesOf(viewport);
  const n = slides.length;
  if (n === 0) return 0;
  const gap = along.gap(reads.style(viewport));
  const styles = slides.map((slide) => reads.style(slide));
  const sizes = styles.map((style) =>
    borderBoxSize(style, along.vertical ? 'height' : 'width')
  );
  const starts = slides.map((slide, i) => {
    const [start, end] = along.span(reads.rect(slide));
    return (start + end) / 2 - sizes[i] / 2;
  });
  const [marginStart0] = along.insets(styles[0], 'margin', 0);
  const [, marginEndN] = along.insets(styles[n - 1], 'margin', 0);
  return (
    starts[n - 1] + sizes[n - 1] + marginEndN + gap + marginStart0 - starts[0]
  );
}

/** Shells mode's own small-deck fallback (ADR-0013): the run's length L --
 * `layoutShells`' own measurement where there is one, or `snapPoints`'s
 * otherwise, the same quantity either way -- against the viewport plus
 * the widest real slide. Strictly less, so an exact boundary (two
 * full-width slides, no gap) keeps shells. False where the deck does not
 * loop at all, or where an effect stacks the slides: a stacked shell is
 * never translated, so a short run needs no room beside it, and this
 * fallback never applies there. False too, first of all (amended for
 * #196), wherever this same settle's own `snapPoints` already found
 * nothing to loop: `DeckState.copies` is always false then, by its own
 * contract, read from `geometry` itself rather than re-measured here,
 * so it never disagrees with a `placement` left over from a moment this
 * settle has already moved past. */
function fallbackToCopies(
  viewport: HTMLElement,
  along: Axis,
  placement: Placement | null,
  geometry: Geometry,
  reads: Reads = liveReads
): boolean {
  if (geometry.sets === 0) return false;
  const { slides, sets, stacked } = slidesOf(viewport);
  if (sets === 0 || slides.length === 0 || stacked) return false;
  const length = placement ? placement.length : geometry.length;
  if (length === 0) return false;
  const widest = slides.reduce((max, slide) => {
    const size = borderBoxSize(
      reads.style(slide),
      along.vertical ? 'height' : 'width'
    );
    return Math.max(max, size);
  }, 0);
  const [viewStart, viewEnd] = along.view();
  return length < viewEnd - viewStart + widest - 0.5;
}

/** Shells mode only (ADR-0013): leaving it, whether `loop` turns off or a
 * resize switches the deck to copies, strips every inline style the
 * engine itself wrote on the real slides -- `translate` and
 * `scroll-snap-align` (`alignCopies` and `place`) -- and forgets each
 * slide's placement, so nothing shells wrote ever leaks into copies' or a
 * plain deck's own layout. */
function clearShells(slides: Element[], placedAt: PlacedAt) {
  for (const slide of slides) {
    placedAt.delete(slide);
    if (!(slide instanceof HTMLElement)) continue;
    slide.style.removeProperty('translate');
    slide.style.removeProperty('scroll-snap-align');
  }
}

/** The slot `k` (clamped to the two buffer sets each side, ADR-0013)
 * whose translate by `k * length` puts a slide's own centre, `delta` away
 * from the viewport's, nearest it -- ported from the prototype's
 * `nearestK`. Ties within half a pixel of the midpoint between two slots
 * go to the slot after, matching the SSR estimate's rounding exactly. */
function nearestSlot(delta: number, length: number): number {
  const k = Math.floor((delta + length / 2 + 0.5) / length);
  return Math.max(-2, Math.min(2, k));
}

/** How far below a keyframe's own boundary `placerKeyframes` places its
 * offset (#145): WebKit's `ScrollTimeline` samples progress in single
 * precision, off a true boundary by about 6e-8 of the scroll range -- under
 * this at ranges up to 100 000px -- so without it a position right at the
 * boundary could read, there, as just short of it, a frame late onto the
 * next slot. */
const PLACER_EPSILON_PX = 1 / 64;

/**
 * Shells mode's CSS path only (ADR-0013, #145): the keyframes a real
 * slide's placement animation needs to reproduce `nearestSlot` as a
 * `ScrollTimeline` steps through it -- ported from the prototype's
 * `place=css` mode. Four boundaries, `length` apart, each the scroll
 * position at which the slide's own centre, `centre`, crosses from one
 * slot to the next (`nearestSlot`'s own `floor`, inverted); `step-end`
 * holds a keyframe's value until the next one's own offset, so a tie goes
 * to the slot after, the same as `nearestSlot` itself. `geometry.max`
 * turns each boundary into the `[0, 1]` progress a scroll timeline
 * reports.
 */
function placerKeyframes(
  centre: number,
  geometry: Placement,
  along: Axis
): Keyframe[] {
  const { length, view, max } = geometry;
  const translate = (slot: number) =>
    slot === 0
      ? 'none'
      : along.vertical
        ? `0px ${slot * length}px`
        : `${slot * length * along.sign}px 0px`;
  const offsetAt = (slot: number) => {
    const boundary = centre - view / 2 + (slot - 0.5) * length - 0.5;
    return max > 0
      ? Math.min(1, Math.max(0, (boundary - PLACER_EPSILON_PX) / max))
      : 0;
  };
  return [
    { offset: 0, translate: translate(-2), easing: 'step-end' },
    { offset: offsetAt(-1), translate: translate(-1), easing: 'step-end' },
    { offset: offsetAt(0), translate: translate(0), easing: 'step-end' },
    { offset: offsetAt(1), translate: translate(1), easing: 'step-end' },
    { offset: offsetAt(2), translate: translate(2), easing: 'step-end' },
    { offset: 1, translate: translate(2) }
  ];
}

/**
 * Shells mode only (ADR-0013): places each real slide, by `translate`,
 * over whichever shell slot is nearest the viewport's centre -- ported
 * from the prototype's `place` and `nearestK`. Reads only `geometry`, as
 * `layoutShells` last left it, and `along.position`: no box or computed
 * style, so this is safe to call on every scroll event (the
 * press and wheel tests' "reads N boxes" guarantees). Written, and
 * `placedAt` updated, only where the slot differs, so a settle or a
 * scroll event moves nothing twice. A no-op outside shells mode.
 */
function place(
  viewport: HTMLElement,
  along: Axis,
  geometry: Placement | null,
  placedAt: PlacedAt
) {
  if (!geometry || geometry.length === 0) return;
  const { centres, length, view } = geometry;
  const { slides } = slidesOf(viewport);
  const centre = along.position + view / 2;
  slides.forEach((slide, i) => {
    const slot = nearestSlot(centre - centres[i], length);
    const offset = slot * length;
    // The offset and direction too, not only the slot: once L is
    // re-measured, or the direction changes, a slide whose slot is
    // unchanged still has to move to its shell.
    const placed = placedAt.get(slide);
    if (
      placed?.slot === slot &&
      placed.offset === offset &&
      placed.sign === along.sign
    ) {
      return;
    }
    writePlaced(slide, along, placedAt, slot, offset);
  });
}

/** The slides' snap points; see `snapPoints`. */
interface Geometry {
  /** The slides' snap points, ascending; never the copies'. */
  points: number[];
  /** For each slide, the index of the point it rests at, or -1. */
  slides: number[];
  /** With loop, how far one set of slides runs along the axis, from a slide
   * to its copy after the slides; 0 without. */
  length: number;
  /** With loop, how many sets of copies the viewport holds before the
   * slides (and after them); 0 without. */
  sets: number;
}

/**
 * Where the browser rests the viewport to snap `box`, or null if it does not
 * snap: its snap area, the box plus its scroll margin, aligned in the
 * snapport, the scrollport less its scroll padding, and clamped to the
 * scroll range unless `clamped` is false.
 */
function snapRest(
  viewport: HTMLElement,
  axis: Axis,
  clamped = true,
  reads: Reads = liveReads
) {
  const max = axis.max();
  const position = axis.position;
  const view = axis.view();
  const [padStart, padEnd] = axis.insets(
    reads.style(viewport),
    'scrollPadding',
    view[1] - view[0]
  );
  const snapport: Span = [view[0] + padStart, view[1] - padEnd];
  return (box: Element): number | null => {
    const align = axis.snapAlign(box, reads);
    if (align === 'none') return null;
    const [start, end] = axis.span(reads.rect(box));
    const [marginStart, marginEnd] = axis.insets(
      reads.style(box),
      'scrollMargin',
      0
    );
    const offset = spanOffset(
      [start - marginStart, end + marginEnd],
      snapport,
      align
    );
    const rest = Math.round(position + offset);
    return clamped ? Math.min(Math.max(rest, 0), max) : rest;
  };
}

/**
 * The scroll positions the viewport can rest at, ascending, as the browser
 * derives them from each slide's `scroll-snap-align`, and for each slide the
 * index of the point it rests at (-1 if it does not snap). A slide's snap
 * alignment and position are its measured box's (see `slidesOf`).
 * Slides that clamp to the same scroll position share one snap point. With
 * loop, only the slides' points, not the copies' (see `Geometry`).
 *
 * `placement` and `loopOn` (ADR-0013, amended for #196): outside an effect
 * that stacks the slides, `length` is read from the real slides' own run
 * whenever `loopOn`, never from a copy's own box, so "is there room to
 * loop" reads the same way whichever of the three, shells, copies or
 * neither, currently renders: shells mode's own measurement,
 * `placement.length`, where there is one (the same quantity `layoutShells`
 * already measured, translate and all), or `runLength` otherwise. 0
 * without `loopOn`, so a deck whose `loop` option is off is never touched,
 * whatever it last happened to render (`createDeck`'s own `snapPoints`
 * closure passes its current value through, kept by `setLoop`). A stacking
 * effect's own slides sit in one place (ADR-0007, ADR-0013) whether or not
 * the deck loops, so neither `placement` nor `runLength` ever measures its
 * run there; `slidesOf`'s own `targeted` says whether it saw snap targets
 * instead, and this reads their own boxes, as before #196.
 */
function measureSnapPoints(
  viewport: HTMLElement,
  axis: Axis,
  placement: Placement | null,
  loopOn: boolean,
  reads: Reads = liveReads
): Geometry {
  const view = axis.view();
  const restOf = snapRest(viewport, axis, true, reads);
  const { slides, boxes, first, sets, targeted } = slidesOf(viewport);
  const own = boxes.slice(first, first + slides.length);
  const positions = own.map(restOf);
  const points = [
    ...new Set(positions.filter((p): p is number => p !== null))
  ].sort((a, b) => a - b);
  const length = loopLength(
    viewport,
    axis,
    placement,
    loopOn,
    targeted,
    boxes,
    first,
    slides,
    reads
  );
  // A set no longer than the viewport would bring a copy into view beside
  // its own slide: nothing to loop, as with any deck whose slides all fit.
  if (length > 0 && length - (view[1] - view[0]) < 1) {
    return {
      points: points.slice(0, 1),
      slides: positions.map((p) => (p === null ? -1 : 0)),
      length: 0,
      sets: 0
    };
  }
  return {
    points,
    slides: positions.map((p) => (p === null ? -1 : points.indexOf(p))),
    length,
    sets
  };
}

/** `measureSnapPoints`'s own `length`, by what is currently in the DOM
 * (ADR-0013, amended for #196): a stacking effect's own snap targets'
 * box-to-box distance, where `slidesOf` saw any (`targeted`) -- from a
 * slide's target to its own copy's a set after it, 0 with none there (not
 * looping, or only one set); otherwise, while `loopOn`, the real slides'
 * own run (`placement.length` in shells mode, `runLength` otherwise);
 * otherwise 0, nothing to loop. */
function loopLength(
  viewport: HTMLElement,
  axis: Axis,
  placement: Placement | null,
  loopOn: boolean,
  targeted: boolean,
  boxes: Element[],
  first: number,
  slides: Element[],
  reads: Reads = liveReads
): number {
  if (targeted) {
    if (first === 0 || boxes.length <= first + slides.length) return 0;
    return (
      axis.span(reads.rect(boxes[first + slides.length]))[0] -
      axis.span(reads.rect(boxes[first]))[0]
    );
  }
  if (!loopOn) return 0;
  return placement ? placement.length : runLength(viewport, axis, reads);
}

/**
 * The snapping slide whose page holds slide `index`, as its alignment reaches:
 * of the snapping slides `start`-aligned at or before it, `end`-aligned at or
 * after it, or `center`-aligned either side, the nearest; -1 if none.
 * `slides` is from `snapPoints`.
 */
function pageOwner(
  viewport: HTMLElement,
  axis: Axis,
  slides: number[],
  index: number
): number {
  let owner = -1;
  const { boxes, first } = slidesOf(viewport);
  slides.forEach((point, i) => {
    if (point === -1) return;
    const align = axis.snapAlign(boxes[first + i]);
    if ((align === 'start' && i > index) || (align === 'end' && i < index)) {
      return;
    }
    if (owner === -1 || Math.abs(i - index) < Math.abs(owner - index)) {
      owner = i;
    }
  });
  return owner;
}

/** A span along the deck's axis: where something starts and ends, measured
 * the way the deck runs. */
type Span = [start: number, end: number];

/** The computed style a settle reads, and nothing else. */
const STYLE = [
  'width',
  'height',
  'boxSizing',
  'columnGap',
  'rowGap',
  'scrollSnapAlign',
  'scrollSnapType',
  'scrollMargin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'scrollMarginTop',
  'scrollMarginRight',
  'scrollMarginBottom',
  'scrollMarginLeft',
  'scrollPaddingTop',
  'scrollPaddingRight',
  'scrollPaddingBottom',
  'scrollPaddingLeft'
] as const;
type Style = Pick<CSSStyleDeclaration, (typeof STYLE)[number]>;

/**
 * One settle's own snapshot of layout (#339): `measureSnapPoints`,
 * `writeGeometry`, `writeProgress`, `focalSlide` and `resnap` each used to
 * read a box's rect or computed style afresh, several times over for the
 * same box. `rect` and `style` cache the first read of each, as values: a
 * computed style's declaration is live, and reading a property off it after
 * a write forces a style recalc, the cost one resize delivery batches away
 * (`observeResizes`). A rect is a snapshot too, so a scroll this same settle
 * makes (`jumpOffCopies`) must drop every cached one before anything reads
 * on. `liveReads` is the default for every call site outside a settle -- a
 * press, a step, a scroll's own `arrived` check -- each of which already
 * reads only the one box its own moment needs.
 */
interface Reads {
  rect(el: Element): DOMRect;
  style(el: Element): Style;
  /** Drops every cached rect; only a settle's own reads have it. */
  forgetRects?(): void;
}
const liveReads: Reads = {
  rect: (el) => el.getBoundingClientRect(),
  style: (el) => getComputedStyle(el)
};
/** What a settle reads from (#339). A resize's read phase takes one for the
 * write phase, with the `along` it measured; a `refresh` shares its `reads`
 * with its settle, and the settle takes its own `along`. */
interface Snapshot {
  along?: Axis;
  reads: Reads;
}

/**
 * A deck's two halves of one resize (#339): `read` takes every layout read
 * the deck's relayout needs, and answers whether it did; `write` relays out,
 * from them if it did. A deck that took none -- one `prime` cannot read for,
 * or one `nested` inside another deck, whose boxes the outer deck's own write
 * may move without resizing them -- reads live in `write`.
 */
interface ResizeWork {
  root: Element;
  read(nested: boolean): boolean;
  write(): void;
}
const resizeSchedulers = new WeakMap<
  Document,
  {
    observer: ResizeObserver;
    owners: Map<Element, Set<ResizeWork>>;
    decks: Set<ResizeWork>;
  }
>();
/**
 * One `ResizeObserver` per document, shared by every deck on it (#339). Each
 * deck's own observer used to fire one after another, so one deck's writes
 * (custom properties, scroll) dirtied style before the next deck read
 * layout: a forced style recalc per deck. Here one delivery runs every
 * affected deck's `read`, then every one's `write`: first the decks that read
 * ahead, which read nothing now, then the rest, which read live, an outer
 * deck before the deck inside it. A deck observes through the returned object
 * as it would through a `ResizeObserver`, and several may observe one
 * element; the shared observer disconnects with its last deck.
 */
function observeResizes(work: ResizeWork) {
  const doc = work.root.ownerDocument;
  let shared = resizeSchedulers.get(doc);
  if (!shared) {
    const owners = new Map<Element, Set<ResizeWork>>();
    const decks = new Set<ResizeWork>();
    // `reportError` is what an observer callback's own throw comes to: one
    // deck's must not stop the others'.
    const each = (
      list: Iterable<ResizeWork>,
      step: (d: ResizeWork) => void
    ) => {
      for (const deck of list) {
        // A deck destroyed since the delivery began has nothing left to do.
        if (!decks.has(deck)) continue;
        try {
          step(deck);
        } catch (error) {
          reportError(error);
        }
      }
    };
    const observer = new ResizeObserver((entries) => {
      const due = new Set<ResizeWork>();
      for (const { target } of entries) {
        for (const deck of owners.get(target) ?? []) due.add(deck);
      }
      const ahead = new Set<ResizeWork>();
      each(due, (deck) => {
        const nested = [...decks].some(
          (other) => other.root !== deck.root && other.root.contains(deck.root)
        );
        if (deck.read(nested)) ahead.add(deck);
      });
      const live = [...due]
        .filter((deck) => !ahead.has(deck))
        .sort((a, b) =>
          a.root.compareDocumentPosition(b.root) &
          Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1
        );
      each([...ahead, ...live], (deck) => deck.write());
    });
    shared = { observer, owners, decks };
    resizeSchedulers.set(doc, shared);
  }
  const { observer, owners, decks } = shared;
  decks.add(work);
  const forget = (el: Element) => {
    const watchers = owners.get(el);
    watchers?.delete(work);
    if (watchers?.size === 0) {
      owners.delete(el);
      observer.unobserve(el);
    }
  };
  return {
    observe(el: Element) {
      const watchers = owners.get(el) ?? new Set<ResizeWork>();
      // A deck that already owns it has its first delivery: nothing to do.
      if (watchers.has(work)) return;
      owners.set(el, watchers.add(work));
      // The browser sends no first notification for an element it already
      // observes, so one another deck watches is observed afresh when a deck
      // joins: every owner gets one, the ones watching already a relayout
      // that finds nothing moved.
      if (watchers.size > 1) observer.unobserve(el);
      observer.observe(el);
    },
    unobserve: forget,
    disconnect() {
      for (const el of owners.keys()) forget(el);
      decks.delete(work);
      if (decks.size === 0) {
        observer.disconnect();
        resizeSchedulers.delete(doc);
      }
    }
  };
}
function cachedReads(): Reads & {
  forgetRects(): void;
  copyStyle(el: Element): void;
} {
  let rects = new Map<Element, DOMRect>();
  const styles = new Map<Element, Style>();
  return {
    rect(el) {
      let rect = rects.get(el);
      if (!rect) {
        rect = el.getBoundingClientRect();
        rects.set(el, rect);
      }
      return rect;
    },
    style(el) {
      let style = styles.get(el);
      if (!style) {
        style = getComputedStyle(el);
        styles.set(el, style);
      }
      return style;
    },
    forgetRects() {
      rects = new Map();
    },
    // Copies every property a settle reads off `el` into plain values, which
    // a write of anyone's cannot make a read of force a recalc. Only for a
    // box whose settle writes nothing it reads on (`prime`).
    copyStyle(el) {
      const live = getComputedStyle(el);
      styles.set(
        el,
        Object.fromEntries(STYLE.map((name) => [name, live[name]])) as Style
      );
    }
  };
}

/**
 * The deck's axis, as the viewport lays it out now. Every scroll position and
 * measurement the engine uses runs along it from the deck's start, so the
 * rest of the engine never asks which way the deck runs. Horizontal follows
 * the viewport's writing direction: in right-to-left the start is the right
 * edge, and browsers report `scrollLeft` as 0 there and negative past it.
 */
interface Axis {
  /** How far the viewport has scrolled from the deck's start. */
  position: number;
  /** The furthest the viewport can scroll from the start. */
  max(): number;
  scrollTo(position: number, behavior: ScrollBehavior): void;
  /** Where a point on screen falls along the axis. */
  at(point: { clientX: number; clientY: number }): number;
  /** Where a box on screen spans along the axis. */
  span(box: { left: number; right: number; top: number; bottom: number }): Span;
  /** Where the viewport's scrollport spans along the axis. */
  view(): Span;
  /** A slide's `scroll-snap-align` along the axis: of its block and inline
   * values, the block for a vertical deck, the inline for a horizontal one.
   * `reads` is a settle's own cache (#339); live where a caller has none. */
  snapAlign(slide: Element, reads?: Reads): string;
  /** A box's `scrollPadding`, `scrollMargin` or plain `margin` at the
   * axis's start and end, in pixels; a percentage is of `size`, and `auto`
   * is none. */
  insets(
    style: Style,
    property: 'scrollPadding' | 'scrollMargin' | 'margin',
    size: number
  ): Span;
  /** Whether the axis is the block axis (a vertical deck). Shells
   * (ADR-0013) use it to place themselves with logical insets. */
  vertical: boolean;
  /** The viewport's `columnGap` (horizontal) or `rowGap` (vertical), in
   * pixels; `normal` is 0. */
  gap(style: Style): number;
  /** 1 for horizontal LTR or vertical, -1 for horizontal RTL: the
   * physical direction a logical (along-the-axis) distance runs in.
   * `place` (ADR-0013) multiplies a logical translate by it to get the
   * physical `translate` CSS needs; everything else stays logical. */
  sign: 1 | -1;
}

function axisOf(viewport: HTMLElement, vertical: boolean): Axis {
  const sign =
    !vertical && getComputedStyle(viewport).direction === 'rtl' ? -1 : 1;
  const span: Axis['span'] = (box) =>
    vertical
      ? [box.top, box.bottom]
      : sign === 1
        ? [box.left, box.right]
        : [-box.right, -box.left];
  return {
    get position() {
      return vertical ? viewport.scrollTop : sign * viewport.scrollLeft;
    },
    set position(position) {
      if (vertical) viewport.scrollTop = position;
      else viewport.scrollLeft = sign * position;
    },
    max: () =>
      vertical
        ? viewport.scrollHeight - viewport.clientHeight
        : viewport.scrollWidth - viewport.clientWidth,
    scrollTo: (position, behavior) =>
      viewport.scrollTo(
        vertical
          ? { top: position, behavior }
          : { left: sign * position, behavior }
      ),
    at: (point) => (vertical ? point.clientY : sign * point.clientX),
    span,
    view() {
      const box = viewport.getBoundingClientRect();
      const left = box.left + viewport.clientLeft;
      const top = box.top + viewport.clientTop;
      return span({
        left,
        right: left + viewport.clientWidth,
        top,
        bottom: top + viewport.clientHeight
      });
    },
    snapAlign(slide, reads = liveReads) {
      const values = reads.style(slide).scrollSnapAlign.split(' ');
      return (vertical ? values[0] : values.pop()) ?? 'none';
    },
    insets(style, property, size) {
      const sides = vertical
        ? (['Top', 'Bottom'] as const)
        : sign === 1
          ? (['Left', 'Right'] as const)
          : (['Right', 'Left'] as const);
      return sides.map((side) => {
        const value = style[`${property}${side}`];
        const amount = parseFloat(value) || 0;
        return value.endsWith('%') ? (amount / 100) * size : amount;
      }) as Span;
    },
    vertical,
    gap(style) {
      const value = style[vertical ? 'rowGap' : 'columnGap'];
      return value === 'normal' ? 0 : parseFloat(value) || 0;
    },
    sign
  };
}

/**
 * `along`, with `view()`, `max()` and `position` cached for as long as this
 * lives (#339): none changes from anything a settle itself writes outside
 * shells mode -- shells' own re-measure (`measureShells`, `compensateShift`)
 * reads the raw axis instead, exactly because its own write can move them.
 * Only a scroll through this axis (`scrollTo`, or setting `position`) drops
 * the cached `position`, so a scroll this same settle makes
 * (`jumpOffCopies`) is read where it lands.
 */
function memoizeAxis(along: Axis): Axis {
  let view: Span | null = null;
  let max: number | null = null;
  let position: number | null = null;
  return Object.create(along, {
    view: { value: () => (view ??= along.view()) },
    max: { value: () => (max ??= along.max()) },
    position: {
      get: () => (position ??= along.position),
      set: (to: number) => {
        position = null;
        along.position = to;
      }
    },
    scrollTo: {
      value: (to: number, behavior: ScrollBehavior) => {
        position = null;
        along.scrollTo(to, behavior);
      }
    }
  }) as Axis;
}

/** How far the viewport would scroll to put `slide` at the alignment point
 * for `align`, unclamped: 0 when it is there now. `view` is the axis's. */
function alignOffset(
  axis: Axis,
  view: Span,
  slide: Element,
  align: string,
  reads: Reads = liveReads
): number {
  return spanOffset(axis.span(reads.rect(slide)), view, align);
}

/** `alignOffset` for a slide spanning `[start, end]` along the axis. */
function spanOffset([start, end]: Span, view: Span, align: string): number {
  return align === 'center'
    ? (start + end) / 2 - (view[0] + view[1]) / 2
    : align === 'end'
      ? end - view[1]
      : start - view[0];
}

/** The slide nearest the alignment point for `align`, by its measured box;
 * with loop, the slide a copy there copies. */
function focalSlide(
  viewport: HTMLElement,
  axis: Axis,
  align: string,
  reads: Reads = liveReads
): number {
  const view = axis.view();
  const { slides, boxes, first } = slidesOf(viewport);
  let best = -1;
  let distance = Infinity;
  boxes.forEach((slide, i) => {
    const d = Math.abs(alignOffset(axis, view, slide, align, reads));
    if (d < distance) {
      best = i;
      distance = d;
    }
  });
  return best === -1 ? -1 : wrap(best - first, slides.length);
}

/**
 * `--deck-viewport-step` and `--deck-viewport-span` (see `createDeck`,
 * ADR-0014): the distance from one real slide to the next along the axis,
 * and the viewport's size along it in multiples of that distance. Measured
 * from the real slides' own measuring boxes (`slidesOf`'s `boxes`: a snap
 * target or shell where the deck has one, a slide's own box otherwise,
 * never a copy -- the same boxes `snapPoints` and `writeProgress` measure
 * by), sliced to the real slides' own, unshifted set (`first` to
 * `first + n`), never a buffer set a slide may currently be translated onto,
 * so a shell deck's step reads the same wherever its slides are placed right
 * now.
 *
 * Each box's start is its centre, which a consumer's own centred `scale`
 * leaves where it is, less half its true, untransformed size
 * (`borderBoxSize`, as `layoutShells` already reads a real slide's size):
 * independent of a consumer's own centred `scale` on it, where
 * `getBoundingClientRect()` alone is not (ADR-0014). The step is the mean
 * distance from one box's start to the next's: exact where every slide is
 * the same size, since then every consecutive distance is the same; an
 * average where they differ, read off the first and last box alone. Null
 * with fewer than two real slides, which have no "next" to measure a step
 * from.
 *
 * Fade and stack read a true, if unexciting, value from the same formula
 * (ADR-0014): see there for why.
 */
function measureGeometry(
  run: ReturnType<typeof slidesOf>,
  along: Axis,
  reads: Reads = liveReads
): { step: number; view: number } | null {
  const { slides, boxes, first } = run;
  const n = slides.length;
  if (n < 2) return null;
  const own = boxes.slice(first, first + n);
  const sizeDim = along.vertical ? 'height' : 'width';
  const sizes = own.map((box) => borderBoxSize(reads.style(box), sizeDim));
  const starts = own.map((box, i) => {
    const [start, end] = along.span(reads.rect(box));
    return (start + end) / 2 - sizes[i] / 2;
  });
  const step = (starts[n - 1] - starts[0]) / (n - 1);
  if (!(step > 0)) return null;
  const [viewStart, viewEnd] = along.view();
  return { step, view: (viewEnd - viewStart) / step };
}

/** Writes `--deck-viewport-step` and `--deck-viewport-span` to the viewport
 * (`measureGeometry`), only where a value differs from what is there, so a
 * settle that moves neither writes nothing: never per scroll frame, since
 * neither changes as the deck scrolls. Removed where there are too few real
 * slides to measure a step from, rather than left stale. `run` is `settle`'s
 * own `slidesOf(viewport)`, already read for the index and the alignment, so
 * this walks the viewport's children no further time. */
function writeGeometry(
  viewport: HTMLElement,
  along: Axis,
  run: ReturnType<typeof slidesOf>,
  reads: Reads = liveReads
) {
  const geometry = measureGeometry(run, along, reads);
  const write = (name: string, value: number | undefined) => {
    const next =
      value === undefined
        ? ''
        : String(Math.round(value * ROUND_PRECISION) / ROUND_PRECISION);
    if (viewport.style.getPropertyValue(name) === next) return;
    if (next === '') viewport.style.removeProperty(name);
    else viewport.style.setProperty(name, next);
  };
  write(STEP, geometry?.step);
  write(SPAN, geometry?.view);
}

/**
 * Writes each slide's progress and in-view state (see `createDeck`). Measures
 * every slide before writing to any, and writes only what changed, so a frame
 * lays out once. In shells mode (ADR-0013), measured from the shells, each
 * real slide given its placed slot's value: the shells themselves carry
 * neither, having no content for a consumer's CSS to read.
 */
function writeProgress(
  viewport: HTMLElement,
  axis: Axis,
  align: string,
  slotOf: (slide: Element, i: number) => number,
  reads: Reads = liveReads
) {
  const view = axis.view();
  // With loop, the copies too, each by its own place in the run: a copy in
  // view moves on as the slides do, and lands where its slide is after a
  // jump.
  const { slides: own, run, boxes, first, sets, stacked } = slidesOf(viewport);
  const spans = boxes.map((box) => axis.span(reads.rect(box)));
  const focal = focalPosition(
    spans.map((span) => spanOffset(span, view, align)),
    spans
  );
  const write = (slide: Element, i: number, raw = i - focal) => {
    const [start, end] = spans[i];
    const inView =
      Math.min(end, view[1]) - Math.max(start, view[0]) >= IN_VIEW_MIN_PX;
    if (slide.hasAttribute(IN_VIEW) !== inView) {
      slide.toggleAttribute(IN_VIEW, inView);
    }
    if (!(slide instanceof HTMLElement)) return;
    const progress = String(
      Math.round(raw * ROUND_PRECISION) / ROUND_PRECISION
    );
    if (slide.style.getPropertyValue(PROGRESS) !== progress) {
      slide.style.setProperty(PROGRESS, progress);
    }
  };
  if (sets === 2) {
    own.forEach((slide, i) => {
      // Stacked mode (ADR-0013): a slide is never translated onto another
      // slot, so its own box, always `first + i`, is the one to
      // measure it by; its progress wraps into the back of the stack
      // instead (the maintainer's ruling on the fork, `wrapStackedProgress`).
      if (stacked) {
        write(
          slide,
          first + i,
          wrapStackedProgress(first + i - focal, own.length)
        );
        return;
      }
      write(slide, first + i + slotOf(slide, i) * own.length);
    });
    return;
  }
  run.forEach((slide, i) => write(slide, i));
}

/** A stacked, looping slide's progress with shells (ADR-0013; the
 * maintainer's ruling on the fork, 2026-10-13): wrapped into `(b, b + n]`,
 * `b = -0.9985` -- a slide thrown to within the engine's precision returns
 * at the back, rather than carrying on past -1 with nowhere shown, as
 * shells give it no copy of its own to land on (the card-stack recipe's
 * own two windows, kept unchanged, already meet exactly there). */
const STACKED_WRAP = -0.9985;
function wrapStackedProgress(progress: number, count: number): number {
  let wrapped = progress;
  while (wrapped <= STACKED_WRAP) wrapped += count;
  while (wrapped > STACKED_WRAP + count) wrapped -= count;
  return wrapped;
}

/**
 * Where the alignment point falls among the slides, in slides: 2 at slide
 * 2's alignment point, 2.25 a quarter of the way on to slide 3's. Before the
 * first slide's or past the last's, it carries on at the spacing of the
 * nearest two. `offsets` are the slides' `spanOffset`s, ascending.
 */
function focalPosition(offsets: number[], spans: Span[]): number {
  if (offsets.length === 0) return 0;
  if (offsets.length === 1) {
    const extent = spans[0][1] - spans[0][0];
    return extent > 0 ? -offsets[0] / extent : 0;
  }
  const before = offsets.filter((offset) => offset <= 0).length - 1;
  const k = clamp(before, offsets.length - 1);
  const spacing = offsets[k + 1] - offsets[k];
  return spacing > 0 ? k - offsets[k] / spacing : k;
}
