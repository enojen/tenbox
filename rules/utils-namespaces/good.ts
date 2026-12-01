const MS_PER_SECOND = 1000;

export const strings = {
  isWholeNumber: (text: string): boolean => /^[0-9]+$/.test(text),
};

export const durations = { MS_PER_SECOND };

export type Minutes = number;

export interface Checked<T> {
  ok: true;
  value: T;
}

export type Check<T> = Checked<T> | null;
