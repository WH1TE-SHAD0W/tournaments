import {
  BracketMatch,
  BracketSize,
  KnockoutBracketState,
  MatchStatus,
  PlayoffSlideDescriptor,
} from '../types/tournament';

const SLOVAK_PLAYERS_32: string[] = [
  'Adam Gajdoš',
  'Dominik Horváth',
  'Barbora Horváthová',
  'Adam Lukáč',
  'Hana Hlavatá',
  'Filip Vlček',
  'Jakub Novák',
  'Jakub Kollár',
  'Ján Molnár',
  'Ján Kučera',
  'Andrea Kollárová',
  'Branislav Šimko',
  'Dominik Kováč',
  'Dominik Benko',
  'Ema Rusnáková',
  'Dominik Krajčí',
  'Filip Hruška',
  'Jakub Baláž',
  'Juraj Bielik',
  'Filip Mlynár',
  'Lukáš Tóth',
  'Marek Polák',
  'Natália Vargová',
  'Michaela Králová',
  'Tomáš Ševčík',
  'Samuel Kováč',
  'Martin Kováčik',
  'Peter Urban',
  'Zuzana Novotná',
  'Simona Hudáková',
  'Dávid Hudec',
  'Patrik Oravec',
];

export function getRoundName(matchesInRound: number): string {
  if (matchesInRound >= 16) return '16-finále';
  if (matchesInRound === 8) return 'Osemfinále';
  if (matchesInRound === 4) return 'Štvrťfinále';
  if (matchesInRound === 2) return 'Semifinále';
  return 'Finále';
}

export function getShortRoundName(matchesInRound: number): string {
  if (matchesInRound >= 16) return '16F';
  if (matchesInRound === 8) return 'OF';
  if (matchesInRound === 4) return 'ŠF';
  if (matchesInRound === 2) return 'SF';
  return 'F';
}

const SAMPLE_LIVE_SCORES: Array<{
  status: MatchStatus;
  score1: number | null;
  score2: number | null;
  points1: number | null;
  points2: number | null;
  currentSet: number;
  serving: 1 | 2;
  setHistory: string[];
}> = [
  {
    status: MatchStatus.FINISHED,
    score1: 3,
    score2: 1,
    points1: 11,
    points2: 7,
    currentSet: 4,
    serving: 1,
    setHistory: ['11:8', '9:11', '11:6', '11:7'],
  },
  {
    status: MatchStatus.LIVE,
    score1: 2,
    score2: 1,
    points1: 9,
    points2: 6,
    currentSet: 4,
    serving: 2,
    setHistory: ['11:9', '8:11', '11:5'],
  },
  {
    status: MatchStatus.LIVE,
    score1: 1,
    score2: 2,
    points1: 7,
    points2: 10,
    currentSet: 4,
    serving: 1,
    setHistory: ['6:11', '11:9', '8:11'],
  },
  {
    status: MatchStatus.LIVE,
    score1: 0,
    score2: 0,
    points1: 6,
    points2: 4,
    currentSet: 1,
    serving: 2,
    setHistory: [],
  },
  {
    status: MatchStatus.FINISHED,
    score1: 3,
    score2: 0,
    points1: 11,
    points2: 5,
    currentSet: 3,
    serving: 1,
    setHistory: ['11:6', '11:9', '11:5'],
  },
  {
    status: MatchStatus.LIVE,
    score1: 2,
    score2: 2,
    points1: 8,
    points2: 8,
    currentSet: 5,
    serving: 1,
    setHistory: ['11:7', '9:11', '11:8', '7:11'],
  },
  {
    status: MatchStatus.LIVE,
    score1: 1,
    score2: 0,
    points1: 5,
    points2: 3,
    currentSet: 2,
    serving: 2,
    setHistory: ['11:8'],
  },
  {
    status: MatchStatus.CALLED,
    score1: null,
    score2: null,
    points1: null,
    points2: null,
    currentSet: 1,
    serving: 1,
    setHistory: [],
  },
];

export function createInitialBracket(size: BracketSize): KnockoutBracketState {
  const numRounds = Math.log2(size);
  const rounds: BracketMatch[][] = [];

  for (let r = 0; r < numRounds; r++) {
    const matchCount = size / Math.pow(2, r + 1);
    const roundLabel = getRoundName(matchCount);
    const matches: BracketMatch[] = [];

    for (let m = 0; m < matchCount; m++) {
      if (r === 0) {
        const seed1 = m * 2 + 1;
        const seed2 = m * 2 + 2;
        const p1 = SLOVAK_PLAYERS_32[seed1 - 1] ?? `Hráč ${seed1}`;
        const p2 = SLOVAK_PLAYERS_32[seed2 - 1] ?? `Hráč ${seed2}`;
        const tableNumber = size === 4 ? (m === 0 ? 2 : 10) : (m % 12) + 1;

        const preset =
          size === 4
            ? m === 0
              ? {
                  status: MatchStatus.LIVE,
                  score1: 1,
                  score2: 0,
                  points1: 8,
                  points2: 5,
                  currentSet: 2,
                  serving: 2 as const,
                  setHistory: ['11:7'],
                }
              : {
                  status: MatchStatus.LIVE,
                  score1: 0,
                  score2: 1,
                  points1: 6,
                  points2: 9,
                  currentSet: 2,
                  serving: 1 as const,
                  setHistory: ['8:11'],
                }
            : SAMPLE_LIVE_SCORES[m % SAMPLE_LIVE_SCORES.length];

        matches.push({
          id: `r${r}-m${m}`,
          roundIndex: r,
          matchIndex: m,
          roundLabel,
          tableNumber,
          seed1,
          seed2,
          player1: p1,
          player2: p2,
          score1: preset.score1,
          score2: preset.score2,
          points1: preset.points1,
          points2: preset.points2,
          currentSet: preset.currentSet,
          serving: preset.serving,
          setHistory: preset.setHistory,
          status: preset.status,
        });
      } else {
        matches.push({
          id: `r${r}-m${m}`,
          roundIndex: r,
          matchIndex: m,
          roundLabel,
          tableNumber: null,
          player1: null,
          player2: null,
          score1: null,
          score2: null,
          points1: null,
          points2: null,
          currentSet: 1,
          serving: 1,
          setHistory: [],
          status: MatchStatus.CALLED,
        });
      }
    }

    rounds.push(matches);
  }

  const thirdPlace: BracketMatch = {
    id: 'third-place',
    roundIndex: numRounds - 1,
    matchIndex: 1,
    isThirdPlace: true,
    roundLabel: 'Zápas o 3. miesto',
    tableNumber: null,
    player1: null,
    player2: null,
    score1: null,
    score2: null,
    points1: null,
    points2: null,
    currentSet: 1,
    serving: 1,
    setHistory: [],
    status: MatchStatus.CALLED,
  };

  return {
    size,
    categoryLabel: 'KATEGÓRIA 0+',
    systemLabel: `VYRAĎOVACÍ SYSTÉM · ${size} HRÁČOV`,
    rounds,
    thirdPlace,
  };
}

function getMatchOutcome(m: BracketMatch): {
  winner: string | null;
  loser: string | null;
} {
  if (
    m.status !== MatchStatus.FINISHED ||
    !m.player1 ||
    !m.player2 ||
    m.score1 === null ||
    m.score2 === null ||
    m.score1 === m.score2
  ) {
    return { winner: null, loser: null };
  }
  return m.score1 > m.score2
    ? { winner: m.player1, loser: m.player2 }
    : { winner: m.player2, loser: m.player1 };
}

export function resolveKnockoutBracket(raw: KnockoutBracketState): {
  bracket: KnockoutBracketState;
  standings: {
    first: string | null;
    second: string | null;
    third: string | null;
  };
  activeFrontierRound: number;
  slides: PlayoffSlideDescriptor[];
} {
  const resolvedRounds: BracketMatch[][] = raw.rounds.map((round) =>
    round.map((m) => ({ ...m }))
  );

  for (let r = 1; r < resolvedRounds.length; r++) {
    const prevRound = resolvedRounds[r - 1];
    const currRound = resolvedRounds[r];

    for (let m = 0; m < currRound.length; m++) {
      const topSource = prevRound[m * 2];
      const botSource = prevRound[m * 2 + 1];
      const topOut = topSource ? getMatchOutcome(topSource) : { winner: null };
      const botOut = botSource ? getMatchOutcome(botSource) : { winner: null };
      currRound[m].player1 = topOut.winner;
      currRound[m].player2 = botOut.winner;
    }
  }

  const semiRoundIndex = Math.max(0, resolvedRounds.length - 2);
  const semiRound = resolvedRounds[semiRoundIndex];
  const thirdPlace: BracketMatch = {
    ...raw.thirdPlace,
    player1: semiRound?.[0] ? getMatchOutcome(semiRound[0]).loser : null,
    player2: semiRound?.[1] ? getMatchOutcome(semiRound[1]).loser : null,
  };

  const finalMatch = resolvedRounds[resolvedRounds.length - 1]?.[0];
  const finalOut = finalMatch
    ? getMatchOutcome(finalMatch)
    : { winner: null, loser: null };
  const thirdOut = getMatchOutcome(thirdPlace);

  let earliestIncomplete = resolvedRounds.length - 1;
  for (let r = 0; r < resolvedRounds.length; r++) {
    const allFinished = resolvedRounds[r].every(
      (m) =>
        m.status === MatchStatus.FINISHED && getMatchOutcome(m).winner !== null
    );
    if (!allFinished) {
      earliestIncomplete = r;
      break;
    }
  }

  const activeFrontierRound = Math.min(earliestIncomplete, semiRoundIndex);

  const leftMatches = resolvedRounds[activeFrontierRound] ?? [];
  const totalSlices = Math.max(1, Math.ceil(leftMatches.length / 4));
  const roundName = getRoundName(leftMatches.length);

  const slides: PlayoffSlideDescriptor[] = [];
  for (let s = 0; s < totalSlices; s++) {
    const startMatchIndex = s * 4;
    const matchCount = Math.min(4, leftMatches.length - startMatchIndex);
    slides.push({
      id: `playoff-r${activeFrontierRound}-s${s}`,
      anchorRoundIndex: activeFrontierRound,
      startMatchIndex,
      matchCount,
      sliceIndex: s,
      totalSlices,
      label:
        totalSlices > 1
          ? `${roundName} (${s + 1}/${totalSlices})`
          : activeFrontierRound === semiRoundIndex
            ? 'Semifinále & Finále'
            : roundName,
    });
  }

  return {
    bracket: {
      ...raw,
      rounds: resolvedRounds,
      thirdPlace,
    },
    standings: {
      first: finalOut.winner,
      second: finalOut.loser,
      third: thirdOut.winner,
    },
    activeFrontierRound,
    slides,
  };
}

export function completeRoundMatches(
  state: KnockoutBracketState,
  roundIndex: number
): KnockoutBracketState {
  const { bracket } = resolveKnockoutBracket(state);
  const nextRounds = bracket.rounds.map((round, rIdx) => {
    if (rIdx !== roundIndex) {
      // Seed realistic live scores into the newly unlocked next round!
      if (rIdx === roundIndex + 1) {
        return round.map((m, mIdx) => ({
          ...m,
          tableNumber: m.tableNumber ?? ((mIdx % 8) + 1),
          status: mIdx < 2 ? MatchStatus.LIVE : MatchStatus.CALLED,
          score1: mIdx < 2 ? 1 : null,
          score2: mIdx < 2 ? (mIdx === 0 ? 0 : 1) : null,
          points1: mIdx < 2 ? (mIdx === 0 ? 7 : 9) : null,
          points2: mIdx < 2 ? (mIdx === 0 ? 4 : 8) : null,
          currentSet: mIdx === 0 ? 2 : mIdx === 1 ? 3 : 1,
          serving: (mIdx % 2 === 0 ? 1 : 2) as 1 | 2,
          setHistory:
            mIdx === 0 ? ['11:8'] : mIdx === 1 ? ['11:6', '9:11'] : [],
        }));
      }
      return round;
    }

    return round.map((m, mIdx) => {
      if (
        m.status === MatchStatus.FINISHED &&
        m.score1 !== null &&
        m.score2 !== null &&
        m.score1 !== m.score2
      ) {
        return m;
      }
      const p1Wins = mIdx % 2 === 0;
      return {
        ...m,
        score1: p1Wins ? 3 : 1,
        score2: p1Wins ? 1 : 3,
        points1: p1Wins ? 11 : 7,
        points2: p1Wins ? 7 : 11,
        currentSet: 4,
        setHistory: p1Wins
          ? ['11:8', '9:11', '11:6', '11:7']
          : ['8:11', '11:9', '6:11', '7:11'],
        status: MatchStatus.FINISHED,
      };
    });
  });

  let nextThird = bracket.thirdPlace;
  if (
    roundIndex === bracket.rounds.length - 1 &&
    nextThird.player1 &&
    nextThird.player2
  ) {
    nextThird = {
      ...nextThird,
      tableNumber: nextThird.tableNumber ?? 2,
      score1: 3,
      score2: 2,
      points1: 11,
      points2: 9,
      currentSet: 5,
      setHistory: ['11:9', '8:11', '11:7', '9:11', '11:9'],
      status: MatchStatus.FINISHED,
    };
  }

  return {
    ...bracket,
    rounds: nextRounds,
    thirdPlace: nextThird,
  };
}
