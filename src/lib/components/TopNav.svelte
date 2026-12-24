<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { resolve } from "$app/paths";
  import {
    addFormBeside,
    requestAddTransaction,
  } from "$lib/stores/addTransaction";
  import {
    displayFontReady,
    fitStyle,
    loadMotion,
    motion,
    shapeFor,
    sizeFor,
  } from "$lib/utils/elasticType";

  // The navigation on tablets held sideways and on a PC: four words that always
  // fill the line. The open page takes the room, the others make place for it.

  export let path: string;
  /** "Offline" or what is not synced. Empty when there is nothing to say. */
  export let status = "";
  export let offline = false;

  const TABS = [
    { name: "Month", href: "/" },
    { name: "Budgets", href: "/budgets" },
    { name: "Reports", href: "/reports" },
    { name: "Settings", href: "/settings" },
  ] as const;
  const THIN = 350;
  const HEAVY = 850;
  /** Past the font's widest, a word is stretched at most this much */
  const STRETCH = 1.25;

  let ready = false;
  let width = 0;
  let bar = 0;
  let addWidth = 0;
  let shown: number[] = [];
  let shownFor = -1;
  const now = { widths: [0, 0, 0, 0] };

  $: current = TABS.findIndex((tab) => tab.href === path);
  $: height = Math.min(44, Math.max(24, bar * 0.42));
  $: gap = Math.min(34, Math.max(18, width * 0.026));
  $: lefts = shown.map((_, i) =>
    shown.slice(0, i).reduce((left, w) => left + w + gap, 0),
  );
  $: if (ready && width && bar) arrange(current, width, height);

  const inkOf = (text: string, weight: number, wanted: number) =>
    shapeFor(text, weight, wanted, height).ink * sizeFor(height);

  function arrange(open: number, width: number, height: number) {
    void height;
    const room = width - gap * (TABS.length - 1);
    const narrow = TABS.map(({ name }) => inkOf(name, THIN, 0) * 1.12);
    const rest = narrow.reduce((sum, w, i) => (i === open ? sum : sum + w), 0);
    const widest =
      open < 0 ? 0 : inkOf(TABS[open].name, HEAVY, Infinity) * STRETCH;
    const taken = Math.min(widest, room - rest);
    const goal = narrow.map((w, i) =>
      i === open ? taken : (w * (room - taken)) / rest,
    );

    const gsap = motion();
    gsap?.killTweensOf(now.widths);
    // Only another page moves the words. A new size does not.
    if (!gsap || shownFor === open || shown.length === 0) {
      now.widths = goal;
      shown = goal;
    } else {
      gsap.to(now.widths, {
        endArray: goal,
        duration: 0.5,
        ease: "expo.out",
        onUpdate: () => (shown = [...now.widths]),
      });
    }
    shownFor = open;
  }

  onMount(() => {
    let left = false;
    void displayFontReady().then(() => {
      if (left) return;
      ready = true;
      void loadMotion();
    });
    return () => (left = true);
  });
  onDestroy(() => motion()?.killTweensOf(now.widths));
</script>

<nav aria-label="Primary" bind:clientHeight={bar}>
  <div class="words" bind:clientWidth={width}>
    {#each TABS as { name, href }, i (href)}
      <a
        href={resolve(href)}
        data-sveltekit-preload-data
        aria-current={i === current ? "page" : undefined}
        style:left="{lefts[i] ?? 0}px"
        style:width="{shown[i] ?? 0}px"
        ><span
          style:top="{(bar - height) / 2}px"
          style={shown[i]
            ? fitStyle(
                name,
                i === current ? HEAVY : THIN,
                shown[i],
                height,
                Infinity,
              )
            : "visibility:hidden"}>{name}</span
        ></a
      >
    {/each}
    {#if status}
      <p class="status">
        <i class={offline ? "offline" : "waiting"}></i>{status}
      </p>
    {/if}
  </div>
  <a
    class="add"
    href={resolve("/")}
    on:click={requestAddTransaction}
    aria-label="Add transaction"
    aria-keyshortcuts="n"
    inert={$addFormBeside}
    bind:clientWidth={addWidth}
  >
    <span
      style:top="{(bar - height) / 2}px"
      style={ready && bar && addWidth
        ? fitStyle("Add", HEAVY, addWidth * 0.52, height)
        : "visibility:hidden"}>Add</span
    >
    <svg viewBox="0 0 22 22" aria-hidden="true"
      ><path d="M11 1v20M1 11h20" /></svg
    >
    <kbd>N</kbd>
  </a>
</nav>

<style>
  nav {
    position: sticky;
    z-index: 40;
    top: 0;
    display: grid;
    height: var(--bar);
    grid-template-columns: minmax(0, 1fr) var(--aside);
    background: var(--color-background);
  }

  .words {
    position: relative;
    margin: 0 var(--gutter);
  }

  .words a {
    position: absolute;
    top: 0;
    height: 100%;
    color: var(--color-ink-3);
    transition: color 0.2s;
  }

  .words a:hover,
  .words a[aria-current] {
    color: var(--color-foreground);
  }

  span {
    position: absolute;
    left: 0;
    font-family: var(--font-display);
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
  }

  .status {
    position: absolute;
    bottom: 1px;
    /* Under "Month", the only word without a letter that goes below the line */
    left: 0;
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--color-ink-2);
    font-size: 12px;
    line-height: 16px;
  }

  .status i {
    width: 9px;
    height: 9px;
  }

  .offline {
    background: var(--color-warning);
    clip-path: polygon(50% 4%, 100% 96%, 0 96%);
  }

  .waiting {
    border: 1.5px solid var(--color-ink-3);
    border-radius: 50%;
  }

  .add {
    position: relative;
    background: var(--color-primary);
    color: #fff;
  }

  .add:hover {
    background: color-mix(in srgb, var(--color-primary) 85%, #fff);
  }

  .add:focus-visible {
    outline-color: #fff;
    outline-offset: -4px;
  }

  .add span {
    left: var(--gutter);
  }

  svg {
    position: absolute;
    top: 14px;
    right: var(--gutter);
    width: 22px;
    height: 22px;
    fill: none;
    stroke: currentColor;
    stroke-width: 3;
  }

  kbd {
    position: absolute;
    right: var(--gutter);
    bottom: 8px;
    font-family: inherit;
    font-size: 13px;
    line-height: 16px;
  }

  /* A tablet has no keys */
  @media (hover: none) {
    kbd {
      display: none;
    }
  }
</style>
