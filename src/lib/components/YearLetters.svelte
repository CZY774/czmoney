<script lang="ts">
  import { createEventDispatcher, onMount, tick } from "svelte";
  import {
    displayFontReady,
    shapeFor,
    sizeFor,
    topOffset,
  } from "$lib/utils/elasticType";

  // Twelve months as their first letters: the more was spent, the taller the
  // letter. A tap chooses a month, and dragging sideways moves the choice.

  /** YYYY-MM, oldest first */
  export let months: string[];
  /** null: not known, the letter lies flat */
  export let values: Array<number | null>;
  /** YYYY-MM */
  export let selected: string;

  const dispatch = createEventDispatcher<{
    pick: { month: string; dragging: boolean };
    /** The mouse is on this month, "" when it leaves the letters */
    point: string;
  }>();

  // Drawn at one font size and scaled, so a new height costs no layout
  const SIZE = 100;
  const WEIGHT = 700;
  const GAP = 4;
  const FLAT = 6;

  let box: HTMLDivElement;
  let width = 0;
  let height = 0;
  let ready = false;

  $: tallest = Math.max(...values.map((value) => value ?? 0), 1);
  $: letters = months.map((key, i) => {
    const [year, month] = key.split("-").map(Number);
    const name = new Date(year, month - 1, 1).toLocaleDateString("en-GB", {
      month: "long",
    });
    const value = values[i];
    const tall = Math.max(FLAT, ((value ?? 0) / tallest) * height);
    return {
      key,
      letter: name[0],
      spoken: `${name} ${year}, ${value === null ? "not loaded" : `Rp ${Math.round(value).toLocaleString("id-ID")}`}`,
      style:
        ready && width ? styleOf(name[0], width / 12 - GAP, tall, height) : "",
    };
  });

  function styleOf(letter: string, wide: number, tall: number, room: number) {
    const shape = shapeFor(letter, WEIGHT, wide, tall);
    const scaleX = wide / (shape.ink * SIZE);
    const scaleY = sizeFor(tall) / SIZE;
    const x = -shape.left * SIZE * scaleX;
    const y = room - tall + topOffset(SIZE) * scaleY;
    return `font-variation-settings:${shape.variation};transform:translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${scaleX.toFixed(4)},${scaleY.toFixed(4)})`;
  }

  onMount(() => {
    void displayFontReady().then(() => {
      // Measures all letters in one layout pass
      shapeFor("JFMASOND", WEIGHT, 100, 100);
      ready = true;
    });
  });

  /* ---- pointer and keyboard, as on the calendar of Month ---- */

  let start: { x: number; y: number } | null = null;
  let dragging = false;
  let draggedAt = -Infinity;

  function onPointerMove(event: PointerEvent) {
    if (!start) return;
    const dx = Math.abs(event.clientX - start.x);
    if (!dragging && dx > 9 && dx > Math.abs(event.clientY - start.y)) {
      dragging = true;
      box.setPointerCapture(event.pointerId);
    }
    if (!dragging) return;
    const { left } = box.getBoundingClientRect();
    const i = Math.floor(((event.clientX - left) / width) * 12);
    const month = months[Math.min(11, Math.max(0, i))];
    if (month !== selected) dispatch("pick", { month, dragging: true });
  }

  function endDrag() {
    start = null;
    if (!dragging) return;
    dragging = false;
    draggedAt = performance.now();
    dispatch("pick", { month: selected, dragging: false });
  }

  function onClick(month: string) {
    // The click that follows a drag is not a tap
    if (performance.now() - draggedAt < 80) return;
    if (month !== selected) dispatch("pick", { month, dragging: false });
  }

  async function onKeydown(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const month = step && months[months.indexOf(selected) + step];
    if (!month) return;
    event.preventDefault();
    dispatch("pick", { month, dragging: false });
    await tick();
    box
      .querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
  }
</script>

<svelte:window on:pointerup={() => !dragging && (start = null)} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={box}
  bind:clientWidth={width}
  bind:clientHeight={height}
  class="letters {$$props.class ?? ''}"
  class:ready
  role="group"
  aria-label="Spending per month"
  on:pointerdown={(e) => (start = { x: e.clientX, y: e.clientY })}
  on:pointermove={onPointerMove}
  on:pointerup={endDrag}
  on:pointercancel={endDrag}
  on:pointerleave={() => dispatch("point", "")}
  on:keydown={onKeydown}
>
  {#each letters as { key, letter, spoken, style }, i (i)}
    <button
      type="button"
      tabindex={key === selected ? 0 : -1}
      aria-pressed={key === selected}
      aria-label={spoken}
      style:--i={i}
      on:pointerenter={(e) =>
        e.pointerType === "mouse" && !dragging && dispatch("point", key)}
      on:click={() => onClick(key)}><b {style}>{letter}</b></button
    >
  {/each}
</div>

<style>
  .letters {
    display: flex;
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
    visibility: hidden;
  }

  .ready {
    visibility: visible;
  }

  button {
    position: relative;
    height: 100%;
    flex: 1;
    color: var(--color-spent);
    text-align: left;
    touch-action: pan-y;
    transform-origin: 0 100%;
    -webkit-tap-highlight-color: transparent;
  }

  @media (hover: hover) and (width >= 64rem) {
    button:hover {
      color: var(--color-foreground);
    }
  }

  button[aria-pressed="true"] {
    color: var(--color-primary);
  }

  button:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: 2px;
  }

  b {
    position: absolute;
    top: 0;
    left: 0;
    font-family: var(--font-display);
    font-size: 100px;
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
    transition:
      transform 0.5s cubic-bezier(0.16, 1, 0.3, 1),
      font-variation-settings 0.5s cubic-bezier(0.16, 1, 0.3, 1);
    pointer-events: none;
  }

  .ready button {
    animation: rise 0.6s calc(var(--i) * 20ms) cubic-bezier(0.16, 1, 0.3, 1)
      backwards;
  }

  @keyframes rise {
    from {
      transform: scaleY(0.02);
    }
  }
</style>
