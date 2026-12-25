import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from 'discord.js';
import { prisma } from '../database/prisma.js';
import { ICON_AUCTION_SET, PITCH_DESCRIPTIONS } from '../config/constants.js';
import { resolveTeamCode, type PitchType } from '../config/teams.js';
import { FIELD_PRESET_MAP } from '../config/fieldPresets.js';
import { setBoundedMapEntry } from '../utils/boundedCache.js';
import { formatLakhs } from '../utils/formatters.js';
import {
  resolveLineup,
  simulateT20Match,
  type SimulatedMatchResult,
  type TeamInput,
} from './matchEngine.js';
import { getOrCreatePredictionWallet } from './predictionService.js';
import { recordRecentMatchForAnalysis } from './analyzerService.js';

const DAILY_BASE_COINS = 2500;
const DAILY_STREAK_STEP_COINS = 500;
const DAILY_MAX_STREAK_BONUS = 3000;
const DAILY_COOLDOWN_MS = 20 * 60 * 60 * 1000;
const QUIZ_REWARD_COINS = 750;
const QUIZ_REWARD_COOLDOWN_MS = 10 * 60 * 1000;
const CHALLENGE_TTL_MS = 2 * 60 * 1000;

interface ActiveQuizEntry {
  id: string;
  question: string;
  options: [string, string, string, string];
  correctIdx: number;
  explanation: string;
  answeredBy: Set<string>;
  solvedWinnerId?: string;
  expiresAt: number;
}

export interface FriendlyChallengeEntry {
  id: string;
  seasonId: string;
  guildId: string;
  channelId: string;
  challengerUserId: string;
  challengerTeamId: string;
  challengerTeamCode: string;
  challengerTeamName: string;
  challengerTeamEmoji: string;
  defenderTeamId: string;
  defenderTeamCode: string;
  defenderTeamName: string;
  defenderTeamEmoji: string;
  defenderManagerId: string | null;
  wagerCoins: number;
  pitchType: PitchType;
  resolved: boolean;
  expiresAt: number;
}

const MAX_QUIZ_CACHE = 40;
const activeQuizzes = new Map<string, ActiveQuizEntry>();

const MAX_CHALLENGE_CACHE = 40;
const activeChallenges = new Map<string, FriendlyChallengeEntry>();

const MAX_REWARD_COOLDOWN_CACHE = 200;
const quizUserCooldownCache = new Map<string, number>();

/**
 * Adds tactical context, best explosive overs, best wicket bursts, and 1-click Rematch/Flip
 * buttons to Fast-Sim Friendly embeds so exhibition testing is fast and engaging.
 */
export function enhanceFriendlyEmbedWithTurningPoints(opts: {
  embed: EmbedBuilder;
  homeTeam: TeamInput;
  awayTeam: TeamInput;
  sim: SimulatedMatchResult;
  forcedFastNote?: boolean;
  matchLabel?: string;
}): {
  embed: EmbedBuilder;
  components: ActionRowBuilder<ButtonBuilder>[];
  cacheId: string;
} {
  const { embed, homeTeam, awayTeam, sim, forcedFastNote } = opts;
  const cacheId = recordRecentMatchForAnalysis({
    seasonId: homeTeam.seasonId,
    matchLabel: opts.matchLabel || 'FRIENDLY SCRIMMAGE',
    venue: homeTeam.homeVenue,
    homeTeam,
    awayTeam,
    sim,
  });
  const allOvers = [
    ...sim.innings1.overSummaries.map((o) => ({ team: sim.innings1.battingTeamCode, o })),
    ...sim.innings2.overSummaries.map((o) => ({ team: sim.innings2.battingTeamCode, o })),
  ];

  const biggestOver = [...allOvers].sort(
    (a, b) => b.o.runsInOver - a.o.runsInOver || a.o.wicketsInOver - b.o.wicketsInOver
  )[0];
  const biggestWicketOver = [...allOvers].sort(
    (a, b) => b.o.wicketsInOver - a.o.wicketsInOver || a.o.runsInOver - b.o.runsInOver
  )[0];

  const homeTac = resolveLineup(homeTeam).tactics;
  const awayTac = resolveLineup(awayTeam).tactics;
  const tacSummary = (code: string, t: ReturnType<typeof resolveLineup>['tactics']) => {
    const presetTag =
      t.activePresetSlot && t.savedPresets?.[String(t.activePresetSlot) as '1' | '2' | '3']
        ? `Preset #${t.activePresetSlot} (${t.savedPresets[String(t.activePresetSlot) as '1' | '2' | '3']!.name})`
        : 'Live Tactics';
    return `${code}: \`${presetTag}\` • PP \`${FIELD_PRESET_MAP[t.powerplayField].shortTag}\` / Death \`${FIELD_PRESET_MAP[t.deathField].shortTag}\` (${Object.keys(t.overBowlerPlan).length} ov set)`;
  };

  const lines: string[] = [];
  if (forcedFastNote) {
    lines.push('⚡ *Friendlies always run in **Instant Fast-Sim** mode (Live Ball-by-Ball is reserved for daily League/Playoff games).*');
  }
  if (biggestOver) {
    lines.push(
      `💥 **Biggest Over:** ${biggestOver.team} Over ${biggestOver.o.over} — **${biggestOver.o.runsInOver} runs** vs **${biggestOver.o.bowlerName}** \`${biggestOver.o.ballStrip}\``
    );
  }
  if (biggestWicketOver && biggestWicketOver.o.wicketsInOver > 0) {
    lines.push(
      `💀 **Turning Point Over:** **${biggestWicketOver.o.bowlerName}** took **${biggestWicketOver.o.wicketsInOver} wkt(s)** for **${biggestWicketOver.o.runsInOver}** in Over ${biggestWicketOver.o.over} vs ${biggestWicketOver.team}`
    );
  }
  lines.push(`🧠 ${tacSummary(homeTeam.code, homeTac)}`);
  lines.push(`🧠 ${tacSummary(awayTeam.code, awayTac)}`);

  embed.addFields({
    name: '🔥 Scrimmage Highlights & Tactical Impact',
    value: lines.join('\n').slice(0, 1020),
  });

  const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`frbtn:rematch:${homeTeam.code}:${awayTeam.code}:${sim.pitchType}`)
      .setLabel('🔁 Rematch')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`frbtn:flip:${awayTeam.code}:${homeTeam.code}`)
      .setLabel(`🏟️ Flip @ ${awayTeam.code}`)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`frbtn:analyze:${cacheId}`)
      .setLabel('🔬 Match Analyzer')
      .setStyle(ButtonStyle.Success)
  );

  return { embed, components: [actionRow], cacheId };
}

interface SuperOverInnings {
  battingCode: string;
  battingEmoji: string;
  bowlingCode: string;
  bowlerName: string;
  battersUsed: string[];
  runs: number;
  wickets: number;
  tokens: string[];
}

function playSingleTeamSuperOver(opts: {
  batTeam: TeamInput;
  bowlTeam: TeamInput;
  pitchType: PitchType;
  targetRuns: number | null;
}): SuperOverInnings {
  const batSetup = resolveLineup(opts.batTeam);
  const bowlSetup = resolveLineup(opts.bowlTeam);
  const batters = [
    ...batSetup.xi.slice(0, 2),
    ...batSetup.xi.slice(2).sort((a, b) => b.batPower - a.batPower),
  ].slice(0, 3);
  const deathBowler =
    [...bowlSetup.xi].sort(
      (a, b) => b.paceDeath * 0.55 + b.bowlingOvr * 0.45 - (a.paceDeath * 0.55 + a.bowlingOvr * 0.45)
    )[0] || bowlSetup.xi[0];

  const isSpin = deathBowler?.bowlingCategory === 'SPIN';
  let runs = 0;
  let wickets = 0;
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextIdx = 2;
  const tokens: string[] = [];
  const usedNames = new Set<string>();

  for (let ball = 1; ball <= 6; ball++) {
    if (wickets >= 2) break;
    if (opts.targetRuns !== null && runs >= opts.targetRuns) break;

    const striker = batters[strikerIdx] || batters[0];
    if (striker) usedNames.add(striker.name);

    const batSkill =
      ((isSpin ? striker.batVsSpin : striker.batVsPace) * 0.5 +
        striker.batPower * 0.3 +
        striker.temperament * 0.2) -
      (deathBowler?.bowlingOvr ?? 76);
    const pitchBoost =
      opts.pitchType === 'FLAT_HIGHWAY' ? 4 : opts.pitchType === 'BALANCED' ? 0 : -3;
    const edge = Math.max(-18, Math.min(18, batSkill + pitchBoost)) / 100;

    const wWicket = Math.max(0.06, Math.min(0.24, 0.13 - edge * 0.35));
    const wSix = Math.max(0.08, Math.min(0.32, 0.17 + edge * 0.45));
    const wFour = Math.max(0.12, Math.min(0.34, 0.22 + edge * 0.35));
    const wTwo = 0.12;
    const wOne = 0.22;
    const r = Math.random();

    if (r < wWicket) {
      wickets++;
      tokens.push('W');
      if (wickets < 2 && nextIdx < batters.length) {
        strikerIdx = nextIdx++;
      }
    } else if (r < wWicket + wSix) {
      runs += 6;
      tokens.push('6');
    } else if (r < wWicket + wSix + wFour) {
      runs += 4;
      tokens.push('4');
    } else if (r < wWicket + wSix + wFour + wTwo) {
      runs += 2;
      tokens.push('2');
    } else if (r < wWicket + wSix + wFour + wTwo + wOne) {
      runs += 1;
      tokens.push('1');
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    } else {
      tokens.push('•');
    }
  }

  return {
    battingCode: opts.batTeam.code,
    battingEmoji: opts.batTeam.emoji,
    bowlingCode: opts.bowlTeam.code,
    bowlerName: deathBowler?.name || 'Death Specialist',
    battersUsed: Array.from(usedNames),
    runs,
    wickets,
    tokens,
  };
}

export function simulateSuperOverDuel(
  homeTeam: TeamInput,
  awayTeam: TeamInput,
  pitchOverride?: PitchType
): {
  embed: EmbedBuilder;
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const pitchType = pitchOverride || (homeTeam.homePitchType as PitchType) || 'BALANCED';
  const pitchInfo = PITCH_DESCRIPTIONS[pitchType] || PITCH_DESCRIPTIONS.BALANCED;

  const first = Math.random() < 0.5 ? homeTeam : awayTeam;
  const second = first.id === homeTeam.id ? awayTeam : homeTeam;

  let inn1 = playSingleTeamSuperOver({ batTeam: first, bowlTeam: second, pitchType, targetRuns: null });
  let inn2 = playSingleTeamSuperOver({ batTeam: second, bowlTeam: first, pitchType, targetRuns: inn1.runs + 1 });
  let note = '';
  if (inn1.runs === inn2.runs) {
    note = '\n⚡ *Boundary count tiebreaker applied cleanly!*';
    const b1 = inn1.tokens.filter((t) => t === '4' || t === '6').length;
    const b2 = inn2.tokens.filter((t) => t === '4' || t === '6').length;
    if (b2 > b1 || (b2 === b1 && Math.random() < 0.5)) {
      inn2 = { ...inn2, runs: inn2.runs + 1 };
    } else {
      inn1 = { ...inn1, runs: inn1.runs + 1 };
    }
  }

  const winner = inn1.runs > inn2.runs ? first : second;
  const loser = winner.id === first.id ? second : first;
  const margin =
    winner.id === second.id
      ? `chased ${inn1.runs + 1} with **${Math.max(0, 6 - inn2.tokens.length)} ball(s)** left`
      : `defended by **${inn1.runs - inn2.runs} run(s)**`;

  const formatLine = (inn: SuperOverInnings) =>
    `${inn.battingEmoji} **${inn.battingCode}: ${inn.runs}/${inn.wickets}** *(Bat: ${inn.battersUsed.join(', ')} vs **${inn.bowlerName}**)*\n` +
    `┗ \`${inn.tokens.map((t) => `[${t}]`).join(' ')}\``;

  const embed = new EmbedBuilder()
    .setColor(winner.colorHex as `#${string}`)
    .setTitle(`⚡ SUPER OVER DUEL | ${homeTeam.emoji} ${homeTeam.code} vs ${awayTeam.emoji} ${awayTeam.code}`)
    .setDescription(
      [
        `🏟️ **${homeTeam.homeVenue}** • ${pitchInfo.emoji} ${pitchInfo.label}`,
        `🏆 **${winner.emoji} ${winner.name} ${margin}!** vs ${loser.code}${note}`,
        '',
        formatLine(inn1),
        '',
        formatLine(inn2),
      ].join('\n')
    )
    .setFooter({ text: 'Instant 1-Over Thriller • Uses real XI batters, death bowlers & active pitch!' })
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`sobtn:rematch:${homeTeam.code}:${awayTeam.code}:${pitchType}`)
      .setLabel('⚡ Play Super Over Again')
      .setStyle(ButtonStyle.Primary)
  );

  return { embed, components: [row] };
}

export async function claimDailyCoins(guildId: string, userId: string): Promise<{
  success: boolean;
  message: string;
}> {
  const wallet = await getOrCreatePredictionWallet(guildId, userId);
  const now = new Date();
  if (wallet.lastDailyAt) {
    const elapsed = now.getTime() - wallet.lastDailyAt.getTime();
    if (elapsed < DAILY_COOLDOWN_MS) {
      const nextUnix = Math.floor((wallet.lastDailyAt.getTime() + DAILY_COOLDOWN_MS) / 1000);
      return {
        success: false,
        message: `⏳ You already claimed today's allowance! Next **Daily Streak Check-In** opens <t:${nextUnix}:R> *(Current Streak: **🔥 ${wallet.dailyStreak}d**)*.`,
      };
    }
  }

  // Keep streak if claimed within 48h, otherwise reset to 1
  const withinStreakWindow =
    wallet.lastDailyAt && now.getTime() - wallet.lastDailyAt.getTime() <= 48 * 60 * 60 * 1000;
  const nextStreak = withinStreakWindow ? wallet.dailyStreak + 1 : 1;
  const streakBonus = Math.min(DAILY_MAX_STREAK_BONUS, Math.max(0, nextStreak - 1) * DAILY_STREAK_STEP_COINS);
  const totalCoins = DAILY_BASE_COINS + streakBonus;

  const updated = await prisma.predictionWallet.update({
    where: { id: wallet.id },
    data: {
      balance: { increment: BigInt(totalCoins) },
      lastDailyAt: now,
      dailyStreak: nextStreak,
    },
  });

  return {
    success: true,
    message:
      `🎁 **Daily Franchise Allowance Claimed!**\n` +
      `• **Reward:** **+${totalCoins.toLocaleString()}** Prediction Coins *(Base ${DAILY_BASE_COINS.toLocaleString()} + Streak Bonus ${streakBonus.toLocaleString()})*\n` +
      `• **Streak:** 🔥 **${nextStreak} Day${nextStreak === 1 ? '' : 's'}**\n` +
      `• **New Balance:** 🪙 **${updated.balance.toLocaleString()}** coins *(use with \`/predict\` or \`-challenge\`!)*`,
  };
}

export async function buildPredictionLeaderboardEmbed(guildId: string): Promise<EmbedBuilder> {
  const top = await prisma.predictionWallet.findMany({
    where: { guildId },
    orderBy: [{ balance: 'desc' }, { totalWon: 'desc' }],
    take: 15,
  });

  const lines =
    top.length > 0
      ? top.map(
          (w, idx) =>
            `**${idx + 1}.** <@${w.userId}> — 🪙 **${w.balance.toLocaleString()}** *(Won ${w.totalWon.toLocaleString()} • 🔥 ${w.dailyStreak}d • 🧠 ${w.quizCorrect})*`
        )
      : ['*No wallets created yet — claim `/daily` or place a `/predict` slip!*'];

  return new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle('🪙 CricVerse Prediction Coins Leaderboard')
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Earn free coins with /daily, /quiz, /predict, and /challenge scrimmages!' });
}

const STATIC_QUIZ_BANK: Array<{
  q: string;
  choices: [string, string, string, string];
  ans: number;
  why: string;
}> = [
  {
    q: 'In CricVerse, what is the maximum number of Overseas players allowed in the Starting XI before Impact Sub?',
    choices: ['3 Overseas', '4 Overseas', '5 Overseas', 'Unlimited'],
    ans: 1,
    why: 'Starting XIs allow max 4 Overseas players; a 5th Overseas may enter only as the 1 Impact Player!',
  },
  {
    q: 'What is the maximum retention price allowed per retained core player in CricVerse Mega Retentions?',
    choices: ['₹15.00 Cr', '₹16.50 Cr', '₹18.00 Cr', '₹20.00 Cr'],
    ans: 2,
    why: 'Single retentions are capped strictly at ₹18.00 Cr (1800L) across all IPL cores.',
  },
  {
    q: 'In IPL/CricVerse Powerplay (Overs 1–6), how many fielders are permitted outside the 30-yard circle?',
    choices: ['Max 2 fielders', 'Max 3 fielders', 'Max 4 fielders', 'Max 5 fielders'],
    ans: 0,
    why: 'Only 2 fielders are permitted outside the circle during Powerplay overs 1–6.',
  },
  {
    q: 'How many RTM cards can a franchise earn if it retains 0 core players?',
    choices: ['Up to 3 RTMs', 'Up to 4 RTMs', 'Up to 5 RTMs', '10 RTMs'],
    ans: 2,
    why: 'Total Retention + RTM allowance is 5 slots (3 Capped IND, 1 Overseas, 1 Uncapped IND), except KTK & RPS.',
  },
  {
    q: 'Which two expansion franchises pick from Unassigned Pools instead of Retentions / RTMs?',
    choices: ['GT & LSG', 'KTK & RPS', 'DC & PBKS', 'RR & SRH'],
    ans: 1,
    why: 'Kochi Tuskers Kerala (KTK) and Rising Pune Supergiant (RPS) build their core from Unassigned Pools with 0 RTMs.',
  },
];

export async function createCricketQuizPayload() {
  const sample = await prisma.cricketPlayer.findMany({
    where: { auctionSet: { not: ICON_AUCTION_SET }, overallRating: { gte: 78 } },
    take: 40,
    select: {
      name: true,
      country: true,
      overallRating: true,
      battingOvr: true,
      bowlingOvr: true,
      basePriceLakhs: true,
      isOverseas: true,
    },
  });

  let question = '';
  let options: [string, string, string, string] = ['', '', '', ''];
  let correctIdx = 0;
  let explanation = '';

  const useStatDuel = sample.length >= 8 && Math.random() < 0.72;
  if (useStatDuel) {
    const shuffled = [...sample].sort(() => Math.random() - 0.5).slice(0, 4);
    const mode = Math.floor(Math.random() * 3);
    if (mode === 0) {
      const sorted = [...shuffled].sort((a, b) => b.overallRating - a.overallRating);
      if (sorted[0].overallRating > sorted[1].overallRating) {
        question = '📊 **Scouting Check:** Which of these players holds the **HIGHEST Overall Rating (OVR)** in CricVerse?';
        options = shuffled.map((p) => p.name) as [string, string, string, string];
        correctIdx = shuffled.findIndex((p) => p.name === sorted[0].name);
        explanation = `${sorted[0].name} leads this group with **${sorted[0].overallRating} OVR**!`;
      }
    } else if (mode === 1) {
      const sorted = [...shuffled].sort((a, b) => b.battingOvr - a.battingOvr);
      if (sorted[0].battingOvr > sorted[1].battingOvr) {
        question = '🏏 **Batting Rating Duel:** Which player has the **HIGHEST Batting OVR (BAT)**?';
        options = shuffled.map((p) => p.name) as [string, string, string, string];
        correctIdx = shuffled.findIndex((p) => p.name === sorted[0].name);
        explanation = `${sorted[0].name} tops them with **${sorted[0].battingOvr} BAT OVR**!`;
      }
    } else {
      const sorted = [...shuffled].sort((a, b) => b.bowlingOvr - a.bowlingOvr);
      if (sorted[0].bowlingOvr > sorted[1].bowlingOvr) {
        question = '🎯 **Bowling Rating Duel:** Which player has the **HIGHEST Bowling OVR (BWL)**?';
        options = shuffled.map((p) => p.name) as [string, string, string, string];
        correctIdx = shuffled.findIndex((p) => p.name === sorted[0].name);
        explanation = `${sorted[0].name} leads with **${sorted[0].bowlingOvr} BWL OVR**!`;
      }
    }
  }

  if (!question) {
    const pick = STATIC_QUIZ_BANK[Math.floor(Math.random() * STATIC_QUIZ_BANK.length)];
    question = `🧠 **IPL Tactics Trivia:** ${pick.q}`;
    options = pick.choices;
    correctIdx = pick.ans;
    explanation = pick.why;
  }

  const quizId = `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const entry: ActiveQuizEntry = {
    id: quizId,
    question,
    options,
    correctIdx,
    explanation,
    answeredBy: new Set(),
    expiresAt: Date.now() + 60_000,
  };
  setBoundedMapEntry(activeQuizzes, quizId, entry, MAX_QUIZ_CACHE);

  const labels = ['A', 'B', 'C', 'D'];
  const embed = new EmbedBuilder()
    .setColor('#38BDF8')
    .setTitle('🧠 CricVerse Live Cricket Quiz')
    .setDescription(
      `${question}\n\n` +
        options.map((o, i) => `**${labels[i]}.** ${o}`).join('\n') +
        `\n\n🪙 **Reward:** **+${QUIZ_REWARD_COINS} Coins** for the **first correct answer**! *(Closes <t:${Math.floor(entry.expiresAt / 1000)}:R>)*`
    );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    options.map((_, i) =>
      new ButtonBuilder()
        .setCustomId(`quizbtn:${quizId}:${i}`)
        .setLabel(`${labels[i]}`)
        .setStyle(ButtonStyle.Primary)
    )
  );

  return { embeds: [embed], components: [row] };
}

export async function handleQuizButtonPress(opts: {
  quizId: string;
  choiceIdx: number;
  guildId: string;
  userId: string;
}): Promise<{
  ephemeralReply: string;
  solvedUpdate?: { embeds: EmbedBuilder[]; components: any[] };
}> {
  const quiz = activeQuizzes.get(opts.quizId);
  if (!quiz || Date.now() > quiz.expiresAt || quiz.solvedWinnerId) {
    return {
      ephemeralReply: quiz?.solvedWinnerId
        ? `⌛ Already solved by <@${quiz.solvedWinnerId}>! Run \`/quiz\` for a fresh question.`
        : '⌛ This quiz expired! Run `/quiz` (`-quiz`) for a fresh question.',
    };
  }
  if (quiz.answeredBy.has(opts.userId)) {
    return { ephemeralReply: '✋ You already guessed on this question — wait for the next `/quiz`!' };
  }
  quiz.answeredBy.add(opts.userId);

  if (opts.choiceIdx !== quiz.correctIdx) {
    return { ephemeralReply: `❌ Wrong pick! **Correct was Option ${['A', 'B', 'C', 'D'][quiz.correctIdx]}** (${quiz.options[quiz.correctIdx]}). Wait for someone else or start a new \`/quiz\`!` };
  }

  quiz.solvedWinnerId = opts.userId;

  const cooldownKey = `${opts.guildId}:${opts.userId}`;
  const now = Date.now();
  const nextRewardAt = quizUserCooldownCache.get(cooldownKey) ?? 0;
  let rewardText = '';

  if (now >= nextRewardAt) {
    setBoundedMapEntry(quizUserCooldownCache, cooldownKey, now + QUIZ_REWARD_COOLDOWN_MS, MAX_REWARD_COOLDOWN_CACHE);
    const wallet = await getOrCreatePredictionWallet(opts.guildId, opts.userId);
    const updated = await prisma.predictionWallet.update({
      where: { id: wallet.id },
      data: {
        balance: { increment: BigInt(QUIZ_REWARD_COINS) },
        quizCorrect: { increment: 1 },
        lastQuizAt: new Date(),
      },
    });
    rewardText = `🪙 Awarded **+${QUIZ_REWARD_COINS} Coins** *(Balance: **${updated.balance.toLocaleString()}**)*!`;
  } else {
    const waitMin = Math.max(1, Math.ceil((nextRewardAt - now) / 60000));
    rewardText = `✅ Correct! *(Coin reward on ${waitMin}m cooldown to keep wallets fair)*`;
  }

  const labels = ['A', 'B', 'C', 'D'];
  const solvedEmbed = new EmbedBuilder()
    .setColor('#22C55E')
    .setTitle('🧠 CricVerse Quiz — Solved!')
    .setDescription(
      `${quiz.question}\n\n` +
        `🏆 **Winner:** <@${opts.userId}> picked **${labels[quiz.correctIdx]}. ${quiz.options[quiz.correctIdx]}**!\n` +
        `💡 *${quiz.explanation}*\n` +
        rewardText
    );

  const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    quiz.options.map((_, i) =>
      new ButtonBuilder()
        .setCustomId(`quizbtn_done_${i}`)
        .setLabel(`${labels[i]}`)
        .setStyle(i === quiz.correctIdx ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(true)
    )
  );

  return {
    ephemeralReply: `🎉 Correct! ${rewardText}`,
    solvedUpdate: { embeds: [solvedEmbed], components: [disabledRow] },
  };
}

export async function createFriendlyChallenge(opts: {
  seasonId: string;
  guildId: string;
  channelId: string;
  challengerUserId: string;
  opponentArg: string;
  wagerCoins?: number;
  pitchOverride?: PitchType;
}): Promise<{
  success: boolean;
  message?: string;
  payload?: { content?: string; embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[]; allowedMentions?: any };
}> {
  const oppCode = resolveTeamCode(opts.opponentArg);
  if (!oppCode) {
    return { success: false, message: `❌ Unknown opponent franchise \`${opts.opponentArg}\`.` };
  }
  const wager = Math.max(0, Math.min(50000, Math.round(opts.wagerCoins || 0)));

  const teams = await prisma.franchiseTeam.findMany({
    where: { seasonId: opts.seasonId },
    include: { roster: { select: { id: true } } },
  });
  const challengerTeam = teams.find(
    (t) =>
      t.managerId === opts.challengerUserId ||
      t.assistantId === opts.challengerUserId ||
      (t.coManagersJson && t.coManagersJson.includes(opts.challengerUserId))
  );
  if (!challengerTeam) {
    return { success: false, message: '❌ Only a registered Franchise Manager / Co-Manager can issue team challenges!' };
  }
  const defenderTeam = teams.find((t) => t.code === oppCode);
  if (!defenderTeam || defenderTeam.id === challengerTeam.id) {
    return { success: false, message: '❌ Choose a different opposing franchise to challenge.' };
  }
  if (challengerTeam.roster.length < 7 || defenderTeam.roster.length < 7) {
    return {
      success: false,
      message: `❌ Both squads need at least 7 players for a Scrimmage Challenge (${challengerTeam.code}: ${challengerTeam.roster.length}, ${defenderTeam.code}: ${defenderTeam.roster.length}).`,
    };
  }

  if (wager > 0) {
    const wallet = await getOrCreatePredictionWallet(opts.guildId, opts.challengerUserId);
    if (wallet.balance < BigInt(wager)) {
      return {
        success: false,
        message: `❌ Insufficient Prediction Coins for **${wager.toLocaleString()}** wager (Balance: **${wallet.balance.toLocaleString()}**).`,
      };
    }
  }

  const pitchType = opts.pitchOverride || (defenderTeam.homePitchType as PitchType) || 'BALANCED';
  const pitchInfo = PITCH_DESCRIPTIONS[pitchType] || PITCH_DESCRIPTIONS.BALANCED;
  const challId = `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const expiresAt = Date.now() + CHALLENGE_TTL_MS;

  const entry: FriendlyChallengeEntry = {
    id: challId,
    seasonId: opts.seasonId,
    guildId: opts.guildId,
    channelId: opts.channelId,
    challengerUserId: opts.challengerUserId,
    challengerTeamId: challengerTeam.id,
    challengerTeamCode: challengerTeam.code,
    challengerTeamName: challengerTeam.name,
    challengerTeamEmoji: challengerTeam.emoji,
    defenderTeamId: defenderTeam.id,
    defenderTeamCode: defenderTeam.code,
    defenderTeamName: defenderTeam.name,
    defenderTeamEmoji: defenderTeam.emoji,
    defenderManagerId: defenderTeam.managerId,
    wagerCoins: wager,
    pitchType,
    resolved: false,
    expiresAt,
  };
  setBoundedMapEntry(activeChallenges, challId, entry, MAX_CHALLENGE_CACHE);

  const embed = new EmbedBuilder()
    .setColor(challengerTeam.colorHex as `#${string}`)
    .setTitle(`⚔️ SCRIMMAGE CHALLENGE | ${challengerTeam.emoji} ${challengerTeam.code} vs ${defenderTeam.emoji} ${defenderTeam.code}`)
    .setDescription(
      [
        `<@${opts.challengerUserId}> (${challengerTeam.emoji} **${challengerTeam.name}**) challenges ${defenderTeam.emoji} **${defenderTeam.name}** to an instant **Fast-Sim Scrimmage**!`,
        `• **Venue & Pitch:** 🏟️ ${defenderTeam.homeVenue} (${pitchInfo.emoji} ${pitchInfo.label})`,
        `• **Stakes:** ${wager > 0 ? `🪙 **${wager.toLocaleString()} Coins** per side (Winner takes **${(wager * 2).toLocaleString()}**!)` : '🏆 Friendly Bragging Rights *(Uses active Tactics Presets!)*'}`,
        `• **Expires:** <t:${Math.floor(expiresAt / 1000)}:R>`,
      ].join('\n')
    );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`challbtn:accept:${challId}`)
      .setLabel(`Accept Scrimmage (${defenderTeam.code})`)
      .setEmoji('⚔️')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`challbtn:decline:${challId}`)
      .setLabel('Decline')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger)
  );

  const mentionTarget = defenderTeam.managerId ? `<@${defenderTeam.managerId}> ` : '';
  return {
    success: true,
    payload: {
      content: `${mentionTarget}⚔️ **Scrimmage Challenge Issued!**`,
      embeds: [embed],
      components: [row],
      allowedMentions: defenderTeam.managerId ? { users: [defenderTeam.managerId] } : undefined,
    },
  };
}

export async function respondToFriendlyChallenge(opts: {
  challengeId: string;
  action: 'accept' | 'decline';
  actorUserId: string;
  guildId: string;
  isAdmin: boolean;
  buildBaseResultEmbed: (args: {
    matchLabel: string;
    homeTeam: TeamInput;
    awayTeam: TeamInput;
    venue: string;
    sim: SimulatedMatchResult;
  }) => EmbedBuilder;
}): Promise<{
  ephemeralError?: string;
  updatePayload?: { content?: string; embeds: EmbedBuilder[]; components: any[] };
}> {
  const entry = activeChallenges.get(opts.challengeId);
  if (!entry || Date.now() > entry.expiresAt || entry.resolved) {
    return { ephemeralError: '⌛ This scrimmage challenge has already expired or finished.' };
  }

  const defTeamFull = await prisma.franchiseTeam.findUnique({
    where: { id: entry.defenderTeamId },
    include: { roster: { include: { player: true } } },
  });
  const chalTeamFull = await prisma.franchiseTeam.findUnique({
    where: { id: entry.challengerTeamId },
    include: { roster: { include: { player: true } } },
  });
  if (!defTeamFull || !chalTeamFull) {
    return { ephemeralError: '❌ Could not load both teams.' };
  }

  const isDefenderStaff =
    opts.isAdmin ||
    defTeamFull.managerId === opts.actorUserId ||
    defTeamFull.assistantId === opts.actorUserId ||
    Boolean(defTeamFull.coManagersJson && defTeamFull.coManagersJson.includes(opts.actorUserId));

  if (opts.action === 'decline') {
    if (!isDefenderStaff && opts.actorUserId !== entry.challengerUserId) {
      return { ephemeralError: `❌ Only **${defTeamFull.code}**'s manager (or challenger) can cancel/decline.` };
    }
    entry.resolved = true;
    return {
      updatePayload: {
        content: `❎ **${defTeamFull.code}** declined the scrimmage challenge.`,
        embeds: [],
        components: [],
      },
    };
  }

  if (!isDefenderStaff) {
    return { ephemeralError: `❌ Only **${defTeamFull.code}**'s Manager / Co-Manager can accept this challenge!` };
  }

  if (opts.actorUserId === entry.challengerUserId && entry.wagerCoins > 0) {
    return { ephemeralError: '❌ Same user cannot wager against themselves — set wager to 0 for solo testing.' };
  }

  // Verify coins for both wallets upfront if wager > 0
  let wagerNote = '';
  if (entry.wagerCoins > 0) {
    const [wChal, wDef] = await Promise.all([
      getOrCreatePredictionWallet(opts.guildId, entry.challengerUserId),
      getOrCreatePredictionWallet(opts.guildId, opts.actorUserId),
    ]);
    const stakeBig = BigInt(entry.wagerCoins);
    if (wChal.balance < stakeBig) {
      entry.resolved = true;
      return { ephemeralError: `❌ Challenger no longer has **${entry.wagerCoins.toLocaleString()}** coins to cover the wager.` };
    }
    if (wDef.balance < stakeBig) {
      return { ephemeralError: `❌ You need **${entry.wagerCoins.toLocaleString()}** Prediction Coins to accept this wager.` };
    }
  }

  entry.resolved = true;

  const sim = simulateT20Match({
    homeTeam: defTeamFull as TeamInput,
    awayTeam: chalTeamFull as TeamInput,
    pitchType: entry.pitchType,
  });

  if (entry.wagerCoins > 0) {
    const winnerUserId = sim.winnerTeamId === entry.challengerTeamId ? entry.challengerUserId : opts.actorUserId;
    const loserUserId = winnerUserId === entry.challengerUserId ? opts.actorUserId : entry.challengerUserId;
    const stakeBig = BigInt(entry.wagerCoins);
    await prisma.$transaction([
      prisma.predictionWallet.update({
        where: { guildId_userId: { guildId: opts.guildId, userId: winnerUserId } },
        data: { balance: { increment: stakeBig }, totalWon: { increment: stakeBig } },
      }),
      prisma.predictionWallet.update({
        where: { guildId_userId: { guildId: opts.guildId, userId: loserUserId } },
        data: { balance: { decrement: stakeBig }, totalLost: { increment: stakeBig } },
      }),
    ]);
    wagerNote = `\n🪙 **Scrimmage Pot Won:** <@${winnerUserId}> took **+${entry.wagerCoins.toLocaleString()}** coins off <@${loserUserId}>!`;
  }

  const baseEmbed = opts.buildBaseResultEmbed({
    matchLabel: 'MANAGER SCRIMMAGE DUEL',
    homeTeam: defTeamFull as TeamInput,
    awayTeam: chalTeamFull as TeamInput,
    venue: defTeamFull.homeVenue,
    sim,
  });
  const upgraded = enhanceFriendlyEmbedWithTurningPoints({
    embed: baseEmbed,
    homeTeam: defTeamFull as TeamInput,
    awayTeam: chalTeamFull as TeamInput,
    sim,
    matchLabel: 'MANAGER SCRIMMAGE DUEL',
  });

  const analyzeOnlyRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`frbtn:analyze:${upgraded.cacheId}`)
      .setLabel('🔬 Match Analyzer (Debrief)')
      .setStyle(ButtonStyle.Success)
  );

  return {
    updatePayload: {
      content: `⚔️ **Scrimmage Complete!**${wagerNote}`,
      embeds: [upgraded.embed],
      components: [analyzeOnlyRow],
    },
  };
}

export function formatPitchShortLabel(pitchType?: string): string {
  if (!pitchType) return 'Balanced';
  return PITCH_DESCRIPTIONS[pitchType as PitchType]?.label || pitchType;
}

export function buildMatchLabelWithWagerPreview(coins: number): string {
  return coins > 0 ? `${formatLakhs(coins)} coins` : 'Friendly';
}
