// Control styles the dispatch screens share with the rest of the staff pages.
export const PRIMARY =
  "px-3 py-1.5 rounded-lg bg-primary-container text-deep-navy text-xs font-bold border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all disabled:opacity-50";
export const SECONDARY =
  "px-3 py-1.5 rounded-lg border-2 border-deep-navy/20 text-xs font-semibold text-deep-navy hover:border-deep-navy disabled:opacity-50";
export const FIELD =
  "w-full h-10 px-3 border-2 border-deep-navy/20 rounded-lg bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none";
export const CARD = "border-2 border-deep-navy rounded-xl bg-surface-container-lowest";
export const chip = (on: boolean) =>
  `px-3 py-1 rounded-full text-xs font-semibold border-2 transition-colors ${
    on ? "bg-deep-navy text-white border-deep-navy" : "bg-white text-deep-navy border-deep-navy/15 hover:border-deep-navy/40"
  }`;
