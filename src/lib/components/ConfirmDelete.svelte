<script lang="ts">
  import { createEventDispatcher, onDestroy, onMount } from "svelte";
  import {
    displayFontReady,
    fitStyle,
    motion,
    shapeFor,
    sizeFor,
  } from "$lib/utils/elasticType";

  // Asks in its own line: Delete grows over it, Keep stands beside it.

  /** What would be gone, for a screen reader */
  export let what: string;

  const dispatch = createEventDispatcher<{ yes: void; no: void }>();
  const HEIGHT = 26;
  const GAP = 20;
  /** Wider than this the letters are more stretched than read */
  const WIDEST = 440;
  /** The second half of a double click is not an answer */
  const TOO_SOON = 400;

  const askedAt = performance.now();
  const now = { width: 0 };
  let keep: HTMLButtonElement;
  let ready = false;
  let room = 0;
  let width = 0;

  const inkOf = (text: string, weight: number) =>
    shapeFor(text, weight, 0, HEIGHT).ink * sizeFor(HEIGHT);

  $: keepWidth = ready ? inkOf("Keep", 400) * 1.2 : 0;
  $: if (ready && room) grow(Math.min(WIDEST, room - GAP - keepWidth));

  function grow(goal: number) {
    const gsap = motion();
    gsap?.killTweensOf(now);
    if (!gsap || now.width) {
      now.width = width = goal;
      return;
    }
    now.width = inkOf("Delete", 850);
    gsap.to(now, {
      width: goal,
      duration: 0.4,
      ease: "expo.out",
      onUpdate: () => (width = now.width),
    });
  }

  function answer(which: "yes" | "no") {
    if (performance.now() - askedAt > TOO_SOON) dispatch(which);
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dispatch("no");
  }

  onMount(() => {
    let left = false;
    keep.focus({ preventScroll: true });
    void displayFontReady().then(() => (ready = !left));
    return () => (left = true);
  });
  onDestroy(() => motion()?.killTweensOf(now));
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="ask" bind:clientWidth={room} on:keydown={onKeydown}>
  <button
    type="button"
    class="yes"
    style:width="{width}px"
    aria-label="Delete {what}"
    on:click={() => answer("yes")}
    ><span
      style={width
        ? fitStyle("Delete", 850, width, HEIGHT, Infinity)
        : "visibility:hidden"}>Delete</span
    ></button
  >
  <button
    type="button"
    bind:this={keep}
    style:left="{width + GAP}px"
    style:width="{keepWidth}px"
    aria-label="Keep {what}"
    on:click={() => answer("no")}
    ><span
      style={width
        ? fitStyle("Keep", 400, keepWidth, HEIGHT, Infinity)
        : "visibility:hidden"}>Keep</span
    ></button
  >
</div>

<style>
  .ask {
    position: relative;
    height: 52px;
  }

  button {
    position: absolute;
    top: 0;
    left: 0;
    height: 100%;
    outline-offset: -2px;
  }

  .yes {
    color: var(--ask, var(--color-critical));
  }

  span {
    position: absolute;
    top: 13px;
    left: 0;
    font-family: var(--font-display);
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
  }
</style>
