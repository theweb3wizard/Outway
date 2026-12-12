export function amountToAtomic(value: string, decimals: number): string;
export function atomicToAmount(rawAmount: string, decimals: number, maxFractionDigits?: number): string;
export function percentOfAtomic(rawAmount: string, percentage: number): string;
export function differencePercent(inputAtomic: string, outputAtomic: string): number | null;
