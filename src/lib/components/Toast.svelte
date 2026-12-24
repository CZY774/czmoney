<script lang="ts">
  import {
    toastStore,
    visibleMs,
    ENTER_MS,
    EXIT_MS,
    type Toast,
  } from "$lib/stores/toast";

  // Shapes: check, !, x and i. The color comes from the toast's kind.
  const ICON = {
    success: "M5 13l4 4L19 7",
    warning: "M12 6v8M12 18h.01",
    error: "M6 18L18 6M6 6l12 12",
    info: "M12 11v6M12 7.5h.01",
  };

  function runAction(t: Toast) {
    t.action?.callback();
    toastStore.dismiss(t.id);
  }

  // Draws the Z along the toast's real size: top edge, diagonal, bottom edge
  function drawZ(el: HTMLElement) {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const svg = el.querySelector<SVGSVGElement>(".pen");
    const path = el.querySelector<SVGPathElement>(".pen-line");
    if (!svg || !path) return;
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    path.setAttribute("d", `M1 1 H${w - 1} L1 ${h - 1} H${w - 1}`);
    const len = path.getTotalLength();
    path.style.strokeDasharray = `${len}`;
    path.style.strokeDashoffset = `${len}`;
  }
</script>

<div
  class="toast-layer"
  role="status"
  aria-live="polite"
  style:--enter="{ENTER_MS}ms"
  style:--exit="{EXIT_MS}ms"
>
  {#each $toastStore as t (t.id)}
    {@const wide = t.type === "error" || !!t.action}
    <div
      class="toast"
      class:wide
      class:in={!t.leaving}
      class:out={!!t.leaving}
      data-kind={t.type}
      role={t.type === "error" ? "alert" : undefined}
      style:--hold="{visibleMs(t)}ms"
      use:drawZ
      on:click={() => toastStore.dismiss(t.id)}
    >
      <svg class="pen" aria-hidden="true" focusable="false"
        ><path class="pen-line" d="" /></svg
      >
      <div class="body">
        <svg
          class="ico"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d={ICON[t.type]} />
        </svg>
        <p class="text">
          {#if t.title}<span class="title">{t.title}</span>{/if}<span
            class="msg">{t.message}</span
          >
        </p>
        {#if t.action}
          <button
            type="button"
            class="act"
            on:click|stopPropagation={() => runAction(t)}
          >
            {t.action.label}
          </button>
        {/if}
        {#if wide}
          <button
            type="button"
            class="close"
            aria-label="Dismiss"
            on:click|stopPropagation={() => toastStore.dismiss(t.id)}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        {/if}
      </div>
      <span class="timer" aria-hidden="true"></span>
    </div>
  {/each}
</div>

<style>
  /* 12px from the sides, 8px above the tab bar. From 64rem, without a tab bar: bottom right, 24px in. */
  .toast-layer {
    position: fixed;
    left: 12px;
    right: 12px;
    /* Mobile nav: 68px + safe area, plus 8px */
    bottom: calc(68px + env(safe-area-inset-bottom, 0px) + 8px);
    z-index: 60;
    display: flex;
    flex-direction: column;
    align-items: center;
    pointer-events: none;
  }

  /* Signed out, there is no bottom nav: sit 16px above the safe area */
  @media (max-width: 63.98rem) {
    :global(body:not(:has(nav[aria-label="Primary"]))) .toast-layer {
      bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    }
  }

  @media (min-width: 64rem) {
    .toast-layer {
      left: auto;
      right: 24px;
      bottom: 24px;
      width: min(420px, calc(100vw - 48px));
      align-items: flex-end;
    }

    /* The form in that corner keeps its Save button free */
    :global(body:has(.beside)) .toast-layer {
      bottom: calc(clamp(68px, 10dvh, 104px) + 16px);
    }
  }

  .toast {
    --line: var(--color-primary);
    --ico: var(--color-blue-text);
    position: relative;
    width: min(100%, 320px);
    max-width: 100%;
    pointer-events: auto;
    cursor: pointer;
  }

  .toast.wide {
    width: 100%;
  }

  .toast[data-kind="warning"] {
    --line: var(--color-warning);
    --ico: var(--color-warning);
  }

  .toast[data-kind="error"] {
    --line: var(--color-critical);
    --ico: var(--color-critical);
  }

  .toast[data-kind="info"] {
    --ico: var(--color-ink-2);
  }

  .body {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid var(--color-rule-strong);
    background: var(--color-card);
    color: var(--color-card-foreground);
    font-size: 14px;
    line-height: 1.5;
    clip-path: inset(0 0 0 0);
  }

  .ico {
    width: 16px;
    height: 16px;
    flex: none;
    color: var(--ico);
  }

  .text {
    /* min-width lets the one-line text ellipsize inside a flex row */
    min-width: 0;
    flex: 1;
    margin: 0;
  }

  .toast:not(.wide) .text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .toast:not(.wide) .title {
    margin-right: 6px;
    font-weight: 600;
  }

  .toast.wide .text {
    overflow-wrap: anywhere;
  }

  .toast.wide .title {
    display: block;
    font-weight: 600;
  }

  .act {
    flex: none;
    min-height: 32px;
    padding: 0 2px;
    font-size: 13px;
    color: var(--color-blue-text);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .close {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    margin-right: -8px;
    color: var(--color-ink-3);
  }

  .close svg {
    width: 14px;
    height: 14px;
  }

  /* The pen and the bar are targeted by class: svg and path selectors would also hit the icon */
  .pen {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    z-index: 1;
  }

  .pen-line {
    fill: none;
    stroke: var(--line);
    stroke-width: 2;
    stroke-linejoin: round;
  }

  .timer {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--line);
    transform-origin: left;
    transform: scaleX(0);
    z-index: 2;
  }

  @media (prefers-reduced-motion: no-preference) {
    .toast.in .pen-line {
      animation:
        z-draw var(--enter) cubic-bezier(0.6, 0, 0.3, 1) forwards,
        z-hide 120ms var(--enter) forwards;
    }

    .toast.in .body {
      animation: z-body 200ms 140ms ease-out both;
    }

    .toast.in .timer {
      animation:
        z-timer var(--hold) var(--enter) linear both,
        show-in 1ms var(--enter) both;
    }

    .toast.out .body {
      animation: z-wipe var(--exit) ease-in forwards;
    }
  }

  /* Reduced motion: no line and no bar, only a 150ms fade in and out.
     The !important wins over the global reduced-motion reset in app.css. */
  @media (prefers-reduced-motion: reduce) {
    .pen,
    .timer {
      display: none;
    }

    .toast.in .body {
      animation: fade-in 150ms ease-out both !important;
    }

    .toast.out .body {
      animation: fade-out 150ms ease-in forwards !important;
    }
  }

  @keyframes z-draw {
    to {
      stroke-dashoffset: 0;
    }
  }

  @keyframes z-hide {
    to {
      opacity: 0;
    }
  }

  @keyframes z-body {
    from {
      opacity: 0;
      transform: translateX(-8px);
    }
  }

  @keyframes z-timer {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }

  @keyframes z-wipe {
    to {
      clip-path: inset(0 0 0 100%);
    }
  }

  @keyframes show-in {
    from {
      opacity: 0;
    }
  }

  @keyframes fade-in {
    from {
      opacity: 0;
    }
  }

  @keyframes fade-out {
    to {
      opacity: 0;
    }
  }
</style>
