<script lang="ts">
  import { onMount } from "svelte";
  import { onNavigate } from "$app/navigation";
  import { resolve } from "$app/paths";
  import AppName from "$lib/components/AppName.svelte";
  import BigFigure from "$lib/components/BigFigure.svelte";
  import MonthCalendar from "$lib/components/MonthCalendar.svelte";
  import { displayFontReady, loadMotion, motion } from "$lib/utils/elasticType";

  // The first page of a visitor: the app's own calendar with a made-up month
  // that fills itself in, day after day. After that it can be tapped and
  // dragged like the real one.

  const MONTH = "2026-12";
  // Outside the month, so no date is marked as today
  const AFTER = "2027-01-01";
  const SAMPLE: Record<number, [what: string, least: number, most: number]> = {
    1: ["Home internet", 280000, 450000],
    2: ["Nasi padang", 20000, 35000],
    4: ["Fuel", 30000, 75000],
    5: ["Groceries", 140000, 320000],
    6: ["Cinema", 50000, 130000],
    8: ["Electricity", 300000, 700000],
    9: ["Kopi susu", 18000, 32000],
    11: ["Lunch near campus", 20000, 45000],
    12: ["Birthday gift", 250000, 900000],
    13: ["Martabak", 30000, 70000],
    15: ["Train ticket", 60000, 180000],
    16: ["Phone plan", 75000, 200000],
    18: ["Mie ayam", 13000, 25000],
    19: ["Running shoes", 350000, 800000],
    20: ["Futsal court", 80000, 200000],
    22: ["Parking", 4000, 15000],
    23: ["Doctor visit", 150000, 400000],
    25: ["Nasi padang", 20000, 35000],
    26: ["Groceries", 140000, 320000],
    27: ["Concert ticket", 250000, 750000],
    29: ["Fuel", 30000, 75000],
    30: ["Desk lamp", 80000, 220000],
  };
  // Other amounts on every visit, so nobody takes them for their own
  const days = Array.from({ length: 31 }, (_, i) => {
    const [, least, most] = SAMPLE[i + 1] ?? ["", 0, 0];
    const spent = least + Math.random() * (most - least);
    return { spent: Math.round(spent / 1000) * 1000, income: 0 };
  });
  const TOTAL = days.reduce((sum, day) => sum + day.spent, 0);
  /** Height of the weekday names above the calendar */
  const WEEKDAYS = 18;

  const digits = (amount: number) => amount.toLocaleString("id-ID");

  let room = 0;
  let upTo = 0;
  let total = 0;
  let latest = "";
  let selected = 0;
  let dragging = false;
  let running: { kill: () => unknown } | null = null;
  let create: HTMLAnchorElement;

  $: amount = selected ? days[selected - 1].spent : total;
  $: caption = selected
    ? `${selected} December: ${SAMPLE[selected]?.[0] ?? "nothing spent"}`
    : latest || "One month of spending, in Rp";

  function finish() {
    running?.kill();
    running = null;
    upTo = days.length;
    total = TOTAL;
    latest = "";
  }

  function play() {
    const gsap = motion();
    if (!gsap) return finish();
    const timeline = gsap.timeline();
    const count = { total: 0 };
    let at = 0.35;
    let sum = 0;
    days.forEach(({ spent }, i) => {
      if (!spent) {
        at += 0.035;
        return;
      }
      sum += spent;
      timeline.call(
        () => {
          upTo = i + 1;
          latest = `${SAMPLE[i + 1][0]}, ${digits(spent)}`;
        },
        undefined,
        at,
      );
      timeline.to(
        count,
        {
          total: sum,
          duration: 0.13,
          ease: "none",
          onUpdate: () => (total = Math.round(count.total)),
        },
        at,
      );
      at += 0.15;
    });
    // The last date needs its 0.3 seconds to grow
    timeline.call(finish, undefined, at + 0.3);
    running = timeline;
  }

  function pick(event: CustomEvent<{ day: number; dragging: boolean }>) {
    if (running) finish();
    selected = event.detail.day;
    dragging = event.detail.dragging;
  }

  // Create account grows out of its button until it fills the screen. The
  // browser keeps a picture of this page under it. Browsers without view
  // transitions change the page at once.
  onNavigate((navigation) => {
    if (
      navigation.to?.route.id !== "/auth/register" ||
      !document.startViewTransition ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const from = create.getBoundingClientRect();
    const inset = `inset(${from.top}px ${innerWidth - from.right}px ${innerHeight - from.bottom}px ${from.left}px)`;
    return new Promise<void>((mount) => {
      const transition = document.startViewTransition(async () => {
        mount();
        await navigation.complete;
      });
      transition.ready.then(
        () =>
          document.documentElement.animate(
            { clipPath: [inset, "inset(0px 0px 0px 0px)"] },
            {
              duration: 450,
              easing: "cubic-bezier(0.65, 0, 0.35, 1)",
              pseudoElement: "::view-transition-new(root)",
            },
          ),
        // Skipped by the browser: the new page is already there
        () => undefined,
      );
    });
  });

  onMount(() => {
    let left = false;
    // On a slow line the month is there at once instead of playing late
    const late = new Promise((done) => setTimeout(done, 1500));
    void displayFontReady()
      .then(() => Promise.race([loadMotion(), late]))
      .then(() => {
        if (!left) play();
      });
    return () => {
      left = true;
      running?.kill();
    };
  });
</script>

<div class="landing">
  <header>
    <p><AppName /></p>
    <p>Example, not your data</p>
  </header>

  <section class="month" aria-label="An example month">
    <p class="caption">{caption}</p>
    <BigFigure
      class="mt-1 mb-2 h-[clamp(64px,12.3svh,104px)] flex-none md:h-[clamp(90px,12.3svh,144px)] wide:h-36"
      value={digits(amount)}
      spoken="Rp {digits(selected ? amount : TOTAL)}"
      instant={dragging || running !== null}
    />
    <div class="room" bind:clientHeight={room}>
      <div class="fill">
        {#if room}
          <MonthCalendar
            month={MONTH}
            {days}
            {selected}
            {upTo}
            todayKey={AFTER}
            height={room - WEEKDAYS}
            on:pick={pick}
          />
        {/if}
      </div>
    </div>
  </section>

  <main class="words">
    <h1>The heavier the day, the more it cost.</h1>
    <!-- prettier-ignore -->
    <p>Write down what you spend and see which days it went. Works offline.</p>
    <!-- The label also tells Toast.svelte to stay above this bar on a phone -->
    <nav aria-label="Primary">
      <a
        bind:this={create}
        class="go"
        href={resolve("/auth/register")}
        data-sveltekit-preload-data>Create account</a
      >
      <a class="in" href={resolve("/auth/login")} data-sveltekit-preload-data
        >Sign in</a
      >
    </nav>
  </main>
</div>

<style>
  .landing {
    --bar: calc(68px + env(safe-area-inset-bottom, 0px));
    display: flex;
    min-height: 100svh;
    flex-direction: column;
    padding: 0 16px calc(var(--bar) + 16px);
  }

  header {
    display: flex;
    height: 52px;
    flex: none;
    align-items: center;
    justify-content: space-between;
    font-size: 15px;
  }

  .month {
    display: flex;
    min-width: 0;
    flex: 1;
    flex-direction: column;
  }

  .caption {
    overflow: hidden;
    height: 24px;
    flex: none;
    color: var(--color-ink-2);
    font-size: 15px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .room {
    position: relative;
    min-height: 250px;
    flex: 1;
  }

  .fill {
    position: absolute;
    inset: 0;
  }

  h1 {
    margin-top: 12px;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.3;
    text-wrap: balance;
  }

  .words p {
    margin-top: 4px;
    color: var(--color-ink-2);
    font-size: 15px;
    line-height: 1.4;
  }

  /* The page reads Create account first; on a phone it sits under the right thumb */
  nav {
    position: fixed;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 50;
    display: flex;
    height: var(--bar);
    flex-direction: row-reverse;
    background: var(--color-background);
  }

  nav a {
    display: flex;
    align-items: center;
    padding-bottom: env(safe-area-inset-bottom, 0px);
    font-family: var(--font-display);
    white-space: nowrap;
  }

  .go {
    width: 66%;
    flex: none;
    padding-inline: 18px;
    background: var(--color-primary);
    color: var(--color-primary-foreground);
    font-size: 21px;
    font-variation-settings:
      "wdth" 100,
      "wght" 800;
  }

  .go:hover {
    background: color-mix(in srgb, var(--color-primary) 85%, #fff);
  }

  .in {
    flex: 1;
    padding-left: 16px;
    font-size: 18px;
    font-variation-settings:
      "wdth" 70,
      "wght" 500;
  }

  /* Galaxy Fold cover (280px) */
  @media (width < 20rem) {
    header {
      font-size: 13px;
    }
  }

  @media (width <= 22rem) {
    .go {
      padding-inline: 14px;
      font-size: 19px;
      font-variation-settings:
        "wdth" 80,
        "wght" 800;
    }
  }

  @media (width >= 48rem) {
    .landing {
      padding: 0 32px 48px;
    }

    header {
      height: 72px;
    }

    h1 {
      margin-top: 20px;
      font-size: 28px;
      line-height: 1.2;
    }

    .words p {
      margin-top: 8px;
      font-size: 17px;
    }

    nav {
      position: static;
      height: 68px;
      flex-direction: row;
      gap: 28px;
      margin-top: 28px;
    }

    nav a {
      padding-bottom: 0;
    }

    .go {
      width: auto;
      flex: 0 1 280px;
    }

    .in {
      padding-left: 0;
      font-size: 21px;
      font-variation-settings:
        "wdth" 100,
        "wght" 500;
    }
  }

  /* PC and a tablet held sideways: the same two columns as Month */
  @media (width >= 70rem), (width >= 60rem) and (orientation: landscape) {
    .landing {
      display: grid;
      width: 100%;
      max-width: 1136px;
      height: max(100svh, 640px);
      margin-inline: auto;
      padding: 0 48px 56px;
      grid-template-columns: 7fr 5fr;
      grid-template-rows: 72px minmax(0, 800px);
      column-gap: 64px;
    }

    /* The label stands over the figure, not over the words */
    .month,
    .words {
      grid-row: 2;
    }

    .words {
      align-self: end;
    }

    h1 {
      font-size: clamp(34px, 3.5vw, 44px);
      letter-spacing: -0.02em;
      line-height: 1.08;
    }

    .words p {
      margin-top: 16px;
    }
  }
</style>
