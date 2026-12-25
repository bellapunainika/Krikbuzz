export type Ball = {
  type: 'ball'; seq: number; game: number; innings: 1 | 2; over: number; ball: number;
  batter: string; bowler: string; team: string;
  runs: number; extra: 'wide' | 'noball' | null; wicket: string | null; angle: number;
};
export const TEAMS = [
  { name: 'India', players: ['Rohit Sharma','Shubman Gill','Virat Kohli','Shreyas Iyer','KL Rahul','Suryakumar Yadav','Ravindra Jadeja','Mohammed Shami','Jasprit Bumrah','Kuldeep Yadav','Mohammed Siraj'] },
  { name: 'Australia', players: ['Travis Head','David Warner','Mitchell Marsh','Steve Smith','Marnus Labuschagne','Josh Inglis','Glenn Maxwell','Mitchell Starc','Pat Cummins','Adam Zampa','Josh Hazlewood'] },
];
const legal = (b: Ball) => b.extra === null;
export const total = (b: Ball) => b.runs + (b.extra ? 1 : 0);

export function summarize(balls: Ball[]) {
  const runs = balls.reduce((s, b) => s + total(b), 0);
  const wickets = balls.filter(b => b.wicket).length;
  const n = balls.filter(legal).length;
  return { runs, wickets, legalBalls: n, overs: `${Math.floor(n / 6)}.${n % 6}`,
    runRate: n ? Number(((runs * 6) / n).toFixed(2)) : 0 };
}

/** Builds the next ball from the current game's balls, so a restart resumes correctly. */
export function nextBall(game: Ball[], seq: number, rand = Math.random): Ball {
  let gameNo = game.at(-1)?.game ?? 1;
  let innings: 1 | 2 = game.at(-1)?.innings ?? 1;
  let cur = game.filter(b => b.innings === innings);
  const s = summarize(cur);
  const target = innings === 2 ? summarize(game.filter(b => b.innings === 1)).runs + 1 : Infinity;
  if (s.legalBalls >= 120 || s.wickets >= 10 || s.runs >= target) {
    if (innings === 1) innings = 2; else { gameNo++; innings = 1; }
    cur = [];
  }
  let striker = 0, other = 1, incoming = 2, n = 0;
  for (const b of cur) {
    if (b.wicket) striker = incoming++;
    else if (b.runs % 2) [striker, other] = [other, striker];
    if (legal(b) && ++n % 6 === 0) [striker, other] = [other, striker];
  }
  const bat = TEAMS[innings - 1], bowl = TEAMS[2 - innings];
  const over = Math.floor(n / 6) + 1;
  const r = rand();
  const extra = r < 0.03 ? 'wide' : r < 0.04 ? 'noball' : null;
  const wicket = !extra && rand() < 0.05 ? ['bowled','caught','lbw'][Math.floor(rand() * 3)] : null;
  const q = rand();
  const runs = wicket || extra ? 0 : q < 0.34 ? 0 : q < 0.72 ? 1 : q < 0.81 ? 2 : q < 0.82 ? 3 : q < 0.94 ? 4 : 6;
  return { type: 'ball', seq, game: gameNo, innings, over, ball: (n % 6) + 1,
    batter: bat.players[striker], bowler: bowl.players[10 - ((over - 1) % 5)], team: bat.name,
    runs, extra, wicket, angle: Math.floor(rand() * 360) };
}
