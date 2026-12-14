import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareSlovak, slovakCollator, sortSlovak } from './sort';

describe('I18N-005 Slovak collation', () => {
  it('I18N-005 AC1: sorts "Čierny" after "Cyril"', () => {
    assert.ok(slovakCollator.compare('Čierny', 'Cyril') > 0);
    assert.ok(compareSlovak('Čierny', 'Cyril') > 0);
    assert.deepEqual(sortSlovak(['Čierny', 'Cyril']), ['Cyril', 'Čierny']);
  });

  it('I18N-005 AC1: sorts "Chovan" after "Hudák"', () => {
    assert.ok(slovakCollator.compare('Chovan', 'Hudák') > 0);
    assert.ok(compareSlovak('Chovan', 'Hudák') > 0);
    assert.deepEqual(sortSlovak(['Chovan', 'Hudák']), ['Hudák', 'Chovan']);
  });

  it('I18N-005 AC1: sortSlovak sorts Slovak sample names and objects without mutating the input array', () => {
    const names = [
      'Ján Varga',
      'Jozef Horváth',
      'Peter Novák',
      'Mária Kováčová',
      'Lucia Szabová',
      'Martin Tóth',
      'Zuzana Balážová',
      'Katarína Molnárová',
    ] as const;
    const snapshot = [...names];

    const sortedNames = sortSlovak(names);

    assert.deepEqual(names, snapshot);
    assert.notEqual(sortedNames, names);
    assert.deepEqual(sortedNames, [
      'Ján Varga',
      'Jozef Horváth',
      'Katarína Molnárová',
      'Lucia Szabová',
      'Mária Kováčová',
      'Martin Tóth',
      'Peter Novák',
      'Zuzana Balážová',
    ]);

    const players = [
      { id: 1, name: 'Čierny' },
      { id: 2, name: 'Chovan' },
      { id: 3, name: 'Cyril' },
      { id: 4, name: 'Hudák' },
    ];
    const playersSnapshot = [...players];

    const sortedPlayers = sortSlovak(players, (player) => player.name);

    assert.deepEqual(players, playersSnapshot);
    assert.deepEqual(
      sortedPlayers.map((player) => player.name),
      ['Cyril', 'Čierny', 'Hudák', 'Chovan'],
    );
  });
});
