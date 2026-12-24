<script lang="ts">
  import { createEventDispatcher, onMount, tick } from "svelte";
  import {
    displayFontReady,
    loadMotion,
    motion,
    shapeFor,
    sizeFor,
    topOffset,
    type Shape,
  } from "$lib/utils/elasticType";

  // The month as type: the more was spent on a day, the heavier its date. The
  // selected day widens its column and row and squeezes the others. Dragging
  // sideways moves the selection.

  /** YYYY-MM */
  export let month: string;
  export let days: Array<{ spent: number; income: number }>;
  /** Day number, 0 for the whole month */
  export let selected = 0;
  /** The day in the light while the others step back, 0 for none */
  export let lit = 0;
  /** YYYY-MM-DD */
  export let todayKey: string;
  /** Height in px. Without it the calendar fills what is left of the screen. */
  export let height = 0;
  /** Days after this one are drawn as not here yet, to play a month day by day */
  export let upTo = 31;
  /** Dates grow to their new weight instead of jumping to it */
  export let growing = false;

  const dispatch = createEventDispatcher<{
    pick: { day: number; dragging: boolean };
    /** The mouse is on this day, 0 when it leaves the calendar */
    point: number;
  }>();

  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const NOTHING_SPENT = 100;
  const LEVELS = [250, 400, 550, 750, 900];
  // Every date is drawn at one font size and scaled, so moving costs no layout.
  // Changing the font size on each frame took 14 ms of layout against 1 ms, on a
  // CPU slowed 4 times.
  const SIZE = 100;
  const LABEL = 27;
  const GAP = 12;

  let calendar: HTMLDivElement;
  let heads: HTMLElement[] = [];
  let cells: HTMLButtonElement[] = [];
  let ready = false;
  let width = 0;
  let room = 0;
  let dragging = false;
  let shownMonth = "";

  $: [year, monthNumber] = month.split("-").map(Number);
  $: lead = (new Date(year, monthNumber - 1, 1).getDay() + 6) % 7;
  $: rowCount = Math.ceil((lead + days.length) / 7);
  $: monthName = new Date(year, monthNumber - 1, 1).toLocaleDateString(
    "en-GB",
    { month: "long" },
  );
  // Ranked over the whole month, so a day keeps its weight while others appear
  $: weights = levelWeights(days.map((d) => d.spent)).map((weight, i) =>
    i < upTo ? weight : NOTHING_SPENT,
  );
  // Weekdays and dates share one tab stop; arrow keys move inside
  $: tabStop = selected || (month === todayKey.slice(0, 7) ? todayDay : 1);
  $: todayDay = Number(todayKey.slice(8, 10));

  /** Five weights by rank, so one large bill does not flatten every other day */
  function levelWeights(spent: number[]) {
    const ranked = spent.filter((s) => s > 0).sort((a, b) => a - b);
    return spent.map((s) =>
      s > 0
        ? LEVELS[Math.floor((ranked.indexOf(s) / ranked.length) * 5)]
        : NOTHING_SPENT,
    );
  }

  function compact(amount: number) {
    if (amount < 1000) return String(amount);
    if (amount < 1e6) return `${Math.round(amount / 1000)}K`;
    const millions = amount / 1e6;
    return `${millions >= 100 ? Math.round(millions) : millions.toFixed(1).replace(".", ",").replace(",0", "")}M`;
  }

  const rupiah = (amount: number) => `Rp ${amount.toLocaleString("id-ID")}`;

  $: cellInfo = days.map((total, i) => {
    const day = i + 1;
    const { spent, income } = day <= upTo ? total : { spent: 0, income: 0 };
    const key = `${month}-${String(day).padStart(2, "0")}`;
    const isToday = key === todayKey;
    const future = key > todayKey || day > upTo;
    const spoken = [`${day} ${monthName}`];
    if (spent) spoken.push(`spent ${rupiah(spent)}`);
    else spoken.push(future ? "not here yet" : "nothing spent");
    if (income) spoken.push(`income ${rupiah(income)}`);
    return {
      day,
      income,
      label: income
        ? `+${compact(income)}`
        : spent
          ? compact(spent)
          : isToday
            ? "Today"
            : "",
      spoken: spoken.join(", "),
      future: future && !spent,
      none: !future && !spent,
      isToday,
    };
  });

  /* ---- layout: column and row shares, total height, and growth per row ---- */

  type Layout = { cols: number[]; rows: number[]; height: number };
  let goal: Layout = { cols: Array(7).fill(1), rows: [1], height: 0 };
  let now = {
    cols: Array<number>(7).fill(1),
    rows: [1],
    height: [0],
    grow: [1],
  };
  let shapes: Shape[] = [];
  let tweens: Array<{ kill: () => void }> = [];

  function edges(shares: number[], total: number) {
    const sum = shares.reduce((a, b) => a + b, 0);
    let at = 0;
    return [0, ...shares.map((share) => (at += (share / sum) * total))];
  }

  function measure() {
    width = calendar.clientWidth;
    // What is left of the screen under the figure: offsetTop counts from the
    // Month section, the rest is the header above it and the phone tab bar below
    const tabBar = window.innerWidth < 1024;
    room =
      window.innerHeight - calendar.offsetTop - (tabBar ? 76 + 72 : 40 + 32);
  }

  /** Works out the target layout and gives every date its final letterform */
  function aim() {
    const column = selected ? (lead + selected - 1) % 7 : -1;
    const row = selected ? Math.floor((lead + selected - 1) / 7) : -1;
    const full = Math.min(620, Math.max(room, rowCount * 66));
    goal = {
      cols: WEEKDAYS.map((_, i) => (i === column ? 2.5 : 1)),
      rows: Array.from({ length: rowCount }, (_, i) => (i === row ? 2.1 : 1)),
      height:
        height ||
        (selected && !dragging
          ? Math.min(full * 0.84, rowCount * 62 + 56)
          : full),
    };
    const x = edges(goal.cols, width);
    const y = edges(goal.rows, goal.height);
    shapes = days.map((_, i) => {
      const c = (lead + i) % 7;
      const r = Math.floor((lead + i) / 7);
      const w = x[c + 1] - x[c];
      const h = y[r + 1] - y[r];
      const shape = shapeFor(String(i + 1), weights[i], w - GAP, h - LABEL);
      const cell = cells[i];
      cell.style.width = `${w}px`;
      cell.style.height = `${h}px`;
      const date = cell.firstElementChild as HTMLElement;
      date.style.fontVariationSettings = shape.variation;
      return shape;
    });
  }

  /** Where the figure of a day stands once the calendar has settled */
  export function placeOf(day: number) {
    if (!ready || !width || cells.filter(Boolean).length < days.length)
      return null;
    aim();
    const x = edges(goal.cols, width);
    const y = edges(goal.rows, goal.height);
    const c = (lead + day - 1) % 7;
    const r = Math.floor((lead + day - 1) / 7);
    const box = calendar.getBoundingClientRect();
    return new DOMRect(
      box.left + x[c],
      box.top + y[r] + 5,
      x[c + 1] - x[c] - GAP,
      y[r + 1] - y[r] - LABEL,
    );
  }

  function draw() {
    const x = edges(now.cols, width);
    const y = edges(now.rows, now.height[0]);
    calendar.style.height = `${now.height[0]}px`;
    heads.forEach((head, i) => {
      if (head) head.style.transform = `translateX(${x[i].toFixed(1)}px)`;
    });
    shapes.forEach((shape, i) => {
      const cell = cells[i];
      if (!cell) return;
      const c = (lead + i) % 7;
      const r = Math.floor((lead + i) / 7);
      const h = y[r + 1] - y[r];
      const figure = Math.max(16, h - LABEL);
      const grow = now.grow[r] ?? 1;
      const scale = sizeFor(figure) / SIZE;
      const scaleY = Math.max(0.001, scale * grow);
      const scaleX = Math.min(
        scale * 1.5,
        (x[c + 1] - x[c] - GAP) / (shape.ink * SIZE),
      );
      const top = 5 + figure * (1 - grow) + topOffset(SIZE) * scaleY;
      cell.style.transform = `translate(${x[c].toFixed(1)}px,${y[r].toFixed(1)}px)`;
      const [date, label] = cell.children as unknown as HTMLElement[];
      date.style.transform = `translate(${(-shape.left * SIZE * scaleX).toFixed(1)}px,${top.toFixed(1)}px) scale(${scaleX.toFixed(4)},${scaleY.toFixed(4)})`;
      label.style.transform = `translateY(${(h - 18).toFixed(1)}px)`;
    });
  }

  $: {
    void [month, days, selected, dragging, width, room, height, upTo];
    if (ready && width) void refresh();
  }

  async function refresh() {
    await tick();
    if (!calendar || cells.filter(Boolean).length < days.length) return;
    const newMonth = shownMonth !== month;
    const first = shownMonth === "";
    shownMonth = month;
    aim();
    tweens.forEach((tween) => tween.kill());
    tweens = [];
    const gsap = motion();
    if (newMonth || !gsap) {
      now = {
        cols: [...goal.cols],
        rows: [...goal.rows],
        height: [goal.height],
        grow: goal.rows.map(() => 1),
      };
      if (newMonth && !first && gsap) {
        // Another month: its dates rise from their baselines, row after row
        now.grow = goal.rows.map(() => 0);
        const rising = now.grow;
        tweens = rising.map((_, i) =>
          gsap.to(rising, {
            [i]: 1,
            duration: 0.5,
            delay: i * 0.04,
            ease: "expo.out",
            onUpdate: draw,
          }),
        );
      }
      draw();
      return;
    }
    now.grow = goal.rows.map(() => 1);
    const ease = { duration: dragging ? 0.28 : 0.55, ease: "expo.out" };
    tweens = [
      gsap.to(now.cols, { endArray: goal.cols, ...ease }),
      gsap.to(now.rows, { endArray: goal.rows, ...ease }),
      gsap.to(now.height, { endArray: [goal.height], ...ease, onUpdate: draw }),
    ];
    draw();
  }

  onMount(() => {
    const observer = new ResizeObserver(() => {
      // Its own height changes too; only a new width means a new screen
      if (calendar.clientWidth !== width) measure();
    });
    observer.observe(calendar);
    void displayFontReady().then(() => {
      // The page can be left before its font is there
      if (!calendar) return;
      measure();
      ready = true;
      void loadMotion();
    });
    return () => {
      observer.disconnect();
      tweens.forEach((tween) => tween.kill());
    };
  });

  /* ---- pointer and keyboard ---- */

  let start: { x: number; y: number } | null = null;
  let draggedAt = -Infinity;

  function dayAt(event: PointerEvent) {
    const box = calendar.getBoundingClientRect();
    const find = (list: number[], at: number) =>
      Math.max(
        0,
        Math.min(list.length - 2, list.findIndex((edge) => at < edge) - 1),
      );
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const column = x >= width ? 6 : find(edges(goal.cols, width), x);
    const row =
      y >= goal.height ? rowCount - 1 : find(edges(goal.rows, goal.height), y);
    const day = row * 7 + column - lead + 1;
    return day >= 1 && day <= days.length ? day : 0;
  }

  function onPointerMove(event: PointerEvent) {
    if (!start) return;
    const dx = Math.abs(event.clientX - start.x);
    if (!dragging && dx > 9 && dx > Math.abs(event.clientY - start.y)) {
      dragging = true;
      calendar.setPointerCapture(event.pointerId);
    }
    if (!dragging) return;
    const day = dayAt(event);
    if (day && day !== selected) dispatch("pick", { day, dragging: true });
  }

  function endDrag() {
    start = null;
    if (!dragging) return;
    dragging = false;
    draggedAt = performance.now();
    dispatch("pick", { day: selected, dragging: false });
  }

  let clickedAt = -Infinity;

  function onPointerEnter(event: PointerEvent, day: number) {
    if (event.pointerType !== "mouse" || dragging) return;
    // After a click the dates move under a mouse that stands still
    if (performance.now() - clickedAt > 700) dispatch("point", day);
  }

  function onClick(day: number) {
    // The click that follows a drag is not a tap
    if (performance.now() - draggedAt < 80) return;
    clickedAt = performance.now();
    dispatch("pick", { day: day === selected ? 0 : day, dragging: false });
  }

  async function onKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" && selected) {
      dispatch("pick", { day: 0, dragging: false });
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[
      event.key
    ];
    if (!step) return;
    event.preventDefault();
    const from = cells.indexOf(document.activeElement as HTMLButtonElement) + 1;
    const day = Math.min(days.length, Math.max(1, (from || tabStop) + step));
    dispatch("pick", { day, dragging: false });
    await tick();
    cells[day - 1]?.focus({ preventScroll: true });
  }
</script>

<svelte:window on:pointerup={() => !dragging && (start = null)} />

<div class="relative h-[18px] text-xs text-ink-3" aria-hidden="true">
  {#each WEEKDAYS as weekday, i (weekday)}
    <span bind:this={heads[i]} class="absolute top-0 left-0">{weekday}</span>
  {/each}
</div>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={calendar}
  class="calendar"
  class:ready
  class:spot={lit > 0}
  class:playing={growing || upTo < days.length}
  role="group"
  aria-label="Spending per day, {monthName} {year}"
  on:pointerdown={(e) => (start = { x: e.clientX, y: e.clientY })}
  on:pointermove={onPointerMove}
  on:pointerup={endDrag}
  on:pointercancel={endDrag}
  on:pointerleave={() => dispatch("point", 0)}
  on:keydown={onKeydown}
>
  {#each cellInfo as cell, i (i)}
    <button
      bind:this={cells[i]}
      type="button"
      tabindex={cell.day === tabStop ? 0 : -1}
      aria-pressed={cell.day === selected}
      aria-label={cell.spoken}
      class:future={cell.future}
      class:none={cell.none}
      class:hot={selected ? cell.day === selected : cell.isToday}
      class:lit={cell.day === lit}
      on:pointerenter={(event) => onPointerEnter(event, cell.day)}
      on:click={() => onClick(cell.day)}
      ><span class="date">{cell.day}</span><span
        class="label"
        class:text-blue-text={cell.income > 0}>{cell.label}</span
      ></button
    >
  {/each}
</div>

<style>
  .calendar {
    position: relative;
    min-height: 330px;
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
    visibility: hidden;
  }

  .calendar.ready {
    min-height: 0;
    visibility: visible;
  }

  button {
    position: absolute;
    top: 0;
    left: 0;
    color: var(--color-foreground);
    text-align: left;
    touch-action: pan-y;
    -webkit-tap-highlight-color: transparent;
  }

  button:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: 2px;
  }

  .none {
    color: var(--color-ink-2);
  }

  .future {
    color: var(--color-spent);
  }

  .hot {
    color: var(--color-primary);
  }

  .spot button:not([aria-pressed="true"]) {
    color: var(--color-spent);
  }

  .spot .future:not([aria-pressed="true"]) {
    color: var(--color-rule-strong);
  }

  .spot button.lit {
    color: var(--color-foreground);
  }

  .date {
    position: absolute;
    top: 0;
    left: 0;
    font-family: var(--font-display);
    font-size: 100px;
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
    pointer-events: none;
  }

  /* A day that appears or gets a transaction grows to its own weight */
  .playing .date {
    transition:
      font-variation-settings 0.3s cubic-bezier(0.2, 0.9, 0.2, 1),
      transform 0.3s cubic-bezier(0.2, 0.9, 0.2, 1);
  }

  .label {
    position: absolute;
    top: 0;
    left: 0;
    color: var(--color-ink-2);
    font-size: 12px;
    line-height: 15px;
    white-space: nowrap;
    pointer-events: none;
  }

  .label.text-blue-text {
    color: var(--color-blue-text);
  }

  .spot .label,
  .spot .label.text-blue-text {
    color: var(--color-ink-3);
  }

  .hot .label,
  .spot .lit .label {
    color: var(--color-foreground);
  }

  /* Narrow phones: a label must not run into the one beside it */
  @media (width <= 20rem) {
    .label {
      font-size: 10px;
      letter-spacing: -0.02em;
    }
  }

  /* Galaxy Fold cover (280px) */
  @media (width <= 18rem) {
    .label {
      font-size: 9px;
    }
  }
</style>
