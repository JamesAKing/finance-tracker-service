export type Clock = { today(userId: string): Temporal.PlainDate };

export const utcClock: Clock = {
  today: () => Temporal.Now.plainDateISO("UTC"),
};

export function fixedClock(date: string): Clock {
  return { today: () => Temporal.PlainDate.from(date) };
}
