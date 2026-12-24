<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import {
    displayFontReady,
    fitStyle,
    loadMotion,
    motion,
    shapeFor,
  } from "$lib/utils/elasticType";

  // One word as wide and as tall as its box, in which every letter has its own
  // width. A mistyped word turns into the right one: the letters they share
  // stay, the wrong ones are squeezed out and the missing ones push in.

  export let word: string;
  /** What was typed instead */
  export let typed = "";
  /** The widths are out of order, until even() is called */
  export let uneven = false;
  export let grey = false;

  type Letter = {
    char: string;
    /** Its part of the line, before and after */
    from: number;
    to: number;
    kind: "shared" | "wrong" | "missing";
  };

  const WEIGHT = 800;
  const OUT_OF_ORDER = [1.6, 0.5, 1.2, 0.6, 1.9, 0.45, 1.35, 0.55];
  /** How much later the last letter starts than the first */
  const LATE = 0.35;

  let width = 0;
  let height = 0;
  let ready = false;
  let letters: Letter[] = [];
  const progress = { value: 0 };
  let at = 0;

  $: places = ready && width && height ? place(letters, at, width, height) : [];

  /** The part of the line of each letter when all are equally narrow */
  function parts(text: string) {
    // Every letter in one layout pass
    shapeFor(text, WEIGHT, 0, 1);
    const room = [...text].map((char) => shapeFor(char, WEIGHT, 0, 1).ink);
    const total = room.reduce((sum, r) => sum + r, 0);
    return room.map((r) => r / total);
  }

  function compare(a: string, b: string): Letter[] {
    const [before, after] = [parts(a), parts(b)];
    // Longest run of shared letters from each pair of positions on
    const shared = Array.from({ length: a.length + 1 }, () =>
      Array<number>(b.length + 1).fill(0),
    );
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        shared[i][j] =
          a[i] === b[j]
            ? shared[i + 1][j + 1] + 1
            : Math.max(shared[i + 1][j], shared[i][j + 1]);

    const found: Letter[] = [];
    let [i, j] = [0, 0];
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        found.push({
          char: a[i],
          from: before[i++],
          to: after[j++],
          kind: "shared",
        });
      } else if (
        i < a.length &&
        (j === b.length || shared[i + 1][j] >= shared[i][j + 1])
      ) {
        found.push({ char: a[i], from: before[i++], to: 0, kind: "wrong" });
      } else {
        found.push({ char: b[j], from: 0, to: after[j++], kind: "missing" });
      }
    }
    return found;
  }

  const soften = (t: number) =>
    t <= 0 ? 0 : t >= 1 ? 1 : 1 - 2 ** (-10 * t) * (1 - t);

  function place(all: Letter[], at: number, width: number, height: number) {
    const gap = Math.max(2, width / 130);
    const share = all.map(({ from, to }, i) => {
      const late = (LATE * i) / all.length;
      return from + (to - from) * soften((at - late) / (1 - LATE));
    });
    const total = share.reduce((sum, s) => sum + s, 0);
    let x = 0;
    return all.map(({ char }, i) => {
      const room = (share[i] / total) * (width + gap);
      const left = x;
      x += room;
      const seen = char !== " " && room > gap + 1;
      return {
        x: left,
        style: seen
          ? fitStyle(char, WEIGHT, room - gap, height, Infinity)
          : "visibility:hidden",
      };
    });
  }

  /** Resolves when it is done. At once without GSAP or with reduced motion. */
  function run(seconds: number, delay: number) {
    return new Promise<void>((resolve) => {
      const gsap = motion();
      const draw = () => (at = progress.value);
      progress.value = gsap ? 0 : 1;
      draw();
      if (!gsap) return resolve();
      gsap.to(progress, {
        value: 1,
        duration: seconds,
        delay,
        ease: "none",
        onUpdate: draw,
        onComplete: resolve,
      });
    });
  }

  /** Puts the widths in order */
  export async function even() {
    if (!ready) return;
    const right = parts(word);
    letters = letters.map((letter, i) => ({
      ...letter,
      from: letter.to,
      to: right[i],
    }));
    await run(0.6, 0);
  }

  onMount(() => {
    let disposed = false;
    void displayFontReady().then(async () => {
      if (disposed) return;
      letters = typed ? compare(typed, word) : compare(word, word);
      if (uneven)
        letters = letters.map((letter, i) => {
          const part = letter.to * OUT_OF_ORDER[i % OUT_OF_ORDER.length];
          return { ...letter, from: part, to: part };
        });
      if (!typed || typed === word) at = 1;
      ready = true;
      await loadMotion();
      // Long enough to see what was typed
      if (!disposed && at < 1) void run(1.1, 0.75);
    });
    return () => (disposed = true);
  });
  onDestroy(() => motion()?.killTweensOf(progress));
</script>

<span
  class="word"
  class:done={at === 1}
  class:grey
  bind:clientWidth={width}
  bind:clientHeight={height}
  aria-hidden="true"
>
  {#each places as { x, style }, i (i)}
    <span style:transform="translateX({x.toFixed(2)}px)"
      ><b class={letters[i].kind} {style}>{letters[i].char}</b></span
    >
  {/each}
</span>

<style>
  /* Fills the box around it, which has a position */
  .word {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }

  .word span,
  b {
    position: absolute;
    top: 0;
    left: 0;
  }

  b {
    color: var(--color-spent);
    font-family: var(--font-display);
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
    transition: color 0.3s;
  }

  .wrong {
    color: var(--color-serious);
  }

  .missing,
  .done b {
    color: var(--color-primary);
  }

  .grey b {
    color: var(--color-spent);
  }

  @media (prefers-reduced-motion: reduce) {
    b {
      transition: none;
    }
  }
</style>
