<script lang="ts">
  import { onMount } from "svelte";
  import { displayFontReady, fitStyle } from "$lib/utils/elasticType";

  // A page title set as wide as its box.

  /** One entry per line on a phone. With 600px or more they share one line. */
  export let lines: string[];

  let width = 0;
  let height = 0;
  let ready = false;

  $: wide = width >= 600;
  $: shown = wide ? [lines.join(" ")] : lines;
  $: styles =
    ready && width && height
      ? shown.map((line) => fitStyle(line, 800, width, height))
      : [];

  onMount(() => {
    void displayFontReady().then(() => (ready = true));
  });
</script>

<h1
  class:ready
  class:wide
  class:single={shown.length === 1}
  bind:clientWidth={width}
>
  <span class="sr-only">{lines.join(" ")}</span>
  {#each shown as line, i (line)}
    <span
      class="line"
      class:deep={/[gjpqy]/.test(line)}
      style:--i={i}
      bind:clientHeight={height}
      aria-hidden="true"><b style={styles[i]}>{line}</b></span
    >
  {/each}
</h1>

<style>
  /* --line is the height of the capitals */
  h1 {
    --line: clamp(48px, 9svh, max(76px, 17vw));
  }

  h1.single {
    --line: clamp(72px, 13svh, 104px);
  }

  /* The part in vw keeps a long title on an upright tablet from being squeezed */
  h1.wide {
    --line: clamp(88px, min(18svh, 17vw), 190px);
  }

  .line {
    position: relative;
    display: block;
    height: var(--line);
    margin: calc(var(--line) * 0.16) 0 calc(var(--line) * 0.1);
  }

  /* Room for the tails of g and p */
  .line.deep {
    margin-bottom: calc(var(--line) * 0.34);
  }

  b {
    position: absolute;
    top: 0;
    left: 0;
    font-family: var(--font-display);
    font-feature-settings: "liga" 0;
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
    visibility: hidden;
  }

  .ready b {
    visibility: visible;
  }

  .ready .line {
    animation: rise 0.4s cubic-bezier(0.2, 0.9, 0.2, 1) backwards;
    animation-delay: calc(var(--i) * 60ms);
  }

  @keyframes rise {
    from {
      clip-path: inset(100% -8px -40%);
    }
    to {
      clip-path: inset(-40% -8px);
    }
  }
</style>
