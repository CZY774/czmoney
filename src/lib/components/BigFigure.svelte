<script lang="ts">
  import { onMount, tick } from "svelte";
  import {
    displayFontReady,
    figureStyle,
    loadMotion,
    motion,
  } from "$lib/utils/elasticType";

  // One figure set as wide as its box, from three digits on. When it changes, the digits roll.
  export let value: string;
  /** What a screen reader says instead of the bare digits */
  export let spoken: string;
  /** Skips the roll, for values that change under a moving finger */
  export let instant = false;

  type Line = { id: number; text: string; style: string };

  let box: HTMLDivElement;
  let width = 0;
  let height = 0;
  let ready = false;
  let lines: Line[] = [];
  let count = 0;
  const elements: Record<number, HTMLElement> = {};

  onMount(() => {
    const measure = () => {
      width = box.clientWidth;
      height = box.clientHeight;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    void displayFontReady().then(() => {
      // The page can be left before its font is there
      if (!box) return;
      measure();
      ready = true;
      void loadMotion();
    });
    return () => {
      observer.disconnect();
      for (const el of Object.values(elements))
        if (el) motion()?.killTweensOf(el.children);
    };
  });

  const styleOf = (text: string) => figureStyle(text, 800, width, height - 4);

  $: if (ready && width && height) resize();
  function resize() {
    lines = lines.map((line) =>
      line.text ? { ...line, style: styleOf(line.text) } : line,
    );
  }

  $: if (ready && width && height) void show(value);
  async function show(text: string) {
    const last = lines[lines.length - 1];
    if (last?.text === text) return;
    // Empty while the first load runs
    const next = { id: ++count, text, style: text ? styleOf(text) : "" };
    const gsap = motion();
    if (!last?.text || !text || instant || !gsap) {
      lines = [next];
      return;
    }
    lines = [last, next];
    await tick();
    const from = elements[last.id];
    const to = elements[next.id];
    if (!from || !to) return;
    const roll = { duration: 0.42, stagger: 0.018, ease: "power3.inOut" };
    gsap.killTweensOf(from.children);
    gsap.to(from.children, {
      ...roll,
      yPercent: -105,
      onComplete: () => {
        lines = lines.filter((line) => line.id !== last.id);
      },
    });
    gsap.fromTo(to.children, { yPercent: 105 }, { ...roll, yPercent: 0 });
  }
</script>

<div bind:this={box} class="figure relative {$$props.class ?? ''}">
  <span class="sr-only">{spoken}</span>
  {#each lines as line (line.id)}
    <div
      bind:this={elements[line.id]}
      class="line"
      style={line.style}
      aria-hidden="true"
    >
      {#each [...line.text] as char, i (i)}<i>{char}</i>{/each}
    </div>
  {/each}
</div>

<style>
  /* Clips the rolling digits above and below only: the last figure can stand a
     pixel past the box, and cutting that off is visible */
  .figure {
    clip-path: inset(0 -8px);
  }

  .line {
    position: absolute;
    /* Round figures stand 1% past the flat ones, above and below */
    top: 2px;
    left: 0;
    display: flex;
    font-family: var(--font-display);
    font-kerning: none;
    line-height: 1;
    transform-origin: 0 0;
  }

  .line i {
    font-style: normal;
  }
</style>
