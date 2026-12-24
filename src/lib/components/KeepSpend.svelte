<script lang="ts">
  import { createEventDispatcher, onDestroy, onMount } from "svelte";
  import { digits } from "$lib/utils/amount";
  import {
    displayFontReady,
    fitStyle,
    loadMotion,
    motion,
  } from "$lib/utils/elasticType";

  // One month's income as two words, each as wide as its part. Dragging the line
  // between them moves the savings target.

  export let income: number;
  export let target: number;
  export let disabled = false;

  const dispatch = createEventDispatcher<{
    /** While it changes */
    move: number;
    /** Once, when it is done: true for a finger or mouse, false for a key */
    done: boolean;
  }>();

  const GAP = 10;
  /** A word narrower than this is left out */
  const LEAST = 14;

  let box: HTMLDivElement;
  let width = 0;
  let height = 0;
  let ready = false;

  $: step = income <= 2_000_000 ? 10_000 : income <= 20_000_000 ? 50_000 : 5e5;
  $: wanted = income > 0 ? Math.min(1, target / income) : 0;

  // What is drawn, on its way to `wanted`
  const drawn = { share: 0 };
  let share = 0;
  $: if (ready) moveTo(wanted);
  function moveTo(next: number) {
    const gsap = motion();
    gsap?.killTweensOf(drawn);
    const draw = () => (share = drawn.share);
    if (gsap && !dragging && next !== drawn.share) {
      gsap.to(drawn, {
        share: next,
        duration: 0.7,
        ease: "expo.out",
        onUpdate: draw,
      });
    } else {
      drawn.share = next;
      draw();
    }
  }

  $: edge = share * width;
  $: keep = wordStyle("KEEP", edge, height, ready);
  $: spend = wordStyle("SPEND", width - edge, height, ready);

  function wordStyle(word: string, room: number, tall: number, on: boolean) {
    if (!on || !tall || room < LEAST) return "";
    // At either end the word has the whole line
    const wide = room < width ? room - GAP : room;
    return fitStyle(word, 800, wide, tall, Infinity);
  }

  onMount(() => {
    void displayFontReady().then(() => {
      ready = true;
      void loadMotion();
    });
  });
  onDestroy(() => motion()?.killTweensOf(drawn));

  /* ---- a finger moves the line by as much as it moves itself, and only sideways ---- */

  let start: { x: number; y: number; target: number } | null = null;
  let dragging = false;

  function onPointerDown(event: PointerEvent) {
    if (disabled || event.button !== 0) return;
    start = {
      x: event.clientX,
      y: event.clientY,
      target: Math.min(target, income),
    };
  }

  function onPointerMove(event: PointerEvent) {
    if (!start) return;
    const dx = Math.abs(event.clientX - start.x);
    if (!dragging && dx > 9 && dx > Math.abs(event.clientY - start.y)) {
      dragging = true;
      start.x = event.clientX;
      box.setPointerCapture(event.pointerId);
    }
    if (!dragging) return;
    const moved = ((event.clientX - start.x) / width) * income;
    const next = Math.round((start.target + moved) / step) * step;
    dispatch("move", Math.min(income, Math.max(0, next)));
  }

  function endDrag() {
    start = null;
    if (!dragging) return;
    dragging = false;
    dispatch("done", true);
  }
</script>

<svelte:window on:pointerup={() => !dragging && (start = null)} />

<!-- The range field below does the same for a keyboard and a screen reader -->
<div
  bind:this={box}
  bind:clientWidth={width}
  bind:clientHeight={height}
  class="split"
  class:disabled
  on:pointerdown={onPointerDown}
  on:pointermove={onPointerMove}
  on:pointerup={endDrag}
  on:pointercancel={endDrag}
>
  {#if keep}<b class="keep" style={keep} aria-hidden="true">KEEP</b>{/if}
  {#if spend}
    <span
      style:transform="translateX({(edge > 0 ? edge + GAP : 0).toFixed(2)}px)"
      ><b style={spend} aria-hidden="true">SPEND</b></span
    >
  {/if}
  {#if ready}
    <i
      style:transform="translateX({Math.min(
        width - 2,
        Math.max(0, edge - 1),
      ).toFixed(2)}px)"
    ></i>
  {/if}
  <input
    type="range"
    min="0"
    max={income}
    {step}
    value={target}
    {disabled}
    aria-label="Keep each month"
    aria-valuetext="Rp {digits(target)}"
    on:input={(e) => dispatch("move", Number(e.currentTarget.value))}
    on:change={() => dispatch("done", false)}
  />
</div>

<style>
  .split {
    position: relative;
    height: clamp(120px, 20dvh, 176px);
    margin: 20px 0 18px;
    cursor: ew-resize;
    touch-action: pan-y;
    user-select: none;
  }

  .split.disabled {
    cursor: default;
  }

  b,
  span {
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
  }

  .keep {
    color: var(--color-primary);
  }

  i {
    position: absolute;
    top: -10px;
    bottom: -10px;
    left: 0;
    width: 2px;
    background: var(--color-foreground);
  }

  /* The thumb of the range fields on Budgets */
  .split:not(.disabled) i::after {
    position: absolute;
    bottom: 0;
    left: -6px;
    width: 14px;
    height: 36px;
    background: var(--color-foreground);
    content: "";
  }

  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    pointer-events: none;
  }

  .split:has(input:focus-visible) {
    outline: 2px solid var(--color-ring);
    outline-offset: 12px;
  }

  @media (width >= 48rem) {
    .split {
      height: 200px;
    }
  }

  /* What is left of the screen */
  @media (width >= 64rem) {
    .split {
      height: auto;
      min-height: 80px;
    }
  }
</style>
