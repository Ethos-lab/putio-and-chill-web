// startGate.ts
export const startLanded = (position: number, target: number | undefined) => target === undefined || target <= 0 || position >= target - 1;
