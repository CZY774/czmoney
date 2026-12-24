<script lang="ts">
  // The frame of the four pages. On a phone one part stands under the other.
  // From 1024px they are one screen: the figure and the picture under it fill
  // the height, and what stands beside them scrolls by itself.

  /** Name of the left part, or the id of the heading that names it */
  export let label: string | undefined = undefined;
  export let labelledby: string | undefined = undefined;
  /** The add form stands over the right part */
  export let covered = false;
  export let main: HTMLElement | undefined = undefined;
  export let side: HTMLElement | undefined = undefined;
</script>

<div class="frame mx-auto max-w-[1040px] wide:max-w-none">
  <div class="first" inert={covered}><slot name="first" /></div>
  <!-- relative: the calendar measures its place from the top of this section -->
  <section
    class="figures relative min-w-0"
    aria-label={label}
    aria-labelledby={labelledby}
    bind:this={main}
  >
    <slot />
  </section>
  <div class="list min-w-0" bind:this={side} inert={covered}>
    <slot name="side" />
  </div>
</div>

<style>
  /* Under 530px of height the page scrolls after all */
  @media (width >= 64rem) {
    .frame {
      display: grid;
      height: max(530px, calc(100dvh - var(--bar)));
      grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) var(--aside);
      /* Over the space that the layout keeps around other pages */
      margin: -8px calc(-1 * var(--gutter)) -56px;
    }

    /* Heading and caption on one line, the figure, a line about it, and the
       picture in what is left. Anything after that takes the room it needs. */
    .figures {
      display: grid;
      grid-row: 1 / -1;
      grid-template: auto auto auto minmax(0, 1fr) / fit-content(65%) minmax(
          0,
          1fr
        );
      grid-auto-rows: auto;
      /* The boxes of the lowest dates are higher than their ink */
      overflow: clip;
      padding: 8px var(--gutter) 12px;
      border-right: 1px solid var(--color-rule-strong);
    }

    .figures > :global(*) {
      grid-column: 1 / -1;
    }

    .figures > :global(:first-child) {
      grid-column: 1;
    }

    .figures > :global(.caption:nth-child(2)) {
      display: flex;
      grid-column: 2;
      align-items: center;
      justify-content: flex-end;
    }

    .first,
    .list {
      grid-column: 2;
    }

    .list {
      grid-row: 2;
      overflow: hidden auto;
      padding: 0 var(--gutter) 40px;
      scrollbar-color: var(--color-rule-strong) transparent;
      scrollbar-width: thin;
    }
  }
</style>
