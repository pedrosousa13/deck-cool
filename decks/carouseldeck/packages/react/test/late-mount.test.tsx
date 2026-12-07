import { act, type ReactElement, StrictMode, useState } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import {
  addStyle,
  nextFrame,
  placementPath,
  sleep,
  TestDeck,
  viewportOf,
  WIDTH
} from './fixtures';

// A page can hydrate a deck late, after the user has already scrolled its
// server HTML: an app that loads the deck's code only once the deck nears
// the viewport. The deck keeps the slide the user scrolled to, rather than
// moving back to `defaultIndex`.

type DeckProps = { slides: number; defaultIndex: number };

/** Where a client-rendered deck with `props` rests on `index`. */
async function restOf({ slides }: DeckProps, index: number) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<TestDeck slides={slides} defaultIndex={index} />);
  });
  await nextFrame();
  await nextFrame();
  const position = viewportOf(container).scrollLeft;
  act(() => root.unmount());
  container.remove();
  return position;
}

/** Paints `deck`'s server HTML, scrolls it to `position` the way the user
 * would before any script runs, then hydrates it. */
async function scrollThenHydrate(deck: ReactElement, position: number) {
  const container = document.createElement('div');
  container.innerHTML = renderToString(deck);
  document.body.append(container);
  onTestFinished(() => container.remove());
  const viewport = viewportOf(container);
  await nextFrame();
  viewport.scrollTo({ left: position, behavior: 'instant' });
  await sleep(200);
  expect(viewport.scrollLeft).toBe(position);

  await act(async () => {
    hydrateRoot(container, deck);
  });
  await nextFrame();
  await nextFrame();
  await sleep(200);
  return {
    position: viewport.scrollLeft,
    index: container.querySelector('[data-index]')?.getAttribute('data-index')
  };
}

/** A controlled deck whose parent follows `onIndexChange`. */
function Controlled({
  start,
  onIndexChange
}: {
  start: number;
  onIndexChange: (index: number) => void;
}) {
  const [index, setIndex] = useState(start);
  return (
    <TestDeck
      slides={SLIDES}
      index={index}
      onIndexChange={(next) => {
        onIndexChange(next);
        setIndex(next);
      }}
    />
  );
}

const SLIDES = 6;

test.each([
  { to: 4, direction: 'forward' },
  { to: 1, direction: 'back' }
])(
  'defaultIndex 2, scrolled $direction to $to before hydration: keeps that slide, and reports it',
  async ({ to }) => {
    const position = await restOf({ slides: SLIDES, defaultIndex: 2 }, to);
    const onIndexChange = vi.fn();

    expect(
      await scrollThenHydrate(
        <TestDeck
          slides={SLIDES}
          defaultIndex={2}
          onIndexChange={onIndexChange}
        />,
        position
      )
    ).toEqual({ position, index: String(to) });
    expect(onIndexChange.mock.calls).toEqual([[to]]);
  }
);

test('controlled at 2, scrolled to 4 before hydration: reports 4, and stays there once the parent follows', async () => {
  const position = await restOf({ slides: SLIDES, defaultIndex: 2 }, 4);
  const onIndexChange = vi.fn();

  expect(
    await scrollThenHydrate(
      <Controlled start={2} onIndexChange={onIndexChange} />,
      position
    )
  ).toEqual({ position, index: '4' });
  expect(onIndexChange.mock.calls).toEqual([[4]]);
});

test('defaultIndex 2, not scrolled before hydration: rests on 2 and reports nothing', async () => {
  const position = await restOf({ slides: SLIDES, defaultIndex: 2 }, 2);
  const onIndexChange = vi.fn();

  expect(
    await scrollThenHydrate(
      <TestDeck
        slides={SLIDES}
        defaultIndex={2}
        onIndexChange={onIndexChange}
      />,
      position
    )
  ).toEqual({ position, index: '2' });
  expect(onIndexChange).not.toHaveBeenCalled();
});

// With inline padding the start rests past 0, where WebKit (no
// `scroll-initial-target`) leaves server HTML (#389).
describe.each(['css', 'js'] as const)(
  'viewport padding, %s placement',
  (path) => {
    test('defaultIndex 2, not scrolled before hydration: rests on 2 and reports nothing', async () => {
      placementPath(path);
      addStyle('.inset { padding-inline: 20px; }');
      const onIndexChange = vi.fn();
      const deck = (
        <TestDeck
          slides={SLIDES}
          viewportClassName="inset"
          defaultIndex={2}
          onIndexChange={onIndexChange}
        />
      );
      const container = document.createElement('div');
      container.innerHTML = renderToString(deck);
      document.body.append(container);
      onTestFinished(() => container.remove());
      await nextFrame();
      await sleep(200);

      await act(async () => {
        hydrateRoot(container, deck);
      });
      await nextFrame();
      await nextFrame();
      await sleep(200);

      expect(
        container.querySelector('[data-index]')?.getAttribute('data-index')
      ).toBe('2');
      expect(onIndexChange).not.toHaveBeenCalled();
    });
  }
);

// jsdom has no `CSS` global: a deck past its first slide still mounts.
describe.each([false, true])('no CSS global, loop %s', (loop) => {
  test('defaultIndex 2 mounts', async () => {
    vi.stubGlobal('CSS', undefined);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const container = document.createElement('div');
    document.body.append(container);
    onTestFinished(() => container.remove());
    const root = createRoot(container);
    await act(async () => {
      root.render(<TestDeck slides={SLIDES} defaultIndex={2} loop={loop} />);
    });
    await nextFrame();
    expect(viewportOf(container)).toBeTruthy();
    act(() => root.unmount());
  });
});

// A looping deck (#383). Its server geometry is only an estimate until the
// first settle (ADR-0013), so these tests scroll by whole steps from where
// the server HTML starts, and read the slide the user sees before hydration
// off the painted slides themselves, not off a client-rendered deck's rest.
// That start differs by engine: at `defaultIndex` where the browser honours
// `scroll-initial-target`, at the start where it does not (WebKit).

/** Slides 100px wide, three to a page, snapping by `align` on one of each
 * three: a step of 300px is a page. */
const pagesAligned = (align: 'start' | 'center' | 'end') => {
  const nth = { start: '3n + 1', center: '3n + 2', end: '3n' }[align];
  return `
  .pages > [data-carouseldeck-slide] { width: 100px; scroll-snap-align: none; }
  .pages > [data-carouseldeck-slide]:nth-child(${nth}) { scroll-snap-align: ${align}; }
`;
};

/** The real slide at the viewport's alignment point for `align` now, by
 * the viewport's `scroll-padding`, or null. Passed in, not read off the
 * slide: once mounted, shells carry the snap points and the real slides
 * snap to none. */
function restingSlide(viewport: HTMLElement, align: string) {
  const box = viewport.getBoundingClientRect();
  const style = getComputedStyle(viewport);
  const start = box.left + (parseFloat(style.scrollPaddingLeft) || 0);
  const end = box.right - (parseFloat(style.scrollPaddingRight) || 0);
  const slides = [
    ...viewport.querySelectorAll(':scope > [data-carouseldeck-slide]')
  ];
  const at = slides.findIndex((slide) => {
    const { left, right } = slide.getBoundingClientRect();
    const [edge, point] =
      align === 'center'
        ? [(left + right) / 2, (start + end) / 2]
        : align === 'end'
          ? [right, end]
          : [left, start];
    return Math.abs(edge - point) < 1;
  });
  return at === -1 ? null : at;
}

type LoopOptions = {
  slides?: number;
  viewportClassName?: string;
};

/** Paints a looping deck's server HTML and scrolls it by `by` steps of
 * `WIDTH` the way the user would before any script runs, where the browser
 * snaps it: null where the server HTML is too near its start or end to
 * scroll that far.
 * `perPoint` is how many slides share a snap point, three for pages, and
 * `align` is how they snap. */
async function scrollLoop(
  deck: ReactElement,
  by: number,
  { perPoint = 1, align = 'start' } = {}
) {
  const container = document.createElement('div');
  container.innerHTML = renderToString(deck);
  document.body.append(container);
  onTestFinished(() => container.remove());
  const viewport = viewportOf(container);
  await nextFrame();
  const position = viewport.scrollLeft + by * WIDTH;
  const max = viewport.scrollWidth - viewport.clientWidth;
  if (position < 0 || position > max) return null;
  if (by !== 0) {
    // The browser snaps the scroll to the nearest snap point, as it would
    // the user's own: wherever that is, the slide resting there is the one
    // the user sees.
    const from = viewport.scrollLeft;
    viewport.scrollTo({ left: position, behavior: 'instant' });
    await sleep(200);
    expect(viewport.scrollLeft).not.toBe(from);
  }
  const seen = restingSlide(viewport, align);

  /** Hydrates the deck, and reads which slide it then shows. */
  const hydrate = async () => {
    await act(async () => {
      hydrateRoot(container, deck);
    });
    await nextFrame();
    await nextFrame();
    await sleep(200);
    return {
      after: restingSlide(viewport, align),
      index: container.querySelector('[data-index]')?.getAttribute('data-index')
    };
  };
  return {
    seen,
    point: seen === null ? null : Math.floor(seen / perPoint),
    hydrate
  };
}

const loopDeck = (
  defaultIndex: number,
  onIndexChange: (index: number) => void,
  { slides = SLIDES, viewportClassName }: LoopOptions = {}
) => (
  <TestDeck
    slides={slides}
    loop
    viewportClassName={viewportClassName}
    defaultIndex={defaultIndex}
    onIndexChange={onIndexChange}
  />
);

describe.each(['css', 'js'] as const)('loop, %s placement', (path) => {
  test.for([
    { defaultIndex: 0, by: 1 },
    { defaultIndex: 0, by: 3 },
    { defaultIndex: 0, by: -1 },
    { defaultIndex: 0, by: -2 },
    { defaultIndex: 2, by: 1 },
    { defaultIndex: 2, by: 3 },
    { defaultIndex: 2, by: -1 },
    { defaultIndex: 2, by: -2 }
  ])(
    'defaultIndex $defaultIndex, scrolled $by slides before hydration: keeps the slide it showed, and reports a change',
    async ({ defaultIndex, by }, { skip }) => {
      placementPath(path);
      const onIndexChange = vi.fn();
      const scrolled = await scrollLoop(
        loopDeck(defaultIndex, onIndexChange),
        by
      );
      if (!scrolled) return skip("out of the server HTML's scroll range");
      const { seen, hydrate } = scrolled;
      expect(seen).not.toBeNull();

      expect(await hydrate()).toEqual({ after: seen, index: String(seen) });
      // A scroll onto `defaultIndex` is no change to report.
      expect(onIndexChange.mock.calls).toEqual(
        seen === defaultIndex ? [] : [[seen]]
      );
    }
  );

  test.for([
    { align: 'start', defaultIndex: 0, by: 1 },
    { align: 'start', defaultIndex: 1, by: -1 },
    { align: 'center', defaultIndex: 0, by: 1 },
    { align: 'center', defaultIndex: 1, by: 1 },
    { align: 'end', defaultIndex: 1, by: -1 },
    { align: 'end', defaultIndex: 1, by: 1 }
  ] as const)(
    'pages of 3 over 9 slides, $align-aligned, defaultIndex $defaultIndex, scrolled $by pages before hydration: keeps that page, and reports a change',
    async ({ align, defaultIndex, by }, { skip }) => {
      placementPath(path);
      addStyle(pagesAligned(align));
      const onIndexChange = vi.fn();
      const scrolled = await scrollLoop(
        loopDeck(defaultIndex, onIndexChange, {
          slides: 9,
          viewportClassName: 'pages'
        }),
        by,
        { perPoint: 3, align }
      );
      if (!scrolled) return skip("out of the server HTML's scroll range");
      const { seen, point, hydrate } = scrolled;
      expect(seen).not.toBeNull();

      expect(await hydrate()).toEqual({ after: seen, index: String(point) });
      expect(onIndexChange.mock.calls).toEqual(
        point === defaultIndex ? [] : [[point]]
      );
    }
  );

  test('controlled at 2, scrolled 2 slides before hydration: keeps the slide it showed, reports a change, and stays there once the parent follows', async () => {
    placementPath(path);
    const onIndexChange = vi.fn();
    function ControlledLoop() {
      const [index, setIndex] = useState(2);
      return (
        <TestDeck
          slides={SLIDES}
          loop
          index={index}
          onIndexChange={(next) => {
            onIndexChange(next);
            setIndex(next);
          }}
        />
      );
    }
    const scrolled = await scrollLoop(<ControlledLoop />, 2);
    const seen = scrolled?.seen;
    expect(seen).not.toBeNull();

    expect(await scrolled?.hydrate()).toEqual({
      after: seen,
      index: String(seen)
    });
    expect(onIndexChange.mock.calls).toEqual(seen === 2 ? [] : [[seen]]);
  });

  test('defaultIndex 2, not scrolled before hydration: rests on 2 and reports nothing', async () => {
    placementPath(path);
    const onIndexChange = vi.fn();
    const scrolled = await scrollLoop(loopDeck(2, onIndexChange), 0);

    expect(await scrolled?.hydrate()).toEqual({ after: 2, index: '2' });
    expect(onIndexChange).not.toHaveBeenCalled();
  });

  // The rest the user has not moved from is where the browser snaps, which
  // `scroll-padding` moves: read against the snapport, not the scrollport.
  describe('with scroll-padding', () => {
    const PADDED = `
      .padded { scroll-padding-inline: 48px; }
      .padded > [data-carouseldeck-slide] { width: 80px; }
    `;
    const padded = (onIndexChange: (index: number) => void) => (
      <TestDeck
        slides={10}
        loop
        viewportClassName="padded"
        defaultIndex={3}
        onIndexChange={onIndexChange}
      />
    );

    test('not scrolled before hydration: rests on defaultIndex and reports nothing', async () => {
      placementPath(path);
      addStyle(PADDED);
      const onIndexChange = vi.fn();
      const scrolled = await scrollLoop(padded(onIndexChange), 0);

      expect((await scrolled?.hydrate())?.index).toBe('3');
      expect(onIndexChange).not.toHaveBeenCalled();
    });

    test.for([false, true])(
      'a client render (StrictMode: %s) rests on defaultIndex and reports nothing',
      async (strict) => {
        placementPath(path);
        addStyle(PADDED);
        const onIndexChange = vi.fn();
        const container = document.createElement('div');
        document.body.append(container);
        onTestFinished(() => container.remove());
        const deck = padded(onIndexChange);
        await act(async () => {
          createRoot(container).render(
            strict ? <StrictMode>{deck}</StrictMode> : deck
          );
        });
        await nextFrame();
        await nextFrame();
        await sleep(200);

        expect(
          container.querySelector('[data-index]')?.getAttribute('data-index')
        ).toBe('3');
        expect(onIndexChange).not.toHaveBeenCalled();
      }
    );
  });

  test('a fractional defaultIndex mounts, as without loop', async () => {
    placementPath(path);
    const container = document.createElement('div');
    document.body.append(container);
    onTestFinished(() => container.remove());
    const deck = <TestDeck slides={SLIDES} loop defaultIndex={1.5} />;
    container.innerHTML = renderToString(deck);
    await nextFrame();
    viewportOf(container).scrollBy({ left: WIDTH, behavior: 'instant' });
    await sleep(200);

    await act(async () => {
      hydrateRoot(container, deck);
    });
    await nextFrame();

    expect(container.querySelector('[data-index]')).not.toBeNull();
  });
});
