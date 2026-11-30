/** A usage figure Convex reports, in words: a dollar amount as money, any other with its unit. */
export const usageFigureInWords = ({ unit, currentMonth }: { readonly unit: string; readonly currentMonth: number }): string =>
  unit === "dollars" ? `$${currentMonth.toFixed(2)}` : `${currentMonth.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}`;
