/** `public/look.js` is a plain script: it must run before the first paint, so it is not part of the bundle. These are its names. */
type LookKey = "scheme" | "theme" | "accent" | "font" | "code" | "size" | "codesize" | "spacing" | "width" | "lines" | "motion" | "mark";
declare const LOOK: Record<LookKey, [name: string, choices: [value: string, label: string][]]>;
declare const LOOK_DARK: string[];
declare function lookOf(key: LookKey): string;
declare function setLook(key: LookKey, value: string | null): void;
declare const lookFirst: (key: LookKey) => string;
