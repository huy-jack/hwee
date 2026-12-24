/**
 * The public half of each key that can sign a release. `npm run release:key` makes a key and adds its public half here.
 * With an empty list no release is trusted, so nobody gets an update from the page.
 * A new key: add it here in a release that the old one still signs, and take the old one out later.
 */
export const KEYS: readonly string[] = [
  "MCowBQYDK2VwAyEA2qpxgpoEkStUW278jXAtkiyu1f+WVV8TXZqbnYmf9EI=",
];
