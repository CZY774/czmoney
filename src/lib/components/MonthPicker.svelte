<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import { localMonthString } from "$lib/utils/localDate";

  // The heading of Month and Reports: the name of the month opens the native
  // month picker, the arrows go one month back or forward.

  /** YYYY-MM */
  export let month: string;
  /** Said before the month by a screen reader */
  export let page = "";

  const dispatch = createEventDispatcher<{ pick: string }>();

  $: [year, monthNumber] = month.split("-").map(Number);
  $: label = new Date(year, monthNumber - 1, 1).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  function step(by: number) {
    dispatch("pick", localMonthString(new Date(year, monthNumber - 1 + by, 1)));
  }

  function pick(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (/^\d{4}-\d{2}$/.test(input.value)) dispatch("pick", input.value);
    else input.value = month;
  }

  function showPicker(event: Event) {
    try {
      (event.currentTarget as HTMLInputElement).showPicker();
    } catch {
      // Not supported: the field itself still takes a month
    }
  }
</script>

<div class="flex items-center justify-between wide:justify-start">
  <div class="pick">
    <h1>
      {#if page}<span class="sr-only">{page}, </span>{/if}{label}
    </h1>
    <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2 4 4 4 4-4" /></svg>
    <input
      id="month-pick"
      type="month"
      value={month}
      aria-label="Choose a month"
      on:click={showPicker}
      on:change={pick}
    />
  </div>
  <div class="-mr-3 flex">
    <button
      type="button"
      class="step"
      aria-label="Previous month"
      on:click={() => step(-1)}
      ><svg viewBox="0 0 18 18" aria-hidden="true"
        ><path d="M11 3 5 9l6 6" /></svg
      ></button
    >
    <button
      type="button"
      class="step"
      aria-label="Next month"
      on:click={() => step(1)}
      ><svg viewBox="0 0 18 18" aria-hidden="true"
        ><path d="m7 3 6 6-6 6" /></svg
      ></button
    >
  </div>
</div>

<style>
  .pick {
    position: relative;
    display: flex;
    min-height: 44px;
    align-items: center;
    gap: 8px;
  }

  h1 {
    font-size: 20px;
    font-weight: 600;
    line-height: 1.2;
  }

  .pick svg {
    width: 12px;
    height: 12px;
    color: var(--color-ink-2);
  }

  /* The native month field, laid over the name so a tap opens its picker */
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    cursor: pointer;
    opacity: 0;
  }

  .pick:has(input:focus-visible) {
    outline: 2px solid var(--color-ring);
    outline-offset: 2px;
  }

  .step {
    display: grid;
    width: 44px;
    height: 44px;
    place-items: center;
  }

  .step svg {
    width: 18px;
    height: 18px;
  }

  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
  }
</style>
