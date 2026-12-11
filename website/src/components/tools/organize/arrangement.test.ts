import { describe, expect, it } from 'vitest';

import {
  blankItem,
  blankNeighbour,
  commit,
  fileItems,
  historyOf,
  insertionAfter,
  insertItems,
  isUnchanged,
  moveItems,
  moveItemsBy,
  pagesUsed,
  redo,
  removeItems,
  turnItems,
  undo,
  type Item,
} from './arrangement';

const ids = (items: readonly Item[]) => items.map((item) => item.id);
const set = (...values: string[]) => new Set(values);

describe('moveItems', () => {
  const items = fileItems(0, 5);

  it('moves one page before another', () => {
    expect(ids(moveItems(items, set('0:3'), 1))).toEqual(['0:0', '0:3', '0:1', '0:2', '0:4']);
  });

  it('moves one page after another, counting the place it leaves', () => {
    expect(ids(moveItems(items, set('0:0'), 3))).toEqual(['0:1', '0:2', '0:0', '0:3', '0:4']);
  });

  it('moves to the start and the end', () => {
    expect(ids(moveItems(items, set('0:4'), 0))[0]).toBe('0:4');
    expect(ids(moveItems(items, set('0:0'), 5)).at(-1)).toBe('0:0');
  });

  it('gathers pages that were apart, in their order', () => {
    expect(ids(moveItems(items, set('0:4', '0:1'), 0))).toEqual([
      '0:1',
      '0:4',
      '0:0',
      '0:2',
      '0:3',
    ]);
  });

  it('leaves the order when a page goes where it is', () => {
    expect(ids(moveItems(items, set('0:2'), 2))).toEqual(ids(items));
    expect(ids(moveItems(items, set('0:2'), 3))).toEqual(ids(items));
  });

  it('keeps the pages that do not move as they were', () => {
    const moved = moveItems(items, set('0:4'), 0);
    expect(moved[1]).toBe(items[0]);
  });
});

describe('moveItemsBy', () => {
  const items = fileItems(0, 5);

  it('moves a page one place back and on', () => {
    expect(ids(moveItemsBy(items, set('0:2'), -1))).toEqual(['0:0', '0:2', '0:1', '0:3', '0:4']);
    expect(ids(moveItemsBy(items, set('0:2'), 1))).toEqual(['0:0', '0:1', '0:3', '0:2', '0:4']);
  });

  it('moves a row up, and stops at either end', () => {
    expect(ids(moveItemsBy(items, set('0:4'), -3))).toEqual(['0:0', '0:4', '0:1', '0:2', '0:3']);
    expect(ids(moveItemsBy(items, set('0:0'), -1))).toEqual(ids(items));
    expect(ids(moveItemsBy(items, set('0:4'), 2))).toEqual(ids(items));
  });
});

describe('turnItems', () => {
  it('turns the chosen pages a quarter either way, round to where they began', () => {
    const items = fileItems(0, 2);
    const once = turnItems(items, set('0:1'), 90);
    expect(once.map((item) => item.turn)).toEqual([0, 90]);
    expect(once[0]).toBe(items[0]);
    expect(turnItems(once, set('0:1'), 270)[1]!.turn).toBe(0);
    expect(turnItems(items, set('0:0'), 270)[0]!.turn).toBe(270);
  });
});

describe('removeItems and insertItems', () => {
  it('removes the chosen pages', () => {
    expect(ids(removeItems(fileItems(0, 3), set('0:1')))).toEqual(['0:0', '0:2']);
  });

  it('puts pages in at a place', () => {
    const added = fileItems(1, 2);
    expect(ids(insertItems(fileItems(0, 2), added, 1))).toEqual(['0:0', '1:0', '1:1', '0:1']);
  });

  it('adds new pages after the last chosen page, or at the end', () => {
    const items = fileItems(0, 4);
    expect(insertionAfter(items, set('0:2', '0:0'))).toBe(3);
    expect(insertionAfter(items, set())).toBe(4);
  });
});

describe('isUnchanged', () => {
  it('is the file as it was until a page moves, turns or goes', () => {
    const items = fileItems(0, 3);
    expect(isUnchanged(items, 3)).toBe(true);
    expect(isUnchanged(moveItems(items, set('0:2'), 0), 3)).toBe(false);
    expect(isUnchanged(turnItems(items, set('0:0'), 90), 3)).toBe(false);
    expect(isUnchanged(removeItems(items, set('0:0')), 3)).toBe(false);
    expect(isUnchanged([...items, blankItem(1)], 3)).toBe(false);
  });
});

describe('blankNeighbour', () => {
  it('takes the page before, or else the one after', () => {
    const items = [blankItem(1), ...fileItems(0, 1), blankItem(2), blankItem(3)];
    expect(blankNeighbour(items, 0)?.id).toBe('0:0');
    expect(blankNeighbour(items, 3)?.id).toBe('0:0');
    expect(blankNeighbour([blankItem(1)], 0)).toBeNull();
  });
});

describe('pagesUsed', () => {
  it('lists each file’s pages that stay, in their order', () => {
    const items = [...fileItems(1, 3).reverse(), blankItem(1), ...fileItems(0, 2)];
    const used = pagesUsed(removeItems(items, set('1:1')));
    expect([...used]).toEqual([
      [1, [0, 2]],
      [0, [0, 1]],
    ]);
  });
});

describe('history', () => {
  it('undoes and redoes each change, and a new change ends the redo', () => {
    const start = fileItems(0, 3);
    const removed = removeItems(start, set('0:0'));
    let history = commit(historyOf(start), removed);
    expect(undo(history).present).toBe(start);
    expect(redo(undo(history)).present).toBe(removed);
    history = commit(undo(history), turnItems(start, set('0:1'), 90));
    expect(history.future).toEqual([]);
    expect(history.past).toEqual([start]);
  });

  it('isn’t a step when nothing changed', () => {
    const start = fileItems(0, 3);
    const history = historyOf(start);
    expect(commit(history, moveItems(start, set('0:1'), 1))).toBe(history);
  });

  it('does nothing past either end', () => {
    const history = historyOf(fileItems(0, 1));
    expect(undo(history)).toBe(history);
    expect(redo(history)).toBe(history);
  });
});
