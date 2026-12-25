import type { DetailedHTMLProps, HTMLAttributes } from "react";

type Bias = "past" | "future";
type Order = "dmy" | "mdy";

declare const QuickDate: {
  parse(text: string, opt?: { today?: Date; bias?: Bias; order?: Order }): { date: Date; alt: Date | null } | null;
  show(d: Date): string;
  distance(d: Date, today?: Date): string;
  iso(d: Date): string;
  fromIso(s: string): Date | null;
  addDays(d: Date, n: number): Date;
  addMonths(d: Date, n: number): Date;
  MONTHS: string[];
};
export default QuickDate;

export interface QuickDateElement extends HTMLElement {
  value: string;
  text: string;
  readonly box: HTMLInputElement;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "quick-date": DetailedHTMLProps<HTMLAttributes<QuickDateElement>, QuickDateElement> & {
        BIAS?: Bias;
        label?: string;
      };
    }
  }
}
