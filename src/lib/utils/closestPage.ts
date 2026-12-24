// Which page someone meant with an address that does not exist.

export type AppPage = {
  name: string;
  /** What the error page sets as large as the screen */
  word: string;
  href:
    | "/"
    | "/budgets"
    | "/reports"
    | "/settings"
    | "/auth/login"
    | "/auth/register";
  /** Words in an address that lead to it */
  alike: string[];
};

// The first one is for an address that resembles none of them
const SIGNED_IN: AppPage[] = [
  {
    name: "Month",
    word: "MONTH",
    href: "/",
    alike: ["month", "home", "dashboard", "transactions", "expenses"],
  },
  {
    name: "Budgets",
    word: "BUDGETS",
    href: "/budgets",
    alike: ["budgets", "limits"],
  },
  {
    name: "Reports",
    word: "REPORTS",
    href: "/reports",
    alike: ["reports", "insights", "trends"],
  },
  {
    name: "Settings",
    word: "SETTINGS",
    href: "/settings",
    alike: ["settings", "profile", "account"],
  },
];

const SIGNED_OUT: AppPage[] = [
  { name: "Home", word: "HOME", href: "/", alike: ["home", "landing"] },
  {
    name: "Sign in",
    word: "SIGN IN",
    href: "/auth/login",
    alike: ["login", "signin"],
  },
  {
    name: "Create account",
    word: "CREATE",
    href: "/auth/register",
    alike: ["register", "signup"],
  },
];

const ALIKE_ENOUGH = 0.55;

/** Letters to add, drop, change or swap with their neighbour to get from a to b */
function distance(a: string, b: string) {
  let older: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        last[j] + 1,
        row[j - 1] + 1,
        last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    older = last;
    last = row;
  }
  return last[b.length];
}

/** The page at exactly this address */
export const pageAt = (path: string) =>
  [...SIGNED_IN, ...SIGNED_OUT].find((page) => page.href === path);

/** The page an address resembles most. `close` is false when it resembles none. */
export function closestPage(path: string, signedIn: boolean) {
  const pages = signedIn ? SIGNED_IN : SIGNED_OUT;
  let best = { page: pages[0], likeness: 0 };
  for (const part of path
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean)) {
    for (const page of pages) {
      for (const word of page.alike) {
        const likeness =
          1 - distance(part, word) / Math.max(part.length, word.length);
        if (likeness > best.likeness) best = { page, likeness };
      }
    }
  }
  return best.likeness >= ALIKE_ENOUGH
    ? { page: best.page, close: true }
    : { page: pages[0], close: false };
}

/** The longest word of an address, in capitals and short enough to set large */
export const typedWord = (path: string) =>
  (path.toUpperCase().match(/[A-Z0-9]+/g) ?? [])
    .filter((part) => part !== "AUTH")
    .reduce(
      (longest, part) => (part.length > longest.length ? part : longest),
      "",
    )
    .slice(0, 16);
