const BANNED = ["đụ", "địt", "đm", "dm", "vcl", "vkl", "cặc", "lồn", "fuck", "shit", "bitch"];

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Letter-aware boundaries so short words ("dm") do not hit inside normal words.
const PATTERN = new RegExp(`(?<![\\p{L}\\p{N}])(?:${BANNED.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu");

/** Replaces banned words with `***`, case-insensitively. */
export const censor = (text: string): string => text.replace(PATTERN, "***");
