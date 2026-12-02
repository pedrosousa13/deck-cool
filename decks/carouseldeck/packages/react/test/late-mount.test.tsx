import { act, type ReactElement, useState } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { expect, onTestFinished, test, vi } from 'vitest';
import { nextFrame, sleep, TestDeck, viewportOf } from './fixtures';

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
