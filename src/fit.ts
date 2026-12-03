// Every fit in one table: the air, per side in mm, that two printed faces need to go together the way they are meant to. The printer's
// own error (`tol`, the Printer slider: plus for one that prints fat, minus for thin) is added to every one of them, so tuning a printer
// is one number. Starting values are common FDM practice for a 0.4 mm nozzle, not measured here: print the fit coupon and adjust tol.
export const FIT = { press: 0.05, snug: 0.15, slide: 0.3, free: 0.5 } as const;
export const fit = (kind: keyof typeof FIT, tol: number) => Math.max(0, FIT[kind] + tol);
