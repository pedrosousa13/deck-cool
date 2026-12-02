import { act } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { expect, onTestFinished, test } from 'vitest';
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

/** Paints `props`' server HTML, scrolls it to `position` the way the user
 * would before any script runs, then hydrates it. */
async function scrollThenHydrate(props: DeckProps, position: number) {
  const container = document.createElement('div');
  container.innerHTML = renderToString(<TestDeck {...props} />);
  document.body.append(container);
  onTestFinished(() => container.remove());
  const viewport = viewportOf(container);
  await nextFrame();
  viewport.scrollTo({ left: position, behavior: 'instant' });
  await sleep(200);
  expect(viewport.scrollLeft).toBe(position);

  await act(async () => {
    hydrateRoot(container, <TestDeck {...props} />);
  });
  await nextFrame();
  await nextFrame();
  await sleep(200);
  return {
    position: viewport.scrollLeft,
    index: container.querySelector('[data-index]')?.getAttribute('data-index')
  };
}

test.each([
  { to: 4, direction: 'forward' },
  { to: 1, direction: 'back' }
])(
  'defaultIndex 2, scrolled $direction to $to before hydration: keeps that slide',
  async ({ to }) => {
    const props = { slides: 6, defaultIndex: 2 };
    const position = await restOf(props, to);

    expect(await scrollThenHydrate(props, position)).toEqual({
      position,
      index: String(to)
    });
  }
);
